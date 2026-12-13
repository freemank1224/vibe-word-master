import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getCachedImageDataUrl, getCachedImageWordIds } from '../../services/imageCache.ts';

test('concurrent fallback images share the metadata parse, cache open and matching reads', async t => {
  const values = Object.fromEntries(Array.from({ length: 100 }, (_, i) =>
    [i, { cacheKey: 'en::' + i, updatedAt: 1 }]));
  let raw = JSON.stringify(values);
  let opens = 0;
  let matches = 0;
  const parse = t.mock.method(JSON, 'parse');
  const globals = {
    window: { location: { href: 'https://example.test/' } },
    localStorage: { getItem: () => raw },
    caches: { open: async () => {
      opens++;
      return { match: async () => { matches++; return null; } };
    } },
  };
  const installed = Object.keys(globals);
  const originals = installed.map(key => Object.getOwnPropertyDescriptor(globalThis, key));
  t.after(() => installed.forEach((key, i) => {
    if (originals[i]) Object.defineProperty(globalThis, key, originals[i]!);
    else Reflect.deleteProperty(globalThis, key);
  }));
  Object.assign(globalThis, globals);
  const ids = [...getCachedImageWordIds()];
  const requests = ids.map(getCachedImageDataUrl);
  assert.equal(getCachedImageDataUrl('0'), requests[0]);
  await Promise.all(requests);
  assert.equal(parse.mock.callCount(), 1);
  assert.equal(opens, 1);
  assert.equal(matches, 100);

  await getCachedImageDataUrl('0');
  assert.equal(matches, 101, 'a missed image may become available on a later request');
  raw = '{}';
  assert.deepEqual(getCachedImageWordIds(), new Set());
  assert.equal(parse.mock.callCount(), 2);
});
