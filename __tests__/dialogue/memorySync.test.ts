import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import { DAY_MS } from '../../services/reviewScheduler.ts';
import { getBrief, rememberOutcome } from '../../features/dialogue/memory.ts';
import { startDialogueMemorySync, waitForDialogueMemory } from '../../features/dialogue/memorySync.ts';
import { fingerprint, memoryKey, mergeEvents, readEvents, validEvents, type MemoryEvent } from '../../features/dialogue/memorySyncData.ts';
import type { DialogueOutcome } from '../../features/dialogue/types.ts';

const event = (reply: string): DialogueOutcome => ({
  question: {
    id: 'provider-id', scene: 'transit', wordId: 'word-id', lemma: 'take', sense: '乘坐',
    role: 'participle', answer: 'taken', forms: ['take', 'took', 'taken'],
    question: 'How did you travel?', before: 'We have ', after: ' the bus.', reply,
    groups: [3, 2], cue: 'have', hint: '提示', explanation: '解释', translation: '译文',
  },
  firstIssue: '', mode: 'cloze', hintLevel: 0, attempts: 1, revealed: false, durationMs: 1500,
});
const target = event('').question;
const brief = () => getBrief('a', target, 'cloze');
const sync = () => waitForDialogueMemory('a');
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

function fixture(t: TestContext) {
  const storage = new Map<string, string>();
  const browser = Object.assign(new EventTarget(), { navigator: { onLine: true } });
  function replace(key: string, value: unknown) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  replace('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value); },
    removeItem: (key: string) => { storage.delete(key); },
  });
  replace('window', browser);
  return { browser, storage };
}

type Payload = { p_user_id: string; p_events: MemoryEvent[] };
type Reply = { user_id: string; events: unknown };
function client(handle: (input: Payload, signal: AbortSignal) => Reply | Promise<Reply>, owner = 'a') {
  return {
    auth: { getSession: async () => ({ data: { session: { user: { id: owner } } }, error: null }) },
    rpc: (fn: string, input: Payload) => {
      assert.equal(fn, 'sync_dialogue_memory_v2');
      assert.deepEqual(Object.keys(input).sort(), ['p_events', 'p_user_id']);
      return { abortSignal: async (signal: AbortSignal) => ({ data: await handle(input, signal), error: null }) };
    },
  } as unknown as SupabaseClient;
}

test('v1 migration preserves window, issue, scene and replay without double counting or raw strings', async t => {
  const { storage } = fixture(t);
  const day = Math.floor(Date.now() / DAY_MS);
  const skill = fingerprint(JSON.stringify([target.lemma, target.sense, target.role, 'cloze']));
  const old = JSON.stringify({
    v: 1, w: [Array.from({ length: 20 }, () => [day, 3]), []], r: [[skill, [[day, 3, 7, 1]]]],
    s: [[day, fingerprint('we have taken the train')]], apiKey: 'credential',
  });
  storage.set('dialogue.memory.v1:a', old);
  let cloud: MemoryEvent[] = [];
  const connection = client(({ p_events }) => {
    cloud = mergeEvents(cloud, p_events);
    return { user_id: 'a', events: cloud };
  });
  const stop = startDialogueMemorySync('a', connection);
  await sync();
  stop();
  assert.equal(brief().maxWordsPerSentence, 7);
  assert.deepEqual(brief().recent, { sample: 1, independent: 0, withHints: 0, lastIssue: 'past_for_participle', occurrences: 1 });
  assert.deepEqual(brief().avoidScenes, ['transit']);
  assert.equal(storage.has('dialogue.memory.v1:a'), false);
  assert.equal(rememberOutcome('a', event("We've taken the train.")), 'repeat');
  assert.equal(cloud.length, 22);
  assert.doesNotMatch(JSON.stringify(cloud), /credential|transit|word-id|take|乘坐/);
  storage.clear();
  storage.set('dialogue.memory.v1:a', old);
  t.after(startDialogueMemorySync('a', connection));
  await sync();
  assert.equal(cloud.length, 22);
});

test('offline practice merges with another device at reconnect; replays and focus are idempotent', async t => {
  const { browser, storage } = fixture(t);
  const statuses: string[] = [];
  const attempts: Payload[] = [];
  let cloud: MemoryEvent[] = [];
  const connection = client(input => {
    attempts.push(input);
    if (!browser.navigator.onLine) throw new Error('offline');
    cloud = mergeEvents(cloud, input.p_events);
    return { user_id: input.p_user_id, events: cloud };
  });
  const stop = startDialogueMemorySync('a', connection, status => statuses.push(status));
  await sync();
  assert.equal(storage.size, 0);
  assert.deepEqual(attempts[0], { p_user_id: 'a', p_events: [] });
  browser.navigator.onLine = false;
  rememberOutcome('a', event('We have taken a bus.'));
  await sync();
  assert.equal(statuses.at(-1), 'offline');
  const deviceA = storage.get(memoryKey('a'))!;
  assert.equal(cloud.length, 0);
  stop();
  storage.clear();
  browser.navigator.onLine = true;
  rememberOutcome('a', event('They have taken the train.'));
  const leaveB = startDialogueMemorySync('a', connection);
  await sync();
  leaveB();
  assert.equal(cloud.length, 1);
  storage.set(memoryKey('a'), deviceA);
  browser.navigator.onLine = false;
  const leaveA = startDialogueMemorySync('a', connection);
  await sync();
  browser.navigator.onLine = true;
  browser.dispatchEvent(new Event('online'));
  await tick();
  assert.equal(cloud.length, 2);
  assert.deepEqual(brief().recent, { sample: 2, independent: 2, withHints: 0 });
  browser.dispatchEvent(new Event('focus'));
  await tick();
  assert.equal(cloud.length, 2);
  leaveA();
  const before = attempts.length;
  browser.dispatchEvent(new Event('online'));
  await tick();
  assert.equal(attempts.length, before);
});

