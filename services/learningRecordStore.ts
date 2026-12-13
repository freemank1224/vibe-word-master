import type { WordEntry } from '../types.ts';
import { emptyLearningPatch, normalizeLearningEvent, normalizeLearningPatch, projectLearningEvents, sameLearningEvent } from './learningReplay.ts';
import type { LearningEvent, LearningPatch, LearningReplayWord } from './learningReplay.ts';
export type { LearningPatch } from './learningReplay.ts';

export interface LearningResult {
  submitted?: boolean;
  usedDefinition?: boolean;
  wordId: string;
  status: 'correct' | 'incorrect' | 'skipped' | 'unattempted';
  hintUsed: boolean;
  hadMistake: boolean;
  durationMs?: number | null;
  /** Preserve classic-mode fractional scoring while sharing the recall scheduler. */
  score?: number;
  errorDelta?: number;
}
export interface StoredLearningWord { patch: LearningPatch; eventId: string; pending: boolean; revision: number; }
export interface StoredLearningEvent { event: LearningEvent; pending: boolean; }
export interface LearningJournal {
  version: 2;
  words: Record<string, StoredLearningWord>;
  bases: Record<string, LearningPatch>;
  /** A newer fetched projection can seed immediate feedback before replay sync. */
  checkpoints: Record<string, LearningPatch>;
  events: Record<string, StoredLearningEvent>;
  rounds: Record<string, number>;
}
export type LearningStorage = Pick<Storage, 'getItem' | 'setItem'>;
// Read the original account key without modifying it, including on rollback.
const legacyKey = (userId: string) => `vibe_learning_v1:${userId}`;
const empty = (): LearningJournal => ({ version: 2, words: {}, bases: {}, checkpoints: {}, events: {}, rounds: {} });
const dictionary = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const validTime = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;
const own = (value: object, name: string) => Object.hasOwn(value, name);
const set = <T>(value: Record<string, T>, name: string, item: T) => Object.defineProperty(value, name, { value: item, writable: true, configurable: true, enumerable: true });

function readLegacy(value: unknown): LearningJournal {
  if (!dictionary(value) || !dictionary(value.words) || !dictionary(value.rounds) || ![1, 2].includes(Number(value.version))) throw new Error('学习记录格式异常，请保留本机数据后重试。');
  const journal = empty();
  for (const [roundId, at] of Object.entries(value.rounds)) {
    if (!validTime(at)) throw new Error('学习局记录时间异常。');
    set(journal.rounds, roundId, at);
  }
  for (const [wordId, stored] of Object.entries(value.words)) {
    if (!dictionary(stored) || typeof stored.eventId !== 'string' || !stored.eventId || typeof stored.pending !== 'boolean') throw new Error('本地学习进度格式异常。');
    const patch = normalizeLearningPatch(stored.patch);
    const revision = stored.revision ?? 0;
    if (!Number.isSafeInteger(revision) || (revision as number) < 0) throw new Error('本地学习版本异常。');
    set(journal.words, wordId, { patch, eventId: stored.eventId, pending: stored.pending, revision: revision as number });
    if (value.version === 1) {
      set(journal.bases, wordId, stored.pending ? emptyLearningPatch() : patch);
      if (stored.pending) {
        if (!validTime(patch.last_tested)) throw new Error('旧学习记录缺少时间，不能安全同步。');
        const event = normalizeLearningEvent({ event_id: stored.eventId, word_id: wordId, occurred_at: patch.last_tested,
          kind: 'legacy_snapshot', outcome: patch.review_state?.lastOutcome ?? (patch.correct ? 'independent' : 'incorrect'), duration_ms: null, snapshot: patch });
        set(journal.events, event.event_id, { event, pending: true });
      }
    }
  }
  if (value.version === 2) {
    if (!dictionary(value.bases) || !dictionary(value.events)) throw new Error('学习事件日志格式异常。');
    for (const [wordId, base] of Object.entries(value.bases)) set(journal.bases, wordId, normalizeLearningPatch(base));
    if (value.checkpoints != null && !dictionary(value.checkpoints)) throw new Error('本地学习检查点格式异常。');
    for (const [wordId, patch] of Object.entries(value.checkpoints ?? {})) set(journal.checkpoints, wordId, normalizeLearningPatch(patch));
    for (const [eventId, stored] of Object.entries(value.events)) {
      if (!dictionary(stored) || typeof stored.pending !== 'boolean') throw new Error('本地学习事件状态异常。');
      const event = normalizeLearningEvent(stored.event);
      if (event.event_id !== eventId || !own(journal.bases, event.word_id)) throw new Error('本地学习事件归属异常。');
      set(journal.events, eventId, { event, pending: stored.pending });
    }
    for (const wordId of Object.keys(journal.words)) {
      if (!own(journal.bases, wordId)) throw new Error('本地学习记录缺少重放基线。');
    }
  }
  return journal;
}

