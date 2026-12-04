import { mineHomeDot, planetDotNeighbors, planetDots, rivalHomeDot, thirdHomeDot } from './planetDots.ts';

export type PlanetScores = Record<string, number>;
export interface PlanetTransfer { from: string; to: string }

const allDots = [...planetDots.keys()];
const homeMarkers = new Map([['mine', mineHomeDot], ['rival', rivalHomeDot], ['third', thirdHomeDot]]);

/** A home is a map marker. It does not reserve a dot or enter a player's quota. */
export function planetOwnerHome(owner: string): string {
  const known = homeMarkers.get(owner);
  if (known) return known;
  let hash = 2166136261;
  for (let i = 0; i < owner.length; i++) hash = Math.imul(hash ^ owner.charCodeAt(i), 16777619);
  return allDots[(hash >>> 0) % allDots.length];
}

function checkCapacity(capacity: number) {
  if (!Number.isSafeInteger(capacity) || capacity < 0 || capacity > Number.MAX_SAFE_INTEGER / 24) {
    throw new RangeError('Invalid planet capacity');
  }
}

/** Ceiling of the cumulative cost, not a rounding of each individual dot's price. */
export function planetCostToOpen(count: number, capacity = planetDots.size): number {
  checkCapacity(capacity);
  if (!Number.isSafeInteger(count) || count < 0 || count > capacity) throw new RangeError('Invalid dot count');
  if (capacity <= 1) return 12 * count;
  const dots = BigInt(count);
  const span = BigInt(capacity - 1);
  return 12 * count + Number((6n * dots * (dots - 1n) + span - 1n) / span);
}

function openDotCount(total: number, capacity: number) {
  let low = 0, high = capacity;
  while (low < high) {
    const middle = low + Math.ceil((high - low) / 2);
    if (planetCostToOpen(middle, capacity) <= total) low = middle;
    else high = middle - 1;
  }
  return low;
}

interface Candidate { id: string; score: number; dots: number }

// Sainte-Laguë / Webster priorities score / (2 * seats + 1), with a stable ID tie-break.
function ahead(a: Candidate, b: Candidate) {
  const divisorA = 2 * a.dots + 1, divisorB = 2 * b.dots + 1;
  const left = a.score * divisorB, right = b.score * divisorA;
  if (left !== right) return left > right;
  if (!Number.isSafeInteger(left)) {
    const precise = BigInt(a.score) * BigInt(divisorB) - BigInt(b.score) * BigInt(divisorA);
    if (precise !== 0n) return precise > 0n;
  }
  return a.id < b.id;
}

function siftDown<T>(heap: T[], index: number, first: (a: T, b: T) => boolean) {
  const entry = heap[index];
  while (2 * index + 1 < heap.length) {
    let child = 2 * index + 1;
    if (child + 1 < heap.length && first(heap[child + 1], heap[child])) child++;
    if (!first(heap[child], entry)) break;
    heap[index] = heap[child];
    index = child;
  }
  heap[index] = entry;
}

function pushHeap<T>(heap: T[], entry: T, first: (a: T, b: T) => boolean) {
  let i = heap.length;
  while (i > 0) {
    const parent = Math.floor((i - 1) / 2);
    if (!first(entry, heap[parent])) break;
    heap[i] = heap[parent];
    i = parent;
  }
  heap[i] = entry;
}

/** Scores contain eligible IDs only. Any duel debit without a funded dot waits in the ledger. */
export function getPlanetAllocation(scores: PlanetScores, transfers: readonly PlanetTransfer[] = [], capacity = planetDots.size) {
  checkCapacity(capacity);
  const quotas = new Map<string, number>();
  const heap: Candidate[] = [];
  let totalLearning = 0;
  for (const id of Object.keys(scores).sort()) {
    const score = scores[id];
    if (!id || !Number.isSafeInteger(score) || score < 0) throw new RangeError('Invalid planet learning score');
    totalLearning += score;
    if (!Number.isSafeInteger(totalLearning)) throw new RangeError('Unsafe total planet learning score');
    quotas.set(id, 0);
    if (score > 0) heap.push({ id, score, dots: 0 });
  }
  const lit = openDotCount(totalLearning, capacity);
  for (let i = Math.floor(heap.length / 2) - 1; i >= 0; i--) siftDown(heap, i, ahead);
  for (let i = 0; i < lit; i++) {
    heap[0].dots++;
    siftDown(heap, 0, ahead);
  }
  for (const player of heap) quotas.set(player.id, player.dots);
  for (const { from, to } of transfers) {
    const available = quotas.get(from) ?? 0;
    if (!available || !quotas.has(to) || from === to) continue;
    quotas.set(from, available - 1);
    quotas.set(to, quotas.get(to)! + 1);
  }
  return { lit, quotas, totalLearning };
}

interface PlacementOptions {
  /** Active stakes can be retained only while their current owner still has a dot. */
  prefer?: ReadonlyMap<string, string>;
  homes?: ReadonlyMap<string, string>;
}

