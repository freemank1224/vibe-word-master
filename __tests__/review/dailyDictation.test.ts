import assert from 'node:assert/strict';
import test from 'node:test';
import type { WordEntry } from '../../types.ts';
import { createDailyDictation, dictationForDay, dailyWordKey } from '../../services/dailyDictation.ts';
import { dictationProgress, dictationRankRule } from '../../utils/dailyPoints.ts';
import type { LearningResult } from '../../services/learningRecordStore.ts';

const midnight = Date.parse('2027-01-01T00:00:00+08:00');
const now = midnight - 1;
const day = '2026-12-31';
const words: WordEntry[] = [
  'apple', 'book', 'friend', 'school',
].map(text => ({
  id: text, text, timestamp: now - 5000, sessionId: 'batch', correct: false, tested: false,
  error_count: 0, last_tested: null, best_time_ms: null, phonetic: null, audio_url: null,
  definition_cn: null, definition_en: null,
}));
const [apple, book, friend, school] = words;

function answer(word: WordEntry, result: Partial<LearningResult> = {}, occurredAt = now) {
  return {
    occurredAt, submitted: true,
    result: { wordId: word.id, status: 'correct', hintUsed: false, hadMistake: false, ...result } satisfies LearningResult,
  };
}

function memory() {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
  return { values, storage, login: (user: string | null = 'A') => createDailyDictation(user, () => storage) };
}

test('daily keys normalize spelling and language independently of batch or meaning', () => {
  assert.equal(dailyWordKey({ text: ' Ｉce  \t CREAM ', language: ' EN ' }), 'en:ice cream');
  assert.equal(dailyWordKey({ text: 'ice cream', language: null }), 'en:ice cream');
  assert.equal(dailyWordKey({ text: 'ice cream', language: '  ' }), 'en:ice cream');
  assert.equal(dailyWordKey({ text: '　\t ' }), '');
  assert.equal(dailyWordKey({ text: 'I’m' }), "en:i'm");
  assert.notEqual(dailyWordKey({ text: 'icecream' }), dailyWordKey({ text: 'ice cream' }));
  assert.notEqual(dailyWordKey({ text: 'chat', language: 'fr' }), dailyWordKey({ text: 'chat' }));
});

const round = (id: string, testCount: number, date = day) => ({ id, userId: 'A', testCount, correctCount: testCount, date });
const today = (log: ReturnType<typeof createDailyDictation>) => dictationForDay(log.getSnapshot(), day);
const unstarted = { total: 0, entries: [], hasCompletedRound: false };

test('opening a new account does not create a test, goal or count', () => {
  const { login, values } = memory();
  assert.deepEqual(today(login()), unstarted);
  assert.equal(values.size, 0);
});

test('two rounds of the same five words count as ten, retries never add credit', () => {
  const { login } = memory();
  const log = login();
  log.complete(round('first', 5));
  log.complete(round('first', 5));
  assert.equal(today(log).total, 5);
  const next = login();
  next.complete(round('second', 5));
  assert.equal(today(next).total, 10);
  next.complete(round('third', 3));
  assert.equal(today(login()).total, 13);
});

test('a saved round counts first, corrected and guided spellings, keeping revealed words only in the recap', () => {
  const { login } = memory();
  const log = login();
  log.record(apple, answer(apple));
  log.record(book, answer(book, { hadMistake: true }));
  log.record(friend, { ...answer(friend), usedDefinition: true });
  log.record(school, answer(school, { status: 'incorrect' }));
  const recap = today(log);
  assert.equal(recap.total, 0);
  assert.deepEqual(recap.entries.map(e => e.category), ['first', 'corrected', 'guided', 'shown']);
  log.complete({ ...round('saved', 4), correctCount: 3, eligibleWordIds: [apple.id, book.id, friend.id] });
  log.record(school, answer(school));
  assert.equal(today(log).total, 3);
  assert.deepEqual(today(log).entries, recap.entries);
});