// Layer V3 over the untouched V1/V2 data. An older tab can continue reading
// its original format. Each answer or round commits with one atomic write.
// The seal is explicit so changing the target size never changes how we read.
const pageSize = 24 * 1024;
const pageKey = (userId: string, page: number) => `vibe_learning_v3:${page}:${userId}`;
interface Changes {
  bases: LearningJournal['bases'];
  checkpoints: Record<string, LearningPatch | null>;
  revisions: Record<string, number>;
  rounds: LearningJournal['rounds'];
  // A null entry acknowledges an immutable event stored on a previous page.
  events: Record<string, StoredLearningEvent | null>;
}
const changes = (): Changes => ({ bases: {}, checkpoints: {}, revisions: {}, rounds: {}, events: {} });
interface State {
  userId: string;
  journal: LearningJournal;
  byWord: Map<string, StoredLearningEvent[]>;
  pending: Map<string, LearningEvent>;
  page: number;
  tail: Changes;
  raw: string | null;
}
const cache = new WeakMap<LearningStorage, State>();
// Another tab may still be running a prior release that writes V1/V2.
if (typeof window !== 'undefined') window.addEventListener?.('storage', event => {
  if (event.storageArea && (!event.key || event.key.startsWith('vibe_learning_'))) cache.delete(event.storageArea);
});

function index(state: State, stored: StoredLearningEvent) {
  const { word_id, event_id } = stored.event;
  const entries = state.byWord.get(word_id) ?? [];
  entries.push(stored);
  state.byWord.set(word_id, entries);
  if (stored.pending) state.pending.set(event_id, stored.event);
}

const isLater = (a: LearningEvent, b: LearningEvent) => a.occurred_at > b.occurred_at ||
  (a.occurred_at === b.occurred_at && a.event_id > b.event_id);

function rebuild(state: State, wordId: string, revision: number, appendOnly = false) {
  const journal = state.journal;
  const entries = state.byWord.get(wordId);
  if (!entries?.length || !own(journal.bases, wordId)) throw new Error('本地学习记录缺少重放基线或事件。');
  const previous = journal.words[wordId];
  const priorEvent = previous && journal.events[previous.eventId]?.event;
  const added = entries[entries.length - 1].event;
  // An answer or round appends at most one event per word. Reuse the last
  // projection only when the baseline, revision and chronological order agree.
  if (appendOnly && priorEvent && previous.revision === revision && isLater(added, priorEvent)) {
    set(journal.words, wordId, {
      patch: projectLearningEvents(previous.patch, [added]), eventId: added.event_id, pending: true, revision,
    });
    return;
  }
  const latest = entries.reduce((a, b) => isLater(a.event, b.event) ? a : b);
  set(journal.words, wordId, {
    patch: own(journal.checkpoints, wordId)
      ? projectLearningEvents(journal.checkpoints[wordId], entries.filter(value => value.pending).map(value => value.event))
      : projectLearningEvents(journal.bases[wordId], entries.map(value => value.event)),
    eventId: latest.event.event_id, pending: entries.some(value => value.pending), revision,
  });
}

