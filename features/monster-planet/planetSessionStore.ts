import { applyPlanetGrowth, newGame, type PlanetGame } from './planetGame.ts';
import { isPlanetEffort } from './planetEffort.ts';
import { planetDots } from './planetDots.ts';
import { initialPlanetScores } from './planetOwners.ts';
import type { PlanetTransfer } from './planetAllocation.ts';

export const offlinePlanetProfile = 'offline';
export const accountPlanetProfile = (id?: string | null) => (id ? 'account:' + encodeURIComponent(id) : null);
export type PlanetChange = (current: PlanetGame) => PlanetGame;
type SessionChange = PlanetGame | PlanetChange;
type StoredGame = Omit<PlanetGame, 'owners'> & { owners: [string, string][] };
type LegacyGame = Omit<StoredGame, 'scores' | 'transfers' | 'creditedEffort'> & { expanded: number; legacyGrowthBonus?: 0 | 1 };
type Snapshot = { version: 1 | 2; revision: number; game: LegacyGame } | { version: 3; revision: number; game: StoredGame };

export interface PlanetSessionEnvironment {
  storage: Pick<Storage, 'getItem' | 'setItem'>;
  exclusive: (key: string, apply: () => void) => Promise<void>;
  listen: (key: string, onChange: () => void) => () => void;
  notify: (key: string) => void;
}

const storageKey = (profile: string) => 'monster-planet.session.v1:' + profile;
const isCount = (v: unknown) => Number.isSafeInteger(v) && Number(v) >= 0;
const legacySeedCounts: Record<string, number> = { mine: 45, rival: 23, third: 18 };

function migrateWorld(legacy: LegacyGame): PlanetGame {
  const { expanded, legacyGrowthBonus: _bonus, owners: entries, ...progress } = legacy;
  const owners = new Map(entries);
  const net = new Map(Object.entries(legacySeedCounts).map(([id, initial]) => [id, -initial]));
  // Old versions granted all physically opened neutral dots to the local player.
  // V1's unredeemed bonus was not a study event or an actual duel.
  net.set('mine', net.get('mine')! - expanded);
  for (const owner of owners.values()) {
    net.set(owner, (net.get(owner) ?? 0) + 1);
  }
  if ([...net.values()].reduce((sum, n) => sum + n, 0) !== 0)
    throw new Error('Inconsistent legacy planet ownership');
  const transfers: PlanetTransfer[] = [];
  const donors = [...net.entries()].filter(([, balance]) => balance < 0);
  // Old saves contain only net results. Reconstruct their balanced transfers in stable owner order.
  let index = 0;
  for (const [to, credit] of net) {
    for (let n = 0; n < credit; n++) {
      const donor = donors[index];
      transfers.push({ from: donor[0], to });
      if (++donor[1] === 0) index++;
    }
  }
  const scores = Object.fromEntries([...net.keys()].map(owner =>
    [owner, Object.hasOwn(initialPlanetScores, owner) ? initialPlanetScores[owner] : 0]));
  const previousGrowth = progress.lastLit?.kind === 'growth' ? progress.lastLit : undefined;
  const lastGrowth = progress.lastGrowth ?? (previousGrowth && { id: previousGrowth.id, sequence: previousGrowth.count ?? 1 });
  return applyPlanetGrowth({ ...progress, owners, scores, transfers, creditedEffort: 0, lastGrowth,
    lastSeenGrowthSequence: progress.lastSeenGrowthSequence ?? 0 }, false);
}