test('a completed all-reveal round has zero credit before and after sync or reload', () => {
  const { login } = memory();
  const log = login();
  log.complete({ ...round('copies', 20), correctCount: 0, eligibleWordIds: [] });
  assert.deepEqual(today(login()), { total: 0, entries: [], hasCompletedRound: true });
  const remote = { user_id: 'A', day, rounds: { copies: 0, earlier: 6 }, total: 6 };
  log.reconcile(remote, day);
  assert.equal(today(log).total, 6);
  log.complete({ ...round('second', 10), correctCount: 4, eligibleWordIds: words.map(word => word.id) });
  log.reconcile({ ...remote, rounds: { ...remote.rounds, second: 4 }, total: 10 }, day);
  log.reconcile(remote, day);
  assert.equal(today(login()).total, 10);
});

test('old pending rounds without eligibility metadata count only original correct answers', () => {
  const { login } = memory();
  const log = login();
  log.complete({ ...round('old', 12), correctCount: 9 });
  log.complete({ ...round('old-copies', 20), correctCount: 0 });
  assert.equal(today(login()).total, 9);
  log.reconcile({ user_id: 'A', day, rounds: { old: 9, 'old-copies': 0 }, total: 9 }, day);
  assert.equal(today(log).total, 9);
});

test('a reveal with no submission, an invalid time, or a mismatched word is not a first attempt', () => {
  const { login } = memory();
  const log = login();
  log.record(apple, { ...answer(apple), submitted: false });
  log.record(book, answer(friend));
  log.record(friend, answer(friend, {}, NaN));
  assert.deepEqual(today(log), unstarted);
});

test('first attempts are unique across batches, separate across languages and accounts', () => {
  const { login } = memory();
  const log = login();
  const duplicate = { ...apple, id: 'copy', text: ' ＡＰＰＬＥ ', sessionId: 'another' };
  const other = { ...apple, id: 'fr', language: 'fr' };
  log.record(apple, answer(apple, { hadMistake: true }));
  log.record(duplicate, answer(duplicate));
  log.record(other, answer(other));
  assert.deepEqual(today(login()).entries.map(e => [e.key, e.category]), [['en:apple','corrected'], ['fr:apple','first']]);
  assert.deepEqual(today(login('B')), unstarted);
});

test('dialogues, other accounts, malformed events, and anonymous use cannot inflate the count', () => {
  const { login, values } = memory();
  const log = login();
  login(null).complete(round('no-session', 8));
  login(null).record(friend, answer(friend));
  for (const event of [round('dialogue:cloze:a', 10), round('dialogue:dictation:b', 9),
    round('empty', 0), { ...round('invalid', 10), correctCount: 11 },
    { ...round('mismatch', 10), correctCount: 0, eligibleWordIds: ['apple'] },
    { ...round('negative', 10), correctCount: -1 },
    round('', 1), round('neg', -1), round('large', 10001), round('float', 3.2), { ...round('other', 1), userId: 'B' }]) {
    log.complete(event);
  }
  assert.equal(values.size, 0);
  assert.equal(today(log).total, 0);
});

test('an offline event and its server acknowledgement count once, including out-of-order refreshes', () => {
  const { login } = memory();
  const log = login();
  const sync = { user_id: 'A', day, rounds: { remote: 5 }, total: 5 };
  log.reconcile(sync, day);
  log.complete(round('local', 5));
  assert.equal(today(log).total, 10);
  log.reconcile({ ...sync, rounds: { remote: 5, local: 5 }, total: 10 }, day);
  log.reconcile(sync, day);
  log.complete(round('remote', 5));
  assert.equal(today(login()).total, 10);
});

test('a missing upload reply, a second device and legacy server counts are merged without duplication', () => {
  const { login } = memory();
  const log = login();
  log.complete(round('local', 2));
  const sync = { user_id: 'A', day, rounds: { remote: 3, local: 2 }, total: 9 };
  log.reconcile(sync, day);
  log.reconcile(sync, day);
  assert.equal(today(log).total, 9);
  log.complete(round('third', 1));
  assert.equal(today(log).total, 10);
});

