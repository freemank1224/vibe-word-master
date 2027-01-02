import { getLocalMonsterDay } from './localMonsterDay.ts';
import type { InteractionCue } from './interactionSounds';

export type CompanionSound = 'peek' | 'page' | 'happy' | 'hello' | 'sparkle' | 'territory' | 'rest';
type SoundCue = CompanionSound | InteractionCue | 'typing';

const storageKey = 'vibe_companion_sound';
const sampleRate = 24000;
const tau = 2 * Math.PI;
const durations: Record<SoundCue, number> = {
  peek: 0.40, page: 0.29, happy: 0.36, hello: 0.41, sparkle: 0.44, territory: 0.94, rest: 0.32,
  press: 0.042, select: 0.060, hover: 0.030, typing: 0.145,
};
const noteFrequencies = [523.25, 587.33, 659.26, 783.99, 880]; // C5 D5 E5 G5 A5
// Lower, rounder voices for the large sleepy monsters, lighter voices for the smaller ones.
const voicePitches = [0.80, 0.89, 1.04, 1.11, 0.98, 1.16, 1.07];
const listeners = new Set<() => void>();
let enabledInMemory = true;
let storageUnavailable = false;
let context: AudioContext | undefined;
type SoundChannel = { requestId: number; playing?: { source: AudioBufferSourceNode; gain: GainNode } };
const companion: SoundChannel = { requestId: 0 };
const controls: SoundChannel = { requestId: 0 };
const typing: SoundChannel = { requestId: 0 };

export function companionSoundEnabled(): boolean {
  if (storageUnavailable || typeof window === 'undefined') return enabledInMemory;
  try {
    return window.localStorage.getItem(storageKey) !== 'off';
  } catch {
    return enabledInMemory;
  }
}

function stopSound(channel: SoundChannel) {
  if (!channel.playing) return;
  const { source, gain } = channel.playing;
  channel.playing = undefined;
  const now = source.context.currentTime;
  gain.gain.setTargetAtTime(0, now, 0.002);
  source.stop(now + 0.01);
}

function cancelSound(channel: SoundChannel) {
  // An audio context may still be resuming even when there is no active source.
  ++channel.requestId;
  stopSound(channel);
}

function preferenceChanged() {
  if (!companionSoundEnabled()) {
    stopSpellingSounds();
    cancelSound(controls);
  }
  listeners.forEach(listener => listener());
}

export function setCompanionSoundEnabled(enabled: boolean): void {
  enabledInMemory = enabled;
  try {
    window.localStorage.setItem(storageKey, enabled ? 'on' : 'off');
    storageUnavailable = false;
  } catch {
    storageUnavailable = true;
  }
  preferenceChanged();
}

function storageChanged(event: StorageEvent) {
  if (event.key === storageKey || event.key === null) preferenceChanged();
}

export function subscribeCompanionSound(listener: () => void): () => void {
  if (!listeners.size) window.addEventListener('storage', storageChanged);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) window.removeEventListener('storage', storageChanged);
  };
}

// A voiced syllable uses a periodic glottal pulse and two changing vocal-tract
// resonances. Changing the pitch alone would produce a whistle instead of a vowel.
function syllable(samples: Float32Array, start: number, duration: number, pitch: number,
  contour: [number, number, number], vowel: [number, number, number, number]) {
  const count = Math.round(sampleRate * duration);
  const offset = Math.round(sampleRate * start);
  let phase = 0;
  for (let i = 0; i < count; i++) {
    const u = i / count;
    const v = 1 - u;
    const hz = pitch * (v * v * contour[0] + 2 * u * v * contour[1] + u * u * contour[2]);
    phase = (phase + hz / sampleRate) % 1;
    const pulseTime = phase / hz;
    const first = (vowel[0] * v + vowel[1] * u) * Math.sqrt(pitch);
    const second = (vowel[2] * v + vowel[3] * u) * Math.sqrt(pitch);
    const mouth = 0.82 * Math.sin(tau * first * pulseTime) * Math.exp(-430 * pulseTime)
      + 0.38 * Math.sin(tau * second * pulseTime) * Math.exp(-650 * pulseTime);
    const voiced = 0.58 * Math.sin(tau * phase) + (1 - phase) * mouth;
    const envelope = Math.sin(Math.PI * u);
    samples[offset + i] += 0.23 * envelope * voiced;
  }
}

