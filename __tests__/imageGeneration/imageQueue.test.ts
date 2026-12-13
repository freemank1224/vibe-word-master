import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ImageGenerationQueue } from '../../services/imageGenerationQueue.ts';
import { imageGenerationNotice } from '../../services/imageGenerationFeedback.ts';

const image = { publicUrl: 'shared.webp', dataUrl: null, providerId: 'cache' } as const;
const account = { expectedUserId: 'owner' };
const click = { ...account, priority: 'interactive' } as const;

test('draft, save and simultaneous clicks share one image request; a later click checks fresh state', async () => {
  const ids: string[] = [];
  const queue = new ImageGenerationQueue(async request => {
    ids.push(request.requestId!);
    return image;
  });
  const draft = queue.enqueue('Get  Up', { ...account, requestId: 'draft' });
  assert.equal(queue.enqueue('get up', { ...account, requestId: 'draft', partOfSpeech: 'verb' }), draft);
  assert.equal(queue.enqueue(' GET UP ', click), draft);
  assert.deepEqual(await draft, image);
  assert.deepEqual(ids, ['draft']);
  await queue.enqueue('Get up', click);
  assert.equal(ids.length, 2);
});

test('an interactive promotion skips pending background work, preserving active work and click order', async () => {
  const started: string[] = [];
  const queue = new ImageGenerationQueue(async request => {
    started.push(request.word);
    assert.ok(!('priority' in request));
    return image;
  });
  const first = queue.enqueue('active', account);
  const auto = queue.enqueue('background', account);
  const other = queue.enqueue('other', account);
  const promoted = queue.enqueue('promoted', account);
  const manual = queue.enqueue('manual', click);
  assert.equal(queue.enqueue('promoted', click), promoted);
  assert.equal(queue.getSnapshot().pendingCount, 4);
  assert.deepEqual(started, ['active']);
  await Promise.all([first, auto, other, promoted, manual]);
  assert.deepEqual(started, ['active', 'manual', 'promoted', 'background', 'other']);
  assert.deepEqual(queue.getSnapshot().busyProviders, []);
});

test('redraws, another user, language, word and different prompt inputs stay independent', async () => {
  let requests = 0;
  const queue = new ImageGenerationQueue(async () => { requests++; return image; });
  const original = queue.enqueue('book', { ...account, requestId: 'one' });
  const redraw = queue.enqueue('book', { ...click, force: true, requestId: 'redraw' });
  assert.equal(queue.enqueue('book', { ...click, force: true, requestId: 'redraw' }), redraw);
  await Promise.all([
    original, redraw, queue.enqueue('book', { ...click, force: true }),
    queue.enqueue('book', { expectedUserId: 'other', requestId: 'one' }),
    queue.enqueue('book', { ...account, language: 'de' }),
    queue.enqueue('other', { ...account, requestId: 'one' }),
    queue.enqueue('book', { ...account, promptOverride: 'custom' }),
    queue.enqueue('book', { ...account, partOfSpeech: 'verb' }),
  ]);
  assert.equal(requests, 8);
});

test('failure releases the queue and a retry does not reuse a rejection', async () => {
  let calls = 0;
  const queue = new ImageGenerationQueue(async () => {
    if (++calls === 1) throw new Error('provider rejected');
    return image;
  });
  const failed = queue.enqueue('apple', account);
  const second = queue.enqueue('tree', account);
  await assert.rejects(failed, /provider rejected/);
  assert.equal(await second, image);
  assert.equal(await queue.enqueue('apple', account), image);
  assert.equal(calls, 3);
});

test('a stalled generation releases the queue even if the transport ignores abort', { timeout: 2500 }, async () => {
  const calls: string[] = [];
  let firstSignal: AbortSignal | undefined;
  let finishLate!: (value: typeof image) => void;
  const queue = new ImageGenerationQueue(async (request, signal) => {
    calls.push(request.word);
    if (calls.length === 1) {
      firstSignal = signal;
      return new Promise<typeof image>(resolve => { finishLate = resolve; });
    }
    return image;
  }, 25);
  const first = queue.enqueue('tree', account);
  assert.equal(queue.enqueue('tree', click), first);
  const second = queue.enqueue('book', account);
  await assert.rejects(first, error => !!imageGenerationNotice(error)?.zh.includes('超时'));
  assert.equal(firstSignal?.aborted, true);
  assert.equal(await second, image);
  finishLate(image);
  await Promise.resolve();
  assert.deepEqual(calls, ['tree', 'book']);
  assert.deepEqual(queue.getSnapshot().busyProviders, []);
  assert.equal(await queue.enqueue('tree', click), image);
  assert.deepEqual(calls, ['tree', 'book', 'tree']);
});
