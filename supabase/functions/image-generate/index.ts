import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { getImageRequestUserId } from './auth.ts';
import { generateWithinImageQuota, type ImageGenerationReservation } from './quota.ts';
import { buildImageGenerationBody, getImageGenerationUrls, tryGenerateByProvider, type ProviderAttemptFailure } from './provider.ts';
import { buildPrompt, getProviderConfigs, type ProviderConfig } from './config.ts';
import { decodeGeneratedImage, prepareImageUpload, resolveImagePersistence } from './persistence.ts';
import { getWordImageTextInspector, inspectWordImageText } from '../_shared/wordImageText.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
const supabaseServiceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';

const NEW_BUCKET = 'word-images';

const normalizeWord = (text: string): string =>
  text.toLowerCase().trim().replace(/\s+/g, ' ');

const getSupabaseClient = () =>
  createClient(supabaseUrl, supabaseServiceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

const withTimeout = <T>(promise: Promise<T>, timeoutMs: number, timeoutError: string): Promise<T> => {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error(timeoutError)), timeoutMs)
    ),
  ]);
};

// ---------------------------------------------------------------------------
// Robust image extraction — accepts MANY gateway response shapes, not just the
// OpenAI `data[0].b64_json` / `data[0].url`. Relays (NewAPI, tokendance, custom
// gateways) return images in inconsistent places; this tries every known path
// and reports which one matched so a "response has no b64_json/url" failure is
// diagnosable instead of a guess.
// ---------------------------------------------------------------------------
const DIAG_PATHS = [
  'data[0].b64_json', 'data[0].b64', 'data[0].url',
  'data.b64_json', 'data.b64', 'data.url', 'data',
  'images[0].b64_json', 'images[0].b64', 'images[0].url', 'images',
  'result.b64_json', 'result.url', 'result.image', 'result',
  'output.b64_json', 'output.url', 'output',
  'url', 'b64_json', 'b64', 'image', 'image_url', 'imageUrl',
  'choices[0].message.images[0].url',
  'choices[0].message.content',
];

const getPath = (obj: any, path: string): any => {
  const parts = path.split(/\.|\[(\d+)\]/).filter((p) => p !== undefined && p !== '');
  let cur = obj;
  for (const p of parts) {
    if (cur == null) return undefined;
    cur = cur[p];
  }
  return cur;
};

