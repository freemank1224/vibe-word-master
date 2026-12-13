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

export type ProviderConfig = {
  id: ProviderId;
  baseUrl: string;
  apiKey: string;
  model: string;
};

export type ProviderAttemptFailure = {
  providerId: ProviderId;
  url: string;
  message: string;
  status?: number;
  timedOut?: boolean;
};

// The budget covers all configured providers, including alias requests and
// downloads. Do not start a new billable request with only seconds to spare.
export async function generateWithFallback(providers: readonly ProviderConfig[], prompt: string) {
  const deadline = performance.now() + 90_000;
  const failures: ProviderAttemptFailure[] = [];
  for (const [index, provider] of providers.entries()) {
    const remainingMs = Math.ceil(deadline - performance.now());
    if (remainingMs < 10_000) return { failures, timedOut: true };
    const result = await tryGenerateByProvider(provider, prompt, providers.length > 1 && index === 0, remainingMs);
    if (!('error' in result)) return result;
    failures.push(result.error);
  }
  return { failures, timedOut: failures.some(failure => failure.timedOut) };
}

const encodeBase64 = (bytes: Uint8Array): string => {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
};

/**
 * The two URL shapes are aliases of the same billable endpoint. A 404/405
 * means the route may be wrong. A timeout or unusable success may already
 * have generated an image, so never replay those on a second alias.
 */
export async function tryGenerateByProvider(
  provider: ProviderConfig,
  prompt: string,
  isPrimary: boolean,
  remainingMs = 90_000,
): Promise<{ dataUrl: string; providerId: ProviderId; model: string; attemptedUrl: string } | { error: ProviderAttemptFailure }> {
  const urls = getImageGenerationUrls(provider.baseUrl);
  const timeoutMs = Math.min(remainingMs, isPrimary ? 90_000 : 60_000);
  const signal = AbortSignal.timeout(timeoutMs);
  const body = JSON.stringify(buildImageGenerationBody(provider.id, provider.model, prompt));
  const providerId = provider.id;
  for (const url of urls) {
    const fail = (message: string, status?: number) => ({ error: { providerId, url, message, status } });
    try {
      signal.throwIfAborted();
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${provider.apiKey}`,
          'User-Agent': 'Supabase-Edge-Function',
        },
        body, signal,
      });

      const data = await response.json().catch(() => null);
      signal.throwIfAborted();
      if (!response.ok) {
        if ((response.status === 404 || response.status === 405) && url !== urls.at(-1)) continue;
        return fail(data?.error?.message || `${response.status} ${response.statusText}`, response.status);
      }
      if (typeof data?.quality === 'string' && data.quality !== 'medium') {
        return fail('Provider did not deliver medium quality');
      }

      const item = data?.data?.[0];
      const result = { providerId, model: provider.model, attemptedUrl: url };
      if (typeof item?.b64_json === 'string' && item.b64_json) {
        return { ...result, dataUrl: `data:image/png;base64,${item.b64_json}` };
      }
      if (typeof item?.url === 'string' && item.url) {
        // Include the provider's image download and body read in its original budget.
        const image = await fetch(item.url, { signal });
        if (!image.ok) {
          await image.body?.cancel().catch(() => {});
          return fail(`Image download failed (${image.status})`, image.status);
        }
        const bytes = new Uint8Array(await image.arrayBuffer());
        const type = image.headers.get('content-type')?.split(';')[0] || 'image/png';
        return { ...result, dataUrl: `data:${type};base64,${encodeBase64(bytes)}` };
      }
      return fail('response has no b64_json/url');
    } catch (error) {
      if (signal.aborted || (error instanceof Error && error.name === 'TimeoutError')) {
        return { error: { providerId, url, timedOut: true, message: `Request timeout after ${Math.ceil(timeoutMs / 1000)}s` } };
      }
      return fail(error instanceof Error ? error.message : String(error));
    }
  }
  return { error: { providerId, url: provider.baseUrl, message: 'Invalid provider base URL' } };
}