function unpack(raw: string | null) {
  if (raw === null) return { revision: 0, game: newGame(), needsMigration: false };
  const value = JSON.parse(raw) as Snapshot;
  const g = value?.game;
  if (
    ![1, 2, 3].includes(value?.version) || !isCount(value.revision) || !g ||
    !Array.isArray(g.owners) || !g.owners.every(entry => Array.isArray(entry) && entry.length === 2 &&
      planetDots.has(entry[0]) && typeof entry[1] === 'string' && entry[1].length > 0) ||
    new Set(g.owners.map(([id]) => id)).size !== g.owners.length ||
    !planetDots.has(g.selected) || !['map', 'invite', 'booked', 'ready', 'turn', 'score', 'result'].includes(g.stage) ||
    !['normal', 'match', 'tough'].includes(g.scenario) || typeof g.opponent !== 'string' ||
    !isCount(g.round) || g.round > 2 || !isCount(g.reviewGrowth) ||
    (g.lastGrowth !== undefined && (!g.lastGrowth || !planetDots.has(g.lastGrowth.id) || !isCount(g.lastGrowth.sequence))) ||
    (g.lastSeenGrowthSequence !== undefined && !isCount(g.lastSeenGrowthSequence)) ||
    ![g.stats, g.rivalStats].every(s => s && [s.attempted, s.correct, s.starred].every(isCount)) ||
    !isPlanetEffort(g.effort)
  ) throw new Error('Unrecognized Monster Planet save');
  if (value.version !== 3) {
    if (!isCount(value.game.expanded) || (value.version === 2 && ![0, 1].includes(value.game.legacyGrowthBonus!)))
      throw new Error('Invalid legacy growth ledger');
    return { revision: value.revision, game: migrateWorld(value.game), needsMigration: true };
  }
  const current = value.game;
  if (!current.scores || typeof current.scores !== 'object' || Array.isArray(current.scores) ||
      !Object.entries(current.scores).every(([id, score]) => id.length > 0 && isCount(score)) ||
      !isCount(Object.values(current.scores).reduce((a, b) => a + b, 0)) ||
      !Array.isArray(current.transfers) || !current.transfers.every(t => t && typeof t.from === 'string' &&
        typeof t.to === 'string' && t.from !== t.to && Object.hasOwn(current.scores, t.from) && Object.hasOwn(current.scores, t.to)) ||
      !isCount(current.creditedEffort) || current.creditedEffort > current.effort.total ||
      current.creditedEffort > (current.scores.mine ?? 0)) throw new Error('Invalid planetary score ledger');
  return { revision: value.revision, game: { ...current, owners: new Map(current.owners) }, needsMigration: false };
}

export function createPlanetSessionStore(profile: string | null, env?: PlanetSessionEnvironment) {
  const key = profile ? storageKey(profile) : null;
  let game = newGame(),
    revision = 0;
  let cachedRaw: string | null | undefined;
  let needsMigration = false;
  let migrationScheduled = false;
  const subscribers = new Set<() => void>();
  let stopListening: (() => void) | undefined;
  const publish = () => {
    for (const listener of subscribers) listener();
  };
  const warn = (zh: string, en: string) => {
    if (game.notice?.[0] === zh) return;
    game = { ...game, notice: [zh, en] };
    publish();
  };

  function readCurrent() {
    if (!key || !env) return;
    const raw = env.storage.getItem(key);
    if (raw === cachedRaw) return;
    const record = unpack(raw);
    cachedRaw = raw;
    revision = record.revision;
    game = record.game;
    needsMigration = record.needsMigration;
    publish();
  }
  function refresh() {
    try {
      readCurrent();
      if (needsMigration && !migrationScheduled) {
        migrationScheduled = true;
        void dispatch(current => current).finally(() => { migrationScheduled = false; });
      }
    } catch {
      warn('无法读取此账号的本机星球存档。', 'This account’s local planet save could not be read.');
    }
  }
  async function dispatch(change: SessionChange) {
    if (!key || !env) {
      game = applyPlanetGrowth(typeof change === 'function' ? change(game) : change);
      if (key)
        game = {
          ...game,
          notice: [
            '浏览器未开放本机存储，本次进度仅在当前窗口保留。',
            'Device storage is unavailable; this progress lasts for the current window.',
          ],
        };
      publish();
      return;
    }
    const originalRevision = revision;
    try {
      await env.exclusive(key, () => {
        // Credit learning and place every newly earned dot together, against the latest board.
        readCurrent();
        if (typeof change !== 'function' && originalRevision !== revision) return;
        const next = applyPlanetGrowth(typeof change === 'function' ? change(game) : change);
        if (next === game && !needsMigration) return;
        const record: Snapshot = {
          version: 3,
          revision: revision + 1,
          game: { ...next, owners: [...next.owners] },
        };
        const raw = JSON.stringify(record);
        env.storage.setItem(key, raw);
        cachedRaw = raw;
        revision = record.revision;
        game = next;
        needsMigration = false;
        publish();
        env.notify(key);
      });
    } catch {
      warn(
        '本次变更未能写入本机星球存档，请检查浏览器存储后重试。',
        'This change could not be saved on this device. Check browser storage and try again.',
      );
    }
  }
  refresh();

  return {
    getSnapshot: () => game,
    subscribe(listener: () => void) {
      subscribers.add(listener);
      if (subscribers.size === 1 && key && env) stopListening = env.listen(key, refresh);
      // Catch changes made between a render and attaching the event listener.
      refresh();
      return () => {
        subscribers.delete(listener);
        if (!subscribers.size) {
          stopListening?.();
          stopListening = undefined;
        }
      };
    },
    dispatch,
  };
}

