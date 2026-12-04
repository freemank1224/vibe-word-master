import { supabase } from '../../lib/supabaseClient';
import type { CloudPlanetSnapshot, PlanetCommand } from './planetCloudTypes';
export type {
  CloudPlanetDuel,
  CloudPlanetPlayer,
  CloudPlanetSnapshot,
  PlanetCommand,
} from './planetCloudTypes';

export async function requestPlanetWorld(
  command: PlanetCommand = { action: 'read' },
): Promise<CloudPlanetSnapshot> {
  const body = command.action === 'challenge'
    ? { ...command, requestId: command.requestId ?? crypto.randomUUID() }
    : command;
  const { data, error } = await supabase.functions.invoke('monster-planet', { body });
  if (error) {
    const response = error.context;
    if (response instanceof Response) {
      const detail = await response.clone().json().catch(() => null);
      if (typeof detail?.error === 'string') throw new Error(detail.error);
    }
    throw error;
  }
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
