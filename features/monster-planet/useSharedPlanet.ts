import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { requestPlanetActivityPage, requestPlanetOwnerStats, requestPlanetWorld, type CloudPlanetSnapshot, type PlanetCommand } from './planetCloud';
import { supabase } from '../../lib/supabaseClient';
import { restoreSeenLand, unseenLand, type SeenLand } from './planetClaimHistory';
import { getPlanetOwner, type PlanetOwner } from './planetOwners';

/** Share one server revision between the homepage globe, the atlas and both rankings. */
export function useSharedPlanet(userId: string) {
  const [snapshot, setWorld] = useState<CloudPlanetSnapshot>();
  const world = snapshot?.viewerId === userId ? snapshot : undefined;
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const inFlight = useRef<'read' | 'action' | null>(null);
  const refreshAfterRequest = useRef(false);
  const pendingChallenge = useRef<{ dot: string; owner: string; id: string }>(undefined);
  const lastSeen = useRef<SeenLand>(undefined);
  const storageKey = 'monster-planet.shared.seen:' + userId;
  const remember = useCallback((dots: SeenLand) => {
    lastSeen.current = dots;
    try { localStorage.setItem(storageKey, JSON.stringify([...dots])); } catch { /* Keep the session baseline. */ }
  }, [storageKey]);
  const generation = useRef(0);
  const activeViewer = useRef(userId);
  const run = useCallback(async (command: PlanetCommand = { action: 'read' }): Promise<boolean> => {
    const reading = command.action === 'read';
    const receipt = command.action === 'ackActivity';
    if (!userId || inFlight.current === 'action' || (reading && inFlight.current)) return false;
    // Player input can supersede a background poll; the older response cannot roll the map back.
    const session = ++generation.current;
    inFlight.current = reading || receipt ? 'read' : 'action';
    setBusy(!reading && !receipt);
    if (command.action === 'challenge') {
      const last = pendingChallenge.current;
      const sameInvite = last && last.dot === command.dot && last.owner === command.expectedOwner;
      const id = sameInvite ? last.id : crypto.randomUUID();
      pendingChallenge.current = { id, dot: command.dot, owner: command.expectedOwner };
      command = { ...command, requestId: id };
    }
    try {
      const snapshot = await requestPlanetWorld(command);
      if (session !== generation.current) {
        // A receipt may finish after the player has started another action. Refresh
        // the visible counters without blocking or superseding a duel action in flight.
        if (receipt && activeViewer.current === userId && snapshot.viewerId === userId) {
          if (inFlight.current) refreshAfterRequest.current = true;
          else if (!document.hidden) void run();
          return true;
        }
        return false;
      }
      if (snapshot.viewerId !== userId) throw new Error('planet_unavailable');
      if (command.action === 'challenge' || (snapshot.duel && pendingChallenge.current &&
          snapshot.duel.id === userId + '/' + pendingChallenge.current.id)) pendingChallenge.current = undefined;
      setWorld(current => current?.viewerId === userId && current.revision > snapshot.revision ? current : snapshot);
      setError('');
      return true;
    } catch (cause) {
      if (session === generation.current) setError(cause instanceof Error ? cause.message : 'planet_unavailable');
      return false;
    } finally {
      if (session === generation.current) {
        inFlight.current = null;
        setBusy(false);
        if (refreshAfterRequest.current) {
          refreshAfterRequest.current = false;
          if (!document.hidden) void run();
        }
      }
    }
  }, [userId]);

  useEffect(() => {
    activeViewer.current = userId;
    lastSeen.current = undefined;
    pendingChallenge.current = undefined;
    setError('');
    const refresh = () => {
      if (document.hidden) return;
      if (inFlight.current) refreshAfterRequest.current = true;
      else void run();
    };
    const channel = userId ? supabase.channel('planet-activity:' + userId)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'monster_planet_activity_signal' }, refresh)
      .subscribe() : undefined;
    refresh();
    const timer = window.setInterval(refresh, 30_000);
    window.addEventListener('focus', refresh);
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      activeViewer.current = '';
      generation.current++;
      refreshAfterRequest.current = false;
      inFlight.current = null;
      if (channel) void supabase.removeChannel(channel);
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('online', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [run, userId]);
  const owners = useMemo(() => new Map(world?.owners), [world]);
  const directory = useMemo(() => {
    const players = new Map<string, PlanetOwner>();
    for (const player of world?.players ?? []) {
      const profile = getPlanetOwner(player.id);
      players.set(player.id, { ...profile, nameZh: player.name, nameEn: player.name });
    }
    return players;
  }, [world]);
  const recentClaims = useMemo(() => new Map(
    world?.recentClaims?.map(([dot, time]) => [dot, Date.parse(time)] as const)
  ), [world?.recentClaims]);
  const mine = useMemo(() => new Map(
    (world?.owners ?? []).filter(([, owner]) => owner === userId)
      .map(([dot]) => [dot, recentClaims.get(dot) ?? 0] as const)
  ), [world?.owners, userId, recentClaims]);

  const baseline = useCallback(() => {
    if (lastSeen.current) return lastSeen.current;
    let saved: string | null = null;
    try { saved = localStorage.getItem(storageKey); } catch { /* In-memory baseline. */ }
    const restored = restoreSeenLand(saved, mine);
    remember(restored);
    return restored;
  }, [mine, remember, storageKey]);
  const acknowledgeMap = useCallback(() => {
    if (!world) return;
    const previous = baseline();
    if (previous === mine) return;
    const claim = unseenLand(previous, mine, getPlanetOwner(userId).home);
    if (claim || mine.size !== previous.size ||
        [...mine].some(([dot, time]) => previous.get(dot) !== time)) remember(mine);
    else lastSeen.current = mine;
    if (claim) return { ...claim, owner: userId, count: claim.dots.length, sequence: world.revision };
  }, [world, mine, userId, baseline, remember]);
  return { userId, world, owners, directory, recentClaims, profileStats: requestPlanetOwnerStats, activityPage: requestPlanetActivityPage,
    busy, error, run, acknowledgeMap };
}
export type SharedPlanet = ReturnType<typeof useSharedPlanet>;
