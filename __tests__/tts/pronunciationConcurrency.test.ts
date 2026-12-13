import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

// Exercise the production Deno handler with isolated, entirely local stand-ins.
const source = stripTypeScriptTypes(
  readFileSync(new URL('../../supabase/functions/pronunciation/index.ts', import.meta.url), 'utf8')
    .replace(/^import .*$/gm, ''),
);

function isolatedEdge() {
  let handle!: (request: Request) => Promise<Response>;
  const stats = { requests: 0, uploads: 0, assets: 0, completed: 0, fail: false };
  const db = {
    from(table: string) {
      assert.ok(['pronunciation_generation_jobs', 'pronunciation_assets'].includes(table));
      return {
        select() { return this; }, eq() { return this; }, limit() { return this; }, order() { return this; },
        async maybeSingle() { return { data: null }; },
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
        async upload() { stats.uploads++; return {}; },
        getPublicUrl: () => ({ data: { publicUrl: 'https://audio.test/recording' } }),
      }),
    },
  };
  runInNewContext(source, {
    serve(fn: typeof handle) { handle = fn; },
    Deno: { env: { get: (key: string) =>
      ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'MINIMAX_API_KEY'].includes(key) ? 'mock' : undefined } },
    createClient: () => db,
    fetch: async () => {
      stats.requests++;
      await new Promise(resolve => setImmediate(resolve));
      if (stats.fail) return new Response('unavailable', { status: 503 });
      return Response.json({ base_resp: { status_code: 0 }, data: { audio: '616263' } });
    },
    Request, Response, URL, AbortSignal, console: { error() {}, warn() {} },
  });
  return { stats, request: (query: string) => handle(new Request('https://audio.test/?word=' + query)) };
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
