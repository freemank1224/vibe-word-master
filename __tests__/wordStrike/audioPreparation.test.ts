import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { clearAudioCache, preloadWordAudio, playWordPronunciation } from '../../services/pronunciationService.ts';
import { forEachWithConcurrency } from '../../services/testPreparation.ts';

const deck = Array.from({ length: 20 }, (_, index) => ({
  text: `word${index}`, language: 'en', audio_url: `https://recordings.example/word${index}.mp3`,
}));

// Exercise the actual media preload and scheduler together with controlled
// decoder events so progress and cancellation do not depend on network time.
function startPreparation(t: TestContext) {
  const elements: FakeAudio[] = [];
  class FakeAudio extends EventTarget {
    src = '';
    constructor() { super(); elements.push(this); }
    play() { queueMicrotask(() => this.dispatchEvent(new Event('ended'))); return Promise.resolve(); }
    pause() {}
    removeAttribute(name: string) { if (name === 'src') this.src = ''; }
    load() {}
  }
  const original = Object.getOwnPropertyDescriptor(globalThis, 'Audio');
  Object.defineProperty(globalThis, 'Audio', { configurable: true, value: FakeAudio });
  const controller = new AbortController();
  const exit = () => { controller.abort(); clearAudioCache(); };
  t.after(() => {
    exit();
    if (original) Object.defineProperty(globalThis, 'Audio', original);
    else Reflect.deleteProperty(globalThis, 'Audio');
  });
  const complete: boolean[] = [];
  const work = forEachWithConcurrency(deck, 4, controller.signal, async word => {
    complete.push(await preloadWordAudio(word.text, word.language, 8000, word.audio_url));
  });
  return { elements, exit, work, complete };
}

test('a full Word Strike deck warms in five waves of four and replays without loading new audio', async t => {
  const { work, elements, complete } = startPreparation(t);
  for (let wave = 0; wave < 5; wave++) {
    assert.equal(elements.length, (wave + 1) * 4);
    for (const audio of elements.slice(-4)) audio.dispatchEvent(new Event('loadeddata'));
    await new Promise<void>(resolve => setImmediate(resolve));
  }
  await work;
  assert.deepEqual(complete, Array(20).fill(true));
  for (const word of deck) {
    assert.equal((await playWordPronunciation(word.text, word.language, undefined, word.audio_url)).success, true);
  }
  assert.equal(elements.length, deck.length);
});

test('exiting Word Strike releases active media without starting the remaining 16 downloads', async t => {
  const { work, elements, exit, complete } = startPreparation(t);
  exit();
  for (const audio of elements) audio.dispatchEvent(new Event('loadeddata'));
  await work;
  assert.equal(elements.length, 4);
  assert.deepEqual(complete, [false, false, false, false]);
  assert.ok(elements.every(audio => audio.src === ''));
});
