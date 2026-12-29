import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkClassicCopy, checkClassicPractice, summarizeClassic, type ClassicResultItem } from '../../utils/classicResults.ts';

function item(name: string, overrides: Partial<ClassicResultItem> = {}): ClassicResultItem {
  return {
    word: {
      id: name, text: name, timestamp: 1, sessionId: 'session', correct: false, tested: false,
      error_count: 0, best_time_ms: null, last_tested: null, phonetic: null, audio_url: null,
      definition_cn: null, definition_en: null, language: 'en',
    },
    correct: true, score: 3, timeSpentMs: 5000, averageCharsPerMinute: 60, hasUsedHint: false,
    usedDefinition: false, hadMistake: false, wasRevealed: false, submitted: true, wasDue: true,
    ...overrides,
  };
}

test('each formal answer gets exactly one category, with help taking precedence over corrections', () => {
  const stats = summarizeClassic([
    item('book'), item('apple', { hadMistake: true, progressMessage: 'You added a p.' }),
    item('sun', { progressMessage: 'You got it without help today.' }),
    item('school', { hasUsedHint: true, hadMistake: true, score: 1.5 }),
    item('friend', { correct: false, wasRevealed: true, hasUsedHint: true, hadMistake: true, wasDue: false }),
  ]);
  assert.deepEqual(stats.counts, { first: 2, corrected: 1, guided: 1, shown: 1 });
  assert.deepEqual([stats.correct, stats.attempted, stats.reviewed, stats.due], [4, 5, 4, 4]);
  assert.equal(stats.progress, 'You got it without help today.');
  assert.deepEqual(stats.practice.map(w => w.text), ['friend']);
});

test('a full set of due reviews counts even with no extra practice', () => {
  const stats = summarizeClassic(['one', 'two', 'three', 'four', 'five'].map(text => item(text)));
  assert.deepEqual([stats.correct, stats.attempted, stats.reviewed, stats.due], [5, 5, 5, 5]);
  assert.equal(stats.practice.length, 0);
});

test('reveals without a submission do not earn an attempt, and a retry leaves the formal result unchanged', () => {
  const original = item('friend', { correct: false, score: 0, submitted: false, wasRevealed: true });
  const stats = summarizeClassic([original]);
  assert.deepEqual([stats.correct, stats.attempted, stats.reviewed, stats.due], [0, 0, 0, 1]);
  assert.equal(checkClassicPractice(stats.practice[0], 'friend'), 'correct');
  assert.deepEqual(summarizeClassic([original]), stats);
  assert.equal(original.correct, false);
});

test('with no reveals, take at most two distinct helped words in their original order, including Chinese lookups', () => {
  const stats = summarizeClassic([
    item('book', { hadMistake: true }), item('school', { usedDefinition: true }),
    item(' ＳＣＨＯＯＬ ', { hasUsedHint: true }), item('bird', { hasUsedHint: true }), item('fish', { usedDefinition: true }),
  ]);
  assert.deepEqual(stats.practice.map(w => w.text), ['school', 'bird']);
  assert.equal(stats.counts.guided, 4);
});

test('practice ignores empty, mixed-script and repeated wrong responses, then ends on a second distinct attempt', () => {
  const { word } = item('friend');
  assert.equal(checkClassicPractice(word, '　 '), 'empty');
  assert.equal(checkClassicPractice(word, 'fr朋友'), 'ime');
  assert.equal(checkClassicPractice(word, 'frend'), 'retry');
  assert.equal(checkClassicPractice(word, ' ＦＲＥＮＤ ', 'frend'), 'unchanged');
  assert.equal(checkClassicPractice(word, 'friand', 'frend'), 'shown');
  assert.equal(checkClassicPractice(word, 'ＦＲＩＥＮＤ', 'frend'), 'correct');
});

test('each required copy must match the entire model regardless of the optional practice limit', () => {
  const failed = ['puff', 'flip', 'fluffy', 'ice cream'].map(text => item(text, {
    correct: false, score: 0, wasRevealed: true, requiresCopy: true, hadMistake: true,
  }));
  const before = summarizeClassic(failed);
  assert.equal(before.practice.length, 2);
  for (const { word } of failed) {
    assert.equal(checkClassicCopy(word, '  '), 'empty');
    assert.equal(checkClassicCopy(word, '拼'), 'ime');
    for (const miss of [word.text.slice(1), word.text + 'z', word.text.slice(0, -1), 'wrong']) {
      assert.equal(checkClassicCopy(word, miss), 'retry');
    }
    assert.equal(checkClassicCopy(word, word.text), 'correct');
  }
  assert.equal(checkClassicCopy(failed[3].word, ' ＩＣＥ  Cream '), 'correct');
  assert.deepEqual(summarizeClassic(failed), before);
  assert.equal(before.correct, 0);
  assert.equal(before.counts.shown, 4);
});
