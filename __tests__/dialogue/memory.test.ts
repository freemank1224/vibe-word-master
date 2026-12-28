import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { DAY_MS } from '../../services/reviewScheduler.ts';
import { getBrief, rememberOutcome } from '../../features/dialogue/memory.ts';
import type { DialogueOutcome, DialogueQuestion } from '../../features/dialogue/types.ts';

const sample: DialogueQuestion = {
  id: 'same-provider-id', scene: 'transit', wordId: 'word-id', lemma: 'take', sense: '乘坐',
  role: 'participle', forms: ['take', 'took', 'taken'], answer: 'taken',
  question: 'How do I get to the station?', before: "I've never ", after: ' this bus.',
  reply: "I've never taken this bus.", groups: [2, 3], cue: 'never', hint: '提示', explanation: '解释', translation: '译文',
};
const event = (reply: string, changes: Partial<DialogueOutcome> = {}): DialogueOutcome => ({
  question: { ...sample, reply }, mode: 'cloze', firstIssue: '', hintLevel: 0, attempts: 1,
  revealed: false, durationMs: 500, ...changes,
});
const blank = { sample: 0, independent: 0, withHints: 0 };

function storage(t: TestContext) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const values = new Map<string, string>();
  const stub = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: stub });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });
  return { stub, values };
}

test('replays and expanded contractions across modes are practice, distinct replies with the same ID count', t => {
  const { values } = storage(t);
  rememberOutcome('a', event(sample.reply, { firstIssue: 'past_for_participle', attempts: 2 }));
  const replay = rememberOutcome('a', event('', {
    question: { ...sample, id: 'another-id', reply: '   I HAVE  never  taken this bus! ' }, mode: 'dictation',
  }));
  assert.equal(replay, 'repeat');
  assert.deepEqual(getBrief('a', sample, 'dictation').recent, blank);
  rememberOutcome('a', event('We have taken this train once.', { attempts: 2, hintLevel: 1 }));
  const brief = getBrief('a', sample, 'cloze');
  assert.equal(brief.questionCue, 'explicit time or auxiliary');
  assert.deepEqual(brief.recent, { sample: 2, independent: 0, withHints: 1, lastIssue: 'past_for_participle', occurrences: 1 });
  assert.deepEqual(brief.avoidScenes, ['transit']);
  assert.deepEqual(getBrief('a', { ...sample, role: 'past' }, 'cloze').recent, blank);
  assert.deepEqual(getBrief('a', { ...sample, sense: '取走' }, 'cloze').recent, blank);
  assert.deepEqual(getBrief('b', sample, 'cloze').recent, blank);
  rememberOutcome('b', event(sample.reply));
  rememberOutcome(' ', event('Ignore this.'));
  assert.equal(values.size, 2);
  for (const snapshot of values.values()) assert.doesNotMatch(snapshot, /乘坐|taken|word-id|transit|participle|same-provider-id/);
});

test('two omissions shorten dictation groups until two first-try successes on different UTC days', t => {
  storage(t);
  let now = Date.UTC(2026, 3, 11);
  t.mock.method(Date, 'now', () => now);
  const brief = () => getBrief('a', sample, 'dictation');
  const record = (reply: string, firstIssue = '') =>
    rememberOutcome('a', event(reply, { mode: 'dictation', firstIssue, attempts: firstIssue ? 2 : 1 }));
  record('They have taken the train.', 'missing_word');
  assert.equal(brief().maxWordsPerGroup, 3);
  record('He has taken a taxi.', 'missing_word');
  record('I have taken a trip.');
  record('You have taken my book.');
  assert.equal(brief().maxWordsPerGroup, 2);
  now += DAY_MS;
  record('She has taken the wrong bag.');
  assert.equal(brief().maxWordsPerGroup, 3);
  assert.deepEqual(brief().recent, { sample: 4, independent: 3, withHints: 0 });
  now += 30 * DAY_MS;
  assert.deepEqual(brief().recent, blank);
  record('She has taken the wrong bag.');
  assert.deepEqual(brief().recent, { sample: 1, independent: 1, withHints: 0 });
});

test('only full 20-item windows adjust sentence lengths, independently by mode', t => {
  storage(t);
  for (let i = 0; i < 19; i++) {
    rememberOutcome('a', event('Clean ' + i));
    rememberOutcome('a', event('Revealed ' + i, { mode: 'dictation', revealed: true }));
  }
  assert.equal(getBrief('a', sample, 'cloze').maxWordsPerSentence, 9);
  assert.equal(getBrief('a', sample, 'dictation').maxWordsPerSentence, 9);
  rememberOutcome('a', event('Last clean'));
  rememberOutcome('a', event('Last revealed', { mode: 'dictation', revealed: true }));
  assert.equal(getBrief('a', sample, 'cloze').maxWordsPerSentence, 11);
  assert.equal(getBrief('a', sample, 'dictation').maxWordsPerSentence, 7);
});

test('practising again on a recovery day does not resurrect a resolved error', t => {
  storage(t);
  let now = Date.UTC(2026, 3, 11);
  t.mock.method(Date, 'now', () => now);
  rememberOutcome('a', event('We have taken a bus.', { firstIssue: 'past_for_participle', attempts: 2 }));
  rememberOutcome('a', event('She has taken the bus.'));
  now += DAY_MS;
  rememberOutcome('a', event('I have taken the train.'));
  rememberOutcome('a', event('They have taken a taxi.'));
  assert.deepEqual(getBrief('a', sample, 'cloze').recent, { sample: 4, independent: 3, withHints: 0 });
});

test('a large history stays within all item and byte limits', t => {
  const { values } = storage(t);
  for (let i = 0; i < 360; i++) {
    rememberOutcome('a', event('', {
      question: { ...sample, sense: String(Math.floor(i / 6)), reply: 'Unique reply ' + i },
      mode: i < 180 ? 'cloze' : 'dictation',
    }));
    assert.ok(Buffer.byteLength([...values.values()][0]) <= 4096);
  }
  const { v, e } = JSON.parse([...values.values()][0]);
  assert.equal(v, 2);
  assert.equal(e.length, 85);
  assert.ok(e.every((row: number[]) => row.length === 4 && row.every(Number.isInteger)));
  assert.equal(e.filter(row => row[3] < 1000).length, 20);
  assert.equal(getBrief('a', sample, 'cloze').maxWordsPerSentence, 11);
  assert.deepEqual(getBrief('a', { ...sample, sense: '59' }, 'dictation').recent,
    { sample: 4, independent: 4, withHints: 0 });
});

test('malformed, stale, untrusted and unavailable storage cannot expose raw input or stop a test', t => {
  const { stub } = storage(t);
  for (const input of ['bad json', 'null', 'x'.repeat(5000), '{"v":1,"w":[null],"r":[null,["inject",[]]],"s":[0]}']) {
    stub.getItem = () => input;
    assert.deepEqual(getBrief('a', sample, 'cloze').recent, blank);
  }
  stub.getItem = () => { throw new Error('disabled'); };
  stub.setItem = () => { throw new Error('quota'); };
  rememberOutcome('a', event(sample.reply));
  assert.deepEqual(getBrief('a', sample, 'cloze').recent, blank);
});
