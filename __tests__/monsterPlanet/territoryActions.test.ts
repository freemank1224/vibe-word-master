import assert from 'node:assert/strict';
import { test } from 'node:test';
import { answer, applyPlanetGrowth, canAttack, invite, move, newGame, resetGame, selectPlot } from '../../features/monster-planet/planetGame.ts';
import { mineHomeDot, planetDots, thirdHomeDot } from '../../features/monster-planet/planetDots.ts';
import { creditSavedWords } from '../../features/monster-planet/planetEffort.ts';
import { areasByPlanetOwner } from '../../features/monster-planet/planetOwners.ts';
import { getPlanetAllocation } from '../../features/monster-planet/planetAllocation.ts';

test('the initial board exactly matches the score allocation and includes home markers without reserving them', () => {
  const g = newGame();
  assert.equal(g.owners.size, 914);
  assert.equal(areasByPlanetOwner(g.owners).get('mine'), 756);
  assert.deepEqual(areasByPlanetOwner(g.owners), getPlanetAllocation(g.scores, []).quotas);
  assert.equal(canAttack(g, thirdHomeDot), true);
});

test('a duel transfers only the selected losing dot, records it in the ledger and survives replay', () => {
  let game = newGame();
  game = invite(selectPlot(game, thirdHomeDot));
  assert.equal(game.opponent, 'third');
  const stake = game.stake!;
  game = move(move(move({ ...game, scenario: 'tough' }, 'accept'), 'tomorrow'), 'start');
  assert.equal(game.effort.total, 0);
  for (const word of ['coast', 'island', 'lighthouse']) game = answer(game, word, 1_798_768_800_000);
  assert.equal(game.reviewGrowth, 9);
  assert.equal(game.effort.total, 9);
  const before = game.owners;
  game = move(game, 'settle');
  assert.equal(game.owners.get(stake), 'third');
  assert.equal(game.owners.get(thirdHomeDot), 'third');
  assert.deepEqual([...game.owners].filter(([dot, owner]) => before.get(dot) !== owner), [[stake, 'third']]);
  assert.deepEqual(game.transfers, [{ from: 'mine', to: 'third' }]);
  assert.equal(move(game, 'settle'), game);
  const replay = resetGame(game);
  assert.equal(replay.scores.mine, 11259);
  assert.equal(replay.transfers, game.transfers);
  assert.equal(applyPlanetGrowth(replay), replay);
});

test('an unrepresented player qualifies with their first manual word and earns their first share on a full map', () => {
  let g = applyPlanetGrowth({ ...newGame(), scores: { rival: 34452 } });
  assert.equal(g.owners.size, planetDots.size);
  assert.equal(areasByPlanetOwner(g.owners).get('mine'), undefined);
  const unchanged = g.owners;
  const words = Array.from({ length: 12 }, (_, i) => ({ text: 'shore' + i }));
  g = applyPlanetGrowth({ ...g, effort: creditSavedWords(g.effort, words, []) });
  assert.equal(g.owners.size, planetDots.size);
  assert.equal(g.scores.mine, 24);
  assert.equal(areasByPlanetOwner(g.owners).get('mine'), 1);
  assert.equal(g.owners.get(g.lastLit!.id), 'mine');
  assert.equal(unchanged.get(g.lastLit!.id), 'rival');
  assert.equal(applyPlanetGrowth(g), g);
});

test('study earnings can open a dot during a match while preserving the exact two funded stakes', () => {
  let g = newGame();
  const target = [...g.owners].find(([, owner]) => owner === 'third')![0];
  const one = { text: 'reef' };
  g = applyPlanetGrowth({ ...g, effort: creditSavedWords(g.effort, [one], []) });
  g = invite(selectPlot(g, target));
  const { stake, selected, owners } = g;
  g = move(move(move(g, 'accept'), 'tomorrow'), 'start');
  g = answer(g, 'coast', 1_798_768_800_000);
  assert.equal(g.effort.total, 5);
  assert.equal(g.stage, 'turn');
  assert.equal(g.round, 1);
  assert.equal(g.selected, selected);
  assert.equal(g.stake, stake);
  assert.equal(g.target, target);
  assert.equal(g.owners.get(stake!), 'mine');
  assert.equal(g.owners.get(target), 'third');
  assert.equal(owners.has(g.lastLit!.id), false);
  assert.equal(g.lastLit?.kind, 'growth');
});

test('home ownership can change and a player with just one dot can wager it', () => {
  const g = newGame();
  const owners = new Map([[mineHomeDot, 'mine'], [thirdHomeDot, 'third']]);
  const match = invite(selectPlot({ ...g, owners }, thirdHomeDot));
  assert.equal(match.stage, 'invite');
  assert.equal(match.stake, mineHomeDot);
  assert.equal(match.target, thirdHomeDot);
});

test('a funded stake stays locked if possible, otherwise the match is canceled without recording a transfer', () => {
  let g = newGame();
  g = move(invite(selectPlot(g, thirdHomeDot)), 'accept');
  assert.equal(g.stage, 'booked');
  g = applyPlanetGrowth({ ...g, scores: { ...g.scores, newcomer: 100_000_000 } });
  assert.equal(g.stage, 'map');
  assert.equal(g.target, undefined);
  assert.equal(g.stake, undefined);
  assert.equal(g.transfers.length, 0);
  assert.equal(g.scores.third, 850);
  assert.match(g.notice![1], /canceled/);
});
