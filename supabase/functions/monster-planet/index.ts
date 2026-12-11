import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { PlanetCommandError, updateWorld, type WorldInput } from './world.ts';
import type { CloudPlanetSnapshot, PlanetCommand } from '../../../features/monster-planet/planetCloudTypes.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  const token = req.headers.get('Authorization')?.match(/^Bearer (.+)$/i)?.[1];
  if (!token) return json({ error: 'sign_in_required' }, 401);
  try {
    const admin = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
    const { data: { user }, error: authError } = await admin.auth.getUser(token);
    if (authError || !user || user.is_anonymous) return json({ error: 'sign_in_required' }, 401);
    const body = await req.json().catch(() => null);
    const channel = body?.channel;
    const validChannel = channel === 'broadcasts' || channel === 'losses';
    if (body?.action === 'profile') {
      if (typeof body.ownerId !== 'string' || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(body.ownerId)) {
        return json({ error: 'invalid_request' }, 400);
      }
      const { data, error } = await admin.rpc('monster_planet_owner_stats_v1', { p_owner: body.ownerId });
      if (error) throw new Error('read_owner_stats');
      return data ? json(data) : json({ error: 'profile_unavailable' }, 404);
    }
    if (body?.action === 'activityPage') {
      if (!validChannel || !Number.isSafeInteger(body.beforeId) || body.beforeId < 1) return json({ error: 'invalid_request' }, 400);
      const { data, error } = await admin.rpc('monster_planet_activity_page_v1', {
        p_viewer: user.id, p_channel: channel, p_before: body.beforeId,
      });
      if (error || !Array.isArray(data)) throw new Error('read_activity_page');
      return json(data);
    }
    if (
      !body || !['read', 'challenge', 'accept', 'decline', 'ackActivity'].includes(body.action) ||
      (body.action === 'ackActivity' && (!validChannel || !Number.isSafeInteger(body.throughId) || body.throughId < 1)) ||
      (body.action === 'challenge' &&
        (typeof body.dot !== 'string' || body.dot.length > 32 ||
          typeof body.expectedOwner !== 'string')) ||
      (['accept', 'decline'].includes(body.action) && typeof body.duelId !== 'string')
    ) return json({ error: 'invalid_request' }, 400);
    const command: PlanetCommand = body;
    const viewerId = user.id;
    const ack = command.action === 'ackActivity' ? command : undefined;
    async function withActivity(snapshot: CloudPlanetSnapshot) {
      const { data, error } = await admin.rpc('monster_planet_activity_v1', {
        p_viewer: viewerId, p_revision: snapshot.revision,
        p_channel: ack?.channel ?? null, p_through: ack?.throughId ?? null,
      });
      if (error || !data?.activity || !Array.isArray(data.recentClaims)) throw new Error('read_activity');
      const occupied = new Set(snapshot.owners.map(([dot]) => dot));
      const recentClaims = (data.recentClaims as [string, string][]).filter(([dot]) => occupied.has(dot));
      return json({ ...snapshot, activity: data.activity, recentClaims });
    }
    const requestId = command.action === 'challenge' && command.requestId
      ? command.requestId
      : crypto.randomUUID();
    if (typeof requestId !== 'string' || !/^[a-f0-9-]{36}$/i.test(requestId)) {
      return json({ error: 'invalid_request' }, 400);
    }
    for (let attempt = 0; attempt < 5; attempt++) {
      const { data, error } = await admin.rpc('monster_planet_input_v1');
      if (error || !data) throw new Error('read_world');
      const input: WorldInput = data;
      const { next, snapshot, changed, territoryChanges } = updateWorld(input, user.id, command, requestId);
      if (!changed) return await withActivity(snapshot);
      const { data: rev, error: saveError } = await admin.rpc('monster_planet_commit_activity_v1', {
        p_revision: input.revision,
        p_day: input.day,
        p_state: next,
        p_events: territoryChanges,
      });
      if (saveError) throw new Error('publish_world');
      if (typeof rev === 'number') return await withActivity({ ...snapshot, revision: rev });
    }
    return json({ error: 'world_busy' }, 409);
  } catch (error) {
    if (error instanceof PlanetCommandError) return json({ error: error.message }, 409);
    console.error('[Monster Planet]', error instanceof Error ? error.message : 'unavailable');
    return json({ error: 'planet_unavailable' }, 503);
  }
});
