import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assessClassicInput, buildClassicSummary, classicLearningResult } from '../../services/classicTest.ts';
import { checkClassicCopy, classicAnswerFlags } from '../../utils/classicResults.ts';
import { persistLearningAttempt, readLearningJournal } from '../../services/learningRecordStore.ts';
import type { LearningResult, LearningStorage } from '../../services/learningRecordStore.ts';
import type { WordEntry } from '../../types.ts';

const now = Date.UTC(2026, 11, 28, 12);
const word = (text: string): WordEntry => ({
  id: text, text, timestamp: now - 86_400_000, sessionId: 's', correct: false, tested: false,
  error_count: 0, best_time_ms: null, last_tested: null, phonetic: null, audio_url: null,
  definition_cn: null, definition_en: null,
});

function save(result: LearningResult, initialWord = word(result.wordId)) {
  const data = new Map<string, string>();
  const storage: LearningStorage = {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value); },
  };
  const id = `round:0:${result.wordId}`;
  const updated = persistLearningAttempt('u', initialWord, result, id, now, storage);
  const retry = persistLearningAttempt('u', updated, result, id, now, storage);
  assert.deepEqual(retry, updated);
  const { events } = readLearningJournal('u', storage);
  assert.deepEqual(Object.keys(events), [id]);
  assert.equal(updated.last_tested, now);
  return { updated, event: events[id].event };
}

test('only a new, valid, wrong submission can require copying on the last attempt', () => {
  const state = { previous: 'frend', misses: 2, hasContext: false, freeTry: false };
  const check = (input: string) => assessClassicInput(word('friend'), input, state);
  assert.equal(check('　'), 'empty');
  assert.equal(check('fri朋友'), 'ime');
  assert.equal(check(' ＦＲＥＮＤ '), 'unchanged');
  assert.equal(check(' ＦＲＩＥＮＤ '), 'correct');
  assert.equal(check('frind'), 'copy');
  assert.equal(assessClassicInput(word('friend'), 'frind', { ...state, misses: 1 }), 'retry');
});

test('three misses lead to one formal failure even after spelling clues', () => {
  const target = word('puff');
  const answers = ['pof', 'puf', 'pufff'];
  const outcomes = answers.map((answer, misses) => assessClassicInput(target, answer, {
    previous: answers[misses - 1], hasContext: true, freeTry: false, misses,
  }));
  assert.deepEqual(outcomes, ['retry', 'retry', 'copy']);
  const original = classicLearningResult('puff', false, true, 3, 2, 4500);
  const { updated } = save({ ...original, submitted: true });
  assert.equal(updated.review_state?.lastOutcome, 'incorrect');
  assert.equal(updated.review_state?.lapses, 1);
  assert.equal(updated.score, 0);
  assert.equal(updated.best_time_ms, null);
});

test('a homophone is free once if the question had no disambiguating meaning', () => {
  const state = { misses: 0, hasContext: false, freeTry: false };
  assert.equal(assessClassicInput(word('sun'), 'son', state), 'ambiguous');
  assert.equal(assessClassicInput(word('sun'), 'son', { ...state, hasContext: true }), 'retry');
  assert.equal(assessClassicInput(word('sun'), 'son', { ...state, freeTry: true }), 'retry');
  assert.equal(assessClassicInput({ ...word('sun'), language: 'fr' }, 'son', state), 'retry');
  assert.equal(assessClassicInput(word('sun'), 'son', { ...state, misses: 2 }), 'ambiguous');
  assert.equal(assessClassicInput(word('sun'), 'son', { ...state, misses: 2, freeTry: true }), 'copy');
});

test('suspending the laptop cannot make a saved attempt permanently invalid', () => {
  const result = classicLearningResult('cat', true, false, 0, 0, 3_600_001);
  assert.equal(save(result).event.duration_ms, null);
});

test('first-try spelling earns full points and independent recall, even with a definition', () => {
  const result = classicLearningResult('cat', true, false, 0, 0, 2300);
  assert.deepEqual(result, {
    wordId: 'cat', status: 'correct', hintUsed: false, hadMistake: false,
    durationMs: 2300, score: 3, errorDelta: 0,
  });
  for (const usedDefinition of [false, true]) {
    const { updated, event } = save({ ...result, usedDefinition });
    assert.equal(event.used_definition, usedDefinition);
    assert.equal(updated.review_state?.lastOutcome, 'independent');
    assert.equal(updated.review_state?.repetitions, 1);
    assert.equal(updated.consecutive_correct, 1);
    assert.equal(updated.best_time_ms, 2300);
  }
});