// Two short, differently filtered strokes sound like a lifted page settling.
// A single slow, low-passed stroke gives the resting monster a quiet breath.
function rustle(samples: Float32Array, breath: boolean) {
  let low = 0;
  let mid = 0;
  for (let i = 0; i < samples.length; i++) {
    const u = i / samples.length;
    const noise = Math.random() * 2 - 1;
    low += (breath ? 0.12 : 0.24) * (noise - low);
    mid += 0.68 * (noise - mid);
    if (breath) {
      samples[i] = 0.19 * low * Math.sin(Math.PI * u) ** 2;
    } else {
      const first = Math.sin(Math.PI * Math.min(1, u / 0.49));
      const second = Math.sin(Math.PI * Math.max(0, (u - 0.39) / 0.61));
      const crease = 0.83 + 0.17 * Math.cos(91 * u + 19 * u * u);
      samples[i] = crease * (mid - low) * (0.39 * first ** 2 + 0.24 * second ** 2);
    }
  }
}

function chime(samples: Float32Array, start: number, frequency: number) {
  const offset = Math.round(start * sampleRate);
  for (let i = offset; i < samples.length; i++) {
    const t = (i - offset) / sampleRate;
    const phase = tau * frequency * t;
    const fade = Math.min(1, t / 0.006, (samples.length - i) / (0.012 * sampleRate));
    samples[i] += 0.145 * fade * (Math.sin(phase) * Math.exp(-17 * t)
      + 0.24 * Math.sin(phase * 2.57) * Math.exp(-32 * t));
  }
}

const sounds = new Map<string, AudioBuffer>();

function tap(samples: Float32Array, cue: InteractionCue) {
  // A soft fundamental with a fast-decaying bright overtone makes a short, dry tap.
  const frequency = { press: 740, select: 940, hover: 1060 }[cue];
  const level = cue === 'hover' ? 0.42 : 1;
  for (let i = 0; i < samples.length; i++) {
    const t = i / sampleRate;
    const phase = tau * frequency * t;
    const fade = Math.min(1, t / 0.002, (samples.length - 1 - i) / (0.004 * sampleRate));
    samples[i] = level * fade * (0.11 * Math.sin(phase) * Math.exp(-85 * t)
      + 0.045 * Math.sin(2.35 * phase) * Math.exp(-190 * t));
  }
}

// A short, bright strike falls away first, leaving the softer tine ringing.
function pluck(samples: Float32Array, frequency: number) {
  for (let i = 0; i < samples.length; i++) {
    const t = i / sampleRate;
    const phase = tau * frequency * t;
    const fade = Math.min(1, t / 0.004, (samples.length - 1 - i) / (0.018 * sampleRate));
    samples[i] = fade * (0.054 * Math.sin(phase) * Math.exp(-23 * t)
      + 0.013 * Math.sin(3.04 * phase) * Math.exp(-95 * t));
  }
}