test('an answer saved while a pull is in flight is sent in a follow-up merge', async t => {
  fixture(t);
  const calls: MemoryEvent[][] = [];
  const cloud: MemoryEvent[] = [[Date.now() - 5000, 10, 33, 1201]];
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  t.after(startDialogueMemorySync('a', client(async ({ p_events }) => {
    calls.push(p_events);
    await gate;
    return { user_id: 'a', events: mergeEvents(cloud, p_events) };
  })));
  const done = sync();
  await tick();
  rememberOutcome('a', event('They have taken the bus.'));
  assert.equal(readEvents('a').length, 1);
  release();
  await done;
  assert.equal(calls.length, 2);
  assert.equal(calls[1].length, 2);
  assert.equal(readEvents('a').length, 2);
});

test('reject mismatched session and response owner, ignore corrupt rows and late account-switch results', async t => {
  const { storage } = fixture(t);
  let sent = false;
  const wrongSession = startDialogueMemorySync('a', client(() => {
    sent = true;
    return { user_id: 'a', events: [] };
  }, 'b'));
  await sync();
  wrongSession();
  assert.equal(sent, false);
  for (const reply of [
    { user_id: 'b', events: [[Date.now(), 9, 7, 1]] },
    { user_id: 'a', events: [[Date.now(), 9, 'secret', 1]] },
    { user_id: 'a', events: [[Date.now(), 1.5, 1, 1]] },
  ]) {
    const statuses: string[] = [];
    const stop = startDialogueMemorySync('a', client(() => reply), status => statuses.push(status));
    await sync();
    stop();
    assert.equal(statuses.at(-1), 'offline');
  }
  assert.equal(storage.size, 0);
  let observed!: AbortSignal;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const stopA = startDialogueMemorySync('a', client(async (_input, signal) => {
    observed = signal;
    await gate;
    return { user_id: 'a', events: [[Date.now(), 9, 7, 1]] };
  }));
  await tick();
  const stopB = startDialogueMemorySync('b', client(() => ({ user_id: 'b', events: [] }), 'b'));
  release();
  await tick();
  assert.equal(observed.aborted, true);
  assert.equal(storage.size, 0);
  stopA();
  stopB();
});

test('local cancellation ends the selection wait; cleanup aborts the outstanding request', async t => {
  fixture(t);
  const stop = startDialogueMemorySync('a', client((_input, signal) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  })));
  const abort = new AbortController();
  const pending = waitForDialogueMemory('a', abort.signal);
  await tick();
  abort.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  stop();
});

test('first exposure wins across devices; merge is bounded, order independent and stable on replay', () => {
  const day = Math.floor(Date.now() / DAY_MS) * DAY_MS;
  const older: MemoryEvent[] = [[day + 1, 55, 10, 371], [day - 30 * DAY_MS, 21, 11, 401]];
  const newer: MemoryEvent[] = [[day + 2, 55, 12, 1000], [day + DAY_MS, 22, 11, 2]];
  assert.deepEqual(mergeEvents(older, newer), [older[0]]);
  assert.deepEqual(mergeEvents(newer, older), [older[0]]);
  const many = Array.from({ length: 170 }, (_, i): MemoryEvent => [day + i, 4294967295 - i, 4294967295, i < 85 ? 498 : 1498]);
  const combined = mergeEvents(many.slice(0, 85), many.slice(85));
  assert.ok(validEvents(combined));
  assert.equal(combined.length, 85);
  assert.equal(combined.filter(row => row[3] < 1000).length, 20);
  assert.deepEqual(mergeEvents(combined, many), combined);
  assert.deepEqual(mergeEvents(many.reverse(), combined), combined);
  assert.ok(Buffer.byteLength(JSON.stringify({ v: 2, e: combined })) <= 4096);
});

test('disabled storage keeps an active account in memory for sync but clears it at sign-out', async t => {
  fixture(t);
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('disabled'); } });
  let cloud: MemoryEvent[] = [];
  const stop = startDialogueMemorySync('a', client(({ p_events }) => {
    cloud = mergeEvents(cloud, p_events);
    return { user_id: 'a', events: cloud };
  }));
  rememberOutcome('a', event('We have taken a train.'));
  await sync();
  assert.equal(cloud.length, 1);
  assert.deepEqual(brief().recent, { sample: 1, independent: 1, withHints: 0 });
  stop();
  assert.deepEqual(readEvents('a'), []);
});

test('returning after 30 days removes stale local evidence even without a new answer', async t => {
  const { storage } = fixture(t);
  storage.set(memoryKey('a'), JSON.stringify({ v: 2, e: [[Date.now() - 30 * DAY_MS, 1, 2, 3]] }));
  let outgoing!: MemoryEvent[];
  t.after(startDialogueMemorySync('a', client(({ p_events }) => {
    outgoing = p_events;
    return { user_id: 'a', events: [] };
  })));
  await sync();
  assert.deepEqual(outgoing, []);
  assert.deepEqual(JSON.parse(storage.get(memoryKey('a'))!), { v: 2, e: [] });
});
