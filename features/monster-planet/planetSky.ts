import type { Frame } from './planetGlobeArt.ts';

const tau = Math.PI * 2;
function glow(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number, color: string) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, radius);
  g.addColorStop(0, color);
  g.addColorStop(1, color.slice(0, 7) + '00');
  ctx.fillStyle = g;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

function disc(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, ink: string | CanvasGradient) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, tau);
  ctx.fillStyle = ink;
  ctx.fill();
}

// Seeded dust and luminous knots follow a diagonal band. Compute their locations once
// so the galaxy stays fixed when the planet spins or the camera zooms.
function galaxyPoints() {
  let state = 8631;
  const random = () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296);
  const scatter = () => random() + random() + random() - 1.5;
  return Array.from({ length: 3500 }, (_, i) => {
    const x = random();
    const spine = .82 - .64 * x + .025 * Math.sin(18 * x) + .009 * Math.cos(51 * x);
    const lane = i % 4 === 0 ? .04 : -.028;
    const y = i % 5 === 0 ? random() : spine + lane + scatter() * (.03 + random() * .15);
    return { x, y, strength: random() };
  });
}
const galaxy = galaxyPoints();

function starfield(ctx: CanvasRenderingContext2D, w: number, h: number, { cx, cy, radius: r }: Frame, mini: boolean) {
  if (mini) ctx.clearRect(0, 0, w, h);
  else {
    ctx.fillStyle = '#07091d';
    ctx.fillRect(0, 0, w, h);
    glow(ctx, w * .12, h * .43, w * .53, '#1645737d');
    glow(ctx, w * .9, h * .48, w * .53, '#4a2d887a');
  }
  const size = Math.min(w, h);
  // Soft blue and violet clouds on either side of a darker dust lane.
  for (let i = 0; i < 260; i++) {
    const p = galaxy[i];
    const x = p.x * w, y = p.y * h;
    const radius = size * (.019 + .132 * p.strength);
    if ((x - cx) ** 2 + (y - cy) ** 2 < (r - radius) ** 2) continue;
    const color = i % 5 === 0 ? '#342b811a' : i % 4 === 0 ? '#ba6dfa40' :
      i % 3 === 0 ? '#b4dfff36' : x < cx ? '#269dff30' : '#6861ef44';
    glow(ctx, x, y, radius, color);
  }
  // Break the luminous band with a winding dust lane and a thin trail of young stars.
  for (let i = 0; i < 230; i++) {
    const u = i / 230, x = u * w;
    const jitter = (galaxy[i + 10].strength - .5) * .027;
    const y = h * (.82 - .64 * u + .023 * Math.sin(18 * u) + .006 * Math.cos(112 * u) + jitter);
    if ((x - cx) ** 2 + (y - cy) ** 2 < (r - size * .07) ** 2) continue;
    const strength = galaxy[i].strength;
    glow(ctx, x, y - h * (.025 + .02 * strength), size * (.012 + .036 * strength), '#ceefff2a');
    glow(ctx, x, y + h * .005, size * (.013 + .033 * strength), '#0d0f3a32');
  }
  const density = mini ? 900 : galaxy.length;
  for (let i = 0; i < density; i++) {
    const p = galaxy[i], x = p.x * w, y = p.y * h;
    if ((x - cx) ** 2 + (y - cy) ** 2 < r ** 2) continue;
    const d = (mini ? .42 : .54) + p.strength ** 4 * (mini ? .65 : 1.3);
    if (i % 101 === 0) {
      glow(ctx, x, y, 12 * d, '#8ecaff7d');
      ctx.fillStyle = '#eeffffdd';
      ctx.fillRect(x - .5, y - 4 * d, 1, 8 * d);
      ctx.fillRect(x - 3 * d, y - .5, 6 * d, 1);
    } else {
      ctx.fillStyle = p.strength > .83 ? '#e8faffd9' : i % 2 ? '#bdd7ff9c' : '#ffa7e68f';
      ctx.fillRect(x, y, d, d);
    }
  }
  if (mini) {
    // The preview is transparent over the calendar. Fade the dust into the card at all four edges.
    ctx.save();
    ctx.globalCompositeOperation = 'destination-in';
    for (const fade of [ctx.createLinearGradient(0, 0, w, 0), ctx.createLinearGradient(0, 0, 0, h)]) {
      fade.addColorStop(0, '#0000'); fade.addColorStop(.15, '#000');
      fade.addColorStop(.85, '#000'); fade.addColorStop(1, '#0000');
      ctx.fillStyle = fade;
      ctx.fillRect(0, 0, w, h);
    }
    ctx.restore();
  }
}

