import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  answer,
  canAttack,
  applyPlanetGrowth,
  invite,
  move,
  newGame,
  nextPlot,
  selectPlot,
} from '../../features/monster-planet/planetGame.ts';
import {
  areasByPlanetOwner,
  formatPlanetArea,
  getPlanetOwner,
  initialPlanetOwners,
  initialPlanetScores,
  planetLandShare,
  planetPlotArea,
  rankPlanetOwners,
} from '../../features/monster-planet/planetOwners.ts';
import { getPlanetAllocation } from '../../features/monster-planet/planetAllocation.ts';
import { creditSavedWords } from '../../features/monster-planet/planetEffort.ts';
import { hasLand } from '../../features/monster-planet/planetWorld.ts';
import {
  defaultNeutralDot,
  nearestPlanetDot,
  planetDotNeighbors,
  planetDots,
} from '../../features/monster-planet/planetDots.ts';

const ids = [...planetDots.keys()];
const totalLand = planetDots.size;

test('every fixed dot counts once and neutral dots remain in the global denominator', () => {
  const [a, b, c] = ids;
  const owners = new Map([
    [a, 'coaster'],
    [b, 'coaster'],
    [c, 'inlander'],
    ['ocean', 'ghost'],
  ]);
  assert.deepEqual(
    rankPlanetOwners(owners).map(({ id, area }) => [id, area]),
    [
      ['coaster', 2],
      ['inlander', 1],
    ],
  );
  assert.equal(planetLandShare(1), 1 / totalLand);
  assert.equal(planetLandShare(totalLand), 1);
  assert.equal(planetPlotArea('ocean'), 0);
  assert.ok(ids.every((id) => planetPlotArea(id) === 1));
});

test('all founder territory, home markers and subsequent study share one global land budget', () => {
  const leaders = rankPlanetOwners(initialPlanetOwners);
  assert.deepEqual(leaders.map(({ id }) => id), ['mine', 'rival', 'third']);
  const initial = getPlanetAllocation(initialPlanetScores);
  assert.equal(initialPlanetOwners.size, initial.lit);
  for (const leader of leaders) {
    const home = planetDots.get(leader.home!);
    assert.ok(home && hasLand(home.lon, home.lat));
    assert.equal(leader.area, initial.quotas.get(leader.id));
  }
  const game = newGame();
  const words = Array.from({ length: 6 }, (_, i) => ({ text: 'study' + i }));
  const effort = creditSavedWords(game.effort, words, []);
  const expected = getPlanetAllocation({ ...initialPlanetScores, mine: initialPlanetScores.mine + effort.total });
  const updated = applyPlanetGrowth({ ...game, effort });
  assert.equal(updated.owners.size, expected.lit);
  assert.deepEqual(areasByPlanetOwner(updated.owners), expected.quotas);
  assert.deepEqual(rankPlanetOwners(initialPlanetOwners), leaders);
});

test('neighbors are reciprocal and nearest eligible dots use fixed spherical distances', () => {
  for (const id of ids) {
    for (const n of planetDotNeighbors(id)) assert.ok(planetDotNeighbors(n).includes(id));
  }
  const first = planetDotNeighbors(defaultNeutralDot)[0];
  assert.equal(
    nearestPlanetDot(
      defaultNeutralDot,
      (id) => id !== defaultNeutralDot && planetDotNeighbors(defaultNeutralDot).includes(id),
    ),
    first,
  );
  assert.equal(
    nearestPlanetDot(defaultNeutralDot, () => false),
    undefined,
  );
});

test('actual wins and losses transfer the same area between players, while a tie keeps both shares', () => {
  for (const scenario of ['normal', 'tough', 'match'] as const) {
    let g = newGame();
    g = invite(selectPlot(g, nextPlot(g, canAttack)));
    assert.ok(g.target && g.stake);
    assert.equal(g.stage, 'invite');
    g = move(g, 'accept');
    g = move({ ...g, scenario }, 'tomorrow');
    g = move(g, 'start');
    for (const response of ['coast', 'island', 'lighthouse']) g = answer(g, response);
    assert.equal(g.stage, 'score');
    const before = areasByPlanetOwner(g.owners);
    const oldOwners = g.owners;
    const delta = scenario === 'normal' ? 1 : scenario === 'tough' ? -1 : 0;
    g = move(g, 'settle');
    const after = areasByPlanetOwner(g.owners);
    assert.equal(after.get('mine'), before.get('mine')! + delta);
    assert.equal(after.get(g.opponent), before.get(g.opponent)! - delta);
    for (const id of before.keys()) {
      if (id !== 'mine' && id !== g.opponent) assert.equal(after.get(id), before.get(id));
    }
    assert.equal(oldOwners.size, g.owners.size);
    const changed = [...oldOwners.keys()].filter(dot => oldOwners.get(dot) !== g.owners.get(dot));
    assert.deepEqual(changed, delta > 0 ? [g.target] : delta < 0 ? [g.stake] : []);
  }
});

test('ranks by full precision with stable ties and returns only three occupied players', () => {
  const players = ['z', 'y', 'x', 'a'];
  const owners = new Map(ids.slice(0, 4).map((id, i) => [id, players[i]]));
  const result = rankPlanetOwners(owners);
  assert.deepEqual(
    result.map((p) => p.id),
    ['a', 'x', 'y'],
  );
  assert.deepEqual(rankPlanetOwners(new Map([...owners].reverse())), result);
  owners.set(ids[4], 'z');
  assert.equal(rankPlanetOwners(owners)[0].id, 'z');
  assert.equal(getPlanetOwner('z').color, rankPlanetOwners(owners)[0].color);
});

test('uses a consistent precision while keeping tiny coastal claims and near-complete occupation visible', () => {
  assert.equal(formatPlanetArea(0), '0.00%');
  assert.equal(formatPlanetArea(totalLand), '100.00%');
  assert.equal(formatPlanetArea(totalLand / 2), '50.00%');
  assert.equal(formatPlanetArea(1), (100 / totalLand).toFixed(2) + '%');
  assert.equal(formatPlanetArea(totalLand - 1), (100 - 100 / totalLand).toFixed(2) + '%');
  const mine = areasByPlanetOwner(initialPlanetOwners).get('mine')!;
  assert.equal(formatPlanetArea(mine), ((mine / totalLand) * 100).toFixed(2) + '%');
});
