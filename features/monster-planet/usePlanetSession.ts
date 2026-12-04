import { useMemo, useSyncExternalStore } from 'react';
import type { PlanetPlaySession } from './planetGame';
import { browserPlanetEnvironment, createPlanetSessionStore } from './planetSessionStore';

/** The snapshot and dispatcher switch together; stale callbacks stay bound to their own profile. */
export function usePlanetSession(profile: string | null): PlanetPlaySession {
  const store = useMemo(() => createPlanetSessionStore(profile, browserPlanetEnvironment()), [profile]);
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  return [snapshot, store.dispatch];
}