function renderSky(ctx: CanvasRenderingContext2D, w: number, h: number, f: Frame, mini: boolean) {
  const { cx, cy, radius: r } = f;
  starfield(ctx, w, h, f, mini);

  const atmosphere = ctx.createRadialGradient(cx, cy, r, cx, cy, r * 1.17);
  atmosphere.addColorStop(0, '#70beffad');
  atmosphere.addColorStop(.15, '#418cff61');
  atmosphere.addColorStop(.53, '#6e62ff1c');
  atmosphere.addColorStop(1, '#6e62ff00');
  disc(ctx, cx, cy, r * 1.17, atmosphere);
  glow(ctx, cx - .64 * r, cy - .75 * r, r * .55, '#35eaff70');

  const water = ctx.createRadialGradient(cx - .44 * r, cy - .57 * r, 0, cx, cy, r);
  water.addColorStop(0, '#185071');
  water.addColorStop(.39, '#123455');
  water.addColorStop(.76, '#0b1936');
  water.addColorStop(1, '#0a1029');
  disc(ctx, cx, cy, r, water);
  const rim = ctx.createLinearGradient(cx - r * .65, cy - r * .75, cx + r * .71, cy + r * .71);
  rim.addColorStop(0, '#d4ffff');
  rim.addColorStop(.36, '#6ed9ffb3');
  rim.addColorStop(.68, '#787fffa3');
  rim.addColorStop(1, '#c499ffe0');
  ctx.lineWidth = Math.max(1, r * .005);
  ctx.strokeStyle = rim;
  ctx.stroke();

  ctx.save();
  ctx.clip();
  glow(ctx, cx + r * .74, cy + r * .75, r * .67, '#8058eb6b');
  const limb = ctx.createRadialGradient(cx + r * .03, cy + r * .04, r * .74, cx, cy, r);
  limb.addColorStop(0, '#3bbfff00');
  limb.addColorStop(.75, '#3bbfff22');
  limb.addColorStop(.94, '#3bbfff55');
  limb.addColorStop(1, '#a3ffffa8');
  ctx.fillStyle = limb;
  ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
  ctx.restore();
}

const skies = new WeakMap<CanvasRenderingContext2D, { layer: HTMLCanvasElement; radius: number; mini: boolean }>();

// The sky and light source stay fixed as the camera rotates. Keep just one bitmap per canvas.
export function drawPlanetSky(ctx: CanvasRenderingContext2D, width: number, height: number, f: Frame, mini: boolean) {
  const canvas = ctx.canvas;
  if (!canvas?.ownerDocument) return renderSky(ctx, width, height, f, mini);
  let cache = skies.get(ctx);
  if (!cache) {
    cache = { layer: canvas.ownerDocument.createElement('canvas'), radius: 0, mini };
    skies.set(ctx, cache);
  }
  const { layer } = cache;
  const w = Math.min(canvas.width, Math.round(width * 1.5));
  const h = Math.min(canvas.height, Math.round(height * 1.5));
  if (w !== layer.width || h !== layer.height || cache.radius !== f.radius || cache.mini !== mini) {
    if (w !== layer.width || h !== layer.height) { layer.width = w; layer.height = h; }
    const sky = layer.getContext('2d');
    if (!sky) return renderSky(ctx, width, height, f, mini);
    sky.setTransform(w / width, 0, 0, h / height, 0, 0);
    renderSky(sky, width, height, f, mini);
    cache.radius = f.radius;
    cache.mini = mini;
  }
  if (mini) ctx.clearRect(0, 0, width, height);
  ctx.drawImage(layer, 0, 0, width, height);
}