let lockDatabase: Promise<IDBDatabase> | undefined;
// A readwrite IndexedDB transaction also serializes a synchronous localStorage update
// in browsers without Web Locks. All tabs use the same database and object store.
function indexedExclusive(apply: () => void): Promise<void> {
  if (!lockDatabase) {
    lockDatabase = new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('monster-planet-session-locks', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('mutex');
      open.onsuccess = () => {
        const db = open.result;
        db.onversionchange = () => {
          db.close();
          lockDatabase = undefined;
        };
        resolve(db);
      };
      open.onerror = () => reject(open.error);
    }).catch((error) => {
      lockDatabase = undefined;
      throw error;
    });
  }
  return lockDatabase.then(
    (db) =>
      new Promise<void>((resolve, reject) => {
        const tx = db.transaction('mutex', 'readwrite');
        const read = tx.objectStore('mutex').get('session');
        read.onsuccess = () => {
          try {
            apply();
          } catch (error) {
            tx.abort();
            reject(error);
          }
        };
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error ?? new Error('Session transaction aborted'));
        tx.onerror = () => reject(tx.error);
      }),
  );
}

const changedEvent = 'vocab:monster-planet-session-changed';
export function browserPlanetEnvironment(): PlanetSessionEnvironment | undefined {
  if (typeof window === 'undefined') return;
  let storage: Storage;
  try {
    storage = window.localStorage;
  } catch {
    return;
  }
  return {
    storage,
    async exclusive(key, apply) {
      if (typeof navigator.locks?.request === 'function') {
        await navigator.locks.request(key, apply);
      } else {
        await indexedExclusive(apply);
      }
    },
    listen(key, onChange) {
      const onStorage = (e: StorageEvent) => {
        if (e.key === key || e.key === null) onChange();
      };
      const onLocal = (e: Event) => {
        if ((e as CustomEvent<string>).detail === key) onChange();
      };
      const onVisible = () => {
        if (!document.hidden) onChange();
      };
      window.addEventListener('storage', onStorage);
      window.addEventListener(changedEvent, onLocal);
      window.addEventListener('pageshow', onVisible);
      document.addEventListener('visibilitychange', onVisible);
      return () => {
        window.removeEventListener('storage', onStorage);
        window.removeEventListener(changedEvent, onLocal);
        window.removeEventListener('pageshow', onVisible);
        document.removeEventListener('visibilitychange', onVisible);
      };
    },
    notify(key) {
      window.dispatchEvent(new CustomEvent(changedEvent, { detail: key }));
    },
  };
}
