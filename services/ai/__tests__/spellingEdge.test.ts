import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkRemoteSpelling, createEdgeSpellingCheck } from '../spellingEdge.ts';

test('a local miss needs a confirmed remote verdict or manual confirmation', async () => {
  const unchecked = { isValid: false, serviceError: true };
  assert.deepEqual(await checkRemoteSpelling(async () => null), unchecked);
  assert.deepEqual(await checkRemoteSpelling(async () => { throw new Error('offline'); }), unchecked);
  assert.deepEqual(await checkRemoteSpelling(async () => ({ isValid: true, serviceError: true })), unchecked);
  assert.deepEqual(await checkRemoteSpelling(async () => ({ isValid: 'false' as unknown as boolean })), unchecked);
  assert.equal((await checkRemoteSpelling(async () => ({ isValid: true }))).isValid, true);
  const correction = { isValid: false, suggestion: 'quartz' };
  assert.deepEqual(await checkRemoteSpelling(async () => correction), correction);
});

test('coalesces concurrent checks and caches only verdicts for the same spelling and case', async () => {
  const requested: string[] = [];
  const check = createEdgeSpellingCheck(async word => {
    requested.push(word);
    return { isValid: false, suggestion: 'quartz' };
  }, 200);
  const answers = await Promise.all([check('qartzz'), check(' qartzz '), check('qartzz')]);
  answers[0]!.suggestion = 'mutated';
  assert.equal(answers[1]?.suggestion, 'quartz');
  assert.equal((await check('qartzz'))?.suggestion, 'quartz');
  assert.deepEqual(requested, ['qartzz']);
  await check('Qartzz');
  assert.deepEqual(requested, ['qartzz', 'Qartzz']);
});

test('service errors, transport failures and malformed results can retry immediately', async () => {
  let attempts = 0;
  const check = createEdgeSpellingCheck(async () => {
    attempts++;
    if (attempts === 1) return { isValid: true, serviceError: true };
    if (attempts === 2) throw new Error('offline');
    if (attempts === 3) return null;
    return { isValid: false };
  }, 200);
  for (let i = 0; i < 3; i++) assert.equal(await check('speling'), null);
  assert.equal((await check('speling'))?.isValid, false);
  assert.equal(attempts, 4);
});

test('spelling deadline aborts the underlying request and permits a fresh retry', { timeout: 1500 }, async () => {
  let pending: AbortSignal | undefined;
  const check = createEdgeSpellingCheck(async (_, signal) => {
    if (pending) return { isValid: false };
    pending = signal;
    return new Promise<never>(() => {});
  }, 20);
  assert.deepEqual(await checkRemoteSpelling(() => check('speling')), { isValid: false, serviceError: true });
  assert.equal(pending?.aborted, true);
  assert.equal((await check('speling'))?.isValid, false);
});

test('cancelling one overlapping check leaves the other caller attached', async () => {
  let calls = 0;
  let finish!: () => void;
  const ready = new Promise<void>(resolve => { finish = resolve; });
  const check = createEdgeSpellingCheck(async (_, signal) => {
    calls++;
    await ready;
    assert.equal(signal.aborted, false);
    return { isValid: true };
  }, 200);
  const controller = new AbortController();
  const first = check('word', controller.signal);
  const second = check('word');
  controller.abort();
  assert.equal(await first, null);
  finish();
  assert.equal((await second)?.isValid, true);
  assert.equal(calls, 1);
});