/** Classify a leaf value as an http(s)/data URL, raw base64, or nothing. */
const classifyLeaf = (val: any): { kind: 'url' | 'b64'; value: string } | null => {
  if (val == null) return null;
  if (typeof val !== 'string') return null;
  const v = val.trim();
  if (!v) return null;
  if (/^https?:\/\//i.test(v) || v.startsWith('data:image')) return { kind: 'url', value: v };
  // markdown image or bare URL embedded in text
  const md = v.match(/!\[[^\]]*\]\((https?:\/\/[^)\s]+)/i);
  if (md) return { kind: 'url', value: md[1] };
  const m = v.match(/(https?:\/\/[^\s"'<>]+\.(?:png|jpe?g|webp))/i);
  if (m) return { kind: 'url', value: m[1] };
  // raw base64 blob (must be long enough to plausibly be an image)
  const compact = v.replace(/\s/g, '');
  if (compact.length > 200 && /^[A-Za-z0-9+/]+={0,2}$/.test(compact)) {
    return { kind: 'b64', value: `data:image/png;base64,${compact}` };
  }
  return null;
};

const extractImageFromResponse = (data: any): { found: boolean; kind: string; path?: string; value: string } => {
  if (typeof data === 'string') {
    const c = classifyLeaf(data);
    return c ? { found: true, kind: `string-${c.kind}`, value: c.value } : { found: false, kind: 'string-no-image', value: data.slice(0, 120) };
  }
  if (data == null || typeof data !== 'object') {
    return { found: false, kind: 'non-object', value: String(data).slice(0, 120) };
  }
  for (const path of DIAG_PATHS) {
    const c = classifyLeaf(getPath(data, path));
    if (c) return { found: true, kind: `${path}:${c.kind}`, path, value: c.value };
  }
  return { found: false, kind: 'no-image-in-known-paths', value: '' };
};

// ---------------------------------------------------------------------------
// Diagnostic probe (`action: 'diag'`). Calls a configured provider with the
// REAL Edge Function secret + the REAL model, tries BOTH /v1/images/generations
// and /images/generations, and reports status / content-type / timing / RAW body
// / every extraction attempt. This is how we learn WHY a provider returns
// {"error":{"message":"OK"}} instead of guessing.
// ---------------------------------------------------------------------------
const DIAG_TEST_PROMPT = 'a cute red apple on a clean white table, soft flat illustration, centered, no text';

const diagJson = (obj: any, status = 200): Response =>
  new Response(JSON.stringify(obj, null, 2), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

const runDiag = async (body: any): Promise<Response> => {
  const tiers = getProviderConfigs();
  const tier = typeof body?.tier === 'string' ? body.tier.trim().toLowerCase() : 'primary';
  let provider: ProviderConfig | null = null;
  if (tier === 'secondary') provider = tiers.find((p) => p.id === 'newapi') || tiers[1] || null;
  else if (tier === 'backup') provider = tiers.find((p) => p.id === 'tokendance') || tiers[2] || null;
  else provider = tiers[0] || null;
  if (!provider) {
    return diagJson({
      error: `No provider configured for tier "${tier}"`,
      configuredTiers: tiers.map((p) => ({ id: p.id, model: p.model })),
    }, 503);
  }
  const model = typeof body?.model === 'string' && body.model.trim() ? body.model.trim() : provider.model;
  const prompt = typeof body?.prompt === 'string' && body.prompt.trim() ? body.prompt.trim() : DIAG_TEST_PROMPT;
  const timeoutMs = Number.isFinite(body?.timeoutMs) ? Math.min(Math.max(body.timeoutMs, 10000), 300000) : 240000;
  const urls = getImageGenerationUrls(provider.baseUrl);

  const attempts: any[] = [];
  for (const url of urls) {
    const start = Date.now();
    const attempt: any = { url };
    try {
      const resp = await withTimeout(
        fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${provider.apiKey}`,
            'User-Agent': 'Supabase-Edge-Function-diag',
          },
          body: JSON.stringify(buildImageGenerationBody(provider.id, model, prompt)),
        }),
        timeoutMs,
        `timeout after ${timeoutMs}ms`,
      );
      attempt.status = resp.status;
      attempt.contentType = resp.headers.get('content-type') || '';
      const text = await resp.text();
      attempt.elapsedMs = Date.now() - start;
      attempt.rawBodyLength = text.length;
      attempt.rawBody = text.slice(0, 2000);
      let parsed: any = null;
      try { parsed = JSON.parse(text); } catch (e) { attempt.parseError = e instanceof Error ? e.message : String(e); }
      attempt.extraction = parsed != null ? extractImageFromResponse(parsed) : { found: false, kind: 'non-json' };
      attempts.push(attempt);
      if (attempt.extraction?.found) break; // success — no need to try the next URL
    } catch (e) {
      attempt.elapsedMs = Date.now() - start;
      attempt.fetchError = e instanceof Error ? e.message : String(e);
      attempts.push(attempt);
    }
  }

  return diagJson({
    ok: true,
    tier,
    providerId: provider.id,
    configuredModel: provider.model,
    requestedModel: model,
    baseUrlHost: (() => { try { return new URL(provider!.baseUrl).host; } catch { return provider!.baseUrl; } })(),
    prompt,
    timeoutMs,
    candidateUrls: urls,
    attempts,
  }, 200);
};

// Persist only the shared asset. Library reads can use its URL without
// updating personal word rows, including for older clients.
const persistSharedImage = async (
  sb: ReturnType<typeof getSupabaseClient>,
  normalizedWord: string,
  displayWord: string,
  language: string,
  bytes: Uint8Array<ArrayBuffer>,
  model: string,
): Promise<{ assetId: string; publicUrl: string } | null> => {
  try {
    const { blob, storagePath } = await prepareImageUpload(bytes, language, normalizedWord);

    // Upload to shared storage
    const { error: ulErr } = await sb.storage
      .from(NEW_BUCKET)
      .upload(storagePath, blob, {
        contentType: blob.type || 'image/webp',
        cacheControl: '31536000',
        upsert: true,
      });

    if (ulErr) {
      console.error(`[image-generate] Storage upload failed: ${ulErr.message}`);
      return null;
    }

    // Get public URL
    const { data: urlData } = sb.storage.from(NEW_BUCKET).getPublicUrl(storagePath);
    // A replacement uses the same object key and a one-year browser cache.
    // Persist one versioned URL per upload so reads can share it until redraw.
    const publicUrl = `${urlData.publicUrl}?v=${Date.now()}`;

    // Upsert image_assets row
    const { data: asset, error: iaErr } = await sb
      .from('image_assets')
      .upsert(
        {
          normalized_word: normalizedWord,
          display_word: displayWord,
          language,
          model,
          storage_bucket: NEW_BUCKET,
          storage_path: storagePath,
          public_url: publicUrl,
          file_size_bytes: blob.size,
          status: 'ready',
          error_message: null,
        },
        { onConflict: 'normalized_word,language' }
      )
      .select('id')
      .single();

    if (iaErr) {
      console.error(`[image-generate] image_assets upsert failed: ${iaErr.message}`);
      return null;
    }

    return { assetId: asset.id, publicUrl };
  } catch (err) {
    console.error(`[image-generate] persistSharedImage error: ${err}`);
    return null;
  }
};

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  // Network test endpoint (kept for backward compatibility)
  if (req.method === 'GET' && new URL(req.url).searchParams.get('test') === 'network') {
    const testResults = [];

    try {
      const start = Date.now();
      const resp = await fetch('https://httpbin.org/get', { signal: AbortSignal.timeout(5000) });
      const elapsed = Date.now() - start;
      testResults.push({ name: 'httpbin', status: resp.status, elapsed: `${elapsed}ms`, success: true });
    } catch (e) {
      testResults.push({ name: 'httpbin', error: String(e), success: false });
    }

    try {
      const start = Date.now();
      const resp = await fetch('https://newapi.letsmakesail.xyz/v1/images/generations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'test', prompt: 'test' }),
        signal: AbortSignal.timeout(5000),
      });
      const elapsed = Date.now() - start;
      testResults.push({ name: 'letsmakesail', status: resp.status, elapsed: `${elapsed}ms`, success: resp.status < 500 });
    } catch (e) {
      testResults.push({ name: 'letsmakesail', error: String(e), success: false });
    }

    try {
      const start = Date.now();
      const resp = await fetch('https://newapi.omgteam.me/v1/images/generations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'test', prompt: 'test' }),
        signal: AbortSignal.timeout(5000),
      });
      const elapsed = Date.now() - start;
      testResults.push({ name: 'newapi', status: resp.status, elapsed: `${elapsed}ms`, success: resp.status < 500 });
    } catch (e) {
      testResults.push({ name: 'newapi', error: String(e), success: false });
    }

    try {
      const start = Date.now();
      const resp = await fetch('https://tokendance.space/gateway/v1/images/generations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'test', prompt: 'test' }),
        signal: AbortSignal.timeout(5000),
      });
      const elapsed = Date.now() - start;
      testResults.push({ name: 'tokendance', status: resp.status, elapsed: `${elapsed}ms`, success: resp.status < 500 });
    } catch (e) {
      testResults.push({ name: 'tokendance', error: String(e), success: false });
    }

    return new Response(JSON.stringify({ testResults, timestamp: new Date().toISOString() }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  // API keys for this function are billed. A Supabase publishable/anon key is
  // not proof of a signed-in user, so verify the bearer token with Auth before
  // allowing either cache mutations or upstream image requests.
  const sb = getSupabaseClient();
  const userId = await getImageRequestUserId(
    req.headers.get('Authorization'),
    async (token) => {
      const { data, error } = await sb.auth.getUser(token);
      return error ? null : data.user;
    },
  );
  if (!userId) {
    return new Response(JSON.stringify({ error: 'Authentication required' }), {
      status: 401,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  try {
    const body = await req.json().catch(() => ({}));

    // Diagnostic probe: call a configured provider with the REAL prod secret +
    // REAL model, try every candidate URL, and report status/headers/timing/raw
    // body/extraction. Use this to diagnose "response has no b64_json/url" without
    // guessing. Invoke: { action: 'diag', tier: 'primary'|'secondary'|'backup',
    // model?, prompt?, timeoutMs? }
    if (body?.action === 'diag') {
      return new Response(JSON.stringify({ error: 'Diagnostic action disabled' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const word = typeof body?.word === 'string' ? body.word.trim() : '';
    const language = typeof body?.language === 'string' ? body.language.trim() : 'en';
    const partOfSpeech = typeof body?.partOfSpeech === 'string' ? body.partOfSpeech.trim() : '';
    const force = body?.force === true || body?.force === '1';

    if (!word) {
      return new Response(JSON.stringify({ error: 'Missing word' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const requestId = body?.requestId === undefined ? crypto.randomUUID() : body.requestId;
    if (typeof requestId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(requestId)) {
      return Response.json({ error: 'Invalid image request ID' }, { status: 400, headers: corsHeaders });
    }
    const normalizedWord = normalizeWord(word);
    const lookupCached = async (): Promise<Response | null> => {
      const { data: cached, error } = await sb
        .from('image_assets')
        .select('id, public_url')
        .eq('normalized_word', normalizedWord)
        .eq('language', language)
        .eq('status', 'ready')
        .maybeSingle();
      if (error) throw new Error('Could not check the shared image cache');

      if (cached && cached.public_url) {
        console.log(`[image-generate] Cache hit for "${normalizedWord}" (${language})`);

        return new Response(JSON.stringify({
          ok: true,
          word,
          language,
          providerId: 'cache',
          model: 'cached',
          source: 'cache-hit',
          publicUrl: cached.public_url,
          assetId: cached.id,
          dataUrl: null, // No dataUrl needed for cache hits - client uses publicUrl directly
        }), {
          status: 200,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      return null;
    };

    return await generateWithinImageQuota({
      force,
      headers: corsHeaders,
      lookupCached,
      reserve: async () => {
        const { data, error } = await sb.rpc('reserve_image_generation', {
          p_user_id: userId, p_request_id: requestId, p_word: normalizedWord, p_language: language,
        });
        if (error || !data) throw new Error('Could not reserve image quota');
        return data as ImageGenerationReservation;
      },
      finish: async (reservationId, succeeded) => {
        const { data, error } = await sb.rpc('finish_image_generation', {
          p_user_id: userId, p_request_id: requestId, p_reservation_id: reservationId, p_succeeded: succeeded,
        });
        if (error) throw new Error('Could not finalize image quota');
        return data === true;
      },
      generate: async () => {
        const providers = getProviderConfigs();
        if (providers.length === 0) {
          return new Response(JSON.stringify({ error: 'No medium-quality GPT Image 2 provider is configured' }), {
            status: 500,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          });
        }

        const inspector = await getWordImageTextInspector();
        if (!inspector) {
          return Response.json({ code: 'IMAGE_TEXT_CHECK_UNAVAILABLE', error: 'Image text inspection is not available' }, {
            status: 503,
            headers: corsHeaders,
          });
        }

        const prompt = buildPrompt(word, partOfSpeech);
        const failures: ProviderAttemptFailure[] = [];

        const providerCount = providers.length;
        for (let i = 0; i < providerCount; i++) {
          const provider = providers[i];
          const isPrimary = providerCount > 1 && i === 0;
          const result = await tryGenerateByProvider(provider, prompt, isPrimary);
          if ('error' in result) {
            failures.push(result.error);
            continue;
          }

          const bytes = decodeGeneratedImage(result.dataUrl);
          const verdict = bytes ? inspectWordImageText(bytes, inspector, word) : 'unavailable';
          if (!bytes || verdict !== 'clean') {
            const rejected = verdict === 'rejected';
            return Response.json({
              code: rejected ? 'IMAGE_TEXT_DETECTED' : 'IMAGE_TEXT_CHECK_UNAVAILABLE',
              error: rejected ? 'Generated image contains visible text' : 'Image text inspection is not available',
            }, { status: rejected ? 422 : 503, headers: corsHeaders });
          }

          const persistence = await resolveImagePersistence(result.dataUrl, body, () =>
            persistSharedImage(sb, normalizedWord, word, language, bytes, result.model)
          );
          return Response.json({
            ok: true,
            word,
            language,
            providerId: result.providerId,
            model: result.model,
            attemptedUrl: result.attemptedUrl,
            source: 'generated',
            ...persistence,
          }, { headers: corsHeaders });
        }

        return new Response(JSON.stringify({
          error: 'All image providers failed',
          failures,
        }), {
          status: 502,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      },
    });
  } catch (error) {
    return new Response(JSON.stringify({
      error: error instanceof Error ? error.message : String(error),
    }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
