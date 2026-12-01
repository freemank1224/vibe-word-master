import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeImageGenerationError, imageGenerationNotice } from '../../services/imageGenerationFeedback.ts';

test('a wrapped Supabase response shows the lifetime allowance in both UI languages', async () => {
  const error = await decodeImageGenerationError({
    message: 'Edge Function returned a non-2xx status code',
    context: Response.json({ code: 'IMAGE_QUOTA_EXHAUSTED' }, { status: 403 }),
  });
  assert.match(imageGenerationNotice(error)?.en ?? '', /all 10 free image/);
  assert.match(imageGenerationNotice(error)?.zh ?? '', /10 张免费生图额度已用完/);
});

test('busy, replayed and unrelated HTTP errors are distinguished from an exhausted account', async () => {
  for (const code of ['IMAGE_GENERATION_IN_PROGRESS', 'IMAGE_GENERATION_ALREADY_COMPLETED']) {
    const error = await decodeImageGenerationError({ context: Response.json({ code }, { status: 409 }) });
    assert.ok(imageGenerationNotice(error));
    assert.doesNotMatch(imageGenerationNotice(error)!.zh, /额度已用完/);
  }
  for (const response of [Response.json({ error: 'forbidden' }, { status: 403 }), new Response('Bad gateway', { status: 502 })]) {
    const wrapped = Object.assign(new Error('Function failed'), { context: response });
    assert.equal(await decodeImageGenerationError(wrapped), wrapped);
    assert.equal(imageGenerationNotice(wrapped), undefined);
  }
});
