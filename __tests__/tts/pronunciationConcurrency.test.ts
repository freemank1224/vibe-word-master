import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { recordingKeyStem, resolveRecordingUrl } from '../../supabase/functions/pronunciation/recordingPath.ts';
import { runInNewContext } from 'node:vm';

// Exercise the production Deno handler with isolated, entirely local stand-ins.
const source = stripTypeScriptTypes(
  readFileSync(new URL('../../supabase/functions/pronunciation/index.ts', import.meta.url), 'utf8')
    .replace(/^import .*$/gm, ''),
);

function isolatedEdge(existing?: string) {
  const reads: string[] = [];
  const paths: string[] = [];
  let handle!: (request: Request) => Promise<Response>;
  const stats = { requests: 0, uploads: 0, assets: 0, completed: 0, fail: false };
  const db = {
    from(table: string) {
      assert.ok(['pronunciation_generation_jobs', 'pronunciation_assets'].includes(table));
      return {
        select() { return this; }, eq() { return this; }, limit() { return this; }, order() { return this; },
        async maybeSingle() { return { data: existing ? { public_url: existing, codec: 'mp3' } : null }; },
        insert() { stats.assets++; return this; },
        upsert() {
          if (table === 'pronunciation_assets') stats.assets++;
          else stats.completed++;
          return this;
        },
        async single() { return { data: { id: 'shared' } }; },
      };
    },
    storage: {
      from: () => ({
        async upload(path: string) { paths.push(path); stats.uploads++; return {}; },
        getPublicUrl: () => ({ data: { publicUrl: 'https://audio.test/recording' } }),
      }),
    },
  };
  runInNewContext(source, {
    recordingKeyStem, resolveRecordingUrl,
    serve(fn: typeof handle) { handle = fn; },
    Deno: { env: { get: (key: string) =>
      key === 'SUPABASE_URL' ? 'https://project.supabase.co' : ['SUPABASE_SERVICE_ROLE_KEY', 'MINIMAX_API_KEY'].includes(key) ? 'mock' : undefined } },
    createClient: () => db,
    fetch: async (url: string) => {
      if (url.startsWith('https://project.supabase.co/')) {
        reads.push(url);
        return url.includes('%2520') ? Response.json({ error: 'InvalidKey' }, { status: 400 }) : new Response('recording');
      }
      stats.requests++;
      await new Promise(resolve => setImmediate(resolve));
      if (stats.fail) return new Response('unavailable', { status: 503 });
      return Response.json({ base_resp: { status_code: 0 }, data: { audio: '616263' } });
    },
    Request, Response, URL, AbortSignal, console: { error() {}, warn() {} },
  });
  return { stats, reads, paths, request: (query: string) => handle(new Request('https://audio.test/?word=' + query)) };
}

test('overlapping cache misses share one synthesis, asset and completion with separate response bodies', async () => {
  const { request, stats } = isolatedEdge();
  const responses = await Promise.all(['Get+Up', 'get++up', 'GET+UP'].map(request));
  assert.deepEqual(await Promise.all(responses.map(r => r.text())), ['abc', 'abc', 'abc']);
  assert.deepEqual(stats, { requests: 1, uploads: 1, assets: 1, completed: 1, fail: false });
  // The fake storage lookup always misses. A later call must not reuse old bytes.
  assert.equal((await request('get+up')).status, 200);
  assert.equal(stats.requests, 2);
});

test('a shared synthesis failure is evicted and does not mark an asset complete', async () => {
  const { request, stats } = isolatedEdge();
  stats.fail = true;
  const results = await Promise.all([request('red'), request('red')]);
  assert.deepEqual(results.map(r => r.status), [500, 500]);
  assert.deepEqual(stats, { requests: 1, uploads: 0, assets: 0, completed: 0, fail: true });
  stats.fail = false;
  assert.equal((await request('red')).status, 200);
  assert.equal(stats.requests, 2);
});

test('different words, languages, regeneration and storage modes remain independent', async () => {
  const { request, stats } = isolatedEdge();
  const responses = await Promise.all(['go', 'gone', 'go&lang=fr', 'go&force=1', 'go&uniqueness_mode=relaxed'].map(request));
  assert.ok(responses.every(r => r.ok));
  assert.equal(stats.requests, 5);
});

test('old phrase assets stream their existing object without synthesizing or writing anything', async () => {
  const old = 'https://project.supabase.co/storage/v1/object/public/word-audio/en/a%2520lot%2520of_English_CalmWoman_16000_32000.mp3';
  const { request, stats, reads } = isolatedEdge(old);
  const response = await request('A+lot+of');
  assert.deepEqual(reads, [old.replaceAll('%2520', '%20')]);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('X-Pronunciation-Source'), 'supabase-asset-hit');
  assert.equal(await response.text(), 'recording');
  assert.deepEqual(stats, { requests: 0, uploads: 0, assets: 0, completed: 0, fail: false });
});

test('a new phrase is passed to Storage as a raw key and only URL encoded once by the SDK', async () => {
  const { request, paths } = isolatedEdge();
  await request('Get++Up');
  assert.equal(paths[0], 'en/get up_English_CalmWoman_16000_32000.mp3');
  await request('go');
  assert.equal(paths[1], 'en/go_English_CalmWoman_16000_32000.mp3');
  await request('a%2Fb%23%25%3F');
  assert.match(paths[2], /^en\/encoded\/[0-9a-f]+_English_CalmWoman_16000_32000.mp3$/);
});

test('read-only recording checks can stream a hit but cannot create or replace an asset', async () => {
  const { request, stats } = isolatedEdge();
  assert.equal((await request('not+stored&cache_only=1')).status, 404);
  assert.equal((await request('force&force=1&cache_only=1')).status, 404);
  assert.deepEqual(stats, { requests: 0, uploads: 0, assets: 0, completed: 0, fail: false });
  const hit = isolatedEdge('https://project.supabase.co/storage/v1/object/public/word-audio/en/get%2520up_English_CalmWoman_16000_32000.mp3');
  const response = await hit.request('get+up&cache_only=1');
  assert.equal(response.status, 200);
  assert.equal(await response.text(), 'recording');
  assert.deepEqual(hit.stats, stats);
});