// Rebuild each affected projection only once, even on a cold multi-page read.
function merge(state: State, delta: Changes, touched: Map<string, number>) {
  const { journal } = state;
  const touch = (id: string) => {
    if (!touched.has(id)) touched.set(id, journal.words[id]?.revision ?? 0);
  };
  for (const [id, at] of Object.entries(delta.rounds)) {
    if (!validTime(at)) throw new Error('学习局记录时间异常。');
    set(journal.rounds, id, at);
  }
  for (const [id, patch] of Object.entries(delta.bases)) {
    set(journal.bases, id, normalizeLearningPatch(patch));
    touch(id);
  }
  for (const [id, patch] of Object.entries(delta.checkpoints)) {
    if (patch === null) delete journal.checkpoints[id];
    else set(journal.checkpoints, id, normalizeLearningPatch(patch));
    touch(id);
  }
  for (const [id, revision] of Object.entries(delta.revisions)) {
    if (!Number.isSafeInteger(revision) || revision < 0) throw new Error('本地学习版本异常。');
    touched.set(id, Math.max(revision, touched.get(id) ?? journal.words[id]?.revision ?? 0));
  }
  for (const [id, stored] of Object.entries(delta.events)) {
    if (stored === null) {
      if (!own(journal.events, id)) throw new Error('本地学习记录缺少已确认事件。');
      journal.events[id].pending = false;
      state.pending.delete(id);
      touch(journal.events[id].event.word_id);
      continue;
    }
    if (!dictionary(stored) || typeof stored.pending !== 'boolean') throw new Error('本地学习事件状态异常。');
    const event = normalizeLearningEvent(stored.event);
    if (event.event_id !== id || !own(journal.bases, event.word_id)) throw new Error('本地学习事件归属异常。');
    if (own(journal.events, id)) {
      // An older tab may have received the same event during cloud replay.
      const other = journal.events[id];
      if (!sameLearningEvent(other.event, event)) throw new Error('同一学习事件编号对应了不同内容。');
      if (!stored.pending) {
        other.pending = false;
        state.pending.delete(id);
      }
      touch(event.word_id);
      continue;
    }
    const entry = { event, pending: stored.pending };
    set(journal.events, id, entry);
    index(state, entry);
    touch(event.word_id);
  }
}

function open(userId: string, storage: LearningStorage): State {
  if (!userId) throw new Error('需要登录后读取学习记录。');
  const current = cache.get(storage);
  if (current?.userId === userId && current.raw === storage.getItem(pageKey(userId, current.page)) &&
      (current.raw !== null || !current.page || storage.getItem(pageKey(userId, current.page - 1)) !== null)) return current;
  const state: State = { userId, journal: empty(), byWord: new Map(), pending: new Map(), page: 0, tail: changes(), raw: null };
  const legacy = storage.getItem(legacyKey(userId));
  if (legacy !== null) {
    state.journal = readLegacy(JSON.parse(legacy));
    for (const entry of Object.values(state.journal.events)) index(state, entry);
  }
  const touched = new Map<string, number>();
  for (;; state.page++) {
    const raw = storage.getItem(pageKey(userId, state.page));
    if (raw === null) break;
    const value = JSON.parse(raw);
    if (value?.version !== 3 || value.page !== state.page || typeof value.sealed !== 'boolean' ||
        !dictionary(value.delta) || !Object.keys(changes()).every(k => dictionary(value.delta[k]))) {
      throw new Error('学习事件日志格式异常。');
    }
    merge(state, value.delta, touched);
    if (!value.sealed) {
      state.raw = raw;
      state.tail = value.delta;
      break;
    }
  }
  for (const [id, revision] of touched) rebuild(state, id, revision);
  cache.set(storage, state);
  return state;
}

