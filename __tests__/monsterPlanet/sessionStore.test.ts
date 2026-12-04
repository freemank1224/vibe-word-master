import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultNeutralDot, mineHomeDot, planetDots } from '../../features/monster-planet/planetDots.ts';
import { creditSavedWords } from '../../features/monster-planet/planetEffort.ts';
import {
  answer,
  acknowledgePlanetGrowth,
  canAttack,
  newGame,
  invite,
  move,
  resetGame,
  selectPlot,
  unreadPlanetGrowth,
  type PlanetGame,
} from '../../features/monster-planet/planetGame.ts';
import {
  accountPlanetProfile,
  createPlanetSessionStore,
  offlinePlanetProfile,
  type PlanetSessionEnvironment,
} from '../../features/monster-planet/planetSessionStore.ts';

const gameFields = (game: PlanetGame) => {
  assert.ok(game.owners instanceof Map);
  return JSON.parse(JSON.stringify({ ...game, owners: [...game.owners] }));
};

function localOrigin() {
  const values = new Map<string, string>();
  const queues = new Map<string, Promise<void>>();
  const listeners = new Map<string, Set<() => void>>();
  const env: PlanetSessionEnvironment = {
    storage: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, val) => {
        values.set(key, val);
      },
    },
    exclusive(key, apply) {
      const transaction = (queues.get(key) ?? Promise.resolve()).then(apply);
      queues.set(
        key,
        transaction.catch(() => {}),
      );
      return transaction;
    },
    listen(key, listener) {
      const group = listeners.get(key) ?? new Set();
      group.add(listener);
      listeners.set(key, group);
      return () => {
        group.delete(listener);
      };
    },
    notify(key) {
      for (const listener of listeners.get(key) ?? []) listener();
    },
  };
  return { env, values, open: (account: string) => createPlanetSessionStore(account, env) };
}

const learn = (texts: string[], date = '2026-12-02') => (g: PlanetGame) => {
  const effort = creditSavedWords(g.effort, texts.map(text => ({text})), [], date);
  return effort === g.effort ? g : { ...g, effort };
};
const sixWords = ['coast', 'island', 'reef', 'harbor', 'cape', 'beach'];

test('refresh restores automatic growth, effort, active opponent, round and locked scores', async () => {
  const origin = localOrigin(), profile = accountPlanetProfile('learner')!;
  const tab = origin.open(profile);
  await tab.dispatch(learn(sixWords));
  const growth = tab.getSnapshot().lastLit!;
  await tab.dispatch((g) =>
    selectPlot(g, [...g.owners].find(([id, owner]) => owner === 'third' && canAttack(g, id))![0]),
  );
  for (const update of [
    invite,
    (g: PlanetGame) => move(g, 'accept'),
    (g: PlanetGame) => move(g, 'tomorrow'),
    (g: PlanetGame) => move(g, 'start'),
  ]) await tab.dispatch(update);
  await tab.dispatch((g) => answer(g, 'coast', Date.UTC(2026, 11, 2, 8)));
  const reloaded = origin.open(profile);
  assert.deepEqual(gameFields(reloaded.getSnapshot()), gameFields(tab.getSnapshot()));
  assert.equal(reloaded.getSnapshot().opponent, 'third');
  assert.equal(reloaded.getSnapshot().round, 1);
  assert.equal(reloaded.getSnapshot().owners.get(growth.id), 'mine');
  assert.equal(reloaded.getSnapshot().scores.mine, 11265);
  await reloaded.dispatch((g) => answer(g, 'island', Date.UTC(2026, 11, 2, 9)));
  await reloaded.dispatch((g) => answer(g, 'lighthouse', Date.UTC(2026, 11, 2, 10)));
  const scored = origin.open(profile);
  assert.equal(scored.getSnapshot().stage, 'score');
  assert.deepEqual(scored.getSnapshot().rivalStats, reloaded.getSnapshot().rivalStats);
  await scored.dispatch((g) => move(g, 'settle'));
  const settled = origin.open(profile);
  assert.deepEqual(gameFields(settled.getSnapshot()), gameFields(scored.getSnapshot()));
  await settled.dispatch((g) => move(g, 'settle'));
  assert.deepEqual(gameFields(settled.getSnapshot()), gameFields(scored.getSnapshot()));
});

