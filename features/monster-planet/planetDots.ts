import {
  defaultNeutral,
  hasLand,
  mineHome,
  originalMine,
  plots,
  radians,
  rivalHome,
  surfaceId,
} from './planetWorld.ts';

export interface PlanetDot {
  readonly id: string;
  readonly tile: string;
  readonly lon: number;
  readonly lat: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export const dotSpacingDegrees = 2.6;
const dots = new Map<string, PlanetDot>();
const byTile = new Map<string, PlanetDot[]>();

function addDot(id: string, tile: string, lon: number, lat: number) {
  const ring = Math.cos(lat * radians);
  const dot = {
    id,
    tile,
    lon,
    lat,
    x: Math.sin(lon * radians) * ring,
    y: Math.sin(lat * radians),
    z: Math.cos(lon * radians) * ring,
  };
  dots.set(id, dot);
  const peers = byTile.get(tile);
  if (peers) peers.push(dot);
  else byTile.set(tile, [dot]);
}

// These stable row/column IDs describe the same physical dots at every zoom and in both views.
const rows = Math.round(180 / dotSpacingDegrees);
for (let row = 0; row < rows; row++) {
  const lat = 90 - ((row + 0.5) * 180) / rows;
  const columns = Math.max(4, 4 * Math.round(((360 / dotSpacingDegrees) * Math.cos(lat * radians)) / 4));
  for (let col = 0; col < columns; col++) {
    const lon = -180 + ((col + 0.5) * 360) / columns;
    const tile = surfaceId(lon, lat);
    if (plots.has(tile) && hasLand(lon, lat)) {
      addDot(`P${String(row + 1).padStart(2, '0')}-${String(col + 1).padStart(3, '0')}`, tile, lon, lat);
    }
  }
}
for (const plot of plots.values()) {
  if (!byTile.has(plot.id)) addDot(`C${plot.col + 1}-${plot.row + 1}`, plot.id, plot.lon, plot.lat);
}
export const planetDots: ReadonlyMap<string, PlanetDot> = dots;

const chordSquared = (a: Pick<PlanetDot, 'x' | 'y' | 'z'>, b: Pick<PlanetDot, 'x' | 'y' | 'z'>) =>
  (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2;

export function planetDotForTile(tile: string): string | undefined {
  const p = plots.get(tile),
    available = byTile.get(tile);
  if (!p || !available) return;
  const ring = Math.cos(p.lat * radians);
  const center = {
    x: Math.sin(p.lon * radians) * ring,
    y: Math.sin(p.lat * radians),
    z: Math.cos(p.lon * radians) * ring,
  };
  return available.reduce((best, dot) =>
    chordSquared(center, dot) < chordSquared(center, best) ? dot : best,
  ).id;
}

/** Great-circle nearest dot, with stable atlas order breaking equal-distance ties. */
export function nearestPlanetDot(originId: string, include: (id: string) => boolean): string | undefined {
  const origin = dots.get(originId);
  if (!origin) return;
  let best: string | undefined,
    distance = Infinity;
  for (const dot of dots.values()) {
    if (!include(dot.id)) continue;
    const candidate = chordSquared(origin, dot);
    if (candidate < distance) {
      distance = candidate;
      best = dot.id;
    }
  }
  return best;
}

// Local lookup keeps border queries proportional to the number of surrounding dots.
const reach = 2 * Math.sin((1.52 * dotSpacingDegrees * radians) / 2);
const bucket = (n: number) => Math.floor((n + 1) / reach);
const bucketKey = (x: number, y: number, z: number) => (x + 1) * 65536 + (y + 1) * 256 + z + 1;
const grid = new Map<number, PlanetDot[]>();
for (const dot of dots.values()) {
  const key = bucketKey(bucket(dot.x), bucket(dot.y), bucket(dot.z));
  const group = grid.get(key);
  if (group) group.push(dot);
  else grid.set(key, [dot]);
}
const neighbors = new Map<string, readonly string[]>();
export function planetDotNeighbors(id: string): readonly string[] {
  const cached = neighbors.get(id);
  if (cached) return cached;
  const dot = dots.get(id);
  if (!dot) return [];
  const x = bucket(dot.x),
    y = bucket(dot.y),
    z = bucket(dot.z);
  const edges: { id: string; distance: number }[] = [];
  for (let i = x - 1; i <= x + 1; i++)
    for (let j = y - 1; j <= y + 1; j++)
      for (let k = z - 1; k <= z + 1; k++) {
        const group = grid.get(bucketKey(i, j, k));
        if (!group) continue;
        for (const next of group) {
          if (next === dot) continue;
          const distance = chordSquared(dot, next);
          if (distance > reach * reach) continue;
          // The short great-circle segment must cross land rather than a channel.
          const mx = dot.x + next.x,
            my = dot.y + next.y,
            mz = dot.z + next.z;
          if (!hasLand(Math.atan2(mx, mz) / radians, Math.atan2(my, Math.hypot(mx, mz)) / radians)) continue;
          edges.push({ id: next.id, distance });
        }
      }
  edges.sort((a, b) => a.distance - b.distance || a.id.localeCompare(b.id));
  const result = edges.map((edge) => edge.id);
  neighbors.set(id, result);
  return result;
}

export const mineHomeDot = planetDotForTile(mineHome)!;
export const rivalHomeDot = planetDotForTile(rivalHome)!;
export const thirdHomeDot = planetDotForTile('18,14')!;
const originalTerritory = new Set(originalMine);
export const defaultNeutralDot = nearestPlanetDot(mineHomeDot, (id) => {
  const dot = dots.get(id)!;
  return (
    dot.tile === defaultNeutral &&
    planetDotNeighbors(id).some((n) => originalTerritory.has(dots.get(n)!.tile))
  );
})!;
