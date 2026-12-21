import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createVocaRuntime } from '../../vendor/tiny-voca/index.ts';
import {
  discardLocalTtsUrl,
  isLocalTtsSupportedLang,
  synthesizeLocalWav,
  synthesizeLocalTts,
  isLocalTtsPreferred,
  setLocalTtsPreferred,
  getLocalTtsSpeed,
  setLocalTtsSpeed,
  __setRuntimeLoaderForTests,
  __resetLocalTtsForTests,
} from '../../services/localTtsService.ts';

// Each node --test file runs in its own process, so these file-global shims
// are safe. audioCache.test.ts uses the same localStorage shim pattern.
const values = new Map<string, string>();
const storage: Storage = {
  get length() { return values.size; },
  getItem: key => values.get(key) ?? null,
  setItem: (key, value) => { values.set(key, value); },
  removeItem: key => { values.delete(key); },
  clear: () => values.clear(),
  key: index => [...values.keys()][index] ?? null,
};
Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
// synthesizeLocalTts gates on the window global and URL.createObjectURL.
Object.defineProperty(globalThis, 'window', { value: globalThis, configurable: true });
let blobCounter = 0;
Object.defineProperty(URL, 'createObjectURL', {
  configurable: true,
  value: (blob: Blob) => { void blob; return `blob:mock-${++blobCounter}`; },
});

// Load the real bundled model once; tests assert actual synthesized audio.
const raw = readFileSync('public/models/tiny-voca-js.gguf');
const buffer = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
const runtime = await createVocaRuntime(buffer);
__setRuntimeLoaderForTests(async () => runtime);

test('tiny-voca is an English-only model', () => {
  assert.equal(isLocalTtsSupportedLang('en'), true);
  assert.equal(isLocalTtsSupportedLang('en-GB'), true);
  assert.equal(isLocalTtsSupportedLang(undefined), true);
  assert.equal(isLocalTtsSupportedLang('zh'), false);
});

test('synthesizes a real mono WAV from the bundled model', async () => {
  __resetLocalTtsForTests();
  const blob = await synthesizeLocalWav('hello');
  assert.ok(blob, 'expected a synthesized WAV blob');
  assert.equal(blob!.type, 'audio/wav');
  const bytes = new Uint8Array(await blob!.arrayBuffer());
  assert.equal(String.fromCharCode(...bytes.slice(0, 4)), 'RIFF');
  assert.equal(String.fromCharCode(...bytes.slice(8, 12)), 'WAVE');
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  assert.equal(view.getUint16(22, true), 1, 'mono channel');
  assert.equal(view.getUint32(24, true), runtime.sampleRate, 'model sample rate');
  assert.ok(bytes.byteLength > 1000, 'non-trivial audio payload');
});

test('repeat synthesis reuses the session cache across letter cases', async () => {
  __resetLocalTtsForTests();
  const first = await synthesizeLocalWav('bank');
  const second = await synthesizeLocalWav('BANK');
  assert.ok(first && second);
  assert.equal(first, second, 'same Blob instance for the same normalized word');
});

test('non-English languages are refused', async () => {
  assert.equal(await synthesizeLocalWav('hello', 'zh'), null);
});

test('blank input is refused', async () => {
  assert.equal(await synthesizeLocalWav('   '), null);
});

test('unpronounceable input fails gracefully on each attempt', async () => {
  __resetLocalTtsForTests();
  assert.equal(await synthesizeLocalWav('♪♫'), null);
  assert.equal(await synthesizeLocalWav('♪♫'), null);
});

test('a transient synthesis error does not blacklist the word on retry', async () => {
  __resetLocalTtsForTests();
  let attempts = 0;
  __setRuntimeLoaderForTests(async () => ({
    ...runtime,
    synthesize(ids, stress, options) {
      if (++attempts === 1) throw new Error('temporary synthesis failure');
      return runtime.synthesize(ids, stress, options);
    },
  }));
  try {
    assert.equal(await synthesizeLocalWav('bank'), null);
    const [first, second] = await Promise.all([synthesizeLocalWav('bank'), synthesizeLocalWav('BANK')]);
    assert.ok(first && first.size > 1000);
    assert.equal(first, second);
    assert.equal(attempts, 2);
  } finally {
    __setRuntimeLoaderForTests(async () => runtime);
  }
});

test('synthesizeLocalTts returns a session-only blob URL', async () => {
  __resetLocalTtsForTests();
  const url = await synthesizeLocalTts('ocean');
  assert.ok(url);
  assert.match(url!, /^blob:/);
  const again = await synthesizeLocalTts('ocean');
  assert.equal(again, url, 'session playback reuses the warmed URL');
});