test('self-correction keeps full points without awarding independent recall or a best time', () => {
  for (const mistakes of [1, 2]) {
    const result = classicLearningResult('cat', true, false, mistakes, 0, 4200);
    assert.equal(result.hadMistake, true);
    const { updated } = save(result);
    assert.equal(updated.correct, true);
    assert.equal(updated.score, 3);
    assert.equal(updated.error_count, 0);
    assert.equal(updated.review_state?.lastOutcome, 'assisted');
    assert.equal(updated.review_state?.dueAt, now + 10 * 60_000);
    assert.equal(updated.consecutive_correct, 0);
    assert.equal(updated.best_time_ms, null);
  }
});

test('hinted answers earn 1.5 points and only post-hint misses set the fractional error tier', () => {
  for (const [hintMistakes, penalty] of [[0, 0.3], [1, 0.5], [2, 0.8], [3, 1], [8, 1]]) {
    for (const beforeHint of [0, 2]) {
      const result = classicLearningResult('cat', true, true, beforeHint, hintMistakes, 5000);
      assert.equal(result.hintUsed, true);
      assert.equal(result.errorDelta, penalty);
      const { updated } = save(result);
      assert.equal(updated.correct, true);
      assert.equal(updated.score, 1.5);
      assert.equal(updated.error_count, penalty);
      assert.equal(updated.review_state?.lastOutcome, 'assisted');
      assert.equal(updated.review_state?.repetitions, 0);
      assert.equal(updated.consecutive_correct, 0);
    }
  }
});

test('revealing the answer or exhausting three tries records one failure, including on save retry', () => {
  for (const [hintUsed, mistakes, hintMistakes, submitted] of [
    [false, 0, 0, false], [true, 0, 0, false], [true, 1, 1, true], [false, 3, 0, true],
  ] as const) {
    const result = classicLearningResult('cat', false, hintUsed, mistakes, hintMistakes, 3200);
    assert.equal(result.hadMistake, true);
    assert.equal(result.errorDelta, 1);
    const { updated, event } = save({ ...result, submitted });
    assert.equal(event.submitted, submitted);
    assert.equal(updated.correct, false);
    assert.equal(updated.score, 0);
    assert.equal(updated.error_count, 1);
    assert.equal(updated.review_state?.lastOutcome, 'incorrect');
    assert.equal(updated.review_state?.lapses, 1);
    assert.equal(updated.review_state?.dueAt, now + 5 * 60_000);
    assert.equal(updated.best_time_ms, null);
  }
});

test('revealing then copying increments an existing mistake count exactly once, even after a retry', () => {
  const target = { ...word('friend'), error_count: 2.5 };
  const result = classicLearningResult(target.id, false, true, 2, 2, 1000);
  const { updated } = save({ ...result, submitted: true }, target);
  assert.equal(checkClassicCopy(target, 'frend'), 'retry');
  assert.equal(checkClassicCopy(target, 'friend'), 'correct');
  assert.equal(updated.error_count, 3.5);
  assert.equal(updated.review_state?.lapses, 1);
});

test('a fully correct round keeps the original unrounded efficiency for the 12% bonus', () => {
  const queue = ['cat', 'friend', 'butterfly'].map(word);
  const results = [
    { id: 'cat', correct: true, score: 3, timeSpentMs: 2000, averageCharsPerMinute: 90 },
    { id: 'friend', correct: true, score: 1.5, timeSpentMs: 3000, averageCharsPerMinute: 120 },
    { id: 'butterfly', correct: true, score: 3, timeSpentMs: 5105, averageCharsPerMinute: 106 },
  ];
  const attempts = results.map(result => ({ ...result, needsReview: !result.correct }));
  const summary = buildClassicSummary('round', now, queue, attempts);
  attempts[2].correct = false;
  attempts[2].score = 0;
  // 18 characters, 3 words: 9.4s ideal, 16.65s slow. Rounding efficiency first would yield 7.58.
  assert.deepEqual(summary, {
    roundId: 'round', occurredAt: now, results, totalTimeMs: 10105,
    eligibleWordIds: ['cat', 'friend', 'butterfly'], eligibleErrorCounts: [0, 0, 0],
    rawPoints: 7.5, timeEfficiencyRatio: 0.9028, timeBonusPoints: 0.97, totalScore: 7.57,
    averageWordTimeMs: 3368, fastestWordTimeMs: 2000, slowestWordTimeMs: 5105,
  });
});