function proximity(home: string, id: string) {
  const a = planetDots.get(home)!, b = planetDots.get(id)!;
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function closest(home: string, candidates: Iterable<string>, include: (id: string) => boolean): string | undefined {
  let best: string | undefined, bestScore = -Infinity;
  for (const id of candidates) {
    if (!include(id)) continue;
    const score = proximity(home, id);
    if (score > bestScore || (score === bestScore && (!best || id < best))) {
      best = id;
      bestScore = score;
    }
  }
  return best;
}

interface EdgeDot {
  id: string;
  heldStake: boolean;
  interior: boolean;
  touchesClaimant: boolean;
  friends: number;
  distanceFromHome: number;
}

function releaseFirst(a: EdgeDot, b: EdgeDot) {
  if (a.heldStake !== b.heldStake) return !a.heldStake;
  if (a.interior !== b.interior) return !a.interior;
  if (a.touchesClaimant !== b.touchesClaimant) return a.touchesClaimant;
  if (a.friends !== b.friends) return a.friends < b.friends;
  if (a.distanceFromHome !== b.distanceFromHome) return a.distanceFromHome > b.distanceFromHome;
  return a.id < b.id;
}

/** Peel from exposed edges inward. A removal changes only its immediate neighbors' priorities. */
function releaseSurplus(owner: string, keep: number, owned: Set<string>, owners: Map<string, string>,
  home: string, claimants: Set<string>, relinquished: Set<string>, prefer?: ReadonlyMap<string, string>) {
  const heap: EdgeDot[] = [];
  const edges = new Map<string, EdgeDot>();
  for (const id of owned) {
    const neighbors = planetDotNeighbors(id);
    const friends = neighbors.reduce((n, next) => n + Number(owners.get(next) === owner), 0);
    const dot = { id, friends, heldStake: prefer?.get(id) === owner,
      interior: neighbors.length > 0 && friends === neighbors.length,
      touchesClaimant: neighbors.some(next => claimants.has(owners.get(next)!)),
      distanceFromHome: 1 - proximity(home, id) };
    edges.set(id, dot);
    heap.push(dot);
  }
  for (let i = Math.floor(heap.length / 2) - 1; i >= 0; i--) siftDown(heap, i, releaseFirst);
  while (owned.size > keep) {
    const dot = heap[0];
    const end = heap.pop()!;
    if (heap.length) {
      heap[0] = end;
      siftDown(heap, 0, releaseFirst);
    }
    if (edges.get(dot.id) !== dot) continue; // A neighbor's removal already replaced this entry.
    edges.delete(dot.id);
    owned.delete(dot.id);
    owners.delete(dot.id);
    relinquished.add(dot.id);
    for (const id of planetDotNeighbors(dot.id)) {
      const adjacent = edges.get(id);
      if (!adjacent) continue;
      const revised = { ...adjacent, friends: adjacent.friends - 1, interior: false };
      edges.set(id, revised);
      pushHeap(heap, revised, releaseFirst);
    }
  }
}

/** Keep every feasible current holding. A surrendered dot changes hands directly whenever total lit land grows or holds. */
export function placePlanetTerritories(previous: ReadonlyMap<string, string>, quotas: ReadonlyMap<string, number>,
  options: PlacementOptions = {}): ReadonlyMap<string, string> {
  const holdings = new Map<string, Set<string>>();
  for (const [id, owner] of previous) {
    if (!planetDots.has(id)) continue;
    if (!holdings.has(owner)) holdings.set(owner, new Set());
    holdings.get(owner)!.add(id);
  }
  let targetTotal = 0;
  for (const [owner, count] of quotas) {
    if (!owner || !Number.isSafeInteger(count) || count < 0) throw new RangeError('Invalid planet quota');
    targetTotal += count;
  }
  if (targetTotal > planetDots.size) throw new RangeError('Territory quotas exceed planet capacity');
  const players = [...new Set([...holdings.keys(), ...quotas.keys()])].sort();
  if (previous.size === targetTotal && players.every(id => (holdings.get(id)?.size ?? 0) === (quotas.get(id) ?? 0))) {
    return previous;
  }

  const owners = new Map([...previous].filter(([id]) => planetDots.has(id)));
  const newLand = new Set(allDots.filter(id => !owners.has(id)));
  let newLandBudget = Math.max(0, targetTotal - owners.size);
  const relinquished = new Set<string>();
  const homes = new Map(players.map(owner => {
    const supplied = options.homes?.get(owner);
    return [owner, supplied && planetDots.has(supplied) ? supplied : planetOwnerHome(owner)];
  }));

  const claimants = new Set(players.filter(owner => (quotas.get(owner) ?? 0) > (holdings.get(owner)?.size ?? 0)));
  for (const owner of players) {
    const owned = holdings.get(owner);
    const keep = quotas.get(owner) ?? 0;
    if (!owned || owned.size <= keep) continue;
    if (!keep) {
      for (const id of owned) { owners.delete(id); relinquished.add(id); }
      owned.clear();
      continue;
    }
    releaseSurplus(owner, keep, owned, owners, homes.get(owner)!, claimants, relinquished, options.prefer);
  }

  const claims = [...claimants].map(owner => {
    const border = new Set<string>();
    for (const id of holdings.get(owner) ?? []) for (const next of planetDotNeighbors(id)) if (!owners.has(next)) border.add(next);
    return { owner, remaining: quotas.get(owner)! - (holdings.get(owner)?.size ?? 0), home: homes.get(owner)!, border };
  });
  // Take turns growing clusters, so large founders do not consume every smaller founder's surroundings first.
  while (claims.some(claim => claim.remaining > 0)) {
    for (const claim of claims) {
      if (!claim.remaining) continue;
      const { home, border, owner } = claim;
      const id = (newLandBudget ? closest(home, border, dot => newLand.has(dot)) : undefined)
        ?? closest(home, border, dot => relinquished.has(dot))
        ?? (newLandBudget ? closest(home, newLand, () => true) : undefined)
        ?? closest(home, relinquished, () => true);
      if (!id) throw new Error('Planet quotas and available land disagree');
      if (newLand.delete(id)) newLandBudget--;
      relinquished.delete(id);
      owners.set(id, owner);
      border.delete(id);
      for (const next of planetDotNeighbors(id)) if (!owners.has(next)) border.add(next);
      claim.remaining--;
    }
  }
  return owners;
}