function bufferFor(ctx: AudioContext, cue: SoundCue, variant: number): AudioBuffer {
  const pitch = cue === 'typing' ? noteFrequencies[variant] : voicePitches[variant] ?? 1;
  const key = ['peek', 'happy', 'hello', 'sparkle', 'typing'].includes(cue) ? cue + pitch : cue;
  const cached = sounds.get(key);
  if (cached) return cached;
  const buffer = ctx.createBuffer(1, Math.round(durations[cue] * sampleRate), sampleRate);
  const samples = buffer.getChannelData(0);
  switch (cue) {
    case 'typing':
      pluck(samples, pitch);
      break;
    case 'press':
    case 'select':
    case 'hover':
      tap(samples, cue);
      break;
    case 'peek':
      syllable(samples, 0, 0.38, pitch, [215, 147, 338], [290, 490, 1050, 1430]);
      break;
    case 'hello':
      syllable(samples, 0, 0.14, pitch, [252, 194, 205], [355, 290, 920, 790]);
      syllable(samples, 0.15, 0.25, pitch, [255, 325, 419], [370, 410, 1150, 1850]);
      break;
    case 'happy':
      syllable(samples, 0, 0.13, pitch, [348, 465, 530], [340, 440, 1300, 1950]);
      syllable(samples, 0.145, 0.19, pitch, [420, 226, 202], [610, 305, 1160, 820]);
      break;
    case 'territory':
      chime(samples, 0, 392);
      chime(samples, 0.13, 494);
      chime(samples, 0.26, 587);
      chime(samples, 0.45, 784);
      chime(samples, 0.48, 988);
      break;
    case 'sparkle':
      chime(samples, 0, 720 * pitch);
      chime(samples, 0.087, 925 * pitch);
      chime(samples, 0.165, 1150 * pitch);
      break;
    default:
      rustle(samples, cue === 'rest');
  }
  sounds.set(key, buffer);
  return buffer;
}

function getSoundContext(): AudioContext | undefined {
  if (typeof window === 'undefined' || document.hidden || !companionSoundEnabled()) return;
  const Audio = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Audio) return;
  if (!context || context.state === 'closed') context = new Audio();
  return context;
}

export function unlockInteractionAudio(): void {
  if (context?.state === 'running') return;
  try {
    const ctx = getSoundContext();
    if (ctx && ctx.state !== 'running') void ctx.resume().catch(() => {});
  } catch { /* An unavailable audio device must not block the gesture. */ }
}

function playSound(cue: SoundCue, variant: number, channel: SoundChannel): void {
  try {
    if (cue !== 'hover' && typeof navigator !== 'undefined' && navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
    const ctx = getSoundContext();
    // Never replay a past hover or keystroke when audio unlocks later.
    if (!ctx || ((cue === 'hover' || cue === 'typing') && ctx.state !== 'running')) return;
    const ticket = ++channel.requestId;
    const play = () => {
      if (ticket !== channel.requestId || ctx.state !== 'running' || document.hidden || !companionSoundEnabled()) return;
      const buffer = bufferFor(ctx, cue, variant);
      const source = ctx.createBufferSource();
      const gain = ctx.createGain();
      source.buffer = buffer;
      source.connect(gain);
      gain.connect(ctx.destination);
      source.onended = () => {
        source.disconnect();
        gain.disconnect();
        if (channel.playing?.source === source) channel.playing = undefined;
      };
      stopSound(channel);
      source.start();
      channel.playing = { source, gain };
    };
    if (ctx.state === 'running') play();
    else {
      const requestedAt = performance.now();
      void ctx.resume().then(() => {
        if (performance.now() - requestedAt < 300) play();
      }).catch(() => {});
    }
  } catch {
    // Audio is optional; an unavailable device must not interrupt the editing action.
  }
}

export function playCompanionSound(cue: CompanionSound, day = getLocalMonsterDay()): void {
  playSound(cue, day, companion);
}

export function playInteractionSound(cue: InteractionCue): void {
  playSound(cue, 0, controls);
}

export function playTypingNote(key: number): void {
  if (!Number.isInteger(key) || key < 0 || key >= noteFrequencies.length) return;
  playSound('typing', key, typing);
}

export function stopTypingNote(): void {
  stopSound(typing);
}

/** Give pronunciation priority over the last keystroke and the monster's reply. */
export function stopSpellingSounds(): void {
  cancelSound(typing);
  cancelSound(companion);
}
