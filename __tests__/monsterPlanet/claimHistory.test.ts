import assert from 'node:assert/strict';
import {test} from 'node:test';
import {restoreSeenLand, unseenLand} from '../../features/monster-planet/planetClaimHistory.ts';
import {mineHomeDot, rivalHomeDot} from '../../features/monster-planet/planetDots.ts';

test('first visit celebrates the newly acquired coordinates, and an expired ring does not replay', () => {
  const mine = new Map([[mineHomeDot, 0], [rivalHomeDot, 1000]]);
  const baseline = restoreSeenLand(null, mine);
  assert.deepEqual(unseenLand(baseline, mine)?.dots, [rivalHomeDot]);
  const restored = restoreSeenLand(JSON.stringify([...mine]), mine);
  assert.equal(unseenLand(restored, new Map([[mineHomeDot, 0], [rivalHomeDot, 0]])), undefined);
});

test('reacquiring a familiar coordinate celebrates once and pre-upgrade saves keep their baseline', () => {
  const initial = new Map([[mineHomeDot, 150]]);
  const retaken = new Map([[mineHomeDot, 175]]);
  assert.deepEqual(unseenLand(initial, retaken)?.dots, [mineHomeDot]);
  assert.equal(unseenLand(retaken, retaken), undefined);
  assert.equal(unseenLand(restoreSeenLand(JSON.stringify([mineHomeDot]), retaken), retaken), undefined);
});
