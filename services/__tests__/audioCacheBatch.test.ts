import { test } from 'node:test';
import assert from 'node:assert/strict';

test('browser audio preloads batch persistent writes and flush on navigation', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const values = new Map<string, string>();
  let writes = 0;
  const window = new EventTarget();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { if (key.startsWith('vibe_audio_cache')) writes++; values.set(key, value); },
    removeItem: (key: string) => values.delete(key),
  };
  Object.defineProperty(globalThis, 'window', { value: window, configurable: true });
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true });
  const { audioCacheManager: cache } = await import('../audioCache.ts');
  for (let i = 0; i < 50; i++) cache.set(`word${i}`, 'en', `https://audio.test/${i}`, 'test');
  assert.equal(cache.get('word42'), 'https://audio.test/42', 'memory is immediately consistent');
  assert.equal(writes, 0);
  t.mock.timers.tick(500);
  assert.equal(writes, 3, 'cache, LRU and metadata each saved once');
  cache.set('word42', 'en', 'https://audio.test/42', 'test');
  cache.set('temporary', 'en', 'blob:test', 'local');
  t.mock.timers.tick(500);
  assert.equal(writes, 3, 'identical URL and blob do not rewrite the cache');
  cache.delete('word42');
  window.dispatchEvent(new Event('pagehide'));
  assert.equal(writes, 6);
  assert.equal(Object.keys(JSON.parse(values.get('vibe_audio_cache')!)).length, 49);
  cache.set('late', 'en', 'https://audio.test/late', 'test');
  cache.clear();
  t.mock.timers.tick(500);
  assert.equal(writes, 6, 'clearing cancels any delayed write');
});
