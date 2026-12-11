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
  const coreRadius = Math.max(0.8, Math.min(5.1, frame.radius * dotSpacingDegrees * radians * 0.21));
  let occupiedCore: string | null = null, occupiedDistance = coreRadius ** 2;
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
const neutralInks = ramp([27, 44, 62], [145, 173, 196]);
function occupiedInk(color: string, brightness: number) {
  const rgb = [1, 3, 5].map((start) => Math.round(parseInt(color.slice(start, start + 2), 16) * brightness));
  return `rgb(${rgb.join(',')})`;
}
function circle(paths: Map<string, Path2D>, ink: string, x: number, y: number, size: number) {
  let path = paths.get(ink);
  if (!path) {
    path = new Path2D();
    paths.set(ink, path);
  }
  path.moveTo(x + size, y);
  path.arc(x, y, size, 0, Math.PI * 2);
}
const stars = Array.from({ length: 78 }, (_, i) => ({
  x: ((i * 353 + 131) % 997) / 997,
  y: ((i * i * 163 + i * 97 + 57) % 983) / 983,
  light: i % 6 === 0,
}));

function ocean(ctx: CanvasRenderingContext2D, width: number, height: number, f: Frame, mini: boolean) {
  const { cx, cy, radius: r } = f;
  if (mini) {
    ctx.clearRect(0, 0, width, height);
  } else {
    const field = ctx.createRadialGradient(
      cx - r * 0.44,
      cy - r * 0.44,
      0,
      cx,
      cy,
      Math.max(width, height) * 0.73,
    );
    field.addColorStop(0, '#11213a');
    field.addColorStop(0.55, '#080f20');
    field.addColorStop(1, '#040916');
    ctx.fillStyle = field;
    ctx.fillRect(0, 0, width, height);
    for (let i = 0; i < stars.length; i++) {
      const s = stars[i];
      ctx.fillStyle = s.light ? '#68869c' : '#35455e';
      ctx.beginPath();
      ctx.arc(s.x * width, s.y * height, s.light ? 0.82 : 0.53, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // The atmosphere is a narrow shell outside the solid globe, with more scattered light on the sunward limb.
  const outerRadius = r * 1.11;
  ctx.beginPath();
  ctx.arc(cx, cy, outerRadius, 0, Math.PI * 2);
  ctx.moveTo(cx + r * 0.995, cy);
  ctx.arc(cx, cy, r * 0.995, 0, Math.PI * 2, true);

  const haze = ctx.createRadialGradient(cx, cy, r, cx, cy, outerRadius);
  haze.addColorStop(0, 'rgba(108,169,244,.22)');
  haze.addColorStop(0.26, 'rgba(96,145,232,.10)');
  haze.addColorStop(0.65, 'rgba(83,124,211,.035)');
  haze.addColorStop(1, 'rgba(83,124,211,0)');
  ctx.fillStyle = haze;
  ctx.fill('evenodd');

  const sunlitHaze = ctx.createRadialGradient(
    cx - r * 0.018, cy - r * 0.022, r * 0.968,
    cx - r * 0.032, cy - r * 0.037, r * 1.056,
  );
  sunlitHaze.addColorStop(0, 'rgba(119,230,247,.32)');
  sunlitHaze.addColorStop(0.24, 'rgba(95,216,244,.16)');
  sunlitHaze.addColorStop(0.65, 'rgba(71,188,234,.045)');
  sunlitHaze.addColorStop(1, 'rgba(71,188,234,0)');
  ctx.fillStyle = sunlitHaze;
  ctx.fill('evenodd');
  const water = ctx.createRadialGradient(
    cx - r * 0.4,
    cy - r * 0.49,
    r * 0.02,
    cx + r * 0.05,
    cy + r * 0.05,
    r * 1.11,
  );
  water.addColorStop(0, '#1d344a');
  water.addColorStop(0.42, '#14293e');
  water.addColorStop(0.73, '#0c1b2f');
  water.addColorStop(1, '#060f20');
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = water;
  ctx.fill();
  const rim = ctx.createLinearGradient(cx - r * 0.65, cy - r * 0.75, cx + r * 0.71, cy + r * 0.71);
  rim.addColorStop(0, 'rgba(166,224,239,.66)');
  rim.addColorStop(0.42, 'rgba(96,155,195,.30)');
  rim.addColorStop(0.8, 'rgba(100,112,175,.11)');
  rim.addColorStop(1, 'rgba(68,81,140,.05)');
  ctx.lineWidth = Math.max(0.6, r * 0.003);
  ctx.strokeStyle = rim;
  ctx.stroke();
}

function marker(ctx: CanvasRenderingContext2D, f: Frame, id: string, color: string, name?: string, side = 1) {
  const pos = projectPlanetDot(id, f);
  if (!pos || pos.z < 0.22) return;
  const { x, y } = pos;
  ctx.save();
  ctx.translate(x, y);
  const size = Math.max(5, Math.min(12, f.radius * 0.029));
  if (name) {
    const endX = side * (size + Math.min(29, f.radius * 0.085)),
      endY = -side * (size + Math.min(22, f.radius * 0.09));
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
    ctx.font = '600 12px Lexend, system-ui, sans-serif';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#09182b';
    ctx.lineWidth = 3.3;
    ctx.strokeText(name, endX + side * 4, endY);
    ctx.fillStyle = color;
    ctx.fillText(name, endX + side * 4, endY);
    // Tiny twin-notched Monster pennant pins the capital to its actual plot.
    ctx.fillStyle = '#071c2d';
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

export function drawPlanet(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  f: Frame,
  {
    mini = false,
    owners = initialPlanetOwners,
    directory,
    homeMarkers,
    selected,
    stake,
    target,
    recentClaims,
    isZh = true,
  }: {
    mini?: boolean;
    owners?: PlanetOwnerMap;
    directory?: PlanetDirectory;
    homeMarkers?: readonly string[];
    selected?: string | null;
    stake?: string | null;
    target?: string | null;
    recentClaims?: ReadonlyMap<string, number>;
    isZh?: boolean;
  },
  pulse = 0.5,
  ripple?: DotRipple,
) {
  ocean(ctx, width, height, f, mini);
  const neutral = new Map<string, Path2D>(),
    occupied = new Map<string, Path2D>(),
    halos = new Map<string, Path2D>();
  const breath = clamp(pulse);
  const now = Date.now();
  const newTerritories = new Path2D();
  let hasRecent = false;
  const coreBrightness = 0.64 + 0.36 * breath;
  const ownStyles = new Map<string, { color: string; ink: string }>();
  for (const id of new Set(owners.values())) {
    const { color } = getPlanetOwner(id, directory);
    ownStyles.set(id, { color, ink: occupiedInk(color, coreBrightness) });
  }
  const spacing = f.radius * dotSpacingDegrees * radians;
  const size = Math.max(0.8, Math.min(5.1, spacing * 0.21));
  for (const dot of planetDots.values()) {
    const p = projected(dot.x, dot.y, dot.z, f);
    if (p.z <= 0) continue;
    const x = f.cx + p.x * f.radius,
      y = f.cy - p.y * f.radius;
    if (x < -size || y < -size || x > width + size || y > height + size) continue;
    const owner = owners.get(dot.id);
    const style = owner ? ownStyles.get(owner) : undefined;
    if (style) {
      // Keep every front-facing territory dot opaque, including at the limb and at the pulse minimum.
      circle(occupied, style.ink, x, y, size);
      circle(halos, style.color, x, y, size * 1.72);
      if (isRecentClaim(recentClaims?.get(dot.id), now)) {
        const ring = size + (mini ? 1.35 : 1.9);
        newTerritories.moveTo(x + ring, y);
        newTerritories.arc(x, y, ring, 0, 2 * Math.PI);
        hasRecent = true;
      }
      continue;
    }
    const light = Math.max(0, -p.x * 0.49 + p.y * 0.55 + p.z * 0.68);
    const marked = !mini && (dot.id === selected || dot.id === stake || dot.id === target);
    // Lower neutral contrast towards the silhouette as the projected rows converge.
    const depth = clamp(p.z / 0.53);
    const limb = depth * depth * (3 - 2 * depth);
    const brightness = clamp((0.12 + 0.73 * light + (marked ? 0.12 : 0)) * limb);
    circle(neutral, neutralInks[Math.round(brightness * (shades - 1))], x, y, size);
  }
  ctx.save();
  ctx.beginPath();
  ctx.arc(f.cx, f.cy, f.radius, 0, Math.PI * 2);
  ctx.clip();
  ctx.globalAlpha = mini ? 0.23 : 0.86;
  for (const [ink, path] of neutral) {
    ctx.fillStyle = ink;
    ctx.fill(path);
  }
  ctx.globalAlpha = 0.055 + 0.25 * breath;
  for (const [ink, path] of halos) {
    ctx.fillStyle = ink;
    ctx.fill(path);
  }
  ctx.globalAlpha = 1;
  for (const [ink, path] of occupied) {
    ctx.fillStyle = ink;
    ctx.fill(path);
  }
  if (hasRecent) {
    ctx.strokeStyle = '#ffe39b';
    ctx.lineWidth = mini ? 1 : 1.35;
    ctx.stroke(newTerritories);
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
      ctx.globalAlpha = ripple.still ? 0.8 : clamp((1 - phase) / 0.26);
      ctx.strokeStyle = color;
      ctx.lineCap = 'round';
      ctx.lineWidth = mini ? 1.4 : 2.2;
      ctx.stroke();
      const tip = alongClaimArc(arc, travel);
      const p = projected(tip.x, tip.y, tip.z, f);
      if (p.z >= -1e-8 && !ripple.still && travel < 1) {
        ctx.beginPath();
        ctx.fillStyle = color;
        ctx.arc(f.cx + p.x * f.radius, f.cy - p.y * f.radius, size + 1.3, 0, 2 * Math.PI);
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
