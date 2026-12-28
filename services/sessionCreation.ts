import type { InputSession, WordEntry, WordMeaningOption } from '../types.ts';

type DraftWord = {
  tempId: string;
  text: string;
  language?: string;
  definition_cn?: string;
  definition_en?: string;
  meaning_options?: WordMeaningOption[];
  selected_meaning_key?: string;
};

export type SessionCreation = {
  // A local-only marker. Older backups and edits keep the existing merge policy.
  session: InputSession & { pendingCreate?: boolean };
  words: WordEntry[];
};

/** One editor instance owns the IDs even when both the request and local backup fail. */
export function createSessionIdentity(userId: string, addWordsEntry = true) {
  const id = crypto.randomUUID();
  const timestamp = Date.now();
  const wordIds = new Map<string, string>();
  return {
    userId,
    prepare(drafts: readonly DraftWord[]): SessionCreation {
      const words: WordEntry[] = [];
      const seen = new Set<string>();
      for (const draft of drafts) {
        if (seen.has(draft.text)) continue;
        seen.add(draft.text);
        const wordId = wordIds.get(draft.tempId) ?? crypto.randomUUID();
        wordIds.set(draft.tempId, wordId);
        words.push({
          id: wordId, sessionId: id, timestamp, text: draft.text,
          language: draft.language || 'en', tags: ['Custom'], planetManual: true, addWordsEntry,
          definition_cn: draft.definition_cn || null, definition_en: draft.definition_en || null,
          meaning_options: draft.meaning_options ?? [], selected_meaning_key: draft.selected_meaning_key ?? null,
          correct: false, tested: false, error_count: 0, last_tested: null, best_time_ms: null,
          deleted: false, phonetic: null, audio_url: null,
        });
      }
      return {
        session: { id, timestamp, libraryTag: 'Custom', wordCount: words.length,
          targetCount: drafts.length, deleted: false, syncStatus: 'pending', pendingCreate: true },
        words,
      };
    },
  };
}

export type SessionIdentity = ReturnType<typeof createSessionIdentity>;

type CreateTransport<T> = {
  existingTexts(texts: string[]): Promise<string[]>;
  insertSession(session: InputSession): Promise<'created' | 'existing'>;
  existingIds(ids: string[]): Promise<string[]>;
  insertWords(words: WordEntry[]): Promise<T[]>;
};

/**
 * Both the online attempt and the local queue call this insert-only path.
 * Only remove known duplicates from the pending snapshot before the first write.
 * An acknowledged session may have incomplete words or a lost response. Match by
 * ID (including tombstones), never by mutable metadata or the device clock.
 */
export async function saveNewSession<T>(draft: SessionCreation, sessionExists: boolean, io: CreateTransport<T>): Promise<T[]> {
  const { session } = draft;
  if (!session.pendingCreate || draft.words.some(word => word.sessionId !== session.id)) {
    throw new Error('待保存单词与新批次不匹配。');
  }
  if (!draft.words.length) return [];
  let missing = draft.words;
  if (!sessionExists) {
    const existing = new Set(await io.existingTexts(draft.words.map(word => word.text)));
    missing = draft.words.filter(word => !existing.has(word.text));
    if (!missing.length) return [];
    draft.words = missing;
    session.wordCount = missing.length;
    // Another tab or a retry after a failed local backup may have created
    // this batch since the initial read. The transport verifies ownership.
    sessionExists = (await io.insertSession(session)) === 'existing';
  }
  if (sessionExists) {
    const present = new Set(await io.existingIds(draft.words.map(word => word.id)));
    missing = missing.filter(word => !present.has(word.id));
  }
  if (!missing.length) return [];
  try {
    return await io.insertWords(missing);
  } catch (error) {
    // A concurrent retry may have inserted these words since the read. Never
    // acknowledge an unrelated uniqueness error or a partially written batch.
    if (!error || typeof error !== 'object' || !('code' in error) || error.code !== '23505') throw error;
    const found = new Set(await io.existingIds(missing.map(word => word.id)));
    if (missing.some(word => !found.has(word.id))) throw error;
    return [];
  }
}
