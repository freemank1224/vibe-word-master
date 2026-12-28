/**
 * Browser-side local TTS fallback backed by the vendored tiny-voca runtime
 * (see vendor/tiny-voca/VENDOR-NOTE.md). Used when the MiniMax-backed online
 * pipeline is unavailable, and on demand via the AccountPanel "prefer local
 * TTS" toggle.
 *
 * Strategy:
 * - The ~7.6 MB `tiny-voca-js.gguf` model ships with the app at
 *   /models/tiny-voca-js.gguf and is mirrored into the Cache API on first use,
 *   so later sessions load it without hitting the network.
 * - Synthesized WAVs are session-only Blob URLs: they cannot be persisted to
 *   the localStorage URL cache (`audioCacheManager`), so consumers must treat
 *   `blob:` URLs as ephemeral and never write them to persistent storage.
 * - English only. Words use M2, dialogue lines can also use F2.
 */

import { createLazyResource } from '../utils/lazyResource.ts';
import type { LocalVoice, VocaRuntime } from '../vendor/tiny-voca/index.ts';

export const LOCAL_TTS_SOURCE_NAME = 'Local Tiny-Voca TTS';

const MODEL_URL = '/models/tiny-voca-js.gguf';
const MODEL_CACHE_NAME = 'vibe-tts-model';
const CACHE_READ_TIMEOUT = 1500;
const MODEL_FETCH_TIMEOUT = 15000;
const RUNTIME_TIMEOUT = 10000;
const PREFERRED_KEY = 'vibe_tts_local_preferred';
/** Speech-rate bounds for the AccountPanel slider: 0.5x (slowest) – 1x (native). */
export const LOCAL_TTS_MIN_SPEED = 0.5;
export const LOCAL_TTS_MAX_SPEED = 1;
export const LOCAL_TTS_DEFAULT_SPEED = 0.8;
const SPEED_KEY = 'vibe_tts_local_speed';
/** Session cache cap; each word WAV is ~30–100 KB, so this stays well under control. */
const MAX_SESSION_CACHE = 300;

type Synthesizer = (word: string, speed: number, voice?: LocalVoice) => Promise<ArrayBuffer>;

const fromRuntime = (runtime: VocaRuntime): Synthesizer => async (word, speed, voice) => {
  const { ids, stress } = runtime.phonemize(word);
  return runtime.toWav(runtime.synthesize(ids, stress, { speed, voice }));
};

// Cache Storage and dynamic imports have no abort API. Bound the wait as well
// as cancelling the download so the next attempt can start a fresh load.
async function withTimeout<T>(ms: number, load: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error('Local voice load timed out'));
    }, ms);
  });
  try { return await Promise.race([load(controller.signal), timeout]); }
  finally { clearTimeout(timer); }
}

// Keep the inline loader's model reference out of the worker's long-lived closures.
function loadInlineVoice(model: ArrayBuffer): Promise<Synthesizer> {
  return withTimeout(RUNTIME_TIMEOUT, async () => {
    const { createVocaRuntime } = await import('../vendor/tiny-voca/index.ts');
    return fromRuntime(await createVocaRuntime(model));
  });
}

async function initializeVoice(model: ArrayBuffer): Promise<Synthesizer> {
  if (typeof Worker !== 'undefined') {
    let worker: Worker | undefined;
    try {
      worker = new Worker(new URL('./localTtsWorker.ts', import.meta.url), { type: 'module' });
      const voice = worker;
      const closed = new AbortController();
      let ready = false;
      // A dead worker affects every queued request. Retire it once and let
      // subsequent calls share a single replacement through the lazy loader.
      const retire = () => {
        if (closed.signal.aborted) return;
        if (ready) loadRuntime = createLazyResource(loadSynthesizer);
        closed.abort();
        voice.terminate();
        worker = undefined;
      };
      voice.addEventListener('error', retire);
      voice.addEventListener('messageerror', retire);
      const request = (message: ArrayBuffer | { word: string; speed: number; voice?: LocalVoice }) => new Promise<ArrayBuffer>((resolve, reject) => {
        if (closed.signal.aborted) return reject(new Error('Local voice worker unavailable'));
        const { port1, port2 } = new MessageChannel();
        const cleanup = () => {
          clearTimeout(timer);
          port1.close();
          closed.signal.removeEventListener('abort', failed);
        };
        const failed = () => { cleanup(); reject(new Error('Local voice worker unavailable')); };
        const timer = setTimeout(retire, RUNTIME_TIMEOUT);
        closed.signal.addEventListener('abort', failed);
        port1.onmessageerror = retire;
        const initializing = message instanceof ArrayBuffer;
        port1.onmessage = ({ data }) => {
          // Never cache an empty or malformed reply as a successful recording.
          const valid = initializing
            ? data?.ready === true
            : data?.wav instanceof ArrayBuffer && data.wav.byteLength > 0;
          if (!valid && !data?.error) return retire();
          cleanup();
          if (data.error) reject(new Error(data.error));
          else resolve(data.wav);
        };
        // Keep a copy of the model until initialization succeeds in case the
        // worker script is blocked (e.g. CSP). WAV replies use transfer lists.
        try { voice.postMessage(message, [port2]); } catch { retire(); }
      });
      await request(model);
      ready = true;
      return (word, speed, voice) => request({ word, speed, voice });
    } catch (error) {
      worker?.terminate();
      console.warn('[LocalTTS] worker initialization failed, using inline synthesis:', error);
    }
  }
  return loadInlineVoice(model);
}

