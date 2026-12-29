import type { CompletedTestWordResult, WordEntry } from '../types.ts';
import { normalizeSpelling } from './classicSpelling.ts';

export interface ClassicResultItem extends Omit<CompletedTestWordResult, 'id'> {
  word: WordEntry;
  hasUsedHint: boolean;
  usedDefinition: boolean;
  hadMistake: boolean;
  wasRevealed: boolean;
  requiresCopy?: boolean;
  submitted: boolean;
  wasDue: boolean;
  progressMessage?: string;
}

export type ClassicCategory = 'first' | 'corrected' | 'guided' | 'shown';

export function classicCategory(item: ClassicResultItem): ClassicCategory {
  if (item.wasRevealed || !item.correct || !item.submitted) return 'shown';
  if (item.hasUsedHint || item.usedDefinition) return 'guided';
  return item.hadMistake ? 'corrected' : 'first';
}

/** Use the original question snapshots, even if the live review schedule has already changed. */
export function summarizeClassic(items: readonly ClassicResultItem[]) {
  const counts = { first: 0, corrected: 0, guided: 0, shown: 0 };
  let attempted = 0, due = 0, reviewed = 0;
  for (const item of items) {
    counts[classicCategory(item)]++;
    if (item.submitted) attempted++;
    if (item.wasDue) {
      due++;
      if (item.submitted) reviewed++;
    }
  }
  // Do not pad a short list of revealed words with words that only needed a clue.
  const wanted = counts.shown ? 'shown' : 'guided';
  const practice: WordEntry[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    if (classicCategory(item) !== wanted) continue;
    const { word } = item;
    const key = (word.language || 'en').toLowerCase() + ':' + normalizeSpelling(word.text);
    if (seen.has(key)) continue;
    seen.add(key);
    practice.push(word);
    if (practice.length === 2) break;
  }
  const progress = items.find(item => !item.hadMistake && item.progressMessage)
    ?? items.find(item => item.progressMessage);
  return {
    counts, attempted, due, reviewed, practice, progress: progress?.progressMessage,
    correct: counts.first + counts.corrected + counts.guided,
  };
}

/** A visible model can be copied as many times as needed. Only a full match completes it. */
export function checkClassicCopy(word: WordEntry, raw: string) {
  const answer = normalizeSpelling(raw);
  if (!answer) return 'empty';
  if (/^en(?:-|$)/i.test(word.language || 'en') && /\p{Script=Han}/u.test(answer)) return 'ime';
  return answer === normalizeSpelling(word.text) ? 'correct' : 'retry';
}

/** Optional recall practice ends on the second distinct miss. */
export function checkClassicPractice(word: WordEntry, raw: string, firstMiss?: string) {
  const result = checkClassicCopy(word, raw);
  if (result !== 'retry' || !firstMiss) return result;
  return normalizeSpelling(raw) === normalizeSpelling(firstMiss) ? 'unchanged' : 'shown';
}
