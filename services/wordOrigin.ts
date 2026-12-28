import type { WordEntry } from '../types.ts';

/** Origins are fixed at insertion. Neither an edited tag nor a legacy manual flag
 * proves that the learner started a new Add Words batch. */
export function insertionOrigin(word: Pick<WordEntry, 'planetManual' | 'addWordsEntry'>) {
  const manual = word.planetManual === true;
  return { planet_manual: manual, add_words_entry: manual && word.addWordsEntry === true };
}

export function readWordOrigin(row: Record<string, unknown>) {
  const manual = row.planet_manual === true;
  return {
    ...(manual ? { planetManual: true } : {}),
    ...(typeof row.add_words_entry === 'boolean' ? { addWordsEntry: manual && row.add_words_entry } : {}),
  };
}

/** Older deployments may have one or neither column. Retry only a missing
 * column error and strip only that column, preserving the other provenance. */
export async function insertWithOriginFallback<T extends { error?: { code: string; message: string } | null }>(
  rows: Record<string, unknown>[],
  write: (items: Record<string, unknown>[]) => PromiseLike<T>,
): Promise<T> {
  let payload = rows;
  for (;;) {
    const result = await write(payload);
    const { error } = result;
    if (!error || !['42703', 'PGRST204'].includes(error.code)) return result;
    const column = error.message.match(/\b(add_words_entry|planet_manual)\b/)?.[1];
    if (!column || !payload.some(row => Object.hasOwn(row, column))) return result;
    payload = payload.map(({ [column]: _unsupported, ...rest }) => rest);
  }
}
