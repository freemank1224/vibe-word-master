import { SURF_HERO_Y, SURF_WORLD_WIDTH, SURF_RIDER_SCALE, SURF_MAX_VISIBLE_GULLS, surfMagnetRadius } from './constants.ts';
import { createSeaMonsterRenderer, seaChaseCameraOffset, seaNavigationCameraOffset } from './seaMonsterRenderer.ts';
import { createSeaSurface } from './seaSurface.ts';
import { INKFIN_BOUNDS } from './seaMonsterArt.ts';
import { createVectorRider } from './riderVectors.ts';
import { chooseSurfPose, smoothSurfHeading, type SurfPose } from './surfPose.ts';
import { drawIsland } from './islandVectors.ts';
import { SURF_ISLAND_ART, SURF_ISLAND_SOURCE_TO_WORLD } from './islandArt.ts';
import type { SurfObstacle, SurfRenderer, SurfState } from './types';

const TAU = Math.PI * 2;
const clamp = (n: number, min = 0, max = 1) => Math.max(min, Math.min(max, n));
const random = (n: number) => { const v = Math.sin(n * 127.1 + 311.7) * 43758.5453; return v - Math.floor(v); };
type WakePoint = { x: number; distance: number; time: number };
type CrystalBurst = { group: number; count: number; bornAt: number; updatedAt: number };

