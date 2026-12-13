import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LocalProvider } from '../localProvider.ts';

const dictionaryResponse = (path: string) => new Response(path.endsWith('.aff') ? 'SET UTF-8\n' : '2\nhello\nworld\n');

test('local spelling fetches on first validation, shares in-flight loading, and awaits a valid dictionary', async (context) => {
  const requests: string[] = [];
  let release!: () => void;
  const ready = new Promise<void>(resolve => { release = resolve; });
  context.mock.method(globalThis, 'fetch', async (input: string) => {
    requests.push(input);
    await ready;
    return dictionaryResponse(input);
  });
  const provider = new LocalProvider();
  assert.deepEqual(requests, []);
  let settled = false;
  const first = provider.validateSpelling('hello').then(result => { settled = true; return result; });
  const second = provider.validateSpelling('world');
  await Promise.resolve();
  assert.equal(settled, false, 'an unfinished load cannot report a spelling result');
  assert.equal(requests.length, 2);
  release();
  assert.equal((await first).isValid, true);
  assert.equal((await second).isValid, true);
  assert.equal((await provider.validateSpelling('hello')).isValid, true);
  assert.equal(requests.length, 2);
});

test('an offline first load can retry when the dictionary is available again', async (context) => {
  let offline = true;
  context.mock.method(console, 'error', () => {});
  context.mock.method(globalThis, 'fetch', async (input: string) => {
    if (offline) throw new Error('offline');
    return dictionaryResponse(input);
  });
  const provider = new LocalProvider();
  assert.deepEqual(await provider.validateSpelling('hello'), { found: false, isValid: false });
  offline = false;
  assert.equal((await provider.validateSpelling('hello')).isValid, true);
});

test('hanging dictionary requests time out, abort both requests, and allow a later retry', { timeout: 1500 }, async (context) => {
  const signals: AbortSignal[] = [];
  let hanging = true;
  context.mock.method(console, 'error', () => {});
  context.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    if (!hanging) return dictionaryResponse(input);
    signals.push(init.signal as AbortSignal);
    // Deliberately ignore the signal to verify that abort alone isn't relied on.
    return new Promise<Response>(() => {});
  });
  const provider = new LocalProvider({ loadTimeoutMs: 20 });
  assert.deepEqual(await provider.validateSpelling('hello'), { found: false, isValid: false });
  assert.equal(signals.length, 2);
  assert.ok(signals.every(signal => signal.aborted));
  hanging = false;
  assert.equal((await provider.validateSpelling('hello')).isValid, true);
});

test('the total dictionary budget includes hanging response bodies and ignores their late result', { timeout: 1500 }, async (context) => {
  let hanging = true;
  const releases: Array<() => void> = [];
  const signals: AbortSignal[] = [];
  context.mock.method(console, 'error', () => {});
  context.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    if (!hanging) return dictionaryResponse(input);
    signals.push(init.signal as AbortSignal);
    return {
      ok: true,
      text: () => new Promise<string>(resolve => {
        releases.push(() => resolve(input.endsWith('.aff') ? 'SET UTF-8\n' : '1\nlateword\n'));
      }),
    } as Response;
  });
  const provider = new LocalProvider({ loadTimeoutMs: 20 });
  assert.deepEqual(await provider.validatePhrase('hello world'), { isValid: false, error: 'DICT_NOT_LOADED' });
  assert.equal(signals.length, 2);
  assert.ok(signals.every(signal => signal.aborted));
  hanging = false;
  assert.equal((await provider.validateSpelling('hello')).isValid, true);
  releases.forEach(release => release());
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal((await provider.validateSpelling('hello')).isValid, true, 'late timed-out data must not replace the successful retry');
});

test('rejects phrases with an invalid word count without downloading the dictionary', async (context) => {
  const fetch = context.mock.method(globalThis, 'fetch', async (input: string) => dictionaryResponse(input));
  const provider = new LocalProvider();
  assert.equal((await provider.validatePhrase('one two three four')).error, 'TOO_MANY_WORDS');
  assert.equal((await provider.validatePhrase('one')).error, 'TOO_FEW_WORDS');
  assert.equal(fetch.mock.callCount(), 0);
});

test('warm-up, interactive checks and local imports share one dictionary download', async (context) => {
  const fetch = context.mock.method(globalThis, 'fetch', async (input: string) => dictionaryResponse(input));
  const provider = new LocalProvider();
  const [loaded, word, batch] = await Promise.all([
    provider.preload(), provider.validateSpelling('hello'), provider.validateImportWords(['hello', 'world', 'helllo']),
  ]);
  assert.equal(loaded, true);
  assert.equal(word.isValid, true);
  assert.deepEqual(batch, ['hello', 'world', 'hello']);
  assert.equal(fetch.mock.callCount(), 2);
});

test('a failed dictionary load stops the whole import and a later import can retry', async (context) => {
  context.mock.method(console, 'error', () => {});
  let offline = true;
  const fetch = context.mock.method(globalThis, 'fetch', async (input: string) => {
    if (offline) throw new Error('offline');
    return dictionaryResponse(input);
  });
  const provider = new LocalProvider();
  await assert.rejects(provider.validateImportWords(new Array(128).fill('hello')), /dictionary/i);
  assert.equal(fetch.mock.callCount(), 2);
  offline = false;
  assert.deepEqual(await provider.validateImportWords(['hello']), ['hello']);
});