let bypassCachedModel = false;
let loadRuntime = createLazyResource(loadSynthesizer);

/** Dialogue owns the audio for its round. Keep sentences out of the shared word cache. */
export async function synthesizeDialogueWav(text: string, voice: LocalVoice): Promise<Blob> {
  const synthesize = await loadRuntime();
  return new Blob([await synthesize(text, getLocalTtsSpeed(), voice)], { type: 'audio/wav' });
}

/** word → synthesized WAV Blob, valid for this page session only. */
const sessionCache = new Map<string, Blob>();
const objectUrls = new WeakMap<Blob, string>();
const pending = new Map<string, Promise<Blob | null>>();

const releaseBlob = (blob: Blob) => {
  const url = objectUrls.get(blob);
  if (url) URL.revokeObjectURL(url);
  objectUrls.delete(blob);
};

const normalizeWord = (word: string): string => word.toLowerCase().trim();

/** A late media error must not evict a newer recording or another word's URL. */
export function discardLocalTtsUrl(word: string, url: string): void {
  const key = `${normalizeWord(word)}@${getLocalTtsSpeed()}`;
  const blob = sessionCache.get(key);
  if (!blob || objectUrls.get(blob) !== url) return;
  sessionCache.delete(key);
  releaseBlob(blob);
}

export const isLocalTtsSupportedLang = (lang?: string | null): boolean => {
  const normalized = (lang || 'en').toLowerCase();
  return normalized === 'en' || normalized.startsWith('en-');
};

export const isLocalTtsSupported = (): boolean => typeof window !== 'undefined';

async function validatedBytes(response: Response): Promise<ArrayBuffer> {
  if (!response.ok) throw new Error(`tiny-voca model fetch failed: HTTP ${response.status}`);
  const bytes = await response.arrayBuffer();
  if (new TextDecoder().decode(bytes.slice(0, 4)) !== 'GGUF') throw new Error('Invalid tiny-voca model');
  return bytes;
}

async function loadSynthesizer(): Promise<Synthesizer> {
  let cache: Cache | undefined;
  let cached: ArrayBuffer | undefined;
  try {
    if (typeof caches !== 'undefined') {
      cached = await withTimeout(CACHE_READ_TIMEOUT, async () => {
        cache = await caches.open(MODEL_CACHE_NAME);
        if (bypassCachedModel) return;
        const hit = await cache.match(MODEL_URL);
        return hit && validatedBytes(hit);
      });
    }
  } catch (error) {
    console.warn('[LocalTTS] no usable cached model:', error);
  }
  if (cached) {
    try { return await initializeVoice(cached); }
    catch (error) {
      // A truncated model may still have a GGUF header. Never depend on
      // Cache Storage completing its deletion before the next retry.
      bypassCachedModel = true;
      void Promise.resolve().then(() => cache.delete(MODEL_URL)).catch(() => {});
      throw error;
    }
  }
  // Keep fetch outside the cache error handler: an unavailable model must
  // trigger a fallback, not a second identical request for every word.
  const bytes = await withTimeout(MODEL_FETCH_TIMEOUT, async signal =>
    validatedBytes(await fetch(MODEL_URL, { signal, cache: bypassCachedModel ? 'reload' : 'default' })));
  const voice = await initializeVoice(bytes);
  if (cache) {
    // Only persist a working model. A slow write must not delay playback.
    void Promise.resolve().then(() =>
      cache.put(MODEL_URL, new Response(bytes, { headers: { 'Content-Type': 'application/octet-stream' } }))
    ).then(() => { bypassCachedModel = false; })
      .catch(error => console.warn('[LocalTTS] could not cache model:', error));
  }
  return voice;
}

