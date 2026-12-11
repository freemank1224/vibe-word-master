import { growthClaim } from './planetConquest.ts';

export const recentClaimWindow = 24 * 60 * 60 * 1000;

// Keep the acquisition time with the coordinate. A player can lose and reclaim
// the same dot between visits, without a change in the final set of coordinates.
export type SeenLand = Map<string, number>;
export function restoreSeenLand(raw: string | null, mine: SeenLand): SeenLand {
  try {
    const saved: unknown = JSON.parse(raw ?? 'null');
    if (Array.isArray(saved)) {
      if (saved.every(item => typeof item === 'string')) {
        return new Map(saved.map(id => [id, mine.get(id) ?? 0]));
      }
      if (saved.every(item => Array.isArray(item) && item.length === 2 &&
          typeof item[0] === 'string' && Number.isFinite(item[1]))) return new Map(saved);
    }
  } catch { /* Start from the verified ownership snapshot. */ }
  // A first visit should celebrate a newly earned dot, even for a first-time lord.
  return new Map([...mine].filter(([, acquiredAt]) => !acquiredAt));
}

export function unseenLand(previous: SeenLand, mine: SeenLand, home?: string) {
  const held = new Set<string>();
  for (const [dot, acquiredAt] of mine) {
    const seenAt = previous.get(dot);
    if (seenAt !== undefined && acquiredAt <= seenAt) held.add(dot);
  }
  return growthClaim(held, new Set(mine.keys()), home);
}
