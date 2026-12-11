import { supabase } from '../../lib/supabaseClient';
import type { CloudPlanetSnapshot, PlanetActivityChannel, PlanetCommand, PlanetOwnerStats, PlanetTerritoryEvent } from './planetCloudTypes';
export type {
  CloudPlanetDuel,
  CloudPlanetPlayer,
  CloudPlanetSnapshot,
  PlanetActivity,
  PlanetActivityChannel,
  PlanetCommand,
  PlanetOwnerStats,
  PlanetTerritoryEvent,
} from './planetCloudTypes';

async function invokePlanet(body: PlanetCommand | { action: 'profile'; ownerId: string } |
  { action: 'activityPage'; channel: PlanetActivityChannel; beforeId: number }) {
  const { data, error } = await supabase.functions.invoke('monster-planet', { body });
  if (error) {
    const response = error.context;
    if (response instanceof Response) {
      const detail = await response.clone().json().catch(() => null);
      if (typeof detail?.error === 'string') throw new Error(detail.error);
    }
    throw error;
  }
  return data;
}

export async function requestPlanetActivityPage(channel: PlanetActivityChannel, beforeId: number): Promise<PlanetTerritoryEvent[]> {
  const data = await invokePlanet({ action: 'activityPage', channel, beforeId });
  if (!Array.isArray(data)) throw new Error('planet_unavailable');
  return data;
}

export async function requestPlanetOwnerStats(ownerId: string): Promise<PlanetOwnerStats> {
  const data = await invokePlanet({ action: 'profile', ownerId });
  if (!data || !Number.isFinite(data.coins) || !Number.isSafeInteger(data.wordCount) || !Number.isFinite(data.totalScore)) {
    throw new Error('profile_unavailable');
  }
  return data;
}

export async function requestPlanetWorld(
  command: PlanetCommand = { action: 'read' },
): Promise<CloudPlanetSnapshot> {
  const data = await invokePlanet(command.action === 'challenge'
    ? { ...command, requestId: command.requestId ?? crypto.randomUUID() }
    : command);
  if (
    !data || !Number.isSafeInteger(data.revision) || !Array.isArray(data.owners) ||
    !Array.isArray(data.players) ||
    !Number.isSafeInteger(data.opened) || !Number.isSafeInteger(data.totalLearning) ||
    typeof data.viewerId !== 'string'
  ) {
    throw new Error('planet_unavailable');
  }
  return data;
}