test('speed limits apply only to correct original answers', () => {
  const queue = [word('butterfly')];
  for (const [timeSpentMs, score, ratio, bonus, total] of [
    [0, 0, 0, 0, 0], [1000, 0, 0, 0, 0], [3800, 3, 1, 0.36, 3],
    [7425, 3, 0, 0, 2.64], [60000, 1.5, 0, 0, 1.32],
  ]) {
    const summary = buildClassicSummary('round', now, queue, [{
      id: 'butterfly', correct: score > 0, score, timeSpentMs, averageCharsPerMinute: 0,
    }]);
    assert.equal(summary.timeEfficiencyRatio, ratio);
    assert.equal(summary.timeBonusPoints, bonus);
    assert.equal(summary.totalScore, total);
    assert.equal(summary.averageWordTimeMs, timeSpentMs);
    assert.equal(summary.fastestWordTimeMs, timeSpentMs || null);
    assert.equal(summary.slowestWordTimeMs, timeSpentMs || null);
  }
});

test('all revealed words stay in the results but earn no speed, points or reward eligibility', () => {
  for (const count of [1, 9, 10, 20, 60, 100]) {
    const queue = Array.from({ length: count }, (_, i) => ({ ...word('apple'), id: String(i), error_count: 3 }));
    const answers = queue.map(({ id }, i) => ({
      id, ...classicAnswerFlags(i % 3 === 2 ? 'copy' : 'shown', i % 3 ? 'aple' : undefined),
      score: 0, timeSpentMs: 50, averageCharsPerMinute: 6000,
    }));
    const summary = buildClassicSummary('round', now, queue, answers);
    assert.equal(summary.results.length, count);
    assert.ok(summary.results.every(result => !result.correct && result.score === 0));
    assert.equal(summary.totalTimeMs, count * 50);
    assert.deepEqual([summary.rawPoints, summary.timeEfficiencyRatio, summary.timeBonusPoints, summary.totalScore], [0, 0, 0, 0]);
    assert.deepEqual(summary.eligibleWordIds, []);
    assert.deepEqual(summary.eligibleErrorCounts, []);
  }
});

test('a revealed word cannot change the speed or difficulty of correct, corrected and hinted answers', () => {
  const queue = ['cat', 'apple', 'friend'].map((text, i) => ({ ...word(text), error_count: [1.5, 0, 2.3][i] }));
  const answers = queue.map(({ id }, i) => ({
    id, ...classicAnswerFlags('correct', i ? 'typo' : undefined), score: i === 2 ? 1.5 : 3,
    timeSpentMs: [3000, 2100, 4800][i], averageCharsPerMinute: 75,
  }));
  const baseline = buildClassicSummary('baseline', now, queue, answers);
  const shown = { ...word('photosynthesis'), error_count: 50 };
  for (const timeSpentMs of [1, 60_000]) {
    // A later successful copy must not earn credit even if its fields are accidentally reused.
    const copy = { ...answers[0], id: shown.id, wasRevealed: true, timeSpentMs };
    const summary = buildClassicSummary('round', now, [queue[0], shown, ...queue.slice(1)],
      [answers[0], copy, ...answers.slice(1)]);
    assert.deepEqual(summary.eligibleWordIds, ['cat', 'apple', 'friend']);
    assert.deepEqual(summary.eligibleErrorCounts, [1.5, 0, 2.3]);
    assert.equal(summary.results[1].correct, false);
    assert.equal(summary.results[1].score, 0);
    assert.equal(summary.totalTimeMs, baseline.totalTimeMs + timeSpentMs);
    assert.equal(summary.rawPoints, 7.5);
    assert.equal(summary.timeEfficiencyRatio, baseline.timeEfficiencyRatio);
    assert.equal(summary.timeBonusPoints, baseline.timeBonusPoints);
    assert.equal(summary.totalScore, baseline.totalScore);
  }
  queue[0].error_count++;
  assert.deepEqual(baseline.eligibleErrorCounts, [1.5, 0, 2.3]);
});

test('difficulty snapshots use bounded finite values in question order', () => {
  const queue = [NaN, Infinity, -1, 1_000_001, 0.8].map((error_count, i) => ({ ...word(String(i)), error_count }));
  const answers = queue.map(({ id }) => ({ id, correct: true, score: 3, timeSpentMs: 2000, averageCharsPerMinute: 90 }));
  const summary = buildClassicSummary('round', now, queue, answers);
  assert.deepEqual(summary.eligibleErrorCounts, [0, 0, 0, 1_000_000, 0.8]);
});
