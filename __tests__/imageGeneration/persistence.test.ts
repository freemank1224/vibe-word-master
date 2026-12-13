import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeGeneratedImage, prepareImageUpload, resolveImagePersistence } from '../../supabase/functions/image-generate/persistence.ts';
import { generateWithinImageQuota } from '../../supabase/functions/image-generate/quota.ts';

const delivered = { assetId: 'image-id', publicUrl: 'https://example.test/get%20up.webp?v=1' };
const inline = 'data:image/png;base64,' + 'a'.repeat(1024 * 1024);
const fromBytes = (...bytes: number[]) => 'data:image/png;base64,' + btoa(String.fromCharCode(...bytes));

test('queued generation returns a compact URL after storage and settles one quota reservation', async () => {
  const calls: string[] = [];
  const response = await generateWithinImageQuota({
    force: false, headers: {},
    lookupCached: async () => { calls.push('cache'); return null; },
    reserve: async () => { calls.push('reserve'); return { status: 'reserved', reservation_id: 'r' }; },
    generate: async () => {
      calls.push('generate');
      return Response.json(await resolveImagePersistence(inline, { preferServerPersist: true, clientPersist: true },
        async () => { calls.push('persist'); return delivered; }));
    },
    finish: async (id, ok) => { calls.push('finish:' + id + ':' + ok); return true; },
  });
  assert.deepEqual(calls, ['cache', 'reserve', 'generate', 'persist', 'finish:r:true']);
  const body = await response.text();
  assert.ok(body.length < 256);
  assert.deepEqual(JSON.parse(body), { ...delivered, dataUrl: null, persistMode: 'server', persistError: null });
});

test('failed storage returns inline bytes for the browser without calling a provider again', async () => {
  const result = await resolveImagePersistence(inline, { preferServerPersist: true, clientPersist: true }, async () => null);
  assert.equal(result.dataUrl, inline);
  assert.equal(result.publicUrl, null);
  assert.equal(result.persistMode, 'client');
});

test('old clients continue receiving inline bytes with either persistence mode', async () => {
  const onClient = await resolveImagePersistence(inline, {}, () => assert.fail('unexpected server upload'));
  assert.equal(onClient.dataUrl, inline);
  assert.equal(onClient.persistMode, 'client');
  const onServer = await resolveImagePersistence(inline, { clientPersist: false }, async () => delivered);
  assert.equal(onServer.dataUrl, inline);
  assert.equal(onServer.persistMode, 'server');
  assert.equal(onServer.publicUrl, delivered.publicUrl);
});

test('uses real image signatures and unescaped phrase paths without an edge Canvas', async () => {
  const cases = [
    ['image/webp', 'webp', fromBytes(...Buffer.from('RIFF0000WEBP'))],
    ['image/jpeg', 'jpg', fromBytes(255, 216, 255, 1, 2, 3, 4, 5, 6, 7, 8, 9)],
    ['image/png', 'png', fromBytes(137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0)],
  ];
  for (const [mime, extension, url] of cases) {
    const bytes = decodeGeneratedImage(url)!;
    const result = await prepareImageUpload(bytes, 'en', 'get up');
    assert.equal(result.blob.type, mime);
    assert.equal(result.storagePath, 'images/en/get up.' + extension);
    assert.deepEqual(new Uint8Array(await result.blob.arrayBuffer()), bytes);
  }
  await assert.rejects(prepareImageUpload(decodeGeneratedImage(cases[0][2])!, 'en', '../escape'), /storage path/);
});

test('malformed, unsupported and over-limit inline images do not reach OCR or storage', () => {
  for (const value of ['', 'invalid', 'data:text/html;base64,AAAA', 'data:image/png;base64,!',
    'data:image/png;base64,', 'data:image/png;base64,' + 'x'.repeat(7_000_000)]) {
    assert.equal(decodeGeneratedImage(value), null);
  }
});
