type StoredItem = { name: string; id: string | null; metadata?: { size?: unknown } | null };
type ListPage = (folder: string, offset: number, limit: number, signal: AbortSignal) => Promise<{
  data: StoredItem[] | null; error: unknown;
}>;

/** Count real objects including nested user folders, not just linked word images.
 * The Storage API lists a folder with null id. A partial result is never a total. */
export async function imageStorageStats(list: ListPage, signal: AbortSignal, maxPages = 64) {
  const limit = 1000;
  const folders = [''];
  let bytes = 0, count = 0, pages = 0;
  for (const folder of folders) {
    for (let offset = 0; ; offset += limit) {
      signal.throwIfAborted();
      if (++pages > maxPages) throw new Error('Storage listing budget exceeded');
      const { data, error } = await list(folder, offset, limit, signal);
      if (error || !Array.isArray(data)) throw new Error('Storage listing unavailable');
      for (const entry of data) {
        if (entry.id === null) {
          if (!entry.name || entry.name.includes('/') || folders.length >= maxPages) {
            throw new Error('Storage directory limit reached');
          }
          folders.push(folder ? folder + '/' + entry.name : entry.name);
          continue;
        }
        const raw = entry.metadata?.size;
        const size = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : raw;
        if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0) {
          throw new Error('Object size unavailable');
        }
        bytes += size;
        count++;
      }
      if (data.length < limit) break;
    }
  }
  return { imageStorageBytes: bytes, imageObjectCount: count, averageImageBytes: count ? bytes / count : 0 };
}

export function assetKey(text: string, language?: string | null) {
  return text.toLowerCase().trim().replace(/\s+/g, ' ') + '::' + (language?.trim() || 'en');
}

// A missing optional metric must not invalidate successful independent reads.
export async function optionalMetric<T>(name: string, read: () => Promise<T>): Promise<T | null> {
  try { return await read(); }
  catch { console.warn('[admin-console] Metric unavailable', name); return null; }
}

export function coverage(keys: Set<string> | null, active: Map<string, boolean>, includeLinked = false) {
  if (!keys) return { count: null, rate: null };
  let count = 0;
  for (const [key, linked] of active) {
    if ((includeLinked && linked) || keys.has(key)) count++;
  }
  return { count, rate: active.size ? 100 * count / active.size : 0 };
}
