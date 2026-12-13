import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { resolveMissingImageUrls } from '../../services/imageLibrary.ts';

type Word = Parameters<typeof resolveMissingImageUrls>[0][number];
const rows = (count: number): Word[] =>
  Array.from({ length: count }, (_, i) => ({ id: String(i), text: 'word-' + i }));
const active = () => {};

function mockReads(t: TestContext, reply: (url: URL) => Response) {
  const calls: URL[] = [];
  const methods: (string | undefined)[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
    const target = new URL(input);
    calls.push(target);
    methods.push(init.method);
    return reply(target);
  });
  // Check outside the fetch callback so PostgREST cannot swallow an assertion.
  t.after(() => {
    assert.deepEqual(methods, calls.map(() => 'GET'));
    for (const url of calls) {
      assert.ok(url.href.length < 6000);
      assert.equal(url.pathname, '/rest/v1/image_assets');
      assert.equal(url.searchParams.get('select'), 'normalized_word,public_url');
      assert.equal(url.searchParams.get('status'), 'eq.ready');
      assert.match(url.searchParams.get('normalized_word')!, /^in\.\(.+\)$/);
      assert.deepEqual([...url.searchParams.keys()].sort(), ['language', 'normalized_word', 'select', 'status']);
    }
  });
  return calls;
}

test('1001 missing pictures use three read-only requests and leave asset IDs untouched', async t => {
  const words = rows(1001);
  Object.defineProperty(words[0], 'image_asset_id', { value: null, writable: false });
  const calls = mockReads(t, url => {
    const keys = url.searchParams.get('normalized_word')!.slice(4, -1).split(',');
    return Response.json(keys.map(key => ({ normalized_word: key, public_url: 'img-' + key })));
  });
  await resolveMissingImageUrls(words, active);
  assert.equal(calls.length, 3);
  assert.equal(words[0].image_asset_id, null);
  assert.ok(words.slice(1).every(row => !Object.hasOwn(row, 'image_asset_id')));
  assert.ok(words.every(row => row.image_asset?.public_url === 'img-' + row.text && row.image_asset.status === 'ready'));
  await resolveMissingImageUrls(words, active);
  assert.equal(calls.length, 3);
});

test('groups normalized spellings by language and only fills missing pictures in memory', async t => {
  const words: Word[] = [
    { id: 'a', text: ' Get   up ', language: null },
    { id: 'b', text: 'GET UP', language: ' en ', image_asset_id: null },
    { id: 'c', text: 'get up', language: 'de' },
    { id: 'd', text: 'get up', image_path: 'legacy.webp' },
    { id: 'e', text: 'get up', image_asset_id: 'saved-id' },
    { id: 'f', text: 'get up', deleted: true },
    { id: 'g', text: 'get up', image_asset: { status: 'ready', public_url: 'existing.webp' } },
    { id: 'h', text: 'blank' },
  ];
  const before = structuredClone(words);
  const calls = mockReads(t, url => Response.json([
    { normalized_word: 'get up', public_url: url.searchParams.get('language') + '.webp' },
    { normalized_word: 'blank', public_url: ' ' },
    { normalized_word: 'unknown', public_url: 'ignored.webp' },
  ]));
  await resolveMissingImageUrls(words, active);
  assert.deepEqual(calls.map(url => [url.searchParams.get('language'), url.searchParams.get('normalized_word')]),
    [['eq.en', 'in.(get up,blank)'], ['eq.de', 'in.(get up)']]);
  assert.deepEqual(words.slice(0, 3).map(row => row.image_asset?.public_url), ['eq.en.webp', 'eq.en.webp', 'eq.de.webp']);
  assert.deepEqual(words.slice(3), before.slice(3));
  assert.equal(words[1].image_asset_id, null);
});

test('bounds encoded URLs and skips invalid filters without losing valid words', async t => {
  const long = '词'.repeat(350);
  const texts = ['a,b', 'x(y)', "you're", 'salt & pepper', ' ', 'bad"quote', 'bad\\slash', 'bad\0text',
    '\ud800', '词'.repeat(650), long + 'a', long + 'b'];
  const words: Word[] = texts.map((text, i) => ({ id: String(i), text }));
  words.push({ id: 'bad-lang', language: 'en,fr', text: 'skip' });
  const calls = mockReads(t, () => Response.json([]));
  await resolveMissingImageUrls(words, active);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls.map(url => url.searchParams.get('normalized_word')), [
    'in.("a,b","x(y)",you\'re,salt & pepper,' + long + 'a)', 'in.(' + long + 'b)',
  ]);
});

test('aborts further batches and ignores stale results after an account transition', async t => {
  const words = rows(501);
  const calls = mockReads(t, () => Response.json([{ normalized_word: 'word-0', public_url: 'other-account.webp' }]));
  await assert.rejects(resolveMissingImageUrls(words, () => {
    if (calls.length) throw new Error('Account changed');
  }), /Account changed/);
  assert.equal(calls.length, 1);
  assert.deepEqual(words, rows(501));
});

test('stops on the first failed lookup without retries and allows a later independent read', async t => {
  let fail = true;
  const calls = mockReads(t, () => fail
    ? Response.json({ message: 'timeout', code: '57014' }, { status: 500 })
    : Response.json([{ normalized_word: 'word-0', public_url: 'ready.webp' }]));
  const words = rows(1001);
  await resolveMissingImageUrls(words, active);
  assert.equal(calls.length, 1);
  assert.deepEqual(words, rows(1001));
  fail = false;
  await resolveMissingImageUrls(words.slice(0, 1), active);
  assert.equal(calls.length, 2);
  assert.equal(words[0].image_asset?.public_url, 'ready.webp');
});
