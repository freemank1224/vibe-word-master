/** Object names are raw storage keys. The storage SDK encodes their public URL. */
export function recordingKeyStem(normalizedWord: string): string {
  if (/^[a-z0-9 _.'()=!-]+$/i.test(normalizedWord)) return normalizedWord;
  // Keep slashes, URL delimiters and non-ASCII bytes out of object keys.
  // A separate prefix prevents collisions with literal words made of hex digits.
  const bytes = new TextEncoder().encode(normalizedWord);
  return 'encoded/' + Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Old uploads encoded the word before handing it to Storage. The object was
 * saved with spaces or "=" but getPublicUrl encoded the percent signs again.
 * Match only the original filename for this word in our public bucket. Never
 * decode arbitrary URLs, query strings, path separators or literal "%" text.
 */
export function resolveRecordingUrl(url: string, normalizedWord: string, projectUrl?: string | null): string {
  if (!projectUrl || !url.includes('%25')) return url;
  const encoded = encodeURIComponent(normalizedWord);
  // Only escapes used by safe word punctuation, e.g. "yes, please".
  if (/%(?!20|3D|2C|26|2B|3A)/.test(encoded)) return url;
  const base = projectUrl.replace(/\/+$/, '') + '/storage/v1/object/public/word-audio/en/';
  const legacy = base + encodeURIComponent(encoded);
  if (!url.startsWith(legacy)) return url;
  const suffix = url.slice(legacy.length);
  if (!/^_English_CalmWoman_\d+_\d+\.(mp3|wav|flac)$/.test(suffix)) return url;
  return base + encoded + suffix;
}
