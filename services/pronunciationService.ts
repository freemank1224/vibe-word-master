/**
 * Minimax-backed Pronunciation Service
 *
 * Strategy:
 * 1) a prepared recording (including a confirmed offline fallback)
 * 2) direct Storage CDN URL (word.audio_url), then the persistent URL cache
 * 3) Supabase Edge Function /pronunciation (global dedup + generation)
 * 4) local tiny-voca synthesis in the browser (offline / MiniMax unavailable,
 *    or forced via the AccountPanel "prefer local TTS" toggle)
 * 5) system WebSpeech as the last resort
 */

import { buildPronunciationCandidates, safePronunciationUrl } from './pronunciationSources.ts';
import { audioCacheManager } from './audioCache.ts';
import { WORD_LEARNING_CONFIG } from '../config/wordLearningConfig.ts';
import { discardLocalTtsUrl, getLocalTtsSpeed, LOCAL_TTS_SOURCE_NAME, isLocalTtsPreferred, isLocalTtsSupportedLang, synthesizeLocalTts } from './localTtsService.ts';

export interface PronunciationSource {
  name: string;
  getAudioUrl: (word: string, lang?: string) => Promise<string | null>;
  priority: number;
}

const stripTransientQueryParams = (url: string): string => {
  return url
    .replace(/([?&])_retry=\d+(&)?/g, (match, prefix, suffix) => (suffix ? prefix : ''))
    .replace(/([?&])_ts=\d+(&)?/g, (match, prefix, suffix) => (suffix ? prefix : ''))
    .replace(/[?&]$/, '');
};

const getSupabaseUrl = (): string | null => {
  // process.env.SUPABASE_URL is statically replaced by vite.config.ts `define` at build time.
  const url = process.env.SUPABASE_URL || '';
  if (url) return url;
  // localStorage cache as last resort (populated elsewhere if needed)
  if (typeof window !== 'undefined') {
    try { return localStorage.getItem('vibe_supabase_url'); } catch { return null; }
  }
  return null;
};

/** Shared recording lookup for lessons and cancellable game players. */
export const getRecordedPronunciationUrls = (word: string, directUrl?: string | null, lang = 'en'): string[] => {
  let cachedUrl: string | null = null;
  try { cachedUrl = audioCacheManager.get(word, lang); } catch { /* Optional persistent cache. */ }
  return buildPronunciationCandidates({ word, lang, directUrl, cachedUrl,
    supabaseUrl: getSupabaseUrl(), uniquenessMode: WORD_LEARNING_CONFIG.pronunciation.uniquenessMode });
};

export const rememberRecordedPronunciation = (word: string, url: string, lang = 'en'): void => {
  audioCacheManager.set(word, lang, stripTransientQueryParams(url), 'Project pronunciation recording');
};

const supabaseProxySource: PronunciationSource = {
  name: 'Supabase Minimax Proxy',
  priority: 0,
  getAudioUrl: async (word: string, lang: string = 'en') => buildPronunciationCandidates({
    word, lang, supabaseUrl: getSupabaseUrl(), uniquenessMode: WORD_LEARNING_CONFIG.pronunciation.uniquenessMode,
  })[0] ?? null,
};

const tinyVocaSource: PronunciationSource = {
  name: LOCAL_TTS_SOURCE_NAME,
  priority: 100,
  getAudioUrl: async (word: string, lang: string = 'en') => synthesizeLocalTts(word, lang),
};

const webSpeechFallback: PronunciationSource = {
  name: 'Browser TTS Fallback',
  priority: 999,
  getAudioUrl: async () => null,
};

const sources: PronunciationSource[] = [supabaseProxySource, tinyVocaSource, webSpeechFallback];

const DEFAULT_TIMEOUT = 8000;
const MAX_PREPARED = 300;
const DIRECT_SOURCE = 'Storage CDN (direct)';
const failure = { success: false, sourceUsed: 'None' };
interface Recording {
  audio: HTMLAudioElement;
  sourceUsed: string;
  // Include failed preloads so a later playback error continues at the next
  // source. null represents local synthesis, independent of its Blob URL.
  attempted: ReadonlySet<string | null>;
}

// The direct URL and local preference are part of the identity. Changing a
// recording or the speed slider must invalidate a warmed fallback as well.
function recordingKey(word: string, lang: string, directUrl?: string | null, preferred?: string) {
  return JSON.stringify([word.toLowerCase().trim().replace(/\s+/g, ' '), lang, safePronunciationUrl(directUrl),
    preferred || (isLocalTtsPreferred() ? LOCAL_TTS_SOURCE_NAME : ''), getLocalTtsSpeed()]);
}
const prepared = new Map<string, Recording>();
const loading = new Map<string, Promise<Recording | null>>();
let preloadController = new AbortController();
let playback: AbortController | undefined;
let playbackKey: string | undefined;

function release(audio: HTMLAudioElement) {
  try { audio.pause(); audio.removeAttribute('src'); audio.load(); } catch { /* Already detached. */ }
}

