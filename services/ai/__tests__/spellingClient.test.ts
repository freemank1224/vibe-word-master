import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { SpellingClient, type SpellingTask } from '../spellingClient.ts';

type Task = SpellingTask & { id: number };

function installWorker(context: TestContext, handle: (task: Task, worker: TestWorker) => void) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
  const workers: TestWorker[] = [];
  class Worker extends TestWorker {
    constructor() {
      super();
      workers.push(this);
    }
    postMessage(task: Task) {
      this.requests.push(task);
      handle(task, this);
    }
  }
  Object.defineProperty(globalThis, 'Worker', { configurable: true, value: Worker });
  context.after(() => {
    if (previous) Object.defineProperty(globalThis, 'Worker', previous);
    else Reflect.deleteProperty(globalThis, 'Worker');
  });
  return workers;
}

class TestWorker {
  requests: Task[] = [];
  terminated = false;
  onmessage!: (event: { data: { id: number; result: unknown } }) => void;
  onerror!: () => void;
  respond(id: number, result: unknown) { this.onmessage({ data: { id, result } }); }
  terminate() { this.terminated = true; }
}

test('routes out-of-order answers to the right caller on one spelling worker', async context => {
  const workers = installWorker(context, () => {});
  const client = new SpellingClient();
  assert.equal(workers.length, 0);
  const first = client.validateSpelling('world');
  const second = client.validatePhrase('hello world');
  assert.equal(workers.length, 1);
  const [a, b] = workers[0].requests;
  assert.equal(a.method, 'validateSpelling');
  assert.equal(b.method, 'validatePhrase');
  workers[0].respond(b.id, { isValid: true, needsCollocationCheck: true });
  workers[0].respond(a.id, { isValid: true, found: true });
  assert.deepEqual(await first, { isValid: true, found: true });
  assert.deepEqual(await second, { isValid: true, needsCollocationCheck: true });
});

test('worker startup failures share the lazy local fallback and its dictionary', async context => {
  const workers = installWorker(context, (_, worker) => { queueMicrotask(() => worker.onerror()); });
  const requests = context.mock.method(globalThis, 'fetch', async (url: string) =>
    new Response(url.endsWith('.aff') ? 'SET UTF-8\n' : '2\nhello\nworld\n'));
  const client = new SpellingClient();
  const [warm, word] = await Promise.all([client.preload(), client.validateSpelling('world')]);
  assert.equal(warm, true);
  assert.equal(word.isValid, true);
  assert.equal((await client.validatePhrase('hello world')).isValid, true);
  assert.equal(workers.length, 1);
  assert.equal(workers[0].terminated, true);
  assert.equal(requests.mock.callCount(), 2);
});

test('a stalled worker is terminated and the next spelling check can retry', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const workers = installWorker(context, () => {});
  const client = new SpellingClient();
  const pending = client.validateSpelling('hello');
  context.mock.timers.tick(10_000);
  await assert.rejects(pending, /timed out/);
  assert.equal(workers[0].terminated, true);
  const retry = client.validateSpelling('hello');
  workers[1].respond(workers[1].requests[0].id, { isValid: true });
  assert.equal((await retry).isValid, true);
  context.mock.timers.tick(10_000);
  assert.equal(workers[1].terminated, false);
});

test('bulk imports use bounded worker batches in original order, without remote validation', async context => {
  const workers = installWorker(context, (task, worker) => {
    assert.equal(task.method, 'validateImportWords');
    worker.respond(task.id, task.input);
  });
  const words = Array.from({ length: 4551 }, (_, i) => String(i));
  assert.deepEqual(await new SpellingClient().validateImportWords(words), words);
  assert.equal(workers[0].requests.length, 72);
});
