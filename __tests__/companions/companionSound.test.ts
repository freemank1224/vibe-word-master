import assert from 'node:assert/strict';
import test from 'node:test';
import { playCompanionSound, setCompanionSoundEnabled, companionSoundEnabled, type CompanionSound } from '../../utils/companionSound.ts';

test('companion cues produce bounded audio and respect mute, user activation and superseded resume requests', async t => {
  const played: Float32Array[] = [];
  let stops = 0;
  const activation = { hasBeenActive: false };
  const storage = new Map<string, string>();
  let state = 'running';
  let unlock!: () => void;
  const resumed = new Promise<void>(resolve => { unlock = resolve; });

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
  assert.equal(played.length, 0, 'opening a fresh tab does not enqueue autoplay');
  activation.hasBeenActive = true;
  const cues: CompanionSound[] = ['peek', 'page', 'hello', 'happy', 'sparkle', 'rest'];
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
  playCompanionSound('peek', 0);
  playCompanionSound('page', 0);
  state = 'running';
  unlock();
  await resumed;
  assert.equal(played.length, cues.length + 2);
  assert.equal(played.at(-1), played[1], 'only the latest cue plays after unlocking');
});
