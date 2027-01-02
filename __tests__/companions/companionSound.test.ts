import assert from 'node:assert/strict';
import test from 'node:test';
import {
  playCompanionSound, playInteractionSound, playTypingNote, stopSpellingSounds, stopTypingNote, unlockInteractionAudio,
  setCompanionSoundEnabled, companionSoundEnabled, type CompanionSound,
} from '../../utils/companionSound.ts';

test('companion cues produce bounded audio and respect mute, user activation and superseded resume requests', async t => {
  const played: Float32Array[] = [];
  let stops = 0;
  const activation = { hasBeenActive: false };
  const storage = new Map<string, string>();
  let state = 'running';
  let unlock!: () => void;
  let resumed = new Promise<void>(resolve => { unlock = resolve; });

  class Audio {
    get state() { return state; }
    resume() { return resumed; }
    currentTime = 0;
    createBuffer(_channels: number, length: number) {
      const samples = new Float32Array(length);
      return { getChannelData: () => samples };
    }
    createBufferSource() {
      return {
        context: this, buffer: null as { getChannelData(): Float32Array } | null,
        connect() {}, disconnect() {}, stop() { stops++; },
        start() { played.push(this.buffer!.getChannelData()); },
      };
    }
    createGain() { return { connect() {}, disconnect() {}, gain: { setTargetAtTime() {} } }; }
  }

  const globals = {
    window: { AudioContext: Audio, localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    } },
    navigator: { userActivation: activation },
    document: { hidden: false },
  };
  for (const [key, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else Reflect.deleteProperty(globalThis, key);
    });
  }

  playCompanionSound('peek');
  playTypingNote(0);
  assert.equal(played.length, 0, 'opening a fresh tab does not enqueue autoplay');
  state = 'suspended';
  playInteractionSound('hover');
  unlockInteractionAudio();
  assert.equal(played.length, 0, 'a blocked hover is discarded, and priming is silent');
  state = 'running';
  activation.hasBeenActive = true;
  const cues: CompanionSound[] = ['peek', 'page', 'hello', 'happy', 'sparkle', 'territory', 'rest'];
  for (const cue of cues) {
    playCompanionSound(cue, 0);
    const signal = played.at(-1)!;
    const rms = Math.sqrt(signal.reduce((sum, s) => sum + s * s, 0) / signal.length);
    const peak = signal.reduce((max, s) => Math.max(max, Math.abs(s)), 0);
    assert.ok(rms > 0.012 && peak < 0.5, cue);
    assert.ok(Math.abs(signal[0]) < 0.001 && Math.abs(signal.at(-1)!) < 0.001, cue);
  }
  assert.equal(played.length, cues.length);
  assert.equal(stops, cues.length - 1, 'a new cue supersedes the previous one');
  playCompanionSound('peek', 6);
  assert.notDeepEqual(played[0], played.at(-1), 'weekday changes the voice');

  setCompanionSoundEnabled(false);
  assert.equal(companionSoundEnabled(), false);
  assert.equal(stops, cues.length + 1, 'muting also stops an active cue');
  playCompanionSound('sparkle', 0);
  assert.equal(played.length, cues.length + 1);
  setCompanionSoundEnabled(true);
  state = 'suspended';
  playTypingNote(1);
  playCompanionSound('peek', 0);
  playCompanionSound('page', 0);
  state = 'running';
  unlock();
  await resumed;
  assert.equal(played.length, cues.length + 2);
  assert.equal(played.at(-1), played[1], 'only the latest cue plays after unlocking');

  const stopsBeforeTap = stops;
  playInteractionSound('press');
  assert.equal(stops, stopsBeforeTap, 'a button tap leaves the monster voice playing');
  const press = played.at(-1)!;
  playInteractionSound('select');
  const select = played.at(-1)!;
  assert.equal(stops, stopsBeforeTap + 1, 'a second tap replaces the previous tap');
  assert.equal(press.length, Math.round(24000 * 0.042));
  assert.equal(select.length, Math.round(24000 * 0.060));
  for (const samples of [press, select]) {
    const peak = samples.reduce((max, sample) => Math.max(max, Math.abs(sample)), 0);
    assert.ok(peak > 0.05 && peak < 0.16, 'button feedback stays within its intended volume range');
    assert.equal(Math.abs(samples[0]) + Math.abs(samples.at(-1)!), 0);
  }
  const beforeMute = played.length;
  setCompanionSoundEnabled(false);
  playInteractionSound('press');
  assert.equal(played.length, beforeMute);
  assert.equal(stops, stopsBeforeTap + 3, 'muting stops both active channels');
  playInteractionSound('hover');
  assert.equal(played.length, beforeMute, 'hover respects the saved mute setting');
  setCompanionSoundEnabled(true);
  playInteractionSound('hover');
  const hover = played.at(-1)!;
  assert.equal(hover.length, 720);
  const peakOf = (samples: Float32Array) => samples.reduce((peak, sample) => Math.max(peak, Math.abs(sample)), 0);
  assert.ok(peakOf(hover) > 0.018 && peakOf(hover) < peakOf(press) / 2, 'hover is softer than activation');

  await t.test('typing uses a soft pentatonic scale and its own interruptible channel', () => {
    playCompanionSound('happy', 0);
    const initialCount = played.length;
    for (const key of [-1, 5, 0.5, NaN, Infinity]) playTypingNote(key);
    globals.document.hidden = true;
    playTypingNote(0);
    globals.document.hidden = false;
    Reflect.deleteProperty(globals.window, 'AudioContext');
    playTypingNote(0);
    globals.window.AudioContext = Audio;
    assert.equal(played.length, initialCount);

    const initialStops = stops;
    for (const [key, hz] of [523, 587, 659, 784, 880].entries()) {
      playTypingNote(key);
      assert.equal(stops, initialStops + key, 'each note replaces just the preceding note');
      const note = played.at(-1)!;
      assert.equal(note.length, Math.round(24000 * 0.145));
      assert.equal(Math.abs(note[0]) + Math.abs(note.at(-1)!), 0);
      assert.ok(peakOf(note) > 0.02 && peakOf(note) < peakOf(press));
      // Count positive crossings over 100 ms, after the initial strike.
      let cycles = 0;
      for (let i = 480; i < 2880; i++) if (note[i - 1] < 0 && note[i] >= 0) cycles++;
      assert.ok(Math.abs(cycles * 10 - hz) <= 10, `key ${key} should sound near ${hz} Hz`);
    }
    stopTypingNote();
    stopTypingNote();
    assert.equal(stops, initialStops + 5, 'stopping a note twice is safe');
    playTypingNote(0);
    assert.equal(played.at(-1), played[initialCount], 'notes reuse their buffers');
    setCompanionSoundEnabled(false);
    assert.equal(stops, initialStops + 8, 'mute stops the key, monster and control');
    playTypingNote(0);
    assert.equal(played.length, initialCount + 6);
    setCompanionSoundEnabled(true);
  });

  await t.test('replay and word changes cancel active and pending spelling cues while keeping control sounds', async () => {
    playInteractionSound('press');
    playCompanionSound('happy', 0);
    playTypingNote(1);
    const beforeReplay = stops;
    stopSpellingSounds();
    stopSpellingSounds();
    assert.equal(stops, beforeReplay + 2, 'the note and voice stop once, the button stays active');

    const beforeResume = played.length;
    state = 'suspended';
    resumed = new Promise<void>(resolve => { unlock = resolve; });
    playCompanionSound('peek', 0);
    playInteractionSound('select');
    stopSpellingSounds();
    state = 'running';
    unlock();
    await resumed;
    assert.equal(played.length, beforeResume + 1, 'the late monster cue cannot overlap the next word');
    assert.equal(played.at(-1), select, 'the pending control cue still plays');
    assert.equal(stops, beforeReplay + 3, 'the select cue replaces the previous button sound');

    playTypingNote(2);
    playCompanionSound('happy', 0);
    assert.equal(played.length, beforeResume + 3, 'the next word still has sound');
  });
});
