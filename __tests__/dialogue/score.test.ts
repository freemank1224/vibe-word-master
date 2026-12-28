import assert from 'node:assert/strict';
import test from 'node:test';
import { completeDialogueRound, scoreDialogueQuestion, type DialogueAttempt } from '../../features/dialogue/score.ts';
import type { DialogueRoundScore } from '../../features/dialogue/types.ts';

const attempt: DialogueAttempt = {
  question: {
    id: 'q', scene: 'transit', wordId: 'private-id', lemma: 'take', sense: '乘坐', answer: 'taken',
    role: 'participle', forms: ['take', 'took', 'taken'], question: 'Do you know this route?',
    before: 'I have ', after: ' this bus.', reply: 'I have taken this bus.', groups: [3, 2],
    cue: 'have', hint: '提示', explanation: '解释', translation: '译文',
  },
  mode: 'cloze', attempts: 1, unhintedMisses: 0, firstIssue: '', hintLevel: 0, durationMs: 1000, revealed: false,
};
const result = (changes: Partial<DialogueAttempt> = {}, repeat = false) =>
  scoreDialogueQuestion({ ...attempt, ...changes }, repeat);

test('uses the classic 88/12 balance and applies mode weight before rounding', () => {
  assert.equal(result().points, 3.6);
  assert.equal(result({ mode: 'dictation' }).points, 4.8);
  assert.equal(result({ durationMs: 4000 }).points, 3.37); // partial speed bonus for five letters
  assert.equal(result({ durationMs: 9000 }).points, 3.17);
  assert.equal(result({ mode: 'dictation', durationMs: 9000 }).points, 4.8); // all five words
  assert.equal(result({ mode: 'dictation', durationMs: 60000 }).points, 4.22);
  assert.equal(result({ durationMs: 0 }).points, 3.17);
});

test('three unaided attempts can earn full credit, later corrections stay correct but cannot restore points', () => {
  assert.equal(result({ attempts: 3, unhintedMisses: 2 }).points, 3.6);
  for (const hintLevel of [0, 1, 2] as const) {
    const late = result({ attempts: 4, unhintedMisses: 3, hintLevel });
    assert.equal(late.correct, true);
    assert.equal(late.points, 0);
  }
});

test('both hints allow unlimited assisted attempts, reveals and repeats earn no bonus', () => {
  for (const hintLevel of [1, 2] as const) {
    assert.equal(result({ attempts: 8, unhintedMisses: 2, hintLevel }).points, 2.02);
    assert.equal(result({ hintLevel, mode: 'dictation' }).points, 2.69);
  }
  const revealed = result({ hintLevel: 2, revealed: true, attempts: 0 });
  assert.equal(revealed.correct, false);
  assert.equal(revealed.points, 0);
  assert.equal(result({ revealed: true, attempts: 2 }).points, 0);
  assert.equal(result({}, true).points, 0);
});

test('a mixed round sums displayed points once, excluding repeats and all private question content', async () => {
  const saved: DialogueRoundScore[] = [];
  const round = completeDialogueRound([
    result(), result({ hintLevel: 2 }), result({ revealed: true }), result({}, true),
  ], async score => { saved.push(score); });
  assert.ok(round);
  assert.ok(round.score.id);
  assert.ok(round.score.occurredAt > 0);
  assert.strictEqual(round.save(), round.save());
  await round.save();
  await round.save();
  assert.deepEqual(saved, [{
    id: round.score.id, occurredAt: round.score.occurredAt, testCount: 3, correctCount: 2, points: 5.62, mode: 'cloze',
  }]);
});

test('an empty or repeat-only round cannot save; a revealed new question still counts as a miss', async () => {
  const saved: DialogueRoundScore[] = [];
  const save = async (score: DialogueRoundScore) => { saved.push(score); };
  assert.equal(completeDialogueRound([], save), null);
  assert.equal(completeDialogueRound([result({}, true)], save), null);
  const missed = completeDialogueRound([result({ revealed: true })], save);
  assert.ok(missed);
  await missed.save();
  assert.equal(saved.length, 1);
  assert.equal(saved[0].points, 0);
  assert.equal(saved[0].testCount, 1);
  assert.equal(saved[0].correctCount, 0);
});

test('failed saves retry with the same immutable event and separate rounds use unique IDs', async () => {
  const attempts: DialogueRoundScore[] = [];
  const save = async (score: DialogueRoundScore) => {
    attempts.push(score);
    if (attempts.length === 1) throw new Error('offline');
  };
  const round = completeDialogueRound([result()], save);
  assert.ok(round);
  await assert.rejects(round.save(), /offline/);
  await Promise.all([round.save(), round.save()]);
  assert.equal(attempts.length, 2);
  assert.strictEqual(attempts[0], attempts[1]);
  assert.ok(Object.isFrozen(attempts[0]));
  assert.notEqual(completeDialogueRound([result()], save)?.score.id, round.score.id);
});
