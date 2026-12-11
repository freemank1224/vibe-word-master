import assert from 'node:assert/strict';
import { test } from 'node:test';
import { updateWorld, type WorldInput } from '../../supabase/functions/monster-planet/world.ts';

const read = { action: 'read' } as const;
function populated(): WorldInput {
  return {
    day: '2026-12-10',
    revision: 1,
    state: { owners: [], transfers: [], duels: [], history: {} },
    tasks: [],
    players: [{ id: 'a', name: 'Alice', learningScore: 60 }, { id: 'b', name: 'Bo', learningScore: 60 }],
  };
}

test('ordinary unlocks are recorded once, including the first territory and an upgrade from existing holdings', () => {
  const input = populated();
  const first = updateWorld(input, 'a', read, '');
  assert.equal(first.territoryChanges.length, first.snapshot.opened);
  assert.deepEqual(first.territoryChanges.map(e => [e.dot, e.ownerId]), first.snapshot.owners);
  input.state = first.next;
  assert.deepEqual(updateWorld(input, 'b', read, '').territoryChanges, []);
  input.players[0].learningScore += 24;
  const growth = updateWorld(input, 'b', read, '');
  const previous = new Map(input.state.owners);
  const awards = growth.snapshot.owners.filter(([dot, owner]) => previous.get(dot) !== owner);
  assert.ok(awards.length > 0);
  assert.deepEqual(growth.territoryChanges, awards.map(([dot, ownerId]) => ({
    dot, ownerId, ownerName: input.players.find(player => player.id === ownerId)!.name, cause: 'growth',
  })));
});

for (const winner of ['attacker', 'defender', 'draw'] as const) {
  test(winner + ' settlement reports start and end holdings only when a wager changes hands', () => {
    const input = populated();
    input.state = updateWorld(input, 'a', read, '').next;
    const stake = input.state.owners.find(([, owner]) => owner === 'a')![0];
    const target = input.state.owners.find(([, owner]) => owner === 'b')![0];
    input.state.duels = [{
      id: 'a/x', attacker: 'a', defender: 'b', stake, target,
      day: '2026-12-08', taskDay: '2026-12-09', status: 'accepted', winner: null,
      attackerScore: 0, defenderScore: 0,
    }];
    input.tasks = [
      { player: 'a', day: '2026-12-09', score: winner === 'attacker' ? 20 : 10 },
      { player: 'b', day: '2026-12-09', score: winner === 'defender' ? 20 : 10 },
    ];
    const settled = updateWorld(input, 'b', read, '');
    if (winner === 'draw') {
      assert.deepEqual(settled.territoryChanges, []);
      return;
    }
    const loser = winner === 'attacker' ? 'b' : 'a';
    const beforeCount = input.state.owners.filter(([, id]) => id === loser).length;
    const afterCount = settled.snapshot.owners.filter(([, id]) => id === loser).length;
    assert.equal(beforeCount - 1, afterCount);
    assert.deepEqual(settled.territoryChanges, [{
      dot: winner === 'attacker' ? target : stake, cause: 'duel', ownerId: winner === 'attacker' ? 'a' : 'b',
      ownerName: winner === 'attacker' ? 'Alice' : 'Bo', previousOwnerId: loser, beforeCount, afterCount,
    }]);
    assert.deepEqual(updateWorld({ ...input, state: settled.next }, 'a', read, '').territoryChanges, []);
  });
}
