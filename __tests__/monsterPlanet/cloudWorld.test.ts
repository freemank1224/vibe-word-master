import { test } from 'node:test';
import assert from 'node:assert/strict';
import { updateWorld, type WorldInput } from '../../supabase/functions/monster-planet/world.ts';
const read = { action: 'read' } as const;
function start(): WorldInput {
  return {
    day: '2026-12-03',
    revision: 1,
    state: { owners: [], duels: [], transfers: [], history: {} },
    tasks: [],
    players: ['a', 'b', 'c'].map((id, i) => ({ id, name: id, learningScore: 16000 + i })),
  };
}
test('all accounts see one full map, newcomers earn land, a raced click cannot challenge the new owner', () => {
  const input = start();
  const a = updateWorld(input, 'a', read, '0');
  assert.equal(a.snapshot.opened, 1914);
  input.state = a.next;
  const b = updateWorld(input, 'b', read, '0');
  assert.deepEqual(b.snapshot.owners, a.snapshot.owners);
  assert.equal(b.changed, false);
  const dot = b.snapshot.owners.find(([, who]) => who === 'b')![0];
  assert.throws(
    () => updateWorld(input, 'a', { action: 'challenge', dot, expectedOwner: 'c' }, '1'),
    /territory_changed/,
  );
  input.players.push({ id: 'new', name: 'new', learningScore: 25000 });
  const newcomer = updateWorld(input, 'new', read, '0');
  assert.equal(newcomer.snapshot.opened, 1914);
  assert.ok(newcomer.snapshot.owners.some(([, id]) => id === 'new'));
});
test('only the invited defender can accept, next-day tasks transfer exactly one agreed dot, replays stay settled', () => {
  const input = start();
  input.state = updateWorld(input, 'a', read, '0').next;
  const dot = input.state.owners.find(([, who]) => who === 'b')![0];
  const command = { action: 'challenge', dot, expectedOwner: 'b' } as const;
  const ask = updateWorld(input, 'a', command, '1');
  input.state = ask.next;
  const reply = { action: 'accept', duelId: 'a/1' } as const;
  assert.equal(updateWorld(input, 'a', command, '1').changed, false);
  assert.throws(() => updateWorld(input, 'a', reply, '0'), /invitation_unavailable/);
  input.state = updateWorld(input, 'b', reply, '0').next;
  assert.equal(updateWorld(input, 'b', reply, '0').changed, false);
  input.day = '2026-12-04';
  input.tasks = [{ player: 'a', day: input.day, score: 72 }, { player: 'b', day: input.day, score: 66 }];
  const tasks = updateWorld(input, 'a', read, '0');
  input.state = tasks.next;
  assert.equal(tasks.snapshot.duel?.status, 'accepted');
  assert.equal(tasks.snapshot.duel?.attackerScore, 72);
  input.day = '2026-12-05';
  const settled = updateWorld(input, 'b', read, '0');
  input.state = settled.next;
  assert.equal(settled.snapshot.duel?.winner, 'a');
  assert.equal(new Map(input.state.owners).get(dot), 'a');
  const before = new Map(ask.next.owners);
  assert.deepEqual(input.state.owners.filter(([id, owner]) => before.get(id) !== owner), [[dot, 'a']]);
  assert.equal(updateWorld(input, 'b', read, '0').changed, false);
  const secondDot = input.state.owners.find(([, who]) => who === 'c')![0];
  input.state =
    updateWorld(input, 'a', { action: 'challenge', dot: secondDot, expectedOwner: 'c' }, '2').next;
  input.state = updateWorld(input, 'c', { action: 'decline', duelId: 'a/2' }, '0').next;
  assert.equal(updateWorld(input, 'a', command, '1').changed, false);
  assert.equal(input.state.transfers.length, 1);
});
test('invitation expires by Shanghai civil day, a draw preserves both points and a lost escrow voids the duel', () => {
  const input = start();
  input.state = updateWorld(input, 'a', read, '0').next;
  const dot = input.state.owners.find(([, who]) => who === 'b')![0];
  input.state = updateWorld(input, 'a', { action: 'challenge', dot, expectedOwner: 'b' }, 'r').next;
  assert.equal(
    updateWorld({ ...input, day: '2026-12-04' }, 'a', read, '0').snapshot.duel?.status,
    'expired',
  );
  input.state = updateWorld(input, 'b', { action: 'accept', duelId: 'a/r' }, '0').next;
  const tied = updateWorld({ ...input, day: '2026-12-05' }, 'b', read, '0');
  assert.equal(tied.snapshot.duel?.status, 'settled');
  assert.equal(tied.snapshot.duel?.winner, null);
  assert.deepEqual(input.state.owners, tied.next.owners);
  input.players[0].learningScore = 0;
  assert.equal(updateWorld(input, 'b', read, '0').snapshot.duel?.status, 'void');
});
