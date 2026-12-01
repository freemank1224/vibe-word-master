export type ProviderId = 'openai' | 'letsmakesail' | 'newapi' | 'tokendance';

/** Only these configured GPT Image 2 model names use the selected medium quality tier. */
export const supportsMediumImageQuality = (model: string): boolean =>
  /^(?:codex-)?gpt-image-2(?:-\d{4}-\d{2}-\d{2})?$/.test(model);

export const resolveProviderId = (baseUrl: string, fallback: ProviderId): ProviderId => {
  const normalized = baseUrl.trim().toLowerCase();
  try {
    if (new URL(normalized).hostname === 'api.openai.com') return 'openai';
  } catch {
    // Preserve the legacy fallback for malformed or custom gateway URLs.
  }
  if (normalized.includes('letsmakesail')) return 'letsmakesail';
  if (normalized.includes('omgteam') || normalized.includes('newapi')) return 'newapi';
  if (normalized.includes('tokendance')) return 'tokendance';
  return fallback;
};

export const getImageGenerationUrls = (baseUrl: string): string[] => {
  const sanitized = baseUrl.trim().replace(/\/$/, '');
  if (!sanitized) return [];
  if (sanitized.endsWith('/images/generations')) return [sanitized];
  if (sanitized.endsWith('/images')) return [`${sanitized}/generations`];
  if (sanitized.endsWith('/v1')) return [`${sanitized}/images/generations`];
  return [`${sanitized}/v1/images/generations`, `${sanitized}/images/generations`];
};

export const buildImageGenerationBody = (providerId: ProviderId, model: string, prompt: string) => ({
  model,
  prompt,
  n: 1,
  size: '1024x1024',
  quality: 'medium',
  // GPT Image on OpenAI returns base64 automatically and rejects this legacy
  // parameter. Keep it for the existing third-party gateways.
  ...(providerId === 'openai' ? {} : { response_format: 'b64_json' }),
});
