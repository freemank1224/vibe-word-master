import { nearestPlanetDot, planetDotNeighbors, planetDots, type PlanetDot } from './planetDots.ts';

export interface ClaimMarker {
  id: string;
  source?: string;
  dots?: readonly string[];
  routes?: readonly { id: string; source: string }[];
  owner?: string;
  historical?: boolean;
}
// Compare identities, not the net change: taking one dot and releasing another is visible too.
export function growthClaim(previous: ReadonlySet<string>, mine: ReadonlySet<string>, home?: string): (ClaimMarker & { dots: string[] }) | undefined {
  const dots = [...mine].filter(id => !previous.has(id));
  if (!dots.length) return;
  const held = (id: string) => previous.has(id) && mine.has(id);
  const routes: { id: string; source: string }[] = [];
  const remaining = new Set(dots);
  for (const dot of dots) {
    if (!remaining.delete(dot)) continue;
    const patch = [dot];
    let touchesTerritory = false;
    for (let i = 0; i < patch.length; i++) {
      for (const n of planetDotNeighbors(patch[i])) {
        if (held(n)) touchesTerritory = true;
        if (remaining.delete(n)) patch.push(n);
      }
    }
    // One expedition per disconnected outpost; neighboring additions light together.
    if (touchesTerritory) continue;
    const source = nearestPlanetDot(dot, held) ?? home;
    if (source && source !== dot && !patch.includes(source) && !planetDotNeighbors(source).includes(dot)) {
      routes.push({ id: dot, source });
    }
  }
  const lead = routes[0];
  return { ...(lead ?? { id: dots[0] }), dots, routes };
}

type Vector = Pick<PlanetDot, 'x' | 'y' | 'z'>;
export interface ClaimArc {
  start: Vector;
  tangent: Vector;
  angle: number;
}

export function claimArc(source: string | undefined, target: string): ClaimArc | undefined {
  if (!source || source === target || planetDotNeighbors(source).includes(target)) return;
  const start = planetDots.get(source), end = planetDots.get(target);
  if (!start || !end) return;
  const cosine = Math.max(-1, Math.min(1, start.x * end.x + start.y * end.y + start.z * end.z));
  let x = end.x - cosine * start.x, y = end.y - cosine * start.y, z = end.z - cosine * start.z;
  let length = Math.hypot(x, y, z);
  if (length < 1e-8) {
    // Antipodal dots have several shortest routes. Choose a deterministic meridian.
    if (cosine > 0) return;
    const sign = Math.abs(start.y) < 0.9;
    x = sign ? -start.x * start.y : 1 - start.x * start.x;
    y = sign ? 1 - start.y * start.y : -start.y * start.x;
    z = sign ? -start.z * start.y : -start.z * start.x;
    length = Math.hypot(x, y, z);
  }
  return { start, tangent: { x: x / length, y: y / length, z: z / length }, angle: Math.acos(cosine) };
}

export function alongClaimArc(arc: ClaimArc, progress: number): Vector {
  const angle = arc.angle * progress, c = Math.cos(angle), s = Math.sin(angle);
  return {
    x: c * arc.start.x + s * arc.tangent.x,
    y: c * arc.start.y + s * arc.tangent.y,
    z: c * arc.start.z + s * arc.tangent.z,
  };
}

// Look slightly across the route so the great circle reads as a curve on the globe.
export function routeCameraDirection(arc: ClaimArc): Vector {
  const mid = alongClaimArc(arc, 0.5), a = arc.start, b = arc.tangent;
  const lean = 0.26, direct = Math.sqrt(1 - lean * lean);
  return {
    x: direct * mid.x + lean * (a.y * b.z - a.z * b.y),
    y: direct * mid.y + lean * (a.z * b.x - a.x * b.z),
    z: direct * mid.z + lean * (a.x * b.y - a.y * b.x),
  };
}