test('server replies from another account or day, malformed counts and inconsistent totals are ignored', () => {
  const { login } = memory();
  const log = login();
  const sync = { user_id: 'A', day, rounds: { remote: 5 }, total: 5 };
  for (const result of [null, { ...sync, user_id: 'B' }, { ...sync, day: '2027-01-01' },
    { ...sync, total: 4 }, { ...sync, total: NaN }, { ...sync, rounds: { 'dialogue:dictation:X': 5 } }]) {
    log.reconcile(result, day);
  }
  assert.equal(log.getSnapshot(), null);
});

test('Beijing midnight resets the display and old replies cannot undo later progress', () => {
  const { login } = memory();
  const log = login();
  const next = '2027-01-01';
  log.complete(round('old', 9));
  log.record(apple, answer(apple));
  assert.deepEqual(dictationForDay(log.getSnapshot(), next), unstarted);
  log.record(book, answer(book, {}, midnight));
  log.complete(round('new', 1, next));
  log.complete(round('stale', 3));
  log.reconcile({ user_id: 'A', day, rounds: { late: 2 }, total: 2 }, day);
  const result = dictationForDay(login().getSnapshot(), next);
  assert.equal(result.total, 1);
  assert.deepEqual(result.entries.map(e => e.text), ['book']);
});

test('different tabs can record first attempts and completed rounds in either order', () => {
  const { login } = memory();
  const a = login(), b = login();
  a.record(apple, answer(apple));
  b.complete(round('other', 5));
  a.complete(round('first', 5));
  b.record(book, answer(book));
  assert.equal(today(login()).total, 10);
  assert.deepEqual(today(login()).entries.map(e => e.text), ['apple', 'book']);
});

test('old caches preserve first attempts without reusing unfiltered counts or restoring a goal', () => {
  for (const version of ['v1', 'v2', 'v3']) {
    const { login, values } = memory();
    const entries = [{ key: 'en:apple', text: 'apple', category: 'corrected' }];
    const oldKey = 'classic.daily.' + version + ':A';
    const oldValue = JSON.stringify({ day, target: 12, selectedIds: ['apple'], entries, rounds: { old: 12 }, legacy: 2 });
    values.set(oldKey, oldValue);
    const log = login();
    assert.deepEqual(today(log), { ...unstarted, entries });
    log.complete(round('new', 2));
    log.reconcile({ user_id: 'A', day, rounds: { old: 3 }, total: 3 }, day);
    assert.deepEqual(today(login()), { total: 5, entries, hasCompletedRound: true });
    assert.doesNotMatch(values.get('classic.daily.v4:A')!, /target|selectedIds/);
    assert.equal(values.get(oldKey), oldValue);
  }
});

test('blocked storage or quota errors cannot interrupt completion', () => {
  const { login, storage } = memory();
  storage.setItem = () => { throw new Error('quota'); };
  for (const log of [createDailyDictation('A', () => { throw new Error('denied'); }), login()]) {
    log.record(apple, answer(apple));
    log.complete(round('one', 1));
    assert.equal(today(log).total, 1);
    assert.equal(today(log).entries.length, 1);
  }
});

test('broken caches have no effect on the next test', () => {
  const { login, values } = memory();
  for (const raw of ['{', 'null', JSON.stringify({ day, entries: [null] }),
    JSON.stringify({ day, rounds: { wrong: -1 }, legacy: -1, entries: [] })]) {
    values.set('classic.daily.v4:A', raw);
    const log = login();
    assert.equal(today(log).total, 0);
    log.complete(round('saved', 5));
    assert.equal(today(log).total, 5);
  }
});

test('results explain eligibility without promising an actual rank', () => {
  assert.match(dictationRankRule(true), /当天累计拼对 10 个词.*看过答案的词不算/);
  assert.match(dictationRankRule(false), /10 words correctly.*answer shown/);
  assert.match(dictationProgress(0, true), /有效听写 0 个词.*再拼对 10 个词/);
  assert.match(dictationProgress(5, true), /有效听写 5 个词.*再拼对 5 个词/);
  assert.match(dictationProgress(9, true), /再拼对 1 个词/);
  for (const count of [10, 12]) {
    const message = dictationProgress(count, true);
    assert.match(message, /已达到上榜词数/);
    assert.doesNotMatch(message, /再拼对|已上榜|目标/);
    assert.match(dictationProgress(count, false), /minimum reached/);
  }
});