/**
 * Pure synthesis: word → WAV Blob. No browser-only APIs, so it runs in Node
 * tests. Only successful results are cached. A transient failure must not
 * disable the word for the remainder of the page session.
 */
export const synthesizeLocalWav = async (word: string, lang: string = 'en'): Promise<Blob | null> => {
  if (!isLocalTtsSupportedLang(lang)) return null;
  const key = normalizeWord(word);
  if (!key) return null;

  const speed = getLocalTtsSpeed();
  const cacheKey = `${key}@${speed}`;
  const cached = sessionCache.get(cacheKey);
  if (cached) {
    sessionCache.delete(cacheKey);
    sessionCache.set(cacheKey, cached);
    return cached;
  }
  const existing = pending.get(cacheKey);
  if (existing) return existing;
  const work = generateWav(key, speed, cacheKey).finally(() => pending.delete(cacheKey));
  pending.set(cacheKey, work);
  return work;
};

async function generateWav(key: string, speed: number, cacheKey: string): Promise<Blob | null> {
  let synthesize: Synthesizer;
  try {
    synthesize = await loadRuntime();
  } catch (error) {
    // createLazyResource permits another attempt after a transient model load failure.
    console.warn('[LocalTTS] runtime unavailable:', error);
    return null;
  }

  try {
    const blob = new Blob([await synthesize(key, speed)], { type: 'audio/wav' });
    sessionCache.set(cacheKey, blob);
    if (sessionCache.size > MAX_SESSION_CACHE) {
      const oldest = sessionCache.keys().next().value;
      if (oldest !== undefined) {
        releaseBlob(sessionCache.get(oldest)!);
        sessionCache.delete(oldest);
      }
    }
    return blob;
  } catch (error) {
    console.warn('[LocalTTS] synthesis failed for', JSON.stringify(key), error);
    return null;
  }
}

/**
 * Synthesize `word` and resolve a session-only `blob:` URL of the WAV audio.
 * One URL per cached Blob. Eviction releases it and playback can reuse warmed media.
 */
export const synthesizeLocalTts = async (word: string, lang: string = 'en'): Promise<string | null> => {
  if (!isLocalTtsSupported()) return null;
  const blob = await synthesizeLocalWav(word, lang);
  if (!blob) return null;
  try {
    const url = objectUrls.get(blob) ?? URL.createObjectURL(blob);
    objectUrls.set(blob, url);
    return url;
  } catch (error) {
    console.warn('[LocalTTS] could not create blob URL:', error);
    return null;
  }
};

/** True once the model is loaded in this session (used by the settings UI). */
export const isLocalTtsReady = async (): Promise<boolean> => {
  try { await loadRuntime(); return true; } catch { return false; }
};

/** Pre-warm the runtime (e.g. when the user enables the local-TTS toggle). */
export const warmUpLocalTts = (): Promise<boolean> => isLocalTtsReady();

export const isLocalTtsPreferred = (): boolean => {
  try { return localStorage.getItem(PREFERRED_KEY) === 'true'; } catch { return false; }
};

export const setLocalTtsPreferred = (value: boolean): void => {
  try { localStorage.setItem(PREFERRED_KEY, String(value)); } catch { /* storage unavailable */ }
};

const clampSpeed = (value: number): number => {
  if (!Number.isFinite(value)) return LOCAL_TTS_DEFAULT_SPEED;
  return Math.min(LOCAL_TTS_MAX_SPEED, Math.max(LOCAL_TTS_MIN_SPEED, Math.round(value * 100) / 100));
};

/** Persisted speech rate in [0.5, 1]; defaults to 0.8x. */
export const getLocalTtsSpeed = (): number => {
  try {
    const raw = localStorage.getItem(SPEED_KEY);
    if (raw === null) return LOCAL_TTS_DEFAULT_SPEED;
    return clampSpeed(Number(raw));
  } catch { return LOCAL_TTS_DEFAULT_SPEED; }
};

export const setLocalTtsSpeed = (value: number): void => {
  try { localStorage.setItem(SPEED_KEY, String(clampSpeed(value))); } catch { /* storage unavailable */ }
};

/** Test hook: swap the runtime loader (skips fetch/Cache API) between tests. */
export const __setRuntimeLoaderForTests = (loader: () => Promise<VocaRuntime>): void => {
  loadRuntime = createLazyResource(async () => fromRuntime(await loader()));
};

/** Test hook: forget session state between tests. */
export const __resetLocalTtsForTests = (): void => {
  sessionCache.forEach(releaseBlob);
  sessionCache.clear();
};
