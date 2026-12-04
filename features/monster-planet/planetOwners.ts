import { mineHomeDot, planetDots, rivalHomeDot, thirdHomeDot } from './planetDots.ts';
import { getPlanetAllocation, placePlanetTerritories, planetOwnerHome } from './planetAllocation.ts';

export type PlanetOwnerMap = ReadonlyMap<string, string>;
export interface PlanetOwner {
  id: string;
  nameZh: string;
  nameEn: string;
  color: string;
  home?: string;
}

const registered = new Map<string, PlanetOwner>([
  ['mine', { id: 'mine', nameZh: '雾岬', nameEn: 'Mist Cape', color: '#6bf3d7', home: mineHomeDot }],
  ['rival', { id: 'rival', nameZh: '青屿', nameEn: 'Jade Isle', color: '#bda7ff', home: rivalHomeDot }],
  ['third', { id: 'third', nameZh: '琥湾', nameEn: 'Amber Bay', color: '#fbbf24', home: thirdHomeDot }],
]);

// The offline practice planet uses the same apportionment as the shared world.
export const initialPlanetScores = { mine: 11_250, rival: 1_500, third: 850 };
export const initialPlanetOwners = placePlanetTerritories(new Map(), getPlanetAllocation(initialPlanetScores).quotas);
export type PlanetDirectory = ReadonlyMap<string, PlanetOwner>;

const extraColors = ['#00f0ff', '#fb8995', '#a8e46b', '#f69ce1', '#8ba5ff', '#fdad76'];
export function getPlanetOwner(id: string, directory?: PlanetDirectory): PlanetOwner {
  const known = directory?.get(id) ?? registered.get(id);
  if (known) return known;
  let hash = 0;
  for (const char of id) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
  return { id, nameZh: id, nameEn: id, color: extraColors[hash % extraColors.length], home: planetOwnerHome(id) };
}

export const planetPlotArea = (id: string) => Number(planetDots.has(id));
export const planetLandShare = (count: number) => count / planetDots.size;
export function formatPlanetArea(area: number): string {
  const percent = planetLandShare(area) * 100;
  if (percent > 0 && percent < 0.01) return '<0.01%';
  if (percent < 100 && percent > 99.99) return '>99.99%';
  return percent.toFixed(2) + '%';
}

export function areasByPlanetOwner(owners: PlanetOwnerMap) {
  const totals = new Map<string, number>();
  for (const [cell, owner] of owners) {
    const area = planetPlotArea(cell);
    if (area > 0) totals.set(owner, (totals.get(owner) ?? 0) + area);
  }
  return totals;
}

export function rankPlanetOwners(owners: PlanetOwnerMap, limit = 3, directory?: PlanetDirectory) {
  return [...areasByPlanetOwner(owners)]
    .sort(([left, a], [right, b]) => b - a || (left < right ? -1 : left > right ? 1 : 0))
    .slice(0, Math.max(0, limit))
    .map(([id, area]) => ({ ...getPlanetOwner(id, directory), area }));
}
