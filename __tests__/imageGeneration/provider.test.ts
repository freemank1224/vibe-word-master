import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildImageGenerationBody, generateWithFallback, getImageGenerationUrls, resolveProviderId, supportsMediumImageQuality, tryGenerateByProvider } from '../../supabase/functions/image-generate/provider.ts';

test('OpenAI URLs use the GPT Image request format and correct provider', () => {
  const id = resolveProviderId('https://api.openai.com/v1/images/generations', 'letsmakesail');
  assert.equal(id, 'openai');
  assert.deepEqual(buildImageGenerationBody(id, 'gpt-image-2', 'an apple'), {
    model: 'gpt-image-2', prompt: 'an apple', n: 1, size: '1024x1024', quality: 'medium',
  });
  assert.deepEqual(getImageGenerationUrls('https://api.openai.com/v1'), [
    'https://api.openai.com/v1/images/generations',
  ]);
  assert.deepEqual(getImageGenerationUrls('https://api.openai.com/v1/images/generations'), [
    'https://api.openai.com/v1/images/generations',
  ]);
});

test('existing gateways retain their response format and URL fallbacks', () => {
  const id = resolveProviderId('https://newapi.1omgt.app', 'letsmakesail');
  assert.equal(id, 'newapi');
  assert.equal(buildImageGenerationBody(id, 'gpt-image-2', 'an apple').response_format, 'b64_json');
  assert.equal(buildImageGenerationBody(id, 'gpt-image-2', 'an apple').quality, 'medium');
  assert.deepEqual(getImageGenerationUrls('https://newapi.1omgt.app'), [
    'https://newapi.1omgt.app/v1/images/generations',
    'https://newapi.1omgt.app/images/generations',
  ]);
  assert.equal(resolveProviderId('https://api.openai.com.example.com', 'letsmakesail'), 'letsmakesail');
});

test('fallbacks must support GPT Image 2 quality tiers', () => {
  for (const model of ['gpt-image-2', 'codex-gpt-image-2', 'gpt-image-2-2026-04-21']) {
    assert.equal(supportsMediumImageQuality(model), true);
  }
  for (const model of ['ernie-image', 'gpt-image-2-adobe', 'dall-e-3']) {
    assert.equal(supportsMediumImageQuality(model), false);
  }
});

const gateway = { id: 'newapi', apiKey: 'mock', baseUrl: 'https://primary.example.test', model: 'gpt-image-2' } as const;

test('only a missing route allows a second alias; generation and image download share one deadline', async t => {
  const calls: string[] = [];
  const signals: AbortSignal[] = [];
  const timeout = t.mock.method(AbortSignal, 'timeout');
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push(url);
    signals.push(init.signal!);
    if (url.includes('/v1/')) return new Response('route missing', { status: 404 });
    if (url.includes('/images/')) return Response.json({ data: [{ url: 'https://cdn.example.test/image' }] });
    return new Response('sample', { headers: { 'content-type': 'image/webp' } });
  });
  const result = await tryGenerateByProvider(gateway, 'prompt', true);
  assert.ok('dataUrl' in result);
  assert.equal(result.dataUrl, 'data:image/webp;base64,' + btoa('sample'));
  assert.deepEqual(calls, ['https://primary.example.test/v1/images/generations',
    'https://primary.example.test/images/generations', 'https://cdn.example.test/image']);
  assert.equal(new Set(signals).size, 1);
  assert.deepEqual(timeout.mock.calls.map(call => call.arguments), [[90_000]]);
});

test('rate limits, provider errors, a bad quality tier and malformed success never replay a billable POST', async t => {
  const results = [
    Response.json({}, { status: 429 }), Response.json({}, { status: 500 }),
    Response.json({}, { status: 401 }), Response.json({ quality: 'low' }), Response.json({}),
  ];
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => results[calls++]);
  for (let i = 0; i < results.length; i++) {
    const result = await tryGenerateByProvider(gateway, 'prompt', false);
    assert.ok('error' in result);
    assert.equal(calls, i + 1);
  }
});

test('individual provider calls include image download and cap a secondary attempt at 60 seconds', async t => {
  const budgets: number[] = [];
  const controller = new AbortController();
  t.mock.method(AbortSignal, 'timeout', (ms: number) => {
    budgets.push(ms);
    return budgets.length === 1 ? controller.signal : new AbortController().signal;
  });
  const posts: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (init.method === 'POST') posts.push(url);
    if (url.includes('secondary')) return Response.json({ data: [{ b64_json: 'image' }] });
    if (url.includes('primary')) return Response.json({ data: [{ url: 'https://cdn.example.test/image' }] });
    assert.equal(init.signal, controller.signal);
    controller.abort(new DOMException('Timed out', 'TimeoutError'));
    init.signal!.throwIfAborted();
  });
  const first = await tryGenerateByProvider(gateway, 'prompt', true);
  assert.ok('error' in first);
  assert.match(first.error.message, /timeout after 90s/);
  const second = await tryGenerateByProvider({ ...gateway, baseUrl: 'https://secondary.example.test' }, 'prompt', false);
  assert.ok('dataUrl' in second);
  assert.deepEqual(budgets, [90_000, 60_000]);
  assert.deepEqual(posts, ['https://primary.example.test/v1/images/generations',
    'https://secondary.example.test/v1/images/generations']);
});

test('a fast failure permits a fallback only within the remaining overall budget', async t => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const timers = t.mock.method(AbortSignal, 'timeout');
  const secondary = { ...gateway, baseUrl: 'https://secondary.example.test' };
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.includes('secondary')) return Response.json({ data: [{ b64_json: 'image' }] });
    now += 45_000;
    return Response.json({}, { status: 429 });
  });
  const result = await generateWithFallback([gateway, secondary], 'prompt');
  assert.ok('dataUrl' in result);
  assert.deepEqual(timers.mock.calls.map(call => call.arguments), [[90_000], [45_000]]);
});

test('an exhausted provider budget never starts another paid generation', async t => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    now += 90_000;
    throw new DOMException('Timed out', 'TimeoutError');
  });
  const result = await generateWithFallback([gateway, gateway, gateway], 'prompt');
  assert.ok('failures' in result && result.timedOut);
  assert.equal(fetch.mock.callCount(), 1);
});
