import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateWithinImageQuota, type ImageGenerationReservation } from '../../supabase/functions/image-generate/quota.ts';

function operations() {
  const calls: string[] = [];
  const options = {
    force: false,
    headers: { 'Access-Control-Allow-Origin': '*' },
    lookupCached: async (): Promise<Response | null> => { calls.push('cache'); return null; },
    reserve: async (): Promise<ImageGenerationReservation> => {
      calls.push('reserve');
      return { status: 'reserved', reservation_id: 'lease' };
    },
    finish: async (lease: string, succeeded: boolean) => {
      calls.push(`finish:${lease}:${succeeded}`);
      return true;
    },
    generate: async () => { calls.push('generate'); return Response.json({ image: 'new' }); },
  };
  return { calls, options };
}

test('shared images remain free without consulting generation quota', async () => {
  const { options, calls } = operations();
  const response = await generateWithinImageQuota({ ...options, lookupCached: async () => Response.json({ image: 'cached' }) });
  assert.deepEqual(await response.json(), { image: 'cached' });
  assert.deepEqual(calls, []);
});

test('new and forced images settle one reservation only after generation succeeds', async () => {
  for (const force of [false, true]) {
    const { calls, options } = operations();
    assert.equal((await generateWithinImageQuota({ ...options, force })).status, 200);
    assert.deepEqual(calls, [...(force ? [] : ['cache']), 'reserve', 'generate', 'finish:lease:true']);
  }
});

test('permanent and temporary quota denials are distinct and never invoke a provider', async () => {
  const cases = [
    ['quota_exhausted', 403, 'IMAGE_QUOTA_EXHAUSTED'],
    ['quota_busy', 409, 'IMAGE_GENERATION_IN_PROGRESS'],
    ['in_progress', 409, 'IMAGE_GENERATION_IN_PROGRESS'],
    ['request_conflict', 409, 'IMAGE_REQUEST_CONFLICT'],
  ] as const;
  for (const [status, httpStatus, code] of cases) {
    const { options, calls } = operations();
    const response = await generateWithinImageQuota({ ...options, force: true, reserve: async () => ({ status }) });
    assert.equal(response.status, httpStatus);
    assert.equal((await response.json()).code, code);
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), '*');
    assert.deepEqual(calls, []);
  }
});

test('a replay never regenerates, including after a lost response to a forced request', async () => {
  for (const hasCache of [false, true]) {
    const { options, calls } = operations();
    const response = await generateWithinImageQuota({
      ...options, force: true,
      reserve: async () => ({ status: 'completed' }),
      lookupCached: async () => hasCache ? Response.json({ image: 'cached' }) : null,
    });
    assert.equal(response.status, hasCache ? 200 : 409);
    assert.deepEqual(calls, []);
  }
});

test('failed provider responses and unexpected errors release the slot', async () => {
  for (const throws of [false, true]) {
    const { options, calls } = operations();
    const result = generateWithinImageQuota({ ...options, generate: async () => {
      if (throws) throw new Error('offline');
      return Response.json({ error: 'provider unavailable' }, { status: 502 });
    } });
    if (throws) await assert.rejects(result, /offline/);
    else assert.equal((await result).status, 502);
    assert.deepEqual(calls, ['cache', 'reserve', 'finish:lease:false']);
  }
});

test('accounting is retried with the same lease and cannot fail open', async () => {
  const { options } = operations();
  let attempts = 0;
  const response = await generateWithinImageQuota({ ...options, finish: async (lease, succeeded) => {
    assert.equal(lease, 'lease');
    assert.equal(succeeded, true);
    if (++attempts === 1) throw new Error('lost response');
    return true;
  } });
  assert.equal(response.status, 200);
  assert.equal(attempts, 2);
  await assert.rejects(generateWithinImageQuota({ ...options, finish: async () => false }), /finalize/);
});
