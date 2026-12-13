import type { Frame } from './planetGlobeArt.ts';

const tau = Math.PI * 2;
const stars = Array.from({ length: 224 }, (_, i) => ({
  x: ((i * 353 + 131) % 997) / 997,
  y: ((i * i * 163 + i * 97 + 57) % 983) / 983,
}));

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

function starfield(ctx: CanvasRenderingContext2D, w: number, h: number, { cx, cy, radius: r }: Frame) {
  ctx.fillStyle = '#080c20';
  ctx.fillRect(0, 0, w, h);
  glow(ctx, w * .18, h * .22, w * .56, '#174d73a6');
  glow(ctx, w * .87, h * .73, w * .55, '#49267e8c');
  for (let i = 0; i < stars.length; i++) {
    const x = stars[i].x * w, y = stars[i].y * h;
    if ((x - cx) ** 2 + (y - cy) ** 2 < r ** 2) continue;
    const bright = i % 9 === 0;
    disc(ctx, x, y, bright ? 1.15 : .68, bright ? '#b6e5ff' : '#b2d0ff82');
    if (i % 18 === 0) {
      glow(ctx, x, y, 10, '#6edcffa8');
      ctx.fillStyle = '#ddfaffcc';
      ctx.fillRect(x - .5, y - 4, 1, 8);
      ctx.fillRect(x - 3, y - .5, 6, 1);
    }
  }
}

// Draw the far side of the orbit first so neither a track nor a moon covers a territory.
function orbit(ctx: CanvasRenderingContext2D, { cx, cy, radius: r }: Frame, mini: boolean) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-.44);
  const a = r * 1.32, b = r * .38;
  ctx.beginPath();
  ctx.ellipse(0, 0, a, b, 0, 0, tau);
  ctx.moveTo(a * 1.055, 0);
  ctx.ellipse(0, 0, a * 1.055, b * 1.09, 0, 0, tau);
  ctx.strokeStyle = '#96ceff42';
  ctx.lineWidth = .9;
  ctx.stroke();
  const x = a * Math.cos(.54), y = -b * Math.sin(.54), m = Math.max(4, r * .043);
  glow(ctx, x, y, m * 2.6, '#ac96ff66');
  const moon = ctx.createRadialGradient(x - .45 * m, y - .65 * m, 0, x, y, m);
  moon.addColorStop(0, '#effaff');
  moon.addColorStop(.45, '#b5bcff');
  moon.addColorStop(.86, '#5854aa');
  moon.addColorStop(1, '#36356e');
  disc(ctx, x, y, m, moon);
  if (!mini) {
    disc(ctx, x - m * .37, y - m * .12, m * .19, '#3d419559');
    disc(ctx, x + m * .3, y + m * .25, m * .27, '#3d419570');
    glow(ctx, -x, -y, 13, '#59e7ff99');
    disc(ctx, -x, -y, 2.4, '#c1ffff');
  }
  ctx.restore();
}

function renderSky(ctx: CanvasRenderingContext2D, w: number, h: number, f: Frame, mini: boolean) {
  const { cx, cy, radius: r } = f;
  if (mini) ctx.clearRect(0, 0, w, h);
  else starfield(ctx, w, h, f);
  orbit(ctx, f, mini);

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
