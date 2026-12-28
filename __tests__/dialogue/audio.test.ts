import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DialogueVoice, validSpeech } from '../../features/dialogue/audio.ts';
import { synthesizeDialogueWav, __setRuntimeLoaderForTests } from '../../services/localTtsService.ts';
import { createVocaRuntime } from '../../vendor/tiny-voca/index.ts';

const lines = { question: 'How did you get here?', reply: 'I took the bus.' };
const config = {
  endpoint: 'https://speech.example/v1/', apiKey: 'speech-key', model: 'voice-test',
  questionVoice: 'voice-a', replyVoice: 'voice-b',
};
const signal = new AbortController().signal;
const clip = () => new Response('sound', { headers: { 'Content-Type': 'audio/mpeg' } });

test('bundled voice produces different WAV files for the same English sentence with both speakers', async () => {
  const bytes = readFileSync('public/models/tiny-voca-js.gguf');
  __setRuntimeLoaderForTests(() => createVocaRuntime(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)));
  const first = await synthesizeDialogueWav(lines.reply, 'F2');
  const second = await synthesizeDialogueWav(lines.reply, 'M2');
  for (const blob of [first, second]) {
    assert.equal(await blob.slice(0, 4).text(), 'RIFF');
    assert.ok(blob.size > 16000);
  }
  assert.notDeepEqual(await first.arrayBuffer(), await second.arrayBuffer());
});

test('speech provider receives complete lines and its own key, reuses prepared clips and revokes them on exit', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => clip());
  const release = t.mock.method(URL, 'revokeObjectURL');
  const voice = new DialogueVoice();
  await voice.prepare([lines, lines], signal, config);
  assert.equal(fetch.mock.callCount(), 2);
  for (const [i, call] of fetch.mock.calls.entries()) {
    const [url, init] = call.arguments as [string, RequestInit];
    assert.equal(url, 'https://speech.example/v1/audio/speech');
    assert.equal(init.redirect, 'error');
    assert.equal(init.credentials, 'omit');
    assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer speech-key');
    assert.deepEqual(JSON.parse(String(init.body)), {
      model: config.model, input: i ? lines.reply : lines.question, response_format: 'mp3',
      voice: i ? config.replyVoice : config.questionVoice,
    });
  }
  voice.dispose();
  voice.dispose();
  assert.equal(release.mock.callCount(), 2);
  assert.equal(await voice.play(lines, 'both', 1), false);
});

test('retries only missing audio and never forwards credentials to invalid endpoints', async t => {
  const responses = [clip(), Response.json({ error: 'secret' }), clip()];
  const fetch = t.mock.method(globalThis, 'fetch', async () => responses.shift());
  const voice = new DialogueVoice();
  assert.equal(validSpeech({ ...config, replyVoice: ' ' }), false);
  await assert.rejects(voice.prepare([lines], signal, { ...config, endpoint: 'http://invalid.example' }));
  assert.equal(fetch.mock.callCount(), 0);
  await assert.rejects(voice.prepare([lines], signal, config), /Speech service unavailable/);
  await voice.prepare([lines], signal, config);
  assert.equal(fetch.mock.callCount(), 3);
  assert.equal(JSON.parse(String(fetch.mock.calls[2].arguments[1].body)).input, lines.reply);
  voice.dispose();
});

test('cancellation while the provider is responding never allocates a URL or starts another request', async t => {
  const abort = new AbortController();
  const create = t.mock.method(URL, 'createObjectURL');
  const fetch = t.mock.method(globalThis, 'fetch', async () => { abort.abort(); return clip(); });
  await assert.rejects(new DialogueVoice().prepare([lines], abort.signal, config), { name: 'AbortError' });
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(create.mock.callCount(), 0);
});

test('stopping during the first line cancels the entire two-part playback', async t => {
  t.mock.method(globalThis, 'fetch', async () => clip());
  let plays = 0;
  const voice = new DialogueVoice();
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'Audio');
  Object.defineProperty(globalThis, 'Audio', { configurable: true, value: class {
    async play() { plays++; }
    pause() {}
  } });
  t.after(() => {
    voice.dispose();
    if (previous) Object.defineProperty(globalThis, 'Audio', previous);
    else Reflect.deleteProperty(globalThis, 'Audio');
  });
  await voice.prepare([lines], signal, config);
  const playing = voice.play(lines, 'both', 0.8);
  voice.stop();
  assert.equal(await playing, false);
  assert.equal(plays, 1);
});