test('account changes and the standalone profile have separate snapshots and bound pending actions', async () => {
  const origin = localOrigin(), a = accountPlanetProfile('A')!, b = accountPlanetProfile('B')!;
  const alice = origin.open(a), pending = alice.dispatch(learn(sixWords));
  const bob = origin.open(b), offline = origin.open(offlinePlanetProfile);
  assert.equal(bob.getSnapshot().creditedEffort, 0);
  await pending;
  assert.equal(origin.open(a).getSnapshot().creditedEffort, 12);
  assert.equal(origin.open(b).getSnapshot().creditedEffort, 0);
  assert.equal(origin.open(offlinePlanetProfile).getSnapshot().creditedEffort, 0);
  assert.notEqual(accountPlanetProfile('offline'), offlinePlanetProfile);
  await offline.dispatch((g) => selectPlot(g, defaultNeutralDot));
  assert.equal(bob.getSnapshot().selected, mineHomeDot);
});

test('concurrent study events from stale tabs cross the threshold only once', async () => {
  const origin = localOrigin(), profile = accountPlanetProfile('same')!;
  const left = origin.open(profile), right = origin.open(profile);
  const detach = left.subscribe(() => {});
  const initial = left.getSnapshot().owners.size;
  await Promise.all([
    left.dispatch(learn(sixWords.slice(0, 3))),
    right.dispatch(learn(sixWords.slice(3))),
    right.dispatch(learn(sixWords)),
  ]);
  const refreshed = origin.open(profile).getSnapshot();
  assert.equal(refreshed.owners.size, initial + 1);
  assert.equal(refreshed.scores.mine, 11262);
  assert.equal(refreshed.effort.total, 12);
  assert.equal(refreshed.effort.learnedWords.length, 6);
  assert.deepEqual(left.getSnapshot(), refreshed);
  detach();
});

test('a failed storage write applies neither points nor growth, and a retry earns both once', async () => {
  const origin = localOrigin(), tab = origin.open(accountPlanetProfile('quota')!);
  const save = origin.env.storage.setItem;
  origin.env.storage.setItem = () => { throw new Error('Quota exceeded'); };
  await tab.dispatch(learn(sixWords));
  assert.equal(tab.getSnapshot().creditedEffort, 0);
  assert.equal(tab.getSnapshot().effort.total, 0);
  origin.env.storage.setItem = save;
  await tab.dispatch(learn(sixWords));
  assert.equal(tab.getSnapshot().creditedEffort, 12);
  assert.equal(tab.getSnapshot().effort.total, 12);
  assert.equal(tab.getSnapshot().owners.get(tab.getSnapshot().lastLit!.id), 'mine');
});

test('v1/v2 preserve real earned score, physical duel transfers and the active match in one locked migration', async () => {
  for (const version of [1, 2]) {
    const origin = localOrigin(), profile = accountPlanetProfile('legacy' + version)!;
    const key = 'monster-planet.session.v1:' + profile;
    const old = learn(sixWords)(newGame());
    const owners = new Map<string,string>();
    for (const [owner, count] of [['mine', 45], ['rival', 23], ['third', 18]] as const) {
      for (const [dot] of [...old.owners].filter(([, who]) => who === owner).slice(0, count)) owners.set(dot, owner);
    }
    const target = [...owners].find(([, who]) => who === 'third')![0];
    const held = move(invite(selectPlot({ ...old, owners }, target)), 'accept');
    const won = [...owners].find(([, who]) => who === 'rival')![0];
    owners.set(won, 'mine');
    const opened = [...planetDots.keys()].find(id => !owners.has(id))!;
    owners.set(opened, 'mine');
    const { scores, transfers, creditedEffort, ...legacy } = held;
    origin.values.set(key, JSON.stringify({ version, revision: 9,
      game: { ...legacy, owners: [...owners], expanded: 1, legacyGrowthBonus: 1 } }));
    const left = origin.open(profile), right = origin.open(profile);
    await origin.env.exclusive(key, () => {});
    const persisted = JSON.parse(origin.values.get(key)!);
    assert.equal(persisted.version, 3);
    assert.equal(persisted.revision, 10);
    assert.equal('expanded' in persisted.game, false);
    assert.equal('legacyGrowthBonus' in persisted.game, false);
    const restored = origin.open(profile).getSnapshot();
    assert.equal(restored.scores.mine, 11262);
    assert.deepEqual(restored.transfers, [{ from: 'rival', to: 'mine' }]);
    assert.equal(unreadPlanetGrowth(restored), undefined);
    assert.equal(restored.owners.size, 915);
    assert.equal(restored.owners.get(won), 'mine');
    assert.equal(restored.stage, 'booked');
    assert.equal(restored.owners.get(held.stake!), 'mine');
    assert.equal(restored.owners.get(target), 'third');
    await Promise.all([left.dispatch(learn(sixWords)), right.dispatch(learn(sixWords))]);
    assert.deepEqual(gameFields(origin.open(profile).getSnapshot()), gameFields(restored));
    assert.equal(JSON.parse(origin.values.get(key)!).revision, 10);
  }
});

