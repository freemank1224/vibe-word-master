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

const normalizeWord = (text: string): string => text.toLowerCase().trim().replace(/\s+/g, ' ');

const getImageStorageStats = async (): Promise<{
  imageStorageBytes: number;
  imageObjectCount: number;
  averageImageBytes: number;
}> => {
  const pageSize = 1000;
  let page = 0;
  let hasMore = true;
  let imageStorageBytes = 0;
  let imageObjectCount = 0;

  while (hasMore) {
    const from = page * pageSize;
    const to = from + pageSize - 1;

    const { data, error } = await supabase
      .schema('storage')
      .from('objects')
      .select('metadata')
      .eq('bucket_id', 'vocab-images')
      .range(from, to);

    if (error) {
      throw new Error(`Failed loading storage objects page ${page}: ${error.message}`);
    }

    if (!data || data.length === 0) {
      hasMore = false;
      break;
    }

    for (const row of data as Array<{ metadata?: { size?: number | string | null } | null }>) {
      const rawSize = row?.metadata?.size;
      const size = typeof rawSize === 'number' ? rawSize : Number(rawSize || 0);
      if (Number.isFinite(size) && size > 0) {
        imageStorageBytes += size;
      }
      imageObjectCount += 1;
    }

    hasMore = data.length === pageSize;
    page += 1;
  }

  return {
    imageStorageBytes,
    imageObjectCount,
    averageImageBytes: imageObjectCount > 0 ? imageStorageBytes / imageObjectCount : 0,
  };
};

const getRegistrationStats = (days: number) =>
  supabase.rpc('admin_registration_stats', { p_days: days });

const getGlobalStats = async () => {
  const pageSize = 1000;
  const uniqueWords = new Map<string, { hasImage: boolean }>();

  let page = 0;
  let hasMore = true;

  while (hasMore) {
    const from = page * pageSize;
    const to = from + pageSize - 1;

    const { data, error } = await supabase
      .from('words')
      .select('text,language,image_path,image_asset:image_assets!words_image_asset_id_fkey(status,public_url)')
      .or('deleted.eq.false,deleted.is.null')
      .order('id')
      .range(from, to);

    if (error) {
      throw new Error(`Failed loading words page ${page}: ${error.message}`);
    }

    if (!data || data.length === 0) {
      hasMore = false;
      break;
    }

    const rows = data as unknown as Array<{
      text: string;
      language: string | null;
      image_path: string | null;
      image_asset: { status: string; public_url: string | null } | null;
    }>;
    for (const row of rows) {
      const text = (row.text || '').trim();
      if (!text) continue;

      const language = (row.language || 'en').trim();
      const key = `${normalizeWord(text)}::${language}`;
      const hasImage = !!(row.image_path || (row.image_asset?.status === 'ready' && row.image_asset.public_url));
      const existing = uniqueWords.get(key);

      if (!existing) {
        uniqueWords.set(key, { hasImage });
      } else if (hasImage && !existing.hasImage) {
        existing.hasImage = true;
      }
    }

    hasMore = data.length === pageSize;
    page += 1;
  }

  const totalWords = uniqueWords.size;
  const wordsWithImages = Array.from(uniqueWords.values()).filter((entry) => entry.hasImage).length;

  const readyPronunciations = new Set<string>();
  page = 0;
  hasMore = true;

  while (hasMore) {
    const from = page * pageSize;
    const to = from + pageSize - 1;

    const { data, error } = await supabase
      .from('pronunciation_assets')
      .select('normalized_word,language')
      .eq('status', 'ready')
      .range(from, to);

    if (error) {
      throw new Error(`Failed loading pronunciation assets page ${page}: ${error.message}`);
    }

    if (!data || data.length === 0) {
      hasMore = false;
      break;
    }

    for (const row of data as Array<{ normalized_word?: string | null; language?: string | null }>) {
      const normalizedWord = (row.normalized_word || '').trim();
      if (!normalizedWord) continue;

      const language = (row.language || 'en').trim();
      const key = `${normalizedWord}::${language}`;

      if (uniqueWords.has(key)) {
        readyPronunciations.add(key);
      }
    }

    hasMore = data.length === pageSize;
    page += 1;
  }

  const { data: registration, error: registrationError } = await getRegistrationStats(1);
  if (registrationError) {
    console.warn('[admin-console] Registered user count unavailable', registrationError.code);
  }
  const totalUsers = typeof registration?.total === 'number' ? registration.total : null;
  const imageStorage = await getImageStorageStats();

  return {
    totalWords,
    wordsWithImages,
    imageCoverageRate: totalWords > 0 ? (wordsWithImages / totalWords) * 100 : 0,
    wordsWithPronunciations: readyPronunciations.size,
    pronunciationCoverageRate: totalWords > 0 ? (readyPronunciations.size / totalWords) * 100 : 0,
    totalUsers,
    imageStorageBytes: imageStorage.imageStorageBytes,
    imageObjectCount: imageStorage.imageObjectCount,
    averageImageBytes: imageStorage.averageImageBytes,
  };
};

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

    const stats = await getGlobalStats();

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
