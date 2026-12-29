import assert from 'node:assert/strict';
import test from 'node:test';
import type { DayStats } from '../../types.ts';
import { calculateAchievements } from '../achievementService.ts';
import { getShanghaiDateString } from '../../utils/timezone.ts';

const now = Date.parse('2027-01-01T00:01:00+08:00');
const day = (ago: number): DayStats => ({
  date: getShanghaiDateString(now - ago * 86_400_000), total: 10, correct: 0,
});
const copies = { ...day(0), revealed_count: 10 };

for (const [id, target] of [['p_consistency', 7], ['p_dedication', 30]] as const) {
  test(`${target}-day streak keeps legacy dates and requires at least one non-revealed word today`, t => {
    t.mock.timers.enable({ apis: ['Date'], now });
    const history = Array.from({ length: target - 1 }, (_, index) => day(index + 1));
    const status = (today: DayStats) => calculateAchievements([], [], [...history, today]).find(a => a.id === id)!;

    const practice = status(copies);
    assert.equal(practice.currentProgress, target - 1);
    assert.equal(practice.unlocked, false);

    const mixed = status({ ...day(0), correct: 1, revealed_count: 9 });
    assert.equal(mixed.currentProgress, target);
    assert.equal(mixed.unlocked, true);
    assert.equal(status(day(0)).unlocked, true);
  });
}

test('a copy-only day breaks a streak across days while existing unlocks remain permanent', t => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const history = Array.from({ length: 6 }, (_, index) => day(index + 2));
  const stats = [...history, { ...day(1), revealed_count: 10 }, { ...day(0), correct: 5, revealed_count: 5 }];
  const result = calculateAchievements([], [], stats, new Set(['p_consistency']));
  const status = result.find(a => a.id === 'p_consistency')!;
  assert.equal(status.currentProgress, 1);
  assert.equal(status.unlocked, true);
});
