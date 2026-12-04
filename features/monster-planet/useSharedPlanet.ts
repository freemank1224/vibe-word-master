import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { requestPlanetWorld, type CloudPlanetSnapshot, type PlanetCommand } from './planetCloud';
import { getPlanetOwner, type PlanetOwner } from './planetOwners';

/** Share one server revision between the homepage globe, the atlas and both rankings. */
export function useSharedPlanet(userId: string) {
  const [world, setWorld] = useState<CloudPlanetSnapshot>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const inFlight = useRef<'read' | 'action' | null>(null);
  const pendingChallenge = useRef<{ dot: string; owner: string; id: string }>(undefined);
  const lastSeen = useRef<Set<string>>(undefined);
  const storageKey = 'monster-planet.shared.seen:' + userId;
  const remember = useCallback((dots: Set<string>) => {
    lastSeen.current = dots;
    try { localStorage.setItem(storageKey, JSON.stringify([...dots])); } catch { /* Keep the session baseline. */ }
  }, [storageKey]);
  const generation = useRef(0);
  const run = useCallback(async (command: PlanetCommand = { action: 'read' }) => {
    const reading = command.action === 'read';
    if (!userId || inFlight.current === 'action' || (reading && inFlight.current)) return;
    // Player input can supersede a background poll; the older response cannot roll the map back.
    const session = ++generation.current;
    inFlight.current = reading ? 'read' : 'action';
    setBusy(!reading);
    if (command.action === 'challenge') {
      const last = pendingChallenge.current;
      const id = last && last.dot === command.dot && last.owner === command.expectedOwner ? last.id : crypto.randomUUID();
      pendingChallenge.current = { id, dot: command.dot, owner: command.expectedOwner };
      command = { ...command, requestId: id };
    }
    try {
      const snapshot = await requestPlanetWorld(command);
      if (session !== generation.current) return;
      if (snapshot.viewerId !== userId) throw new Error('planet_unavailable');
      if (!lastSeen.current) {
        try {
          const stored: unknown = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
          if (Array.isArray(stored) && stored.every(id => typeof id === 'string')) lastSeen.current = new Set(stored);
        } catch { /* Use the first verified world as a baseline. */ }
        if (!lastSeen.current) remember(new Set(snapshot.owners.filter(([, owner]) => owner === userId).map(([dot]) => dot)));
      }
      if (!reading || (snapshot.duel && pendingChallenge.current &&
          snapshot.duel.id === userId + '/' + pendingChallenge.current.id)) pendingChallenge.current = undefined;
      setWorld(snapshot);
      setError('');
    } catch (cause) {
      if (session === generation.current) setError(cause instanceof Error ? cause.message : 'planet_unavailable');
    } finally {
      if (session === generation.current) {
        inFlight.current = null;
        setBusy(false);
      }
    }
  }, [userId, remember, storageKey]);

  useEffect(() => {
    const refresh = () => { if (!document.hidden) void run(); };
    refresh();
    const timer = window.setInterval(refresh, 30_000);
    window.addEventListener('focus', refresh);
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      generation.current++;
      inFlight.current = null;
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('online', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [run]);
  const owners = useMemo(() => new Map(world?.owners), [world]);
  const directory = useMemo(() => {
    const players = new Map<string, PlanetOwner>();
    for (const player of world?.players ?? []) {
      const profile = getPlanetOwner(player.id);
      players.set(player.id, { ...profile, nameZh: player.name, nameEn: player.name });
    }
    return players;
  }, [world]);
  const acknowledgeMap = useCallback(() => {
    if (!world || !lastSeen.current) return;
    const mine = new Set(world.owners.filter(([, owner]) => owner === userId).map(([dot]) => dot));
    const previous = lastSeen.current;
    const added = [...mine].filter(id => !previous.has(id));
    if (!added.length && previous.size === mine.size) return;
    remember(mine);
    const count = mine.size - previous.size;
    if (count > 0 && added.length) return { id: added[0], count, sequence: world.revision };
  }, [world, userId, remember]);
  return { userId, world, owners, directory, busy, error, run, acknowledgeMap };
}
export type SharedPlanet = ReturnType<typeof useSharedPlanet>;
