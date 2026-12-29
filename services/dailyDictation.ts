import type { PendingSyncItem, WordEntry } from '../types.ts';
import type { ClassicCategory } from '../utils/classicResults.ts';
import { getShanghaiDateString } from '../utils/timezone.ts';
import { normalizeStudyWord } from '../features/monster-planet/planetEffort.ts';
import type { LearningResult } from './learningRecordStore.ts';

interface DailyWord {
  key: string;
  text: string;
  category: ClassicCategory;
}

interface DailyLog {
  day: string;
  entries: DailyWord[];              // First attempts on this device, including unfinished tests.
  rounds: Record<string, number>;    // Eligible counts, including zero, keyed by the test event ID.
  legacy: number;                    // Server credit from before individual events were stored.
}

type StorageAccess = () => Pick<Storage, 'getItem' | 'setItem'>;

export function dailyWordKey(word: Pick<WordEntry, 'language' | 'text'>) {
  const text = normalizeStudyWord(word.text);
  return text ? `${word.language?.trim().toLowerCase() || 'en'}:${text}` : '';
}

const isDictation = (id: string) => !!id && !/^dialogue:(cloze|dictation):/.test(id);
const validCount = (n: number) => Number.isSafeInteger(n) && n >= 0 && n <= 10_000;
const validRounds = (rounds: DailyLog['rounds']) => !!rounds && typeof rounds === 'object'
  && !Array.isArray(rounds) && Object.entries(rounds).every(([id, n]) => isDictation(id) && validCount(n));
const roundTotal = (rounds: DailyLog['rounds']) => Object.values(rounds).reduce((sum, count) => sum + count, 0);

export function dictationForDay(log: DailyLog | null, day: string) {
  if (log?.day !== day) return { total: 0, entries: [], hasCompletedRound: false };
  return {
    total: log.legacy + roundTotal(log.rounds), entries: log.entries,
    hasCompletedRound: log.legacy > 0 || Object.keys(log.rounds).length > 0,
  };
}

function decode(raw: string | null, recapOnly = false): DailyLog | null {
  if (!raw) return null;
  const log: DailyLog = JSON.parse(raw);
  if (!log || !/^\d{4}-\d{2}-\d{2}$/.test(log.day) || !Array.isArray(log.entries)
    || log.entries.some(item => !item || typeof item.key !== 'string' || !item.key
      || typeof item.text !== 'string' || !item.text.trim()
      || !['first', 'corrected', 'guided', 'shown'].includes(item.category))
    || new Set(log.entries.map(item => item.key)).size !== log.entries.length) return null;
  // V3 counted every question. Rebuild credit from pending events and the server.
  if (recapOnly) return { day: log.day, entries: log.entries, rounds: {}, legacy: 0 };
  return {
    day: log.day, entries: log.entries,
    rounds: validRounds(log.rounds) ? log.rounds : {},
    legacy: Number.isSafeInteger(log.legacy) && log.legacy >= 0 ? log.legacy : 0,
  };
}

function merge(current: DailyLog | null, incoming: DailyLog | null) {
  if (!incoming || (current && incoming.day < current.day)) return current;
  if (!current || incoming.day > current.day) return incoming;
  const known = new Set(current.entries.map(item => item.key));
  const extra = incoming.entries.filter(item => !known.has(item.key));
  const legacy = Math.max(current.legacy, incoming.legacy);
  if (!extra.length && legacy === current.legacy
    && Object.keys(incoming.rounds).every(id => Object.hasOwn(current.rounds, id))) return current;
  return {
    day: current.day, entries: [...current.entries, ...extra], legacy,
    rounds: { ...incoming.rounds, ...current.rounds },
  };
}

export function createDailyDictation(userId: string | null, storage: StorageAccess = () => localStorage) {
  const key = 'classic.daily.v4:' + userId;
  const listeners = new Set<() => void>();
  const read = () => {
    if (!userId) return null;
    try {
      const cache = storage();
      return decode(cache.getItem(key)) ?? decode(cache.getItem('classic.daily.v3:' + userId)
        ?? cache.getItem('classic.daily.v2:' + userId) ?? cache.getItem('classic.daily.v1:' + userId), true);
    } catch { return null; }
  };
  let current = read();
  const publish = (update: DailyLog | null, persist = true) => {
    if (!userId || !update) return;
    const next = merge(persist ? merge(current, read()) : current, update);
    if (!next || next === current) return;
    current = next;
    if (persist) {
      try { storage().setItem(key, JSON.stringify(next)); }
      catch { /* Optional display cache. The sync queue owns the actual results. */ }
    }
    listeners.forEach(listener => listener());
  };
  const changed = (event: StorageEvent) => {
    if (event.key === key) publish(read(), false);
  };
  function subscribe(listener: () => void) {
    if (!listeners.size) window.addEventListener('storage', changed);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      if (!listeners.size) window.removeEventListener('storage', changed);
    };
  }
  function record(word: WordEntry, attempt: {
    occurredAt: number; submitted?: boolean; usedDefinition?: boolean; result: LearningResult;
  }) {
    const { occurredAt, submitted, usedDefinition, result } = attempt;
    if (!userId || submitted !== true || (result.status !== 'correct' && result.status !== 'incorrect')
      || word.id !== result.wordId || !(occurredAt > 0 && Number.isFinite(new Date(occurredAt).getTime()))) return;
    const wordKey = dailyWordKey(word);
    if (!wordKey) return;
    const category: ClassicCategory = result.status === 'incorrect' ? 'shown'
      : result.hintUsed || usedDefinition ? 'guided' : result.hadMistake ? 'corrected' : 'first';
    const entry = { key: wordKey, text: word.text.trim(), category };
    publish({ day: getShanghaiDateString(occurredAt), entries: [entry], rounds: {}, legacy: 0 });
  }
  // Count the durable test event once, regardless of retries, tabs or the order of server replies.
  function complete(event: Pick<PendingSyncItem, 'userId' | 'id' | 'date' | 'testCount' | 'correctCount' | 'eligibleWordIds'>) {
    const { id, date, testCount, correctCount, eligibleWordIds } = event;
    if (event.userId !== userId || !isDictation(id) || !validCount(testCount) || testCount === 0
      || !validCount(correctCount) || correctCount > testCount) return;
    // Older pending rounds lack word IDs but still carry the original pre-reveal correct count.
    if (eligibleWordIds !== undefined && (!Array.isArray(eligibleWordIds) || eligibleWordIds.length !== correctCount)) return;
    publish({ day: date, entries: [], rounds: { [id]: eligibleWordIds?.length ?? correctCount }, legacy: 0 });
  }
  function reconcile(data: { user_id: string; day: string; total: number; rounds: DailyLog['rounds'] } | null, day: string) {
    if (!data || data.user_id !== userId || data.day !== day || !validRounds(data.rounds)
      || !Number.isSafeInteger(data.total) || data.total < 0) return;
    const legacy = data.total - roundTotal(data.rounds);
    if (legacy < 0) return;
    publish({ day, entries: [], rounds: data.rounds, legacy });
  }
  return { getSnapshot: () => current, subscribe, record, complete, reconcile };
}
