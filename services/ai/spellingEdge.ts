import { createDictionaryLookupCache } from '../dictionaryLookupCache.ts';
import type { SpellingResult } from './types.ts';

// Cache only the public spelling verdict and suggestion. Keep exact case for
// proper nouns, and never memoize a timeout or permissive service fallback.
export function createEdgeSpellingCheck(
  invoke: (word: string, signal: AbortSignal) => Promise<SpellingResult | null>,
  timeoutMs: number,
) {
  const lookup = createDictionaryLookupCache<SpellingResult>({
    timeoutMs, ttlMs: 5 * 60_000, negativeTtlMs: 0,
  });

  return (input: string, consumer?: AbortSignal) => {
    const word = input.trim();
    return lookup(word, async signal => {
      const data = await invoke(word, signal);
      if (data?.serviceError || typeof data?.isValid !== 'boolean') return null;
      return {
        isValid: data.isValid,
        suggestion: typeof data.suggestion === 'string' ? data.suggestion : undefined,
      };
    }, consumer);
  };
}
