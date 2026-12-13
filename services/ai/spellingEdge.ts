import { createDictionaryLookupCache } from '../dictionaryLookupCache.ts';
import type { SpellingResult } from './types.ts';

function verdict(result: SpellingResult | null): SpellingResult | null {
  if (result?.serviceError || typeof result?.isValid !== 'boolean') return null;
  return {
    isValid: result.isValid,
    suggestion: typeof result.suggestion === 'string' ? result.suggestion : undefined,
  };
}

// Local misses require an explicit verdict. The entry form offers a manual
// override on serviceError, without calling an unchecked spelling correct.
export async function checkRemoteSpelling(
  check: () => Promise<SpellingResult | null>,
): Promise<SpellingResult> {
  const result = await check().catch(() => null);
  return verdict(result) ?? { isValid: false, serviceError: true };
}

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
    return lookup(word, async signal => verdict(await invoke(word, signal)), consumer);
  };
}