/** Original Canvas 2D ocean art. This module never changes game state or awards pickups. */
export function createSurfRenderer(canvas: HTMLCanvasElement): SurfRenderer {
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) return { render: () => undefined, destroy: () => undefined };
  const ctx = context;
  const water = createSeaSurface(ctx);
  const shallows = ctx.createRadialGradient(0, 0, 0.8, 0, 0, 1.5);
  shallows.addColorStop(0, '#129DAA98');
  shallows.addColorStop(0.55, '#A1FFDD74');
  shallows.addColorStop(1, '#87FFEA00');
  const rider = createVectorRider(ctx);
  const seaMonster = createSeaMonsterRenderer(ctx);
  let width = 1000;
  let height = 580;
  let unit = 1;
  let heroY = 220;
  let disposed = false;
  let lastFrame: SurfState | null = null;
  let lastReduced = false;
  let wake: WakePoint[] = [];
  let previousTime = 0;
  let previousDistance = 0;
  let lastWake = -100;
  let sceneTime = 0;
  let readyStarted = performance.now();
  let wasReady = true;
  let gullArrivals: number[] = [];
  let previousGullCount = 0;
  let smoothedHeading = 0;
  let selectedPose: SurfPose = 'straight';
  let previousMonster = -1;
  let previousCrystals = 0;
  let crystalBursts: CrystalBurst[] = [];
  let navigationCameraOffset = 0;

  function ellipse(x: number, y: number, rx: number, ry: number, fill: string, rotation = 0) {
    ctx.beginPath(); ctx.ellipse(x, y, Math.max(0.01, rx), Math.max(0.01, ry), rotation, 0, TAU);
    ctx.fillStyle = fill; ctx.fill();
  }
  function line(points: number[], stroke: string, lineWidth: number) {
    ctx.beginPath(); ctx.moveTo(points[0], points[1]);
    for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
    ctx.strokeStyle = stroke; ctx.lineWidth = lineWidth; ctx.stroke();
  }
  function polygon(points: number[], fill: string, stroke?: string, lineWidth = 1) {
    ctx.beginPath(); ctx.moveTo(points[0], points[1]);
    for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
    ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lineWidth; ctx.stroke(); }
  }
  const screenY = (worldY: number, state: SurfState) => heroY + (worldY - state.distance) * unit;
  // Attached effects share the character's physical scale, independently of world projection.
  const riderPaintUnit = () => Math.min(1.1, Math.max(0.85, unit)) * SURF_RIDER_SCALE;
  const setCanvasData = (name: string, value: string) => { if (canvas.dataset[name] !== value) canvas.dataset[name] = value; };

  function obstacle(item: SurfObstacle, state: SurfState, reduced: boolean) {
    const art = SURF_ISLAND_ART[item.variant % SURF_ISLAND_ART.length];
    if (!art) return;
    const x = item.x * unit;
    const y = screenY(item.y, state);
    const rx = art.collisionRx * unit;
    const ry = art.collisionRy * unit;
    const top = y - art.anchorY * SURF_ISLAND_SOURCE_TO_WORLD * unit;
    if (top > height || y + ry * 1.55 < 0 || x - rx * 1.55 > width || x + rx * 1.55 < 0) return;
    ctx.save();
    // Broken foam lines expand over the transparent fringe of the native shoal.
    ctx.save();
    ctx.translate(x, y); ctx.scale(rx, ry);
    ctx.fillStyle = shallows; ctx.fillRect(-1.5, -1.5, 3, 3);
    ctx.restore();
    const tide = reduced ? 0 : sceneTime * 1.7 + item.id;
    for (let i = 0; i < 7; i++) {
      const start = 0.1 + i * 0.44;
      const pulse = Math.sin(tide + i * 0.72);
      ctx.beginPath();
      ctx.ellipse(x, y, rx * (1.1 + 0.04 * pulse), ry * (1.4 + 0.11 * pulse), 0,
        start, start + 0.14 + 0.15 * random(item.id + i));
      ctx.strokeStyle = i % 2 ? '#EFFFF4AD' : '#C4FFF590';
      ctx.lineWidth = (1.7 - 0.5 * pulse) * unit; ctx.stroke();
    }
    if (typeof Path2D !== 'undefined') drawIsland(ctx, item.variant, x, y, unit);
    const actionPhase = state.phase === 'paused' ? state.resumePhase : state.phase;
    if (item.hit && (actionPhase === 'hurt' || actionPhase === 'sinking') && state.phaseMs < 180) {
      ctx.beginPath(); ctx.ellipse(x, y, rx * 1.04, ry * 1.04, 0, 0, TAU);
      ctx.strokeStyle = `rgba(255,112,94,${(1 - state.phaseMs / 180) * 0.6})`;
      ctx.lineWidth = 3 * unit; ctx.stroke();
    }
    ctx.restore();
  }

  /** Sea Crystals are run pickups; the legacy state.coins counter is not wallet currency. */
  function crystal(x: number, y: number, size: number, shine: number, alpha = 1) {
    ctx.save(); ctx.globalAlpha *= alpha;
    ellipse(x + unit, y + size * 0.85, size * 0.7, size * 0.22, '#276C972E');
    // A faceted silhouette stays legible against the sea without resembling a gold coin.
    const face = 0.94 + Math.cos(shine) * 0.06;
    const facet = x + Math.sin(shine) * size * 0.24;
    const left = x - size * 0.79 * face;
    const right = x + size * 0.79 * face;
    const crownY = y - size * 0.35;
    const topY = y - size * 0.94;
    const bottomY = y + size;
    polygon([left, crownY, x - size * 0.38 * face, topY, x + size * 0.38 * face, topY,
      right, crownY, x, bottomY], '#815CE9', '#3A4C91', Math.max(1, size * 0.13));
    polygon([left, crownY, x - size * 0.38 * face, topY, facet, crownY], '#B8FFFF');
    polygon([x - size * 0.38 * face, topY, x + size * 0.38 * face, topY, facet, crownY], '#F2FFFE');
    polygon([x + size * 0.38 * face, topY, right, crownY, facet, crownY], '#52EAF0');
    polygon([left, crownY, facet, crownY, x, bottomY], '#58DBF3');
    polygon([facet, crownY, right, crownY, x, bottomY], '#7560EC');
    polygon([left, crownY, facet, crownY, x - size * 0.18, y + size * 0.55], '#B4FDFFE0');
    polygon([facet, crownY, right, crownY, x + size * 0.18, y + size * 0.45], '#BFA6FF');
    line([left, crownY, right, crownY], '#C2FEFFB3', Math.max(0.7, size * 0.07));
    // Sparse, short glints keep large matrices readable instead of blinking as one mass.
    const shimmer = Math.max(0, Math.sin(shine)) ** 12;
    if (shimmer > 0.2) {
      const starX = right - size * 0.12;
      const starY = topY + size * 0.12;
      const length = size * (0.15 + shimmer * 0.24);
      ctx.globalAlpha *= shimmer;
      line([starX - length, starY, starX + length, starY], '#FFFFFF', Math.max(0.7, size * 0.09));
      line([starX, starY - length, starX, starY + length], '#FFFFFF', Math.max(0.7, size * 0.09));
    }
    ctx.restore();
  }

  function updateCrystalBursts(state: SurfState, reset: boolean) {
    if (reset || state.coins < previousCrystals) {
      crystalBursts = []; previousCrystals = state.coins; return;
    }
    crystalBursts = crystalBursts.filter(burst => state.elapsedMs - burst.updatedAt < 850);
    const gained = state.coins - previousCrystals;
    previousCrystals = state.coins;
    if (gained < 1) return;
    const groups = new Map<number, number>();
    for (const item of state.items) {
      if (item.collectedAt === null || item.collectedAt <= previousTime || item.collectedAt > state.elapsedMs) continue;
      const group = item.group ?? -1;
      groups.set(group, (groups.get(group) ?? 0) + 1);
    }
    if (groups.size === 0) groups.set(-1, gained);
    for (const [group, count] of groups) {
      const recent = crystalBursts.find(burst => burst.group === group && state.elapsedMs - burst.updatedAt < 260 && state.elapsedMs - burst.bornAt < 1500);
      if (recent) { recent.count += count; recent.updatedAt = state.elapsedMs; }
      else crystalBursts.push({ group, count, bornAt: state.elapsedMs, updatedAt: state.elapsedMs });
    }
    crystalBursts = crystalBursts.slice(-3);
  }

  function crystals(state: SurfState, reduced: boolean) {
    const hx = state.x * unit;
    const artUnit = Math.min(1.1, Math.max(0.85, unit));
    let flights = 0;
    let trails = 0;
    for (const item of state.items) {
      let x = item.x * unit;
      let y = screenY(item.y, state);
      let alpha = 1;
      let radius = 8.5 * unit;
      if (item.collectedAt !== null) {
        const age = state.elapsedMs - item.collectedAt;
        if (reduced) {
          if (age >= 180) continue;
          alpha = 1 - clamp(age / 180);
        } else {
          const delay = Math.abs(item.id % 6) * 18;
          const t = clamp((age - delay) / 340);
          if (t >= 1 || flights >= 48) continue;
          flights += 1;
          const startX = x; const startY = y;
          const targetY = heroY - 8 * riderPaintUnit();
          const dx = hx - startX; const dy = targetY - startY;
          const length = Math.hypot(dx, dy) || 1;
          const bend = (random(item.id + 81) - 0.5) * Math.min(52 * artUnit, length * 0.28);
          const controlX = (startX + hx) / 2 - dy / length * bend;
          const controlY = (startY + targetY) / 2 + dx / length * bend;
          const position = (progress: number) => {
            const eased = progress * progress * (3 - 2 * progress);
            return { x: (1 - eased) ** 2 * startX + 2 * (1 - eased) * eased * controlX + eased ** 2 * hx,
              y: (1 - eased) ** 2 * startY + 2 * (1 - eased) * eased * controlY + eased ** 2 * targetY };
          };
          const current = position(t); x = current.x; y = current.y;
          alpha = 1 - t ** 4; radius *= 1 - t * 0.42;
          if (t > 0.1 && t < 0.92 && trails < 16) {
            trails += 1;
            const previous = position(Math.max(0, t - 0.09));
            const trailLength = Math.hypot(x - previous.x, y - previous.y) || 1;
            const limit = Math.min(1, 22 * artUnit / trailLength);
            line([x - (x - previous.x) * limit, y - (y - previous.y) * limit, x, y], `rgba(201,255,255,${alpha * 0.78})`, 2.4 * artUnit);
            if (item.id % 3 === 0) {
              const sparkle = (1 - t) * 3 * artUnit;
              line([x - sparkle, y, x + sparkle, y], '#E9FFFFD9', artUnit);
              line([x, y - sparkle, x, y + sparkle], '#E9FFFFD9', artUnit);
            }
          }
        }
      }
      if (y < -25 || y > height + 25 || x < -25 || x > width + 25) continue;
      crystal(x, y, radius, reduced ? 0 : sceneTime * 2.6 + (item.group ?? item.id) * 0.45 + item.id * 0.13, alpha);
    }
  }

  function pickupFeedback(state: SurfState, reduced: boolean) {
    const phase = state.phase === 'paused' ? state.resumePhase : state.phase;
    if (phase === 'ready' || phase === 'sinking' || phase === 'over') return;
    const artUnit = Math.min(1.1, Math.max(0.85, unit));
    const riderUnit = riderPaintUnit();
    const visible = crystalBursts.slice(-2).reverse();
    visible.forEach((burst, index) => {
      const age = state.elapsedMs - burst.updatedAt;
      const life = clamp(age / 850);
      const opacity = Math.min(1, (1 - life) * 2.5);
      const impact = (state.elapsedMs - burst.bornAt - 170) / 340;
      if (!reduced && impact >= 0 && impact < 1 && index === 0) {
        ctx.save(); ctx.globalAlpha = (1 - impact) * 0.55;
        ctx.beginPath(); ctx.ellipse(state.x * unit, heroY + 2 * riderUnit, (15 + impact * 23) * riderUnit, (8 + impact * 12) * riderUnit, 0, 0, TAU);
        ctx.strokeStyle = '#B6FBFF'; ctx.lineWidth = 2 * riderUnit; ctx.stroke();
        for (let i = 0; i < Math.min(6, burst.count); i += 1) {
          const angle = i / 6 * TAU;
          const distance = (19 + impact * 22) * riderUnit;
          ellipse(state.x * unit + Math.cos(angle) * distance, heroY + Math.sin(angle) * distance * 0.42,
            1.8 * riderUnit, 1.8 * riderUnit, '#CFFBFF');
        }
        ctx.restore();
      }
      const side = state.x > 800 ? -1 : 1;
      const x = state.x * unit + side * 47 * riderUnit;
      const y = heroY + (8 - (reduced ? 0 : life * 15)) * riderUnit - index * 27 * artUnit;
      ctx.save(); ctx.globalAlpha = opacity;
      ctx.font = `700 ${15 * artUnit}px "Space Mono", monospace`;
      const label = `+${burst.count}`;
      const pillWidth = ctx.measureText(label).width + 30 * artUnit;
      const pillLeft = side > 0 ? x : x - pillWidth;
      const scale = reduced ? 1 : 1 + Math.max(0, 1 - age / 130) * 0.08;
      ctx.translate(pillLeft + pillWidth / 2, y); ctx.scale(scale, scale);
      ctx.beginPath(); ctx.roundRect(-pillWidth / 2, -12 * artUnit, pillWidth, 24 * artUnit, 10 * artUnit);
      ctx.fillStyle = '#18233CEB'; ctx.fill(); ctx.strokeStyle = '#8EEEF3AA'; ctx.lineWidth = artUnit; ctx.stroke();
      const iconX = -pillWidth / 2 + 11 * artUnit;
      crystal(iconX, 0, 5.7 * artUnit, 0);
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#C7FDFF';
      ctx.fillText(label, -pillWidth / 2 + 22 * artUnit, artUnit);
      ctx.restore();
    });
  }

  function wakeTrail(state: SurfState, reduced: boolean) {
    if (reduced || wake.length < 2) return;
    const k = riderPaintUnit();
    const opacity = 1 - clamp((state.elapsedMs - wake[wake.length - 1].time - 60) / 390);
    if (!opacity) return;
    const start = screenY(wake[0].distance, state);
    const fade = ctx.createLinearGradient(0, start, 0, heroY);
    fade.addColorStop(0, '#BAFAFF00');
    fade.addColorStop(0.64, '#C5FFF97A');
    fade.addColorStop(1, state.chase.boostMs > 0 ? '#FFF8A5' : '#F0FFFD');
    // Keep the foam anchored to each sample's birth time as old samples leave.
    // Adjacent segments share endpoints and the live end follows the board every frame.
    ctx.save();
    ctx.beginPath();
    for (const side of [-1, 1]) {
      let px = state.x * unit + side * k * 11, py = heroY + 4 * k;
      ctx.moveTo(px, py);
      for (let i = wake.length - 1; i >= 0; i--) {
        const point = wake[i];
        const age = (state.elapsedMs - point.time) / 1250;
        const ripple = Math.sin(point.time * 0.027 + side) * 2;
        const spread = 12 + Math.sqrt(age) * 43 + ripple;
        const x = point.x * unit + side * spread * k, y = screenY(point.distance, state);
        ctx.quadraticCurveTo(px, py, (px + x) * 0.5, (py + y) * 0.5);
        px = x; py = y;
      }
      ctx.lineTo(px, py);
    }
    ctx.strokeStyle = fade;
    ctx.lineWidth = 14 * k; ctx.globalAlpha = 0.27 * opacity; ctx.stroke();
    ctx.lineWidth = 4 * k; ctx.globalAlpha = 0.96 * opacity; ctx.stroke();

    ctx.beginPath();
    for (const point of wake) {
      const age = (state.elapsedMs - point.time) / 1250;
      const x = point.x * unit + (random(point.time) - 0.5) * (38 + 98 * age) * k;
      const y = screenY(point.distance, state);
      const radius = (1 - age) * (1.2 + random(point.time + 73) * 3) * k;
      ctx.moveTo(x + radius, y); ctx.ellipse(x, y, radius, radius * 1.4, 0, 0, TAU);
    }
    ctx.fillStyle = fade; ctx.fill();
    ctx.restore();
  }

  function boardSpray(x: number, ready: boolean, reduced: boolean) {
    const k = riderPaintUnit() * (ready ? 1.65 : 1);
    const time = reduced ? 0 : sceneTime;
    ctx.save(); ctx.translate(x, heroY); ctx.scale(k, k);
    ellipse(0, 4, 32, 13, '#16668955');
    ellipse(0, 3, 28, 9, '#B7FFFF9A');
    for (const side of [-1, 1]) {
      ctx.save(); ctx.scale(side, 1);
      const reach = reduced ? 34 : 34 + Math.sin(time * 7 + side) * 2 + side * clamp(smoothedHeading / 15, -8, 8);
      // Backwash folds away from the nose as the board digs into a turn.
      ctx.beginPath(); ctx.moveTo(5, 14);
      ctx.quadraticCurveTo(26, 13, reach + 7, -21);
      ctx.quadraticCurveTo(reach - 9, -9, reach, -35);
      ctx.quadraticCurveTo(20, -5, 5, 1);
      ctx.fillStyle = '#8BF9F6CE'; ctx.fill();
      ctx.beginPath(); ctx.moveTo(5, 14);
      ctx.quadraticCurveTo(23, 13, reach + 7, -21);
      ctx.quadraticCurveTo(26, 2, 23, -10);
      ctx.quadraticCurveTo(18, 3, 5, 8);
      ctx.fillStyle = '#F8FFFA'; ctx.fill();
      if (!reduced) {
        for (let i = 0; i < 8; i++) {
          const t = (time * 1.9 + i / 8) % 1;
          const lift = Math.sin(t * Math.PI);
          const dx = 15 + t * (reach - 1 + random(i + side) * 15);
          const dy = 6 - t * 13 - lift * (8 + random(i * side) * 25);
          ellipse(dx, dy, lift * 1.8, lift * 3.3, '#ECFFFCED', 0.55);
        }
      }
      ctx.restore();
    }
    ctx.restore();
  }

  function splash(x: number, y: number, progress: number, reduced: boolean, paintUnit = unit) {
    const t = clamp(progress);
    const ring = (12 + t * 55) * paintUnit;
    ctx.save(); ctx.globalAlpha = 1 - t * 0.8;
    ctx.beginPath(); ctx.ellipse(x, y, ring, ring * 0.4, 0, 0, TAU); ctx.strokeStyle = '#FFFFFFE0'; ctx.lineWidth = (4 - t * 3) * paintUnit; ctx.stroke();
    if (!reduced) {
      for (let i = 0; i < 15; i += 1) {
        const angle = i / 15 * TAU;
        const speed = 20 + random(i + 11) * 31;
        const dx = Math.cos(angle) * speed * t * paintUnit;
        const dy = Math.sin(angle) * speed * t * paintUnit * 0.5 - Math.sin(t * Math.PI) * (16 + random(i + 4) * 30) * paintUnit;
        ellipse(x + dx, y + dy, (2 + random(i + 14) * 2) * paintUnit * (1 - t * 0.6), (4 + random(i + 9) * 3) * paintUnit * (1 - t * 0.6), '#F2FFFB', angle * 0.15);
      }
    }
    ctx.restore();
  }

  function gulls(state: SurfState, reduced: boolean, foreground: boolean) {
    if (state.correct < 1 || state.phase === 'over') return;
    const phase = state.phase === 'paused' ? state.resumePhase : state.phase;
    const riderUnit = riderPaintUnit();
    const cx = state.x * unit;
    const cy = heroY - 132 * riderUnit;
    for (let i = 0; i < gullArrivals.length; i += 1) {
      const ring = Math.floor(i / 7);
      // A fixed angular seed prevents the existing flock from snapping when a new gull joins.
      const angle = (i % 7) * TAU * 3 / 7 + ring * 0.7 + (reduced ? 0 : sceneTime * (1.5 - Math.min(ring, 5) * 0.12));
      const depth = Math.sin(angle);
      const front = depth > 0;
      if (front !== foreground) continue;
      const orbitX = (63 + ring * 29) * riderUnit;
      const orbitY = (20 + ring * 12) * riderUnit;
      const targetX = cx + Math.cos(angle) * orbitX;
      const targetY = cy + depth * orbitY - ring * 17 * riderUnit;
      const age = state.elapsedMs - (gullArrivals[i] ?? 0);
      const arrival = reduced ? 1 : clamp(age / 1000);
      const ease = 1 - (1 - arrival) ** 3;
      let x = (width + 40 * riderUnit) + (targetX - width - 40 * riderUnit) * ease;
      let y = (cy - 65 * riderUnit) + (targetY - cy + 65 * riderUnit) * ease;
      if (phase === 'sinking') {
        const flightMs = Math.max(0, state.phaseMs - (state.chase.phase === 'attacking' ? 800 : 0));
        x += flightMs * 0.12 * riderUnit; y -= flightMs * 0.055 * riderUnit;
      }
      const flap = reduced ? 0 : Math.sin(sceneTime * 9 + i * 1.7);
      const wing = (34 + 2 * depth) * riderUnit / 36;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(reduced ? 0 : Math.cos(angle) * 0.17 - smoothedHeading / 3000);
      ctx.scale(wing, wing);
      ctx.globalAlpha = .94 + .06 * depth;
      // Keep the wing roots pinned at the shoulders while the tips sweep up and down.
      for (const side of [-1, 1]) {
        ctx.save(); ctx.scale(side, 1);
        const tip = 18 - 4 * flap * flap, lift = -2 + flap * 10;
        ctx.beginPath();
        ctx.moveTo(0, 2);
        ctx.bezierCurveTo(5, -6, 9, -7, tip, lift);
        ctx.quadraticCurveTo(tip - 5, lift + 1.5, 9, .4);
        ctx.lineTo(2, 5);
        ctx.closePath();
        ctx.fillStyle = '#fcfff7'; ctx.fill();
        ctx.strokeStyle = '#315477'; ctx.lineWidth = 1; ctx.stroke();
        polygon([tip, lift, tip - 4, lift + .3, 10, -2.4], '#546483');
        ctx.restore();
      }
      ellipse(0, 1, 3.1, 5.2, '#315477');
      ellipse(0, .8, 2.4, 4.6, '#fffcf0');
      polygon([-1.9, 4, 1.9, 4, 0, 7.8], '#ffac42', '#aa5e33', .6);
      ctx.restore();
    }
  }

  function monster(state: SurfState, reduced: boolean) {
    const phase = state.phase === 'paused' ? state.resumePhase : state.phase;
    const monsterId = Number.isInteger(state.monster) && state.monster >= 0 && state.monster < 7 ? state.monster : 1;
    const x = state.x * unit;
    const riderUnit = riderPaintUnit();
    const moving = phase === 'surfing' || phase === 'cleared' || phase === 'hurt';
    const ready = phase === 'ready';
    const hurt = phase === 'hurt';
    const sinking = phase === 'sinking';
    const over = phase === 'over';
    const hurtProgress = clamp(state.phaseMs / 650);
    const attacked = state.chase.phase === 'attacking';
    const fallMs = Math.max(0, state.phaseMs - (attacked ? 800 : 0));
    const fallProgress = clamp(fallMs / (attacked ? 1000 : 1100));
    const ringRadius = surfMagnetRadius(state.correct) * unit;
    if (!sinking && !over) {
      ctx.save();
      if (!ready && ringRadius < Math.max(width, height) * 1.1) {
        ctx.strokeStyle = state.navigation === 'locked' ? '#FFFFFF3D' : '#FFFAAA8C';
        ctx.lineWidth = 1.2; ctx.setLineDash([2, 8]);
        ctx.beginPath(); ctx.arc(x, heroY, ringRadius, 0, TAU); ctx.stroke();
      }
      if (phase === 'cleared') {
        const t = clamp(state.phaseMs / 720);
        ctx.setLineDash([]);
        ctx.beginPath(); ctx.arc(x, heroY, 45 * riderUnit + (reduced ? 0 : t * 70 * riderUnit), 0, TAU);
        ctx.lineWidth = (3.5 - t * 2) * riderUnit; ctx.strokeStyle = `rgba(255,249,174,${(1 - t) * 0.85})`; ctx.stroke();
      }
      if (state.navigation === 'locked') {
        ctx.setLineDash([]); ctx.strokeStyle = '#EA755F7D'; ctx.lineWidth = 2 * riderUnit;
        ctx.beginPath(); ctx.ellipse(x, heroY, 28 * riderUnit, 36 * riderUnit, reduced ? 0 : -Math.tanh(smoothedHeading / 126) * .74, 0, TAU); ctx.stroke();
      }
      ctx.restore();
    }
    if (moving || ready) boardSpray(x, ready, reduced);
    if (!over && (!sinking || fallProgress < .9)) {
      const h = (ready ? 196 : 120) * riderUnit;
      setCanvasData('riderVisible', 'true');
      setCanvasData('riderWidth', (h * 1.04).toFixed(2));
      setCanvasData('riderHeight', h.toFixed(2));
      setCanvasData('riderX', (x - h * .52).toFixed(2));
      setCanvasData('riderY', (heroY - h * .8).toFixed(2));
      setCanvasData('riderScale', String(SURF_RIDER_SCALE));
      setCanvasData('riderBoardX', x.toFixed(2));
      setCanvasData('riderBoardY', heroY.toFixed(2));
      ctx.save();
      if (sinking) ctx.globalAlpha = clamp((.9 - fallProgress) / .38);
      else if (!reduced && (hurt || (state.invulnerableMs > 0 && phase !== 'cleared')))
        ctx.globalAlpha = .84 + .16 * Math.cos(state.elapsedMs * Math.PI / 95);
      rider.draw({ monster: monsterId, x, y: heroY, height: h, heading: smoothedHeading,
        time: sceneTime, phase: sinking && attacked && state.phaseMs < 800 ? 'surfing' : phase,
        phaseMs: state.phaseMs, fall: sinking ? fallProgress : 0, reduced });
      ctx.restore();
      if (hurt && !reduced) {
        for (let i = 0; i < 3; i += 1) {
          const a = sceneTime * 5 + i * TAU / 3;
          const sx = x + Math.cos(a) * 23 * riderUnit;
          const sy = heroY - 102 * riderUnit + Math.sin(a) * 6 * riderUnit;
          polygon([sx, sy - 4 * riderUnit, sx + 2 * riderUnit, sy - riderUnit, sx + 5 * riderUnit, sy, sx + 2 * riderUnit, sy + 2 * riderUnit, sx, sy + 5 * riderUnit, sx - 2 * riderUnit, sy + riderUnit, sx - 5 * riderUnit, sy, sx - riderUnit, sy - 2 * riderUnit], '#FFF4A7');
        }
      }
    } else setCanvasData('riderVisible', 'false');
    if (sinking && fallMs > 0) splash(x + 19 * riderUnit, heroY + 14 * riderUnit, clamp((fallProgress - 0.14) / 0.86), reduced, riderUnit);
    if (hurt) splash(x + 16 * riderUnit, heroY + 7 * riderUnit, hurtProgress, reduced, riderUnit);
  }

  function render(state: SurfState, reducedMotion: boolean) {
    if (disposed) return;
    const box = canvas.getBoundingClientRect();
    if (box.width < 1 || box.height < 1) return;
    // Re-render paths at the current display scale, including browser zoom.
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    // The simulation returns the same object while paused or waiting for audio.
    // Invalidate that still frame on resize, pixel-density change or motion toggle.
    const pixelWidth = Math.round(box.width * dpr); const pixelHeight = Math.round(box.height * dpr);
    const resized = width !== box.width || height !== box.height || canvas.width !== pixelWidth || canvas.height !== pixelHeight;
    if (!resized && state === lastFrame && lastReduced === reducedMotion && (state.phase !== 'ready' || reducedMotion)) return;
    lastFrame = state;
    if (lastReduced !== reducedMotion) wake = [];
    lastReduced = reducedMotion;
    width = box.width; height = box.height; unit = width / SURF_WORLD_WIDTH;
    heroY = height * SURF_HERO_Y + seaChaseCameraOffset(height, state.chase);
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) { canvas.width = pixelWidth; canvas.height = pixelHeight; }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    const ready = state.phase === 'ready';
    if (ready && !wasReady) readyStarted = performance.now();
    wasReady = ready;
    sceneTime = ready ? (performance.now() - readyStarted) / 1000 : state.elapsedMs / 1000;
    const resetMotion = state.elapsedMs < previousTime || state.distance < previousDistance || ready || state.monster !== previousMonster;
    if (resetMotion) { wake = []; lastWake = -100; smoothedHeading = ready || !Number.isFinite(state.vx) ? 0 : state.vx; selectedPose = 'straight'; seaMonster.reset(); navigationCameraOffset = 0; }
    else smoothedHeading = smoothSurfHeading(smoothedHeading, state.vx, Math.max(0, state.elapsedMs - previousTime));
    const actionPhase = state.phase === 'paused' ? state.resumePhase : state.phase;
    // The attack coils before contact; falling early would make the sea creature miss its target.
    const posePhase = actionPhase === 'sinking' && state.chase.phase === 'attacking' && state.phaseMs < 800 ? 'surfing' : actionPhase;
    selectedPose = chooseSurfPose(posePhase, smoothedHeading, selectedPose);
    if (canvas.dataset.surfPose !== selectedPose) canvas.dataset.surfPose = selectedPose;
    if (canvas.dataset.surfCharacter !== String(state.monster)) canvas.dataset.surfCharacter = String(state.monster);
    previousMonster = state.monster;
    if (!reducedMotion && (state.phase === 'surfing' || state.phase === 'hurt' || state.phase === 'cleared') && state.elapsedMs - lastWake >= 25) {
      wake.push({ x: state.x, distance: state.distance, time: state.elapsedMs }); lastWake = state.elapsedMs;
    }
    while (wake.length && state.elapsedMs - wake[0].time >= 1250) wake.shift();
    updateCrystalBursts(state, resetMotion);
    previousTime = state.elapsedMs; previousDistance = state.distance;
    const visibleGulls = Math.min(SURF_MAX_VISIBLE_GULLS, state.correct);
    if (resetMotion || state.correct < previousGullCount) gullArrivals = [];
    if (gullArrivals.length > visibleGulls) gullArrivals.length = visibleGulls;
    while (gullArrivals.length < visibleGulls) gullArrivals.push(state.elapsedMs);
    // Every new correct answer still brings a fresh bird into view; older
    // companions leave the visible flock so long runs keep a bounded draw cost.
    if (state.correct > SURF_MAX_VISIBLE_GULLS && state.correct > previousGullCount) {
      gullArrivals[(state.correct - 1) % SURF_MAX_VISIBLE_GULLS] = state.elapsedMs;
    }
    previousGullCount = state.correct;
    setCanvasData('gullVisibleCount', String(visibleGulls));
    setCanvasData('gullEarnedCount', String(state.correct));
    const visualState = ready ? { ...state, distance: 400, x: 750 } : state;
    const preparedSeaFrame = seaMonster.prepare(visualState, { width, height, heroX: visualState.x * unit, heroY }, reducedMotion);
    if (visualState.chase.phase !== 'dormant') {
      // Use the same head envelope for every stroke to keep the camera steady.
      const seaTop = preparedSeaFrame ? preparedSeaFrame.y - INKFIN_BOUNDS.anchorY * preparedSeaFrame.scale - 8 : undefined;
      navigationCameraOffset = seaNavigationCameraOffset(width, height, heroY, seaTop, navigationCameraOffset, preparedSeaFrame?.x ?? width / 2);
    }
    heroY += navigationCameraOffset;
    const seaFrame = preparedSeaFrame ? { ...preparedSeaFrame,
      y: preparedSeaFrame.y + navigationCameraOffset, top: preparedSeaFrame.top + navigationCameraOffset } : null;
    setCanvasData('seaMonsterCameraOffset', navigationCameraOffset.toFixed(3));
    water(visualState.distance, heroY / unit, height / unit, unit, reducedMotion ? 0 : sceneTime);
    wakeTrail(visualState, reducedMotion); crystals(visualState, reducedMotion);
    setCanvasData('gullMaxWingspan', (36 * riderPaintUnit()).toFixed(2));
    setCanvasData('gullOrbitY', (heroY - 132 * riderPaintUnit()).toFixed(2));
    setCanvasData('seaMonsterVisible', String(Boolean(seaFrame && seaFrame.opacity > 0.02)));
    setCanvasData('seaMonsterPose', seaFrame?.pose ?? 'hidden');
    if (seaFrame) {
      const bounds = INKFIN_BOUNDS;
      setCanvasData('seaMonsterX', String(Math.round(seaFrame.x - bounds.anchorX * seaFrame.scale)));
      setCanvasData('seaMonsterY', String(Math.round(seaFrame.top)));
      setCanvasData('seaMonsterWidth', String(Math.round(bounds.width * seaFrame.scale)));
      setCanvasData('seaMonsterHeight', String(Math.round(Math.min(bounds.height * seaFrame.scale, seaFrame.y + 26 - seaFrame.top))));
      setCanvasData('seaMonsterWorldX', seaFrame.worldX.toFixed(3));
      setCanvasData('seaMonsterWorldY', seaFrame.worldY.toFixed(3));
      setCanvasData('seaMonsterFootprintRx', seaFrame.footprintRx.toFixed(3));
      setCanvasData('seaMonsterFootprintRy', seaFrame.footprintRy.toFixed(3));
      setCanvasData('seaMonsterNavigation', seaFrame.navigation);
      setCanvasData('seaMonsterClearance', seaFrame.clearance.toFixed(4));
      setCanvasData('seaMonsterRoutePoints', String(seaFrame.routePoints));
    } else {
      setCanvasData('seaMonsterNavigation', 'hidden');
    }
    // Trees and roofs can pass in front of Inkfin. Keep the rider readable at
    // the shoreline, with only the actual lunge crossing in front of the board.
    const layers: { depth: number; draw: () => void }[] = visualState.obstacles.map(item => ({
      depth: item.y, draw: () => obstacle(item, visualState, reducedMotion),
    }));
    if (seaFrame) layers.push({ depth: seaFrame.worldY, draw: () => seaMonster.draw(seaFrame, false) });
    layers.sort((a, b) => a.depth - b.depth);
    for (const layer of layers) layer.draw();
    gulls(visualState, reducedMotion, false);
    monster(visualState, reducedMotion);
    gulls(visualState, reducedMotion, true);
    if (seaFrame?.foreground) seaMonster.draw(seaFrame, true);
    pickupFeedback(visualState, reducedMotion);
    const visualPhase = state.phase === 'paused' ? state.resumePhase : state.phase;
    const impactMs = state.phaseMs - (visualPhase === 'sinking' && state.chase.phase === 'attacking' ? 800 : 0);
    if ((visualPhase === 'hurt' || visualPhase === 'sinking') && impactMs >= 0 && impactMs < 190) {
      const opacity = reducedMotion ? 0 : (1 - impactMs / 190) * 0.10;
      ctx.fillStyle = `rgba(251,82,88,${opacity})`; ctx.fillRect(0, 0, width, height);
    }
  }
  return { render, destroy() { disposed = true; wake = []; gullArrivals = []; crystalBursts = []; seaMonster.reset(); } };
}
