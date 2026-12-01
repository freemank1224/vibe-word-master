import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildImageGenerationBody, getImageGenerationUrls, resolveProviderId, supportsMediumImageQuality } from '../../supabase/functions/image-generate/provider.ts';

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
