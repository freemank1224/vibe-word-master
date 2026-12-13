import test from 'node:test';
import assert from 'node:assert/strict';
import { assetKey, coverage, imageStorageStats, optionalMetric } from '../../supabase/functions/admin-console/stats.ts';

const signal = new AbortController().signal;
const file = (size: number | string) => ({ id: 'uuid', name: 'image.webp', metadata: { size } });

test('Storage API totals include folders, nested files and pages, not folder entries', async () => {
  const calls: string[] = [];
  const stats = await imageStorageStats(async (folder, offset, limit, s) => {
    calls.push(folder + ':' + offset);
    assert.equal(s, signal);
    const data = folder === '' ? [{ id: null, name: 'user' }, file(1)]
      : folder === 'user' ? [{ id: null, name: 'nested' }]
      : offset === 0 ? Array(limit).fill(file('8')) : [file(0)];
    return { data, error: null };
  }, signal);
  assert.deepEqual(calls, [':0','user:0','user/nested:0','user/nested:1000']);
  assert.deepEqual(stats, { imageStorageBytes: 8001, imageObjectCount: 1002, averageImageBytes: 8001 / 1002 });
});

test('partial, invalid and timed-out storage metrics cannot turn into plausible zeroes', async () => {
  const failed = await optionalMetric('storage', () => imageStorageStats(async (_, offset, limit) => offset
    ? { data: null, error: new Error('no access') } : { data: Array(limit).fill(file(8)), error: null }, signal));
  assert.equal(failed, null);
  await assert.rejects(imageStorageStats(async () => ({ data: [file('')], error: null }), signal), /size/);
  await assert.rejects(imageStorageStats(async () => ({ data: [], error: null }), AbortSignal.abort()));
  await assert.rejects(imageStorageStats(async () => ({ data: [{ name: 'next', id: null }], error: null }), signal, 2), /limit/);
  assert.equal((await imageStorageStats(async () => ({ data: [], error: null }), signal)).imageObjectCount, 0);
});

test('coverage counts linked and shared images once, respects language and distinguishes unknown from zero', () => {
  const active = new Map([[assetKey(' GO  ', null), true], [assetKey('ran'), false], [assetKey('ran', 'fr'), false]]);
  const ready = new Set([assetKey('ran', 'en'), assetKey('unused')]);
  assert.deepEqual(coverage(ready, active, true), { count: 2, rate: 200 / 3 });
  assert.deepEqual(coverage(ready, active), { count: 1, rate: 100 / 3 });
  assert.deepEqual(coverage(null, active), { count: null, rate: null });
  assert.deepEqual(coverage(new Set(), active), { count: 0, rate: 0 });
});
