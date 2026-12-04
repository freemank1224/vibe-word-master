import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  getPlanetAllocation, placePlanetTerritories, planetCostToOpen, planetOwnerHome,
  type PlanetTransfer,
} from '../../features/monster-planet/planetAllocation.ts';
import { planetDots, planetDotNeighbors } from '../../features/monster-planet/planetDots.ts';

const size = planetDots.size;
function census(owners: ReadonlyMap<string, string>, id: string) {
  return [...owners.values()].filter(owner => owner === id).length;
}

test('global threshold starts at 12, ends at 34452, and only rounds cumulative cost once', () => {
  assert.equal(size, 1914);
  assert.equal(planetCostToOpen(0), 0);
  assert.equal(planetCostToOpen(1), 12);
  assert.equal(planetCostToOpen(2), 25);
  assert.equal(planetCostToOpen(size - 1), 34428);
  assert.equal(planetCostToOpen(size), 34452);
  for (const k of [1, 2, 17, 956, 957, size - 1, size]) {
    const price = planetCostToOpen(k);
    assert.equal(getPlanetAllocation({ a: price - 1 }).lit, k - 1);
    assert.equal(getPlanetAllocation({ a: price }).lit, k);
  }
  assert.equal(getPlanetAllocation({ a: 1_000_000 }).lit, size);
  assert.equal(getPlanetAllocation({}, [], 0).lit, 0);
  assert.equal(getPlanetAllocation({ a: 12 }, [], 1).lit, 1);
});

test('one apportioned integer budget before and after saturation, independent of input order', () => {
  const nearHalf = planetCostToOpen(957);
  const a = Math.round(nearHalf * 0.2);
  const pre = getPlanetAllocation({ a, b: nearHalf - a });
  assert.equal(pre.lit, 957);
  assert.equal(pre.quotas.get('a'), 191);
  const scores = { a: 6800, b: 27200 };
  const saturated = getPlanetAllocation({ b: scores.b * 2, a: scores.a * 2 });
  assert.equal(saturated.lit, size);
  assert.equal(saturated.quotas.get('a'), 383);
  assert.deepEqual(saturated.quotas, getPlanetAllocation({ a: 68000, b: 272000 }).quotas);
  const many = Object.fromEntries(Array.from({ length: size + 5 }, (_, i) => ['user-' + i.toString().padStart(4, '0'), 20]));
  const world = getPlanetAllocation(many);
  assert.equal(world.lit, size);
  assert.equal([...world.quotas.values()].filter(n => n === 1).length, size);
  assert.equal([...world.quotas.values()].filter(n => n === 0).length, 5);
  assert.deepEqual(world, getPlanetAllocation(Object.fromEntries(Object.entries(many).reverse())));
  assert.throws(() => getPlanetAllocation({ a: Number.MAX_SAFE_INTEGER, b: 1 }));
});

test('rounding is house-monotone and ties use the same ID ordering on every host', () => {
  const scores = { a: 1500, b: 1500, c: 900, d: 500, e: 500, f: 200 };
  let previous = new Map<string, number>();
  for (let capacity = 1; capacity <= 50; capacity++) {
    const { quotas, lit } = getPlanetAllocation(scores, [], capacity);
    assert.equal(lit, capacity);
    for (const [id, amount] of quotas) assert.ok(amount >= (previous.get(id) ?? 0));
    assert.equal([...quotas.values()].reduce((a,b) => a + b, 0), lit);
    previous = quotas;
  }
  assert.deepEqual([...getPlanetAllocation({ z: 6, a: 6 }).quotas], [['a', 1], ['z', 0]]);
  const big = Math.floor(Number.MAX_SAFE_INTEGER / 4);
  const { quotas } = getPlanetAllocation({ low: big - 1, high: big }, [], 13);
  assert.deepEqual([...quotas.values()], [7, 6]);
});

test('historical wins can only move funded dots, while every new settled win changes exactly one', () => {
  const ledger: PlanetTransfer[] = [{ from: 'a', to: 'b' }, { from: 'a', to: 'b' }, { from: 'b', to: 'c' }];
  const initial = { a: 600, b: 600, c: 600 };
  assert.deepEqual([...getPlanetAllocation(initial, ledger, 6).quotas.values()], [0, 3, 3]);
  const sparse = { a: 1, b: 600, c: 600 };
  const before = getPlanetAllocation(sparse, ledger, 6);
  assert.deepEqual([...before.quotas.values()], [0, 2, 4]);
  const after = getPlanetAllocation(sparse, [...ledger, { from: 'c', to: 'a' }], 6);
  assert.deepEqual([...after.quotas.values()], [1, 2, 3]);
  assert.equal(after.totalLearning, before.totalLearning);
  assert.equal(after.lit, before.lit);
  assert.deepEqual(getPlanetAllocation(initial, ledger, 6).quotas, new Map([['a', 0], ['b', 3], ['c', 3]]));
});

test('filling a neighboring vacancy changes exactly one dot and does not paint markers by entitlement', () => {
  const home = planetOwnerHome('mine');
  assert.ok(planetDots.has(planetOwnerHome('new player')));
  const original = new Map([[home, 'mine']]);
  const next = placePlanetTerritories(original, new Map([['mine', 2], ['new player', 0]]));
  const added = [...next.keys()].find(id => id !== home)!;
  assert.ok(planetDotNeighbors(home).includes(added));
  assert.equal(next.get(home), 'mine');
  assert.equal(next.size, 2);
  assert.equal(placePlanetTerritories(next, new Map([['mine', 2], ['new player', 0]])), next);
  const changed = placePlanetTerritories(original, new Map([['mine', 0], ['new player', 1]]));
  assert.deepEqual([...changed], [[home, 'new player']]);
});

test('one shared census after saturation: new player gains exactly the deficit in existing dots', () => {
  const old = new Map([...planetDots.keys()].map(id => [id, 'early']));
  const { quotas, lit } = getPlanetAllocation({ early: 100_000, late: 20_000 });
  assert.equal(lit, size);
  const protectedStake = [...old.keys()][0];
  const prefer = new Map([[protectedStake, 'early']]);
  const next = placePlanetTerritories(old, quotas, { prefer });
  assert.equal(next.get(protectedStake), 'early');
  assert.equal(next.size, size);
  const changed = [...old].filter(([id, owner]) => next.get(id) !== owner).length;
  assert.equal(changed, quotas.get('late'));
  assert.equal(census(next, 'early'), quotas.get('early'));
  assert.deepEqual(next, placePlanetTerritories(new Map([...old].reverse()), new Map([...quotas].reverse()), { prefer }));
  // A settled duel moves the staked map dot, then survives an ordinary quota reconciliation.
  const won = [...next].find(([,owner]) => owner === 'early')![0];
  const settled = new Map(next).set(won, 'late');
  const amended = getPlanetAllocation({ early: 100_000, late: 20_000 }, [{ from: 'early', to: 'late' }]);
  assert.equal(placePlanetTerritories(settled, amended.quotas), settled);
});