// A pause alone produces no ended event. Explicit cancellation must settle
// every listener and pending play promise without starting another source.
function useAudio(audio: HTMLAudioElement, signal: AbortSignal, timeoutMs: number, preloadUrl?: string): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  return new Promise(resolve => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', fail);
      audio.removeEventListener('loadeddata', done);
      audio.removeEventListener('canplaythrough', done);
      audio.removeEventListener('ended', done);
      audio.removeEventListener('error', fail);
      audio.removeEventListener('abort', fail);
      if (!ok && !preloadUrl) {
        try { audio.pause(); audio.currentTime = 0; } catch { /* Already detached. */ }
      }
      resolve(ok);
    };
    const done = () => finish(true);
    const fail = () => finish(false);
    const timer = setTimeout(fail, timeoutMs);
    signal.addEventListener('abort', fail, { once: true });
    audio.addEventListener('error', fail);
    audio.addEventListener('abort', fail);
    try {
      if (!preloadUrl) {
        audio.addEventListener('ended', done);
        audio.currentTime = 0;
        audio.play()?.catch(fail);
      } else {
        audio.addEventListener('loadeddata', done);
        audio.addEventListener('canplaythrough', done);
        audio.preload = 'auto';
        audio.src = preloadUrl;
        if (audio.readyState >= 2) done();
      }
    } catch { fail(); }
  });
}

async function prepareRecording(
  word: string, lang: string, directUrl: string | null | undefined, preferred: string | undefined,
  timeoutMs: number, signal: AbortSignal, skip?: ReadonlySet<string | null>,
): Promise<Recording | null> {
  const direct = safePronunciationUrl(directUrl);
  const cachedUrl = audioCacheManager.get(word, lang);
  const candidates = buildPronunciationCandidates({
    word, lang, directUrl: direct, cachedUrl, supabaseUrl: getSupabaseUrl(),
    uniquenessMode: WORD_LEARNING_CONFIG.pronunciation.uniquenessMode,
  });
  const directCandidate = direct && candidates[0];
  const localFirst = preferred ? preferred === LOCAL_TTS_SOURCE_NAME : isLocalTtsPreferred();
  const attempted = new Set(skip);
  const queue: (string | null)[] = candidates.filter(url => !attempted.has(url));
  if (!attempted.has(null) && isLocalTtsSupportedLang(lang)) {
    if (localFirst) queue.unshift(null); else queue.push(null);
  }
  // Keep a single network deadline, reserving at least half for the last
  // recording (normally the proxy) even if both earlier links hang.
  let networkLeft = queue.filter(url => url && !url.startsWith('blob:')).length;
  const earlyBudget = Math.ceil(timeoutMs / (2 * Math.max(1, networkLeft - 1)));
  let deadline = 0;
  for (const candidate of queue) {
    if (signal.aborted) return null;
    attempted.add(candidate);
    const url = candidate ?? await synthesizeLocalTts(word, lang);
    if (signal.aborted) return null;
    if (!url) continue;
    const local = url.startsWith('blob:');
    let remaining = timeoutMs;
    if (!local) {
      deadline ||= Date.now() + timeoutMs;
      remaining = deadline - Date.now();
      if (--networkLeft > 0) remaining = Math.min(remaining, earlyBudget);
      if (remaining <= 0) continue;
    }

    // Plain playback only: direct Storage audio may not send CORS headers.
    const audio = new Audio();
    if (await useAudio(audio, signal, remaining, url) && !signal.aborted) {
      const sourceUsed = local ? LOCAL_TTS_SOURCE_NAME : url === directCandidate ? DIRECT_SOURCE
        : url === cachedUrl ? 'Persistent Cache' : supabaseProxySource.name;
      if (!local && url !== cachedUrl) audioCacheManager.set(word, lang, url, sourceUsed);
      return { audio, sourceUsed, attempted };
    }
    if (candidate === null && !signal.aborted) discardLocalTtsUrl(word, url);
    release(audio);
    if (!signal.aborted && url === cachedUrl) audioCacheManager.delete(word, lang);
  }
  return null;
}

function prepare(
  word: string, lang: string, directUrl?: string | null, preferred?: string,
  timeoutMs = DEFAULT_TIMEOUT, skip?: ReadonlySet<string | null>,
): Promise<Recording | null> {
  const key = recordingKey(word, lang, directUrl, preferred);
  const warmed = prepared.get(key);
  if (warmed) {
    prepared.delete(key);
    if (!warmed.audio.error) {
      prepared.set(key, warmed);
      return Promise.resolve(warmed);
    }
    if (warmed.audio.src.startsWith('blob:')) discardLocalTtsUrl(word, warmed.audio.src);
    release(warmed.audio);
  }
  const pending = loading.get(key);
  if (pending) return pending;
  const { signal } = preloadController;
  const work = prepareRecording(word, lang, directUrl, preferred, timeoutMs, signal, skip).then(recording => {
    if (signal.aborted) {
      if (recording) release(recording.audio);
      return null;
    }
    if (recording) {
      prepared.set(key, recording);
      if (prepared.size > MAX_PREPARED) {
        for (const [oldKey, old] of prepared) {
          if (oldKey === playbackKey) continue;
          prepared.delete(oldKey);
          release(old.audio);
          break;
        }
      }
    }
    return recording;
  }).finally(() => { if (loading.get(key) === work) loading.delete(key); });
  loading.set(key, work);
  return work;
}

