import assert from 'node:assert/strict';
import test from 'node:test';
import type { LeaderboardEntry } from '../../types.ts';
import { dailyScoreBreakdown, formatPoints } from '../../utils/dailyPoints.ts';
import { leaderboardScoreLabel } from '../../utils/leaderboardLocale.ts';

const classic: LeaderboardEntry = {
  user_id: 'learner', rank_position: 1, tests_completed: 10, accuracy_rate: 1,
  new_words_added: 0, avg_difficulty: 0, total_score: 325,
  test_count_score: 25, new_words_score: 0, accuracy_score: 300, difficulty_score: 0,
};

test('ten correct answers show 25 question points and 300 accuracy points', () => {
  const parts = dailyScoreBreakdown(classic, true, false);
  assert.deepEqual(parts, [
    { label: '题量', points: '25' }, { label: '手动添词', points: '0' },
    { label: '正确率', points: '300' }, { label: '难度', points: '0' },
  ]);
  assert.equal(parts.reduce((total, part) => total + Number(part.points), 0), classic.total_score);
});

test('the server already weighted dialogue questions and capped new words', () => {
  const mixed = { ...classic, total_score: 547.67, test_count_score: 31,
    new_words_added: 24, new_words_score: 200, avg_difficulty: 0.2, difficulty_score: 16.67 };
  assert.deepEqual(dailyScoreBreakdown(mixed, false, false), [
    { label: 'Questions', points: '31' }, { label: 'Added words', points: '200' },
    { label: 'Accuracy', points: '300' }, { label: 'Difficulty', points: '16.67' },
  ]);
});

test('an add-only day retains true zeros and old dates keep their reported components', () => {
  const added = { ...classic, tests_completed: 0, accuracy_rate: 0, test_count_score: 0,
    accuracy_score: 0, new_words_added: 1, new_words_score: 10, total_score: 10 };
  assert.deepEqual(dailyScoreBreakdown(added, true, false)?.map(part => part.points), ['0', '10', '0', '0']);
  assert.equal(dailyScoreBreakdown(classic, true, true)?.[1].label, '新词');
  assert.equal(dailyScoreBreakdown(classic, false, true)?.[1].label, 'New words');
});

test('a legacy or incomplete RPC response does not invent details from the total or counts', () => {
  const previous = { user_id: 'learner', rank_position: 1, tests_completed: 10, accuracy_rate: 1,
    new_words_added: 0, avg_difficulty: 0, total_score: 24 };
  assert.equal(dailyScoreBreakdown(previous, true, false), null);
  assert.equal(dailyScoreBreakdown({ ...classic, difficulty_score: undefined }, true, true), null);
  assert.equal(dailyScoreBreakdown({ ...classic, accuracy_score: NaN }, false, false), null);
});

test('rank totals and details keep at most two decimals', () => {
  assert.equal(formatPoints(325), '325');
  assert.equal(formatPoints(325.2), '325.2');
  assert.equal(formatPoints(325.125), '325.13');
  assert.equal(leaderboardScoreLabel('daily_total', 1225.27, true), '1,225.27 分');
});
