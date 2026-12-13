import { supabase } from '../lib/supabaseClient.ts';

type LibraryImageRow = {
  id: string;
  text: string;
  language?: string | null;
  image_path?: string | null;
  readonly image_asset_id?: string | null;
  image_asset?: { status: string; public_url: string | null } | null;
  deleted?: boolean;
};

const MAX_KEYS = 500;
const MAX_FILTER_BYTES = 5_500;

function needsImage(row: LibraryImageRow) {
  return !row.deleted && !row.image_path && !row.image_asset_id && !row.image_asset?.public_url;
}

function* imageKeyBatches(words: Iterable<string>) {
  let keys: string[] = [];
  let bytes = 0;
  for (const word of words) {
    // PostgREST JS quotes commas/parentheses but does not escape embedded
    // quotes or backslashes. Skip malformed keys without spoiling the batch.
    if (word.length > MAX_FILTER_BYTES || /["\\\x00-\x1f\x7f\ud800-\udfff]/u.test(word)) continue;
    const token = /[(),]/.test(word) ? '"' + word + '"' : word;
    // Count the actual URL-encoded bytes including a separator, excluding "q=".
    const cost = new URLSearchParams({ q: token + ',' }).toString().length - 2;
    if (cost > MAX_FILTER_BYTES) continue;
    if (keys.length === MAX_KEYS || bytes + cost > MAX_FILTER_BYTES) {
      yield keys;
      keys = [];
      bytes = 0;
    }
    keys.push(word);
    bytes += cost;
  }
  if (keys.length) yield keys;
}

/** Resolve ready shared pictures for this view only. Never persist links on a library read. */
export async function resolveMissingImageUrls(
  rows: readonly LibraryImageRow[], assertCurrent: () => void,
): Promise<void> {
  assertCurrent();
  const byLanguage = new Map<string, Map<string, LibraryImageRow[]>>();
  for (const row of rows) {
    if (!needsImage(row)) continue;
    const language = row.language?.trim() || 'en';
    const text = row.text.toLowerCase().trim().replace(/\s+/g, ' ');
    if (!text || !/^[\w-]{1,10}$/.test(language)) continue;
    const words = byLanguage.get(language) ?? new Map<string, LibraryImageRow[]>();
    byLanguage.set(language, words);
    const group = words.get(text) ?? [];
    group.push(row);
    words.set(text, group);
  }

  for (const [language, words] of byLanguage) {
    for (const keys of imageKeyBatches(words.keys())) {
      assertCurrent();
      const { data, error } = await supabase.from('image_assets')
        .select('normalized_word,public_url').eq('status', 'ready').eq('language', language)
        .in('normalized_word', keys);
      assertCurrent();
      if (error) {
        // This is optional. Do not fan out on a timeout or rate limit.
        console.warn('[image-library] Shared image lookup failed:', error.message);
        return;
      }
      for (const { normalized_word, public_url } of data ?? []) {
        if (!public_url?.trim()) continue;
        for (const row of words.get(normalized_word) ?? []) {
          if (needsImage(row)) row.image_asset = { status: 'ready', public_url };
        }
      }
    }
  }
}