function playWithWebSpeech(word: string, lang: string, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted || typeof window === 'undefined' || !window.speechSynthesis) return Promise.resolve(false);
  return new Promise(resolve => {
    const finish = (ok: boolean) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      resolve(ok);
    };
    const cancel = () => {
      finish(false);
      window.speechSynthesis.cancel();
    };
    const timer = setTimeout(cancel, 15000);
    signal.addEventListener('abort', cancel, { once: true });
    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(word);
      utterance.lang = lang === 'en-GB' ? 'en-GB' : 'en-US';
      utterance.rate = 0.9;
      utterance.onend = () => finish(true);
      utterance.onerror = () => finish(false);
      window.speechSynthesis.speak(utterance);
    } catch { finish(false); }
  });
}

export const stopCurrentAudio = async (): Promise<void> => {
  playback?.abort();
  playback = undefined;
  playbackKey = undefined;
};

export const playWordPronunciation = async (
  word: string, lang = 'en', preferredSource?: string, directUrl?: string | null,
): Promise<{ success: boolean; sourceUsed: string }> => {
  playback?.abort();
  const controller = new AbortController();
  playback = controller;
  const key = recordingKey(word, lang, directUrl, preferredSource);
  playbackKey = key;
  const { signal } = controller;
  const play = async () => {
    const webFirst = preferredSource === webSpeechFallback.name;
    if (webFirst && await playWithWebSpeech(word, lang, signal)) return { success: true, sourceUsed: webSpeechFallback.name };
    const warmed = prepared.get(key);
    let skip: ReadonlySet<string | null> | undefined;
    while (!signal.aborted) {
      const recording = await prepare(word, lang, directUrl, preferredSource, DEFAULT_TIMEOUT, skip);
      if (!recording || signal.aborted) break;
      if (await useAudio(recording.audio, signal, 15000)) return { success: true, sourceUsed: recording.sourceUsed };
      if (signal.aborted) break;
      if (prepared.get(key) === recording) prepared.delete(key);
      if (audioCacheManager.get(word, lang) === recording.audio.src) audioCacheManager.delete(word, lang);
      if (recording.audio.error && recording.audio.src.startsWith('blob:')) discardLocalTtsUrl(word, recording.audio.src);
      release(recording.audio);
      // A shared preparation may already have tried the same sources.
      if (skip && recording.attempted.size <= skip.size) break;
      // A local attempt that failed during preloading may have recovered
      // by the time the question is played. Never repeat a paid URL here.
      if (recording === warmed && recording.sourceUsed !== LOCAL_TTS_SOURCE_NAME && recording.attempted.has(null)) {
        const remote = new Set(recording.attempted);
        remote.delete(null);
        skip = remote;
      } else {
        skip = recording.attempted;
      }
    }
    if (!webFirst && await playWithWebSpeech(word, lang, signal)) return { success: true, sourceUsed: webSpeechFallback.name };
    return failure;
  };
  // Waiting for a shared preload or model must not keep the previous word's
  // playback button busy after the user leaves or starts another recording.
  const cancelled = new Promise<typeof failure>(resolve => signal.addEventListener('abort', () => resolve(failure), { once: true }));
  try { return await Promise.race([play(), cancelled]); }
  finally {
    if (playback === controller) {
      playback = undefined;
      playbackKey = undefined;
    }
  }
};

export const preloadWordAudio = async (
  word: string, lang = 'en', timeoutMs = DEFAULT_TIMEOUT, directUrl?: string | null,
): Promise<boolean> => Boolean(await prepare(word, lang, directUrl, undefined, timeoutMs));

export const preloadAudio = preloadWordAudio;

export const clearAudioCache = (): void => {
  void stopCurrentAudio();
  preloadController.abort();
  preloadController = new AbortController();
  loading.clear();
  prepared.forEach(({ audio }) => release(audio));
  prepared.clear();
};

export const getAvailableSources = (): PronunciationSource[] => {
  return sources.map(s => ({ name: s.name, priority: s.priority, getAudioUrl: s.getAudioUrl }));
};

export const playWordAudio = async (word: string, lang: string = 'en'): Promise<boolean> => {
  const result = await playWordPronunciation(word, lang);
  return result.success;
};

export const initializeService = (): void => {
  const supabaseUrl = getSupabaseUrl();
  if (supabaseUrl) {
    console.log('✅ Pronunciation service initialized with Minimax-backed Supabase proxy');
    console.log(`📡 Proxy URL: ${supabaseUrl}/functions/v1/pronunciation`);
  } else {
    console.warn('⚠️ VITE_SUPABASE_URL not found; pronunciation proxy unavailable');
  }
};

if (typeof window !== 'undefined') {
  initializeService();
}