test('discarding failed playback only releases the matching word and current recording', async t => {
  __resetLocalTtsForTests();
  const revoke = t.mock.method(URL, 'revokeObjectURL', () => {});
  const original = await synthesizeLocalTts('river');
  assert.ok(original);
  discardLocalTtsUrl('ocean', original);
  discardLocalTtsUrl('river', 'blob:unrelated');
  assert.equal(await synthesizeLocalTts('river'), original);
  discardLocalTtsUrl(' RIVER ', original);
  const fresh = await synthesizeLocalTts('river');
  assert.ok(fresh && fresh !== original);
  discardLocalTtsUrl('river', original);
  assert.equal(await synthesizeLocalTts('river'), fresh);
  assert.deepEqual(revoke.mock.calls.map(call => call.arguments[0]), [original]);
});

test('concurrent requests share synthesis and eviction releases the object URL', async t => {
  __resetLocalTtsForTests();
  const synthesize = t.mock.fn(() => new Float32Array(1));
  const revoke = t.mock.method(URL, 'revokeObjectURL', () => {});
  __setRuntimeLoaderForTests(async () => ({
    phonemize: () => ({ ids: [1], stress: [1] }), synthesize,
    toWav: () => new ArrayBuffer(4), sampleRate: 24000,
  }));
  try {
    const urls = await Promise.all(['house', 'House', 'HOUSE'].map(word => synthesizeLocalTts(word)));
    assert.equal(new Set(urls).size, 1);
    assert.equal(synthesize.mock.callCount(), 1);
    for (let i = 0; i < 300; i++) await synthesizeLocalWav(`word${i}`);
    assert.deepEqual(revoke.mock.calls.map(call => call.arguments[0]), [urls[0]]);
  } finally {
    __setRuntimeLoaderForTests(async () => runtime);
  }
});

test('runtime load failure keeps words retryable', async () => {
  __resetLocalTtsForTests();
  __setRuntimeLoaderForTests(async () => { throw new Error('model missing'); });
  assert.equal(await synthesizeLocalWav('river'), null, 'no crash while the runtime is unavailable');
  __setRuntimeLoaderForTests(async () => runtime);
  assert.ok(await synthesizeLocalWav('river'), 'recovers once the runtime loads');
});

test('preferred toggle persists through localStorage', () => {
  setLocalTtsPreferred(true);
  assert.equal(isLocalTtsPreferred(), true);
  assert.equal(values.get('vibe_tts_local_preferred'), 'true');
  setLocalTtsPreferred(false);
  assert.equal(isLocalTtsPreferred(), false);
  assert.equal(values.get('vibe_tts_local_preferred'), 'false');
});

test('speech rate defaults to 0.8x and clamps into [0.5, 1]', () => {
  values.delete('vibe_tts_local_speed');
  assert.equal(getLocalTtsSpeed(), 0.8);
  setLocalTtsSpeed(0.6);
  assert.equal(getLocalTtsSpeed(), 0.6);
  assert.equal(values.get('vibe_tts_local_speed'), '0.6');
  setLocalTtsSpeed(0.3);
  assert.equal(getLocalTtsSpeed(), 0.5, 'clamped to the slowest bound');
  setLocalTtsSpeed(1.5);
  assert.equal(getLocalTtsSpeed(), 1, 'clamped to the fastest bound');
  values.set('vibe_tts_local_speed', 'garbage');
  assert.equal(getLocalTtsSpeed(), 0.8, 'unparseable stored values fall back to the default');
});

test('speed changes re-synthesize through speed-keyed session caching', async () => {
  __resetLocalTtsForTests();
  const speeds: number[] = [];
  __setRuntimeLoaderForTests(async () => ({
    phonemize: () => ({ ids: [1, 2], stress: [0, 1] }),
    synthesize: (_ids: number[], _stress: number[], options?: { speed?: number }) => {
      speeds.push(options?.speed ?? 1);
      return new Float32Array(2400);
    },
    toWav: () => new ArrayBuffer(44 + 2 * 2400),
    sampleRate: 24000,
  }));
  try {
    setLocalTtsSpeed(0.8);
    const nativeish = await synthesizeLocalWav('pace');
    assert.equal(speeds.at(-1), 0.8, 'default rate is forwarded to the runtime');
    assert.equal(await synthesizeLocalWav('pace'), nativeish, 'same speed reuses the cached blob');

    setLocalTtsSpeed(0.5);
    const slow = await synthesizeLocalWav('pace');
    assert.notEqual(slow, nativeish, 'a new speed synthesizes a fresh blob');
    assert.equal(speeds.at(-1), 0.5);

    setLocalTtsSpeed(0.8);
    assert.equal(await synthesizeLocalWav('pace'), nativeish, 'switching back hits the original cache entry');
  } finally {
    __setRuntimeLoaderForTests(async () => runtime);
  }
});
