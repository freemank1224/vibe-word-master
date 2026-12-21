import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { synthesizeLocalWav } from '../../services/localTtsService.ts';

// Each scenario exercises the production loader with a fresh worker and model cache.
const freshService = (scenario: string): Promise<typeof import('../../services/localTtsService.ts')> =>
  import(new URL(`../../services/localTtsService.ts?${scenario}`, import.meta.url).href);

test('worker voice fetches the model once per attempt, shares concurrent loads and matches replies by word', async t => {
  let fetches = 0;
  const requests: string[] = [];
  const messages = new Map<string, MessagePort>();
  Object.defineProperty(globalThis, 'caches', {
    configurable: true,
    value: { open: async () => ({ match: async () => null, put: async () => {} }) },
  });
  t.mock.method(globalThis, 'fetch', async () => {
    fetches++;
    return fetches === 1 ? new Response('', { status: 503 }) : new Response('GGUF');
  });
  class FakeWorker extends EventTarget {
    postMessage(message: ArrayBuffer | { word: string; speed: number }, [reply]: MessagePort[]) {
      if (message instanceof ArrayBuffer) {
        requests.push('init');
        reply.postMessage({ ready: true });
        return;
      }
      requests.push(message.word);
      messages.set(message.word, reply);
      if (messages.size === 2) {
        messages.get('second')!.postMessage({ wav: new ArrayBuffer(2) });
        messages.get('first')!.postMessage({ wav: new ArrayBuffer(1) });
      }
    }
  }
  Object.defineProperty(globalThis, 'Worker', { configurable: true, value: FakeWorker });
  assert.equal(await synthesizeLocalWav('first'), null);
  assert.equal(fetches, 1, 'a failed request must not retry through the cache exception path');
  const blobs = await Promise.all(['first', 'second', 'FIRST'].map(word => synthesizeLocalWav(word)));
  assert.equal(fetches, 2);
  assert.deepEqual(requests, ['init', 'first', 'second']);
  assert.deepEqual(blobs.map(blob => blob?.size), [1, 2, 1]);
});

test('a stuck or crashed worker releases every word and concurrent retries share a single replacement', async t => {
  const service = await freshService('worker-recovery');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  Object.defineProperty(globalThis, 'caches', { configurable: true, value: undefined });
  t.mock.method(globalThis, 'fetch', async () => new Response('GGUF'));
  const workers: FakeWorker[] = [];
  const failures = ['timeout', 'error', 'malformed'];
  class FakeWorker extends EventTarget {
    terminated = 0;
    requests = 0;
    constructor() { super(); workers.push(this); }
    terminate() { this.terminated++; }
    postMessage(message: ArrayBuffer | { word: string }, [reply]: MessagePort[]) {
      if (message instanceof ArrayBuffer) reply.postMessage({ ready: true });
      else {
        this.requests++;
        const failure = failures[workers.length - 1];
        if (failure === 'malformed') reply.postMessage({});
        if (!failure) reply.postMessage({ wav: new ArrayBuffer(44) });
      }
      reply.close();
    }
  }
  Object.defineProperty(globalThis, 'Worker', { configurable: true, value: FakeWorker });
  const batch = () => Promise.all(['bank', 'ocean'].map(word => service.synthesizeLocalWav(word)));
  for (const failure of failures) {
    assert.equal(await service.warmUpLocalTts(), true);
    const worker = workers.at(-1)!;
    const calls = batch();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(worker.requests, 2);
    if (failure === 'timeout') t.mock.timers.tick(10000);
    if (failure === 'error') worker.dispatchEvent(new Event('error'));
    assert.deepEqual(await calls, [null, null]);
    assert.equal(worker.terminated, 1);
  }
  assert.deepEqual((await batch()).map(blob => blob?.size), [44, 44]);
  assert.equal(workers.length, failures.length + 1);
});

test('stalled cache and model I/O cannot hold a shared load or prevent a later retry', async t => {
  const service = await freshService('model-recovery');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const stuck = () => new Promise<never>(() => {});
  let reads = 0;
  let writes = 0;
  Object.defineProperty(globalThis, 'caches', {
    configurable: true,
    value: { open: async () => ({
      match: () => ++reads === 1 ? stuck() : null,
      put: () => { writes++; return stuck(); },
    }) },
  });
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async () => ++requests === 1 ? stuck() : new Response('GGUF'));
  class FakeWorker extends EventTarget {
    postMessage(_message: ArrayBuffer, [reply]: MessagePort[]) {
      reply.postMessage({ ready: true });
      reply.close();
    }
  }
  Object.defineProperty(globalThis, 'Worker', { configurable: true, value: FakeWorker });
  const first = service.warmUpLocalTts();
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(2000);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests, 1, 'an unresponsive cache must yield to a model download');
  t.mock.timers.tick(15000);
  assert.equal(await first, false);
  assert.deepEqual(await Promise.all([service.warmUpLocalTts(), service.warmUpLocalTts()]), [true, true]);
  assert.equal(requests, 2);
  assert.equal(writes, 1, 'the cache write is independent of synthesis');
});

test('a truncated GGUF cannot poison future loads even if deleting it stalls', async t => {
  const service = await freshService('truncated-cache');
  let reads = 0;
  let downloads = 0;
  let writes = 0;
  Object.defineProperty(globalThis, 'caches', {
    configurable: true,
    value: { open: async () => ({
      match: async () => { reads++; return new Response('GGUF'); },
      delete: () => new Promise<never>(() => {}),
      put: async () => { writes++; },
    }) },
  });
  class BrokenWorker extends EventTarget {
    terminate() {}
    postMessage(_message: ArrayBuffer, [reply]: MessagePort[]) {
      reply.postMessage({ error: 'worker unavailable' });
      reply.close();
    }
  }
  Object.defineProperty(globalThis, 'Worker', { configurable: true, value: BrokenWorker });
  t.mock.method(globalThis, 'fetch', async () => new Response(
    ++downloads === 1 ? 'GGUF' : readFileSync('public/models/tiny-voca-js.gguf')
  ));
  assert.equal(await service.warmUpLocalTts(), false);
  assert.equal(await service.warmUpLocalTts(), false);
  assert.deepEqual({ reads, downloads, writes }, { reads: 1, downloads: 1, writes: 0 });
  assert.deepEqual(await Promise.all([service.warmUpLocalTts(), service.warmUpLocalTts()]), [true, true]);
  assert.deepEqual({ reads, downloads, writes }, { reads: 1, downloads: 2, writes: 1 });
});
