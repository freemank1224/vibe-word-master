import { DAY_MS } from '../../services/reviewScheduler.ts';

// Four unsigned integers per event. At most 85 rows × 47 bytes including jsonb spaces.
// Code digits are kind, outcome, issue and scene. Kinds 0/1 are cloze/dictation.
// V1 had no links between its arrays. Kinds 2/3, 4 and 5 migrate windows, skill
// history and sentence fingerprints independently, so each contributes only once.
export type MemoryEvent = [at: number, sentence: number, skill: number, code: number];
export const memoryKey = (userId: string) => 'dialogue.memory.v2:' + userId;
const legacyKey = (userId: string) => 'dialogue.memory.v1:' + userId;
const today = () => Math.floor(Date.now() / DAY_MS);
const listeners = new Map<string, () => void>();
const transient = new Map<string, MemoryEvent[]>();

export function fingerprint(value: string) {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
  return hash >>> 0;
}

const unsigned = (value: number) => Number.isInteger(value) && value >= 0 && value <= 0xffffffff;
export function validEvents(value: unknown): value is MemoryEvent[] {
  if (!Array.isArray(value) || value.length > 85) return false;
  return value.every(row => {
    if (!Array.isArray(row) || row.length !== 4) return false;
    const [at, sentence, skill, code] = row;
    return Number.isInteger(at) && at >= 0 && at < 1e13 && unsigned(sentence) && unsigned(skill)
      && unsigned(code) && code <= 5000 && code % 1000 < 500 && code % 10 <= 8;
  });
}

const compare = (a: MemoryEvent, b: MemoryEvent) =>
  a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3] - b[3];

/** Mirror the RPC's deterministic first-exposure rule and recency bounds. */
export function mergeEvents(...sets: MemoryEvent[][]): MemoryEvent[] {
  const day = today();
  const seen = new Set<number>();
  const unique = sets.flat().sort(compare).filter(([at, sentence]) => {
    if (at < (day - 29) * DAY_MS || at >= (day + 1) * DAY_MS || seen.has(sentence)) return false;
    seen.add(sentence);
    return true;
  });
  if (unique.length <= 85) return unique;
  const windows = [0, 0];
  let replies = 0;
  const required: MemoryEvent[] = [];
  const others: MemoryEvent[] = [];
  for (const row of unique.reverse()) {
    const kind = Math.floor(row[3] / 1000);
    const window = kind < 4 && ++windows[kind % 2] <= 20;
    const reply = (kind < 2 || kind === 5) && ++replies <= 20;
    (window || reply ? required : others).push(row);
  }
  return required.concat(others).slice(0, 85).sort(compare);
}

function migrateV1(data: { w?: unknown[]; r?: unknown[]; s?: unknown[] }): MemoryEvent[] {
  const events: MemoryEvent[] = [];
  const valid = (row: unknown, n: number): row is number[] =>
    Array.isArray(row) && row.length === n && row.every(unsigned);
  const legacy = (kind: number, row: number[], index: number, skill = 0) => {
    const [day, outcome, issue = 0, scene = 0] = row;
    if (outcome > 4 || issue > 9 || scene > 8) return;
    const id = fingerprint(JSON.stringify(['v1', kind, skill, row, index]));
    events.push([day * DAY_MS + index, id, skill, kind * 1000 + outcome * 100 + issue * 10 + scene]);
  };
  for (const mode of [0, 1]) {
    const window = data.w?.[mode];
    if (Array.isArray(window)) window.slice(-20).forEach((row, i) => {
      if (valid(row, 2)) legacy(2 + mode, row, i);
    });
  }
  if (Array.isArray(data.r)) data.r.slice(-32).forEach((record, i) => {
    if (!Array.isArray(record) || !unsigned(record[0]) || !Array.isArray(record[1])) return;
    record[1].slice(-4).forEach((row, j) => {
      if (valid(row, 4)) legacy(4, row, i * 4 + j, record[0]);
    });
  });
  if (Array.isArray(data.s)) data.s.slice(-20).forEach((row, i) => {
    if (valid(row, 2)) events.push([row[0] * DAY_MS + i, row[1], 0, 5000]);
  });
  return mergeEvents(events);
}

export function readEvents(userId: string): MemoryEvent[] {
  if (!userId?.trim()) return [];
  const fallback = transient.get(userId) ?? [];
  try {
    const storage = globalThis.localStorage;
    const current = storage?.getItem(memoryKey(userId));
    const raw = current ?? storage?.getItem(legacyKey(userId));
    if (raw && raw.length <= 4096) {
      const data = JSON.parse(raw);
      if (data?.v === 2 && validEvents(data.e)) {
        const events = mergeEvents(data.e, fallback);
        // An account returning after 30 days may have no new results to write.
        if (events.length < data.e.length) writeEvents(userId, events);
        return events;
      }
      if (!current && data?.v === 1) {
        const migrated = mergeEvents(migrateV1(data), fallback);
        writeEvents(userId, migrated);
        return migrated;
      }
    }
  } catch {
    // Privacy settings, storage quota and invalid old snapshots must not block practice.
  }
  return mergeEvents(fallback);
}

export function writeEvents(userId: string, events: MemoryEvent[], notify = false) {
  if (!userId?.trim() || !validEvents(events)) return;
  if (listeners.has(userId)) transient.set(userId, events);
  try {
    const storage = globalThis.localStorage;
    if (storage) {
      storage.setItem(memoryKey(userId), JSON.stringify({ v: 2, e: events }));
      storage.removeItem?.(legacyKey(userId));
    }
  } catch {
    // Retain the active account's in-memory copy for sync even with storage disabled.
  }
  if (notify) listeners.get(userId)?.();
}

export function observeEvents(userId: string, notify: () => void) {
  listeners.set(userId, notify);
  return () => {
    if (listeners.get(userId) === notify) {
      listeners.delete(userId);
      transient.delete(userId);
    }
  };
}