test('opening the map acknowledges earned growth once, even after a duel or a concurrent later award', async () => {
  const origin = localOrigin(), profile = accountPlanetProfile('unread')!;
  const tab = origin.open(profile);
  assert.equal(unreadPlanetGrowth(tab.getSnapshot()), undefined);
  await tab.dispatch(learn(sixWords));
  const first = unreadPlanetGrowth(tab.getSnapshot())!;
  assert.equal(first.count, 1);
  const other = origin.open(profile);
  await other.dispatch(learn(['tide', 'shoal', 'bay', 'cliff', 'shell', 'cove']));
  const second = unreadPlanetGrowth(other.getSnapshot())!;
  assert.equal(second.count, 2);
  await tab.dispatch(g => acknowledgePlanetGrowth(g, first.sequence));
  assert.deepEqual(unreadPlanetGrowth(tab.getSnapshot()), { ...second, count: 1 });
  // A later duel win has a visual/sound event of its own and must not replace the waiting reward.
  await tab.dispatch(g => {
    const target = [...g.owners].find(([id, owner]) => owner === 'rival' && canAttack(g, id))![0];
    let duel = move(move(move(invite(selectPlot(g, target)), 'accept'), 'tomorrow'), 'start');
    for (const word of ['coast', 'island', 'lighthouse']) duel = answer(duel, word);
    return move(duel, 'settle');
  });
  assert.equal(tab.getSnapshot().lastLit?.kind, 'duel');
  const reloaded = origin.open(profile);
  assert.deepEqual(unreadPlanetGrowth(reloaded.getSnapshot()), { ...second, count: 1 });
  await reloaded.dispatch(g => acknowledgePlanetGrowth(g, second.sequence));
  const acknowledged = reloaded.getSnapshot();
  assert.equal(unreadPlanetGrowth(acknowledged), undefined);
  assert.equal(acknowledgePlanetGrowth(acknowledged, second.sequence), acknowledged);
  assert.equal(acknowledgePlanetGrowth(acknowledged, second.sequence + 1), acknowledged);
  await reloaded.dispatch(resetGame);
  assert.equal(origin.open(profile).getSnapshot().lastSeenGrowthSequence, second.sequence);
  assert.equal(unreadPlanetGrowth(origin.open(profile).getSnapshot()), undefined);
});

test('a score increase on a full globe reallocates existing dots, even across reloads', async () => {
  const origin = localOrigin(), profile = accountPlanetProfile('full')!;
  const tab = origin.open(profile);
  await tab.dispatch(g => ({ ...g, scores: { mine: 0, rival: 34452 } }));
  assert.equal(tab.getSnapshot().owners.size, planetDots.size);
  assert.equal([...tab.getSnapshot().owners.values()].includes('mine'), false);
  await tab.dispatch(learn(sixWords));
  const restored = origin.open(profile);
  const gained = restored.getSnapshot().lastGrowth!;
  assert.equal(restored.getSnapshot().owners.size, planetDots.size);
  assert.equal(restored.getSnapshot().owners.get(gained.id), 'mine');
  assert.equal(restored.getSnapshot().scores.mine, 12);
  const before = gameFields(restored.getSnapshot());
  await restored.dispatch(learn(sixWords));
  assert.deepEqual(gameFields(restored.getSnapshot()), before);
});

test('an invalid score ledger is left intact when a learning update is retried', async () => {
  const origin = localOrigin(), profile = accountPlanetProfile('invalid')!;
  const shape = newGame(), key = 'monster-planet.session.v1:' + profile;
  const raw = JSON.stringify({ version: 3, revision: 1, game: {
    ...shape, owners: [...shape.owners], scores: { mine: Number.MAX_SAFE_INTEGER, rival: 1 },
  } });
  origin.values.set(key, raw);
  const store = origin.open(profile);
  await store.dispatch(learn(sixWords));
  assert.equal(origin.values.get(key), raw);
  assert.equal(store.getSnapshot().effort.total, 0);
  assert.ok(store.getSnapshot().notice);
});
