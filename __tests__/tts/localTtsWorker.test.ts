import { test } from 'node:test';
import assert from 'node:assert/strict';
import { synthesizeLocalWav } from '../../services/localTtsService.ts';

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