function write(state: State, delta: Changes, storage: LearningStorage, appendOnly = false) {
  // Discard the mutable view first. Any validation/quota failure reloads the last durable state.
  cache.delete(storage);
  const touched = new Map<string, number>();
  merge(state, delta, touched);
  for (const [id, revision] of touched) rebuild(state, id, revision, appendOnly);
  const tail = state.tail;
  for (const [id, entry] of Object.entries(delta.events)) {
    if (entry === null && own(tail.events, id) && tail.events[id]) tail.events[id].pending = false;
    else set(tail.events, id, entry);
  }
  for (const field of ['bases', 'checkpoints', 'revisions', 'rounds'] as const) {
    for (const [id, value] of Object.entries(delta[field])) set(tail[field], id, value);
  }
  const page = { version: 3, page: state.page, sealed: false, delta: tail };
  let raw = JSON.stringify(page);
  if (raw.length >= pageSize) {
    page.sealed = true;
    raw = JSON.stringify(page);
  }
  const id = pageKey(state.userId, state.page);
  // Browser tabs share the tail. Refuse to overwrite a change observed during
  // projection; the next attempt reloads and deduplicates the same event ID.
  if (typeof Storage !== 'undefined' && storage instanceof Storage && storage.getItem(id) !== state.raw) {
    throw new Error('另一页面更新了学习进度，请重试。');
  }
  storage.setItem(id, raw);
  if (page.sealed) {
    state.page++;
    state.tail = changes();
    state.raw = null;
  } else state.raw = raw;
  cache.set(storage, state);
}

export function readLearningJournal(userId: string, storage: LearningStorage = localStorage): LearningJournal {
  return structuredClone(open(userId, storage).journal);
}

export function pendingLearningEvents(userId: string, storage: LearningStorage, candidates?: LearningEvent[]): LearningEvent[] {
  const { pending } = open(userId, storage);
  if (candidates) return candidates.filter(event => pending.has(event.event_id));
  return structuredClone([...pending.values()]);
}

function append(journal: LearningJournal, delta: Changes, word: WordEntry, event: LearningEvent) {
  const existing = own(journal.events, event.event_id) ? journal.events[event.event_id] : undefined;
  if (existing) {
    if (!sameLearningEvent(existing.event, event)) throw new Error('同一学习事件编号对应了不同内容。');
    return false;
  }
  if (!own(journal.bases, word.id)) set(delta.bases, word.id, normalizeLearningPatch(word));
  const previous = own(journal.words, word.id) ? journal.words[word.id] : undefined;
  if (previous && (word.learning_revision || 0) > previous.revision && !previous.pending) {
    set(delta.checkpoints, word.id, normalizeLearningPatch(word));
    set(delta.revisions, word.id, word.learning_revision!);
  }
  set(delta.events, event.event_id, { event, pending: true });
  return true;
}

function resultEvent(result: LearningResult, eventId: string, occurredAt: number): LearningEvent | null {
  if (result.status === 'skipped' || result.status === 'unattempted') return null;
  if (!['correct', 'incorrect'].includes(result.status)) throw new Error('学习作答状态无效。');
  return normalizeLearningEvent({
    event_id: eventId, word_id: result.wordId, occurred_at: occurredAt, kind: 'answer',
    outcome: result.status === 'incorrect' ? 'incorrect' : result.hintUsed || result.hadMistake ? 'assisted' : 'independent',
    duration_ms: result.durationMs ?? null, score: result.score, error_delta: result.errorDelta,
    submitted: result.submitted ?? true, used_definition: result.usedDefinition ?? false,
  });
}

export function overlayLearningProgress(userId: string, words: WordEntry[], storage: LearningStorage = localStorage): WordEntry[] {
  return applyJournal(open(userId, storage).journal, words);
}

// The snapshot was validated on read and written synchronously. Use the
// acknowledged data directly instead of parsing the full history again.
function applyJournal(journal: LearningJournal, words: WordEntry[]): WordEntry[] {
  return words.map(word => {
    const local = own(journal.words, word.id) ? journal.words[word.id] : undefined;
    if (!local) return word;
    const cloudRevision = word.learning_revision || 0;
    // Pending events stay visible until the server merges them. An acknowledged older
    // projection must not hide a newer revision fetched from a second device.
    const useLocal = local.pending || local.revision > cloudRevision ||
      (local.revision === cloudRevision && (local.patch.last_tested || 0) >= (word.last_tested || 0));
    return useLocal ? { ...word, ...normalizeLearningPatch(local.patch), learning_revision: Math.max(cloudRevision, local.revision) } : word;
  });
}

