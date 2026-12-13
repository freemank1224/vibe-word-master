import type { WordEntry } from '../types.ts';

const CACHE_NAME = 'vibe-word-image-cache-v1';
const META_KEY = 'vibe_word_image_cache_meta_v1';

type CacheMeta = Record<string, {
  cacheKey: string;
  updatedAt: number;
}>;

const canUseBrowserCache = (): boolean => {
  try {
    return typeof window !== 'undefined' && typeof caches !== 'undefined' && typeof localStorage !== 'undefined';
  } catch {
    return false;
  }
};

const normalizeCacheKey = (text: string, language: string = 'en'): string => {
  return `${language.toLowerCase()}::${text.trim().toLowerCase().replace(/\s+/g, ' ')}`;
};

const getRequestUrl = (cacheKey: string): string => {
  return new URL(`/__vibe_word_image_cache__/${encodeURIComponent(cacheKey)}`, window.location.href).href;
};

// The library reads many images in one turn. Parse a metadata snapshot once,
// but still observe writes/clears by another tab on the next read.
let lastMeta: { raw: string; value: CacheMeta } | undefined;
const readMeta = (): CacheMeta => {
  if (!canUseBrowserCache()) return {};
  try {
    const raw = localStorage.getItem(META_KEY);
    if (!raw) { lastMeta = undefined; return {}; }
    if (lastMeta?.raw === raw) return lastMeta.value;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    lastMeta = { raw, value: parsed };
    return lastMeta.value;
  } catch {
    return {};
  }
};

const writeMeta = (meta: CacheMeta): void => {
  if (!canUseBrowserCache()) return;
  try {
    const raw = JSON.stringify(meta);
    localStorage.setItem(META_KEY, raw);
    lastMeta = { raw, value: meta };
  } catch {
  }
};

const blobToDataUrl = (blob: Blob): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to convert blob to data URL'));
    reader.readAsDataURL(blob);
  });
};

export const getCachedImageWordIds = (): Set<string> => {
  const meta = readMeta();
  return new Set(Object.keys(meta));
};

export const hasCachedImageForWord = (wordId: string): boolean => {
  if (!wordId) return false;
  const meta = readMeta();
  return !!meta[wordId];
};

export const cacheGeneratedImageForWord = async (
  word: Pick<WordEntry, 'id' | 'text' | 'language'>,
  imageDataUrl: string
): Promise<boolean> => {
  if (!canUseBrowserCache()) return false;
  if (!word.id || !word.text || !imageDataUrl) return false;

  try {
    const cacheKey = normalizeCacheKey(word.text, word.language || 'en');
    const request = new Request(getRequestUrl(cacheKey));
    const blob = await (await fetch(imageDataUrl)).blob();
    const response = new Response(blob, {
      headers: {
        'Content-Type': blob.type || 'image/png',
        'X-Word-Id': word.id,
        'X-Updated-At': String(Date.now()),
      },
    });

    const cache = await caches.open(CACHE_NAME);
    await cache.put(request, response);

    const meta = { ...readMeta() };
    meta[word.id] = {
      cacheKey,
      updatedAt: Date.now(),
    };
    writeMeta(meta);

    return true;
  } catch (error) {
    console.warn('[image-cache] Failed to cache generated image:', error);
    return false;
  }
};

let opening: Promise<Cache> | undefined;
const pending = new Map<string, Promise<string | null>>();

async function loadCachedDataUrl(cacheKey: string): Promise<string | null> {
  try {
    const cache = await (opening ??= caches.open(CACHE_NAME).finally(() => { opening = undefined; }));
    const matched = await cache.match(getRequestUrl(cacheKey));
    return matched ? await blobToDataUrl(await matched.blob()) : null;
  } catch (error) {
    console.warn('[image-cache] Failed to read cached image:', error);
    return null;
  }
}

export const getCachedImageDataUrl = (wordId: string): Promise<string | null> => {
  const item = wordId && readMeta()[wordId];
  if (!item || !item.cacheKey) return Promise.resolve(null);

  const key = JSON.stringify([item.cacheKey, item.updatedAt]);
  const existing = pending.get(key);
  if (existing) return existing;
  const result = loadCachedDataUrl(item.cacheKey).finally(() => pending.delete(key));
  pending.set(key, result);
  return result;
};
