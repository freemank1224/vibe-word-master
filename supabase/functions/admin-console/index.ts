import { assetKey, coverage, imageStorageStats, optionalMetric } from './stats.ts';
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const superAdminEmail = (Deno.env.get('PRONUNCIATION_REBUILD_ADMIN_EMAIL') || 'dysonfreeman@outlook.com').toLowerCase();

const supabase = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const getRegistrationStats = (days: number) =>
  supabase.rpc('admin_registration_stats', { p_days: days });

async function readActiveWords() {
  const active = new Map<string, boolean>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('words')
      .select('text,language,image_path,image_asset:image_assets!words_image_asset_id_fkey(status,public_url)')
      .or('deleted.eq.false,deleted.is.null').order('id').range(from, from + 999);
    if (error || !data) throw new Error('Unable to read active words');
    for (const row of data as unknown as Array<{
      text: string; language: string | null; image_path: string | null;
      image_asset: { status: string; public_url: string | null } | null;
    }>) {
      if (!row.text?.trim()) continue;
      const key = assetKey(row.text, row.language);
      const linked = !!(row.image_path || (row.image_asset?.status === 'ready' && row.image_asset.public_url));
      active.set(key, linked || !!active.get(key));
    }
    if (data.length < 1000) return active;
  }
}

async function readyAssets(table: 'image_assets' | 'pronunciation_assets') {
  const keys = new Set<string>();
  for (let from = 0; ; from += 1000) {
    let query = supabase.from(table).select('normalized_word,language').eq('status', 'ready');
    if (table === 'image_assets') query = query.not('public_url', 'is', null).neq('public_url', '');
    const { data, error } = await query.order('id').range(from, from + 999);
    if (error || !data) throw new Error('Unable to read ready assets');
    for (const asset of data) {
      if (asset.normalized_word?.trim()) keys.add(assetKey(asset.normalized_word, asset.language));
    }
    if (data.length < 1000) return keys;
  }
}

async function getGlobalStats() {
  // Read the original bucket through Storage, without exposing storage.objects
  // to PostgREST. Shared images also contribute to coverage without a word FK.
  const [active, audio, images, totalUsers, storage] = await Promise.all([
    readActiveWords(),
    optionalMetric('audio', () => readyAssets('pronunciation_assets')),
    optionalMetric('images', () => readyAssets('image_assets')),
    optionalMetric('registration', async () => {
      const { data, error } = await getRegistrationStats(1);
      if (error || typeof data?.total !== 'number') throw new Error('Registration unavailable');
      return data.total;
    }),
    optionalMetric('storage', () => imageStorageStats(
      (prefix, offset, limit, signal) => supabase.storage.from('vocab-images').list(
        prefix, { offset, limit, sortBy: { column: 'name', order: 'asc' } }, { signal },
      ), AbortSignal.timeout(6000),
    )),
  ]);
  const imageCoverage = coverage(images, active, true);
  const audioCoverage = coverage(audio, active);
  return {
    totalWords: active.size, totalUsers,
    wordsWithImages: imageCoverage.count, imageCoverageRate: imageCoverage.rate,
    wordsWithPronunciations: audioCoverage.count, pronunciationCoverageRate: audioCoverage.rate,
    imageStorageBytes: storage?.imageStorageBytes ?? null,
    imageObjectCount: storage?.imageObjectCount ?? null,
    averageImageBytes: storage?.averageImageBytes ?? null,
  };
}

let pendingStats: ReturnType<typeof getGlobalStats> | undefined;

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ ok: false, error: 'Method not allowed' }), {
      status: 405,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  if (!supabaseUrl || !serviceRoleKey) {
    return new Response(JSON.stringify({ ok: false, error: 'Missing Supabase service env vars' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  try {
    const authHeader = req.headers.get('Authorization') || req.headers.get('authorization') || '';
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();

    if (!token) {
      return new Response(JSON.stringify({ ok: false, error: 'Missing bearer token' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { data: userData, error: userError } = await supabase.auth.getUser(token);
    if (userError || !userData?.user) {
      return new Response(JSON.stringify({ ok: false, error: 'Invalid auth token' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const email = (userData.user.email || '').toLowerCase().trim();
    if (email !== superAdminEmail) {
      return new Response(JSON.stringify({ ok: false, error: `Permission denied for ${email}` }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const payload = await req.json().catch(() => ({}));
    const action = typeof payload?.action === 'string' ? payload.action : 'stats';

    if (action === 'registration_stats') {
      const days = payload.days ?? 30;
      if (days !== 30 && days !== 90 && days !== 365) {
        return Response.json({ ok: false, error: 'Invalid registration period' }, { status: 400, headers: corsHeaders });
      }

      const { data: registration, error } = await getRegistrationStats(days);
      if (error || !registration) {
        console.error('[admin-console] Registration stats unavailable', error?.code);
        return Response.json({ ok: false, error: 'Registration statistics are unavailable' }, { status: 500, headers: corsHeaders });
      }
      return Response.json({ ok: true, registration }, { headers: { ...corsHeaders, 'Cache-Control': 'no-store' } });
    }

    if (action === 'image_backfill_status' || action === 'image_backfill_start' || action === 'image_backfill_stop') {
      const { data: imageBackfill, error } = action === 'image_backfill_status'
        ? await supabase.rpc('image_backfill_status')
        : await supabase.rpc('image_backfill_set_running', { p_running: action === 'image_backfill_start' });
      if (error) {
        console.error('[admin-console] Image backfill control failed', error.code);
        return Response.json({ ok: false, error: 'Image backfill is unavailable' }, { status: 500, headers: corsHeaders });
      }
      return Response.json({ ok: true, imageBackfill }, { headers: corsHeaders });
    }

    if (action !== 'stats') {
      return new Response(JSON.stringify({ ok: false, error: `Unsupported action: ${action}` }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    pendingStats ??= getGlobalStats().finally(() => { pendingStats = undefined; });
    const stats = await pendingStats;

    return new Response(JSON.stringify({ ok: true, stats }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (error) {
    return new Response(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : 'Unknown error' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