/** Persist the actual resolved answer, not a guessed delta from a final snapshot. */
export function persistLearningAttempt(userId: string, word: WordEntry, result: LearningResult, eventId: string, occurredAt: number, storage: LearningStorage = localStorage): WordEntry {
  if (word.id !== result.wordId || word.deleted) throw new Error('学习事件与单词不匹配。');
  const event = resultEvent(result, eventId, occurredAt);
  if (!event) return word;
  const state = open(userId, storage);
  const { journal } = state;
  const delta = changes();
  if (append(journal, delta, word, event)) write(state, delta, storage, true);
  return applyJournal(journal, [word])[0];
}

/** Compatibility for callers/V1 data that only possess a final snapshot. */
export function persistLearningPatch(userId: string, wordId: string, patch: LearningPatch, eventId: string, storage: LearningStorage = localStorage): void {
  const normalized = normalizeLearningPatch(patch);
  const event = normalizeLearningEvent({ event_id: eventId, word_id: wordId, occurred_at: normalized.last_tested,
    kind: 'legacy_snapshot', outcome: normalized.review_state?.lastOutcome ?? (normalized.correct ? 'independent' : 'incorrect'), duration_ms: null, snapshot: normalized });
  const state = open(userId, storage);
  const { journal } = state;
  const delta = changes();
  if (append(journal, delta, { id: wordId, ...emptyLearningPatch() } as WordEntry, event)) write(state, delta, storage, true);
}

export function recordLearningRound(userId: string, roundId: string, occurredAt: number, results: LearningResult[], words: WordEntry[], storage: LearningStorage = localStorage): WordEntry[] {
  if (!userId || !roundId || !validTime(occurredAt)) throw new Error('学习记录缺少用户、局编号或有效时间。');
  const state = open(userId, storage);
  const { journal } = state;
  const delta = changes();
  if (own(journal.rounds, roundId)) return applyJournal(journal, words);
  const source = new Map(words.map(word => [word.id, word]));
  const seen = new Set<string>();
  for (const result of results) {
    if (seen.has(result.wordId)) continue;
    seen.add(result.wordId);
    const word = source.get(result.wordId);
    if (!word || word.deleted) continue;
    const event = resultEvent(result, `${roundId}:${word.id}`, occurredAt);
    if (event) append(journal, delta, word, event);
  }
  set(delta.rounds, roundId, occurredAt);
  write(state, delta, storage, true);
  return applyJournal(journal, words);
}

/** Accept only a committed server revision. New local events arriving mid-upload remain pending. */
export function acknowledgeLearningReplay(userId: string, replay: LearningReplayWord, storage: LearningStorage = localStorage): LearningPatch {
  const state = open(userId, storage);
  const { journal } = state;
  const delta = changes();
  const currentRevision = journal.words[replay.word_id]?.revision ?? 0;
  if (replay.revision < currentRevision) return normalizeLearningPatch(journal.words[replay.word_id].patch);
  const base = normalizeLearningPatch(replay.base);
  if (JSON.stringify(base) !== JSON.stringify(journal.bases[replay.word_id])) set(delta.bases, replay.word_id, base);
  if (own(journal.checkpoints, replay.word_id)) set(delta.checkpoints, replay.word_id, null);
  set(delta.revisions, replay.word_id, replay.revision);
  for (const event of replay.events) {
    if (event.word_id !== replay.word_id) throw new Error('云端学习事件归属异常。');
    const existing = own(journal.events, event.event_id) ? journal.events[event.event_id] : undefined;
    if (existing && !sameLearningEvent(existing.event, event)) throw new Error('云端事件与本机记录不一致，记录已保留。');
    if (!existing) set(delta.events, event.event_id, { event: normalizeLearningEvent(event), pending: false });
    else if (existing.pending) set(delta.events, event.event_id, null);
  }
  write(state, delta, storage);
  return normalizeLearningPatch(journal.words[replay.word_id].patch);
}

/** Legacy acknowledgement API; acknowledges that event only, never a newer answer. */
export function markLearningWordSynced(userId: string, wordId: string, eventId: string, storage: LearningStorage = localStorage): void {
  const state = open(userId, storage);
  if (state.pending.get(eventId)?.word_id !== wordId) return;
  const delta = changes();
  set(delta.events, eventId, null);
  write(state, delta, storage);
}
