import { createLazyResource } from '../utils/lazyResource.ts';
import { withinDeadline } from './dictionaryLookupCache.ts';
import type { WordEntry } from '../types.ts';

/**
 * Dictionary configuration - uses local pre-cleaned wordlist files
 * These files are stored in /public/dictionaries/wordlists/ as "gold standard"
 * Format: one word per line, lowercase, sorted, deduplicated
 */
export const DICTIONARY_CONFIG = [
  { name: 'Primary School (小学)', localPath: '/dictionaries/wordlists/primary.txt', tag: 'Primary', wordCount: 439 },
  { name: 'Junior High (初中)', localPath: '/dictionaries/wordlists/junior.txt', tag: 'Junior', wordCount: 1887 },
  { name: 'Senior High (高中)', localPath: '/dictionaries/wordlists/senior.txt', tag: 'Senior', wordCount: 3429 },
  { name: 'CET-4 (四级)', localPath: '/dictionaries/wordlists/cet4.txt', tag: 'CET-4', wordCount: 4551 },
  { name: 'CET-6 (六级)', localPath: '/dictionaries/wordlists/cet6.txt', tag: 'CET-6', wordCount: 2219 },
];

/**
 * Library verification result
 */
export interface LibraryVerificationResult {
  tag: string;
  name: string;
  isComplete: boolean;
  userWordCount: number;       // How many words user has with this tag
  sourceWordCount: number;     // How many words in source
  completionRate: number;      // Percentage (0-100)
  missingWords: string[];      // Sample of missing words (max 10)
  status: 'complete' | 'incomplete' | 'empty' | 'error';
}

type LibraryConfig = (typeof DICTIONARY_CONFIG)[number];
type LibraryWord = Pick<WordEntry, 'text' | 'tags' | 'deleted'>;

const download = (path: string) => withinDeadline(async signal => {
  const response = await fetch(path, { signal });
  if (!response.ok) throw new Error(`Word list request failed with ${response.status}`);
  const words = (await response.text()).split('\n').map(word => word.trim()).filter(Boolean);
  if (!words.length) throw new Error('Empty word list');
  return words;
}, 8_000);

// Only the five bundled source lists are shared across users. Failed
// downloads are retryable and a caller cannot mutate another caller's list.
const loaders = new Map(DICTIONARY_CONFIG.map(({ localPath }) => [
  localPath, createLazyResource(() => download(localPath)),
]));

export async function fetchLocalWordList(path: string): Promise<string[]> {
  try {
    const source = await (loaders.get(path)?.() ?? download(path));
    return source.slice();
  } catch (error) {
    console.warn('[fetchLocalWordList] Unable to read', path, error);
    return [];
  }
}

export function libraryError(tag: string): LibraryVerificationResult {
  return {
    tag, name: tag, isComplete: false, userWordCount: 0, sourceWordCount: 0,
    completionRate: 0, missingWords: [], status: 'error',
  };
}

export function summarizeLibrary(config: LibraryConfig, texts: string[], source: string[]): LibraryVerificationResult {
  if (!source.length) return libraryError(config.tag);
  const entries = new Set(texts.map(text => text.trim().toLowerCase()));
  let matched = 0;
  const missingWords: string[] = [];
  for (const word of source) {
    if (entries.has(word)) matched++;
    else if (missingWords.length < 10) missingWords.push(word);
  }
  const completionRate = Math.round(100 * matched / source.length);
  // Keep the public verification criterion distinct from the selector's
  // configurable minimum for displaying a library as installed.
  const isComplete = completionRate >= 95;
  return {
    tag: config.tag, name: config.name, userWordCount: texts.length, sourceWordCount: source.length,
    completionRate, isComplete, missingWords,
    status: !texts.length ? 'empty' : isComplete ? 'complete' : 'incomplete',
  };
}

export async function verifyLoadedLibraries(words: readonly LibraryWord[]): Promise<Record<string, LibraryVerificationResult>> {
  const byTag = new Map(DICTIONARY_CONFIG.map(({ tag }) => [tag, [] as string[]]));
  for (const word of words) {
    if (word.deleted || !word.tags?.length) continue;
    for (const tag of new Set(word.tags)) byTag.get(tag)?.push(word.text);
  }
  const results = await Promise.all(DICTIONARY_CONFIG.map(async (config): Promise<LibraryVerificationResult> => {
    const texts = byTag.get(config.tag)!;
    if (!texts.length) {
      return {
        tag: config.tag, name: config.name, status: 'empty', sourceWordCount: config.wordCount,
        userWordCount: 0, completionRate: 0, isComplete: false, missingWords: [],
      };
    }
    return summarizeLibrary(config, texts, await fetchLocalWordList(config.localPath));
  }));
  return Object.fromEntries(results.map(result => [result.tag, result]));
}

/** Keep saved selections on transient errors. Only select a newly imported
 * library once refreshed words meet the same threshold used by the menu. */
export function reconcileLibrarySelection(
  selected: Set<string>, results: Record<string, LibraryVerificationResult>,
  threshold: number, importedTag?: string,
): Set<string> {
  const next = new Set(selected);
  for (const tag of selected) {
    const result = results[tag];
    if (result && result.status !== 'error' && result.completionRate < threshold) next.delete(tag);
  }
  if (importedTag && results[importedTag]?.completionRate >= threshold) {
    next.delete('All');
    next.add(importedTag);
  }
  if (!next.size) next.add('Custom');
  return next.size === selected.size && [...next].every(tag => selected.has(tag)) ? selected : next;
}
