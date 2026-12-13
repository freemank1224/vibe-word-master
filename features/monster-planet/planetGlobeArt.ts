import { drawPlanetSky } from './planetSky.ts';
import { alongClaimArc, type ClaimArc, type ClaimMarker } from './planetConquest.ts';
import { recentClaimWindow } from './planetClaimHistory.ts';
import { radians } from './planetWorld.ts';
import { dotSpacingDegrees, planetDots } from './planetDots.ts';
import { getPlanetOwner, initialPlanetOwners, type PlanetOwnerMap, type PlanetDirectory } from './planetOwners.ts';

export interface Camera {
  lon: number;
  lat: number;
  zoom: number;
}
export interface DotRipple extends ClaimMarker {
  arcs?: readonly ClaimArc[];
  progress: number;
  still: boolean;
}
export interface Frame {
  cx: number;
  cy: number;
  radius: number;
  yawSin: number;
  yawCos: number;
  tiltSin: number;
  tiltCos: number;
}

const roll = -7 * radians;
const rollCos = Math.cos(roll),
  rollSin = Math.sin(roll);
export function cameraFrame(width: number, height: number, camera: Camera, mini: boolean): Frame {
  return {
    cx: width * 0.5,
    cy: height * 0.5,
    radius: Math.max(
      1,
      Math.min(width * (mini ? 0.43 : 0.443), height * (mini ? 0.438 : 0.448)) * camera.zoom,
    ),
    yawSin: Math.sin(camera.lon * radians),
    yawCos: Math.cos(camera.lon * radians),
    tiltSin: Math.sin(camera.lat * radians),
    tiltCos: Math.cos(camera.lat * radians),
  };
}

function projected(x: number, y: number, z: number, f: Frame) {
  const dx = x * f.yawCos - z * f.yawSin;
  const depth = z * f.yawCos + x * f.yawSin;
  const dy = y * f.tiltCos - depth * f.tiltSin;
  return {
    x: dx * rollCos - dy * rollSin,
    y: dx * rollSin + dy * rollCos,
    z: y * f.tiltSin + depth * f.tiltCos,
  };
}

export function projectPlanetDot(id: string, frame: Frame) {
  const dot = planetDots.get(id);
  if (!dot) return;
  const p = projected(dot.x, dot.y, dot.z, frame);
  return { x: frame.cx + p.x * frame.radius, y: frame.cy - p.y * frame.radius, z: p.z };
}

export function hitTest(x: number, y: number, frame: Frame, owners?: PlanetOwnerMap): string | null {
  if ((x - frame.cx) ** 2 + (y - frame.cy) ** 2 > frame.radius ** 2) return null;
  // Slightly larger than the painted core for mouse input; open water stays unselectable.
  const tolerance = Math.min(7, Math.max(2.5, frame.radius * dotSpacingDegrees * radians * 0.4));
  // At the limb several dots overlap. Occupied cores paint above neutral cores.
  let occupiedCore: string | null = null, occupiedDistance = coreRadius(frame) ** 2;
  let best: string | null = null,
    distance = tolerance ** 2,
    depth = -1;
  for (const dot of planetDots.values()) {
    const p = projected(dot.x, dot.y, dot.z, frame);
    if (p.z <= 0) continue;
    const d = (frame.cx + p.x * frame.radius - x) ** 2 + (frame.cy - p.y * frame.radius - y) ** 2;
    if (d <= occupiedDistance && owners?.has(dot.id)) {
      occupiedCore = dot.id;
      occupiedDistance = d;
    }
    if (d < distance || (d === distance && p.z > depth)) {
      best = dot.id;
      distance = d;
      depth = p.z;
    }
  }
  return occupiedCore ?? best;
}

export { recentClaimWindow };
export function isRecentClaim(acquiredAt: number | undefined, now: number) {
  return acquiredAt !== undefined && acquiredAt <= now && now - acquiredAt < recentClaimWindow;
}

/** Take the short way around the date line and finish on the exact target meridian. */
export function flyToDot(from: Camera, dot: { lon: number; lat: number }, fraction: number) {
  const t = Math.max(0, Math.min(1, fraction));
  const eased = t * t * (3 - 2 * t);
  const longitude = ((dot.lon - from.lon) % 360 + 540) % 360 - 180;
  return { lon: from.lon + longitude * eased, lat: from.lat + (dot.lat - from.lat) * eased };
}

const shades = 28;
const clamp = (value: number) => Math.max(0, Math.min(1, value));
function ramp(low: number[], high: number[]) {
  return Array.from(
    { length: shades },
    (_, i) => `rgb(${low.map((n, j) => Math.round(n + ((high[j] - n) * i) / (shades - 1))).join(',')})`,
  );
}
const neutralInks = ramp([57, 79, 116], [160, 187, 219]);
function occupiedInk(color: string, brightness: number) {
  const rgb = [1, 3, 5].map((start) => Math.round(parseInt(color.slice(start, start + 2), 16) * brightness));
  return `rgb(${rgb.join(',')})`;
}
function coreRadius(f: Frame) {
  return Math.max(0.8, Math.min(5.1, f.radius * dotSpacingDegrees * radians * 0.21));
}
function circle(path: Path2D, x: number, y: number, size: number) {
  path.moveTo(x + size, y);
  path.arc(x, y, size, 0, Math.PI * 2);
}

function marker(ctx: CanvasRenderingContext2D, f: Frame, id: string, color: string, name?: string, side = 1) {
  const pos = projectPlanetDot(id, f);
  if (!pos || pos.z < 0.22 || pos.x < 0 || pos.x > f.cx * 2 || pos.y < 0 || pos.y > f.cy * 2) return;
  const { x, y } = pos;
  ctx.save();
  ctx.translate(x, y);
  const size = Math.max(5, Math.min(12, f.radius * 0.029));
  if (name) {
    ctx.font = '600 12px Lexend, system-ui, sans-serif';
    const labelWidth = Math.min(116, Math.ceil(ctx.measureText(name).width)) + 16;
    if (x + side * (labelWidth + size + 34) < 0 || x + side * (labelWidth + size + 34) > 2 * f.cx) side *= -1;
    const endX = side * (size + Math.min(29, f.radius * 0.085)),
      endY = Math.max(16 - y, Math.min(f.cy * 2 - y - 16, -side * (size + Math.min(22, f.radius * 0.09))));
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.globalAlpha = 0.73;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(endX * 0.52, endY);
    ctx.lineTo(endX, endY);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.textAlign = side > 0 ? 'left' : 'right';
    ctx.textBaseline = 'middle';
    ctx.beginPath();
    ctx.roundRect(side > 0 ? endX : endX - labelWidth, endY - 11, labelWidth, 22, 6);
    ctx.fillStyle = '#091328ee';
    ctx.fill();
    ctx.globalAlpha = .65;
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.fillStyle = color;
    ctx.fillText(name, endX + side * 8, endY, labelWidth - 16);
    ctx.lineJoin = 'round';
    // Tiny twin-notched Monster pennant pins the capital to its actual plot.
    ctx.beginPath();
    ctx.arc(0, 0, size, 0, 2 * Math.PI);
    ctx.fillStyle = '#071c2d';
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(-2, 4);
    ctx.lineTo(-2, -5);
    ctx.lineTo(0, -3.5);
    ctx.lineTo(2, -5);
    ctx.lineTo(3, -3.5);
    ctx.lineTo(5, -4.5);
    ctx.lineTo(5, 0);
    ctx.lineTo(-2, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else {
    ctx.strokeStyle = '#101b2f';
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.arc(0, 0, size, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(0, 0, 1.8, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

type SurfaceOptions = {
  mini?: boolean;
  owners?: PlanetOwnerMap;
  directory?: PlanetDirectory;
  homeMarkers?: readonly string[];
  selected?: string | null;
  stake?: string | null;
  target?: string | null;
  recentClaims?: ReadonlyMap<string, number>;
  isZh?: boolean;
};

interface TerritoryPaths {
  core: Path2D;
  halo: Path2D;
}

function projectSurface(f: Frame, size: number, options: SurfaceOptions, now: number) {
  const { owners = initialPlanetOwners, selected, stake, target, mini, recentClaims } = options;
  const neutral = new Map<string, Path2D>();
  const occupied = new Map<string, TerritoryPaths>();
  let rings: Path2D | undefined;
  let expires = Infinity;
  for (const dot of planetDots.values()) {
    const p = projected(dot.x, dot.y, dot.z, f);
    if (p.z <= 0) continue;
    const x = f.cx + p.x * f.radius, y = f.cy - p.y * f.radius;
    if (x < -size || y < -size || x > 2 * f.cx + size || y > 2 * f.cy + size) continue;
    const owner = owners.get(dot.id);
    if (owner) {
      let paths = occupied.get(owner);
      if (!paths) {
        paths = { core: new Path2D(), halo: new Path2D() };
        occupied.set(owner, paths);
      }
      circle(paths.core, x, y, size);
      circle(paths.halo, x, y, size * 1.85);
      const at = recentClaims?.get(dot.id);
      if (at !== undefined && at > now) expires = Math.min(expires, at);
      else if (at !== undefined && isRecentClaim(at, now)) {
        rings ??= new Path2D();
        circle(rings, x, y, size + (mini ? 1.35 : 1.9));
        expires = Math.min(expires, at + recentClaimWindow);
      }
      continue;
    }
    const light = Math.max(0, -p.x * .49 + p.y * .55 + p.z * .68);
    const marked = !mini && (dot.id === selected || dot.id === stake || dot.id === target);
    const depth = clamp(p.z / .53);
    const limb = depth * depth * (3 - 2 * depth);
    const brightness = clamp((.12 + .73 * light + (marked ? .12 : 0)) * limb);
    const ink = neutralInks[Math.round(brightness * (shades - 1))];
    let path = neutral.get(ink);
    if (!path) { path = new Path2D(); neutral.set(ink, path); }
    circle(path, x, y, size);
  }
  return { ...f, owners, selected, stake, target, mini, recentClaims, neutral, occupied, rings, expires };
}

// During a pause, labels, pulse and claim effects move independently of dot geometry.
// Keep only the current projection, never a history of camera positions.
const surfaces = new WeakMap<CanvasRenderingContext2D, ReturnType<typeof projectSurface>>();

export function drawPlanet(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  f: Frame,
  options: SurfaceOptions,
  pulse = 0.5,
  ripple?: DotRipple,
) {
  const { mini, owners = initialPlanetOwners, directory, homeMarkers, selected, stake, target, recentClaims, isZh = true } = options;
  drawPlanetSky(ctx, width, height, f, !!mini);
  const breath = clamp(pulse);
  const now = Date.now();
  const size = coreRadius(f);
  let surface = surfaces.get(ctx);
  if (!surface || surface.cx !== f.cx || surface.cy !== f.cy || surface.radius !== f.radius ||
    surface.yawSin !== f.yawSin || surface.yawCos !== f.yawCos || surface.tiltSin !== f.tiltSin || surface.tiltCos !== f.tiltCos ||
    surface.owners !== owners || surface.mini !== mini || surface.selected !== selected || surface.stake !== stake ||
    surface.target !== target || surface.recentClaims !== recentClaims || now >= surface.expires) {
    surface = projectSurface(f, size, options, now);
    surfaces.set(ctx, surface);
  }
  ctx.save();
  ctx.beginPath();
  ctx.arc(f.cx, f.cy, f.radius, 0, Math.PI * 2);
  ctx.clip();
  ctx.globalAlpha = mini ? .48 : .86;
  for (const [ink, path] of surface.neutral) {
    ctx.fillStyle = ink;
    ctx.fill(path);
  }
  ctx.globalAlpha = .055 + .23 * breath;
  for (const [id, paths] of surface.occupied) {
    ctx.fillStyle = getPlanetOwner(id, directory).color;
    ctx.fill(paths.halo);
  }
  ctx.globalAlpha = 1;
  for (const [id, paths] of surface.occupied) {
    ctx.fillStyle = occupiedInk(getPlanetOwner(id, directory).color, .64 + .36 * breath);
    ctx.fill(paths.core);
  }
  if (surface.rings) {
    ctx.strokeStyle = '#ffe39b';
    ctx.lineWidth = mini ? 1 : 1.35;
    ctx.stroke(surface.rings);
  }
  if (ripple) {
    const phase = clamp(ripple.progress);
    const owner = ripple.owner ?? owners.get(ripple.id);
    const color = getPlanetOwner(owner ?? 'mine', directory).color;
    const arcs = ripple.arcs ?? [];
    for (const arc of arcs) {
      // Sample the great circle in world coordinates; never draw through the far hemisphere.
      const travel = ripple.still ? 1 : 1 - (1 - clamp(phase / 0.66)) ** 2;
      const steps = Math.max(2, Math.ceil(arc.angle * 24 * travel));
      ctx.beginPath();
      let previousVisible = false;
      for (let n = 0; n <= steps; n++) {
        const v = alongClaimArc(arc, travel * n / steps);
        const p = projected(v.x, v.y, v.z, f);
        if (p.z >= -1e-8) {
          const x = f.cx + p.x * f.radius, y = f.cy - p.y * f.radius;
          if (previousVisible) ctx.lineTo(x, y);
          else ctx.moveTo(x, y);
        }
        previousVisible = p.z >= -1e-8;
      }
      const opacity = ripple.still ? 0.8 : clamp((1 - phase) / 0.26);
      ctx.strokeStyle = color;
      ctx.lineCap = 'round';
      ctx.lineWidth = mini ? 5 : 9;
      ctx.globalAlpha = opacity * .24;
      ctx.stroke();
      ctx.globalAlpha = opacity;
      ctx.lineWidth = mini ? 1.4 : 2.2;
      ctx.stroke();
      const tip = alongClaimArc(arc, travel);
      const p = projected(tip.x, tip.y, tip.z, f);
      if (p.z >= -1e-8 && !ripple.still && travel < 1) {
        ctx.beginPath();
        ctx.fillStyle = color;
        const x = f.cx + p.x * f.radius, y = f.cy - p.y * f.radius;
        ctx.arc(x, y, size + 2, 0, 2 * Math.PI);
        ctx.fill();
        ctx.beginPath();
        ctx.fillStyle = '#fff9df';
        ctx.arc(x, y, size, 0, 2 * Math.PI);
        ctx.fill();
      }
    }
    const impact = arcs.length ? clamp((phase - 0.52) / 0.48) : phase;
    ctx.globalAlpha = ripple.still ? 0.95 : (1 - impact) * (arcs.length && phase < 0.52 ? 0.36 : 1);
    ctx.lineWidth = ripple.still ? 1.6 : 2 - impact;
    ctx.strokeStyle = color;
    const radius = ripple.still ? size + 3 : size + 2 + (1 - (1 - impact) ** 2) * Math.max(10, size * 5);
    ctx.beginPath();
    for (const id of ripple.dots ?? [ripple.id]) {
      const pos = projectPlanetDot(id, f);
      if (!pos || pos.z <= 0 || (owner && !ripple.historical && owners.get(id) !== owner)) continue;
      ctx.moveTo(pos.x + radius, pos.y);
      ctx.arc(pos.x, pos.y, radius, 0, Math.PI * 2);
    }
    ctx.stroke();
    const pin = projectPlanetDot(ripple.id, f);
    if (pin && pin.z > 0 && (!owner || ripple.historical || owners.get(ripple.id) === owner)) {
      // Three soft beacons overlay the expanding wave while retaining the owner's core color.
      const intensity = ripple.still ? 1 : (0.48 + 0.52 * Math.cos(phase * Math.PI * 6)) ** 2;
      ctx.globalAlpha = (ripple.still ? 1 : clamp((1 - phase) / 0.16)) * (0.45 + 0.55 * intensity);
      ctx.strokeStyle = '#ffe39b';
      ctx.lineWidth = mini ? 1.5 : 2;
      const beacon = size + (mini ? 3 : 5) + 2 * intensity;
      ctx.beginPath();
      ctx.arc(pin.x, pin.y, beacon, 0, 2 * Math.PI);
      ctx.stroke();
    }
  }
  ctx.restore();
  if (mini) return;
  for (const id of homeMarkers ?? ['mine', 'rival', 'third']) {
    const person = getPlanetOwner(id, directory);
    if (person.home)
      marker(
        ctx,
        f,
        person.home,
        person.color,
        isZh ? person.nameZh : person.nameEn,
        id === 'rival' ? 1 : -1,
      );
  }
  if (stake) marker(ctx, f, stake, getPlanetOwner(owners.get(stake) ?? 'mine', directory).color);
  if (target) marker(ctx, f, target, getPlanetOwner(owners.get(target) ?? 'rival', directory).color);
  if (selected && selected !== stake && selected !== target) marker(ctx, f, selected, '#f6f8fd');
}
