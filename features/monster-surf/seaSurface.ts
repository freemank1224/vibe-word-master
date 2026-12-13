import { SURF_WORLD_WIDTH } from './constants.ts';

const TAU = Math.PI * 2;
const TILE_HEIGHT = 600;
const random = (n: number) => { const v = Math.sin(n * 127.1 + 311.7) * 43758.5453; return v - Math.floor(v); };
type Point = { x: number; y: number };

/** Construct the sunlit edges of a Voronoi diagram. The random sites and
 * wave displacement both wrap vertically, including the off-tile margin. */
function caustics() {
  const columns = 12, rows = 14;
  const site = (i: number, j: number) => {
    const n = ((j + rows) % rows) * columns + (i + columns) % columns;
    return { x: i + .1 + .8 * random(n), y: j + .1 + .8 * random(n + 300) };
  };
  const wave = (x: number, y: number) => {
    const u = x * TAU / columns, v = y * TAU / rows;
    const dx = .24 * Math.sin(3 * u + 2 * v) + .12 * Math.cos(3 * v - 4 * u) + .11 * Math.sin(10 * v - 6 * u);
    const dy = .32 * Math.sin(5 * u - v) + .14 * Math.sin(12 * u + 4 * v) + .04 * Math.cos(11 * u - 7 * v);
    return { x: (x + dx) * SURF_WORLD_WIDTH / columns, y: (y + dy) * TILE_HEIGHT / rows };
  };
  const lines = new Path2D();
  for (let j = -2; j < rows + 2; j++) {
    for (let i = -2; i < columns + 2; i++) {
      const origin = site(i, j);
      const neighbors: Point[] = [];
      for (let dj = -2; dj <= 2; dj++) {
        for (let di = -2; di <= 2; di++) {
          if (di || dj) neighbors.push(site(i + di, j + dj));
        }
      }
      // A shared edge lies on the perpendicular bisector between two sites.
      // Clip it at every nearer neighbor and visit each pair only once.
      for (const other of neighbors) {
        if (other.y < origin.y) continue;
        const dx = other.x - origin.x, dy = other.y - origin.y;
        let start = -4, end = 4;
        for (const neighbor of neighbors) {
          if (neighbor === other) continue;
          const nx = neighbor.x - origin.x, ny = neighbor.y - origin.y;
          const dot = 2 * (dx * ny - dy * nx);
          const bound = (nx * (nx - dx) + ny * (ny - dy)) / dot;
          if (dot < 0) start = Math.max(start, bound);
          else end = Math.min(end, bound);
          if (start >= end) break;
        }
        if (start >= end) continue;
        const samples = Math.ceil((end - start) * Math.hypot(dx, dy) * 9);
        const point = (t: number) => wave(origin.x + dx / 2 - dy * t, origin.y + dy / 2 + dx * t);
        let a = point(start);
        lines.moveTo(a.x, a.y);
        for (let s = 1; s <= samples; s++) {
          const b = point(start + (end - start) * s / samples);
          lines.quadraticCurveTo(a.x, a.y, (a.x + b.x) / 2, (a.y + b.y) / 2);
          a = b;
        }
        lines.lineTo(a.x, a.y);
      }
    }
  }
  return lines;
}

let rays: Path2D | undefined;
type WaterTile = { width: number; pattern: CanvasPattern };
let lastTile: WeakRef<WaterTile> | undefined;

function paintSeabed(ctx: CanvasRenderingContext2D) {
  if (typeof document === 'undefined' || typeof Path2D === 'undefined') return;
  const width = ctx.canvas?.width;
  if (!width) return;
  const shared = lastTile?.deref();
  if (shared?.width === width) return shared;
  const height = Math.round(width * TILE_HEIGHT / SURF_WORLD_WIDTH);
  const tile = document.createElement('canvas');
  tile.width = width; tile.height = height;
  const bed = tile.getContext('2d', { alpha: false });
  if (!bed) return;
  bed.scale(width / SURF_WORLD_WIDTH, height / TILE_HEIGHT);
  const water = bed.createLinearGradient(0, 0, SURF_WORLD_WIDTH, 0);
  for (const [x, color] of [[0, '#70edde'], [.12, '#47d7dd'], [.28, '#2ac2da'], [.42, '#13b1d4'], [.5, '#10acd2']] as const) {
    water.addColorStop(x, color); water.addColorStop(1 - x, color);
  }
  bed.fillStyle = water;
  bed.fillRect(0, 0, SURF_WORLD_WIDTH, TILE_HEIGHT);

  // Broad light and shadow beneath the narrower refracted highlights.
  for (let i = 0; i < 24; i++) {
    const x = random(i + 121) * SURF_WORLD_WIDTH;
    const y = random(i + 65) * TILE_HEIGHT;
    const r = 82 + random(i + 300) * 112;
    for (const cy of [y - TILE_HEIGHT, y, y + TILE_HEIGHT]) {
      if (cy < -r || cy > TILE_HEIGHT + r) continue;
      const wash = bed.createRadialGradient(x, cy, 0, x, cy, r);
      const tint = i % 2 ? '#abfff1' : '#037da7';
      wash.addColorStop(0, tint + '33'); wash.addColorStop(1, tint + '00');
      bed.fillStyle = wash;
      bed.fillRect(x - r, cy - r, r * 2, r * 2);
    }
  }
  rays ??= caustics();
  const sun = bed.createLinearGradient(0, 0, SURF_WORLD_WIDTH, 0);
  sun.addColorStop(0, '#c3fff7'); sun.addColorStop(.3, '#abf9ff5e');
  sun.addColorStop(.5, '#a2f5ff22'); sun.addColorStop(.7, '#abf9ff5e'); sun.addColorStop(1, '#c3fff7');
  bed.lineCap = bed.lineJoin = 'round';
  bed.strokeStyle = sun;
  for (const [lineWidth, alpha] of [[12, .035], [6, .08], [3, .11], [1.2, .135]]) {
    bed.lineWidth = lineWidth;
    bed.globalAlpha = alpha;
    bed.stroke(rays);
  }
  const pattern = ctx.createPattern(tile, 'repeat');
  if (!pattern) return;
  pattern.setTransform({ a: SURF_WORLD_WIDTH / width, d: TILE_HEIGHT / height });
  const surface = { pattern, width };
  // Share a tile across simultaneous renderers without retaining a full-sized
  // backing store after the game closes.
  lastTile = new WeakRef(surface);
  return surface;
}

export function createSeaSurface(ctx: CanvasRenderingContext2D) {
  // Share the last matching tile between scenes. Resize or zoom only replaces
  // the current backing surface; the procedural paths stay in world units.
  let tile: WaterTile | undefined;
  return (distance: number, top: number, height: number, unit: number, time: number) => {
    if (!tile || tile.width !== ctx.canvas.width) tile = paintSeabed(ctx);
    ctx.save();
    ctx.scale(unit, unit);
    const scroll = distance * 0.72 - top;
    ctx.fillStyle = tile?.pattern || '#38C6D9';
    ctx.save();
    const offset = scroll % TILE_HEIGHT;
    ctx.translate(0, -offset);
    ctx.imageSmoothingQuality = 'low';
    ctx.fillRect(0, offset, SURF_WORLD_WIDTH, height);
    ctx.restore();

    // Shoals of small fish pass under the surface in the quieter outer lanes.
    for (let row = Math.floor((scroll - 84) / 245); row <= (scroll + height + 84) / 245; row++) {
      const side = row % 2 ? -1 : 1;
      const swim = time * 0.38 + row * 1.74;
      ctx.save();
      ctx.translate(500 + side * (303 + 71 * Math.sin(swim)), row * 245 - scroll + 24 * Math.cos(swim));
      ctx.scale(side, 1);
      ctx.rotate(Math.atan2(-24 * Math.sin(swim), 71 * Math.cos(swim)));
      ctx.fillStyle = '#08649248';
      ctx.beginPath();
      for (let i = 0; i < 5; i++) {
        const x = (i % 3) * 25 - 27 + 8 * Math.sin(i + swim * 2);
        const y = (i - 2) * 9 + Math.cos(swim * 3 + i) * 4;
        const tail = y + Math.sin(time * 7 + i) * 1.8;
        ctx.moveTo(x - 7, y);
        ctx.quadraticCurveTo(x, y - 5, x + 7, y);
        ctx.quadraticCurveTo(x, y + 5, x - 7, y);
        ctx.lineTo(x - 11, tail + 3); ctx.lineTo(x - 11, tail - 3); ctx.closePath();
      }
      ctx.fill(); ctx.restore();
    }

    // The wavelets sit at the same depth as the board. Batch the small crests
    // by tint, leaving a few independent glints to travel across them.
    const surface = distance - top;
    for (let layer = 0; layer < 2; layer++) {
      ctx.beginPath();
      for (let row = Math.floor((surface - 15) / 55); row <= (surface + height + 15) / 55; row++) {
        for (let col = 0; col < 8; col++) {
          const seed = row * 31 + col * 7;
          const phase = Math.sin(time * 1.4 + seed);
          const x = (col + random(seed)) * 125 - 18 + phase * 5;
          const y = row * 55 + random(seed + 9) * 45 - surface;
          const w = 9 + 31 * random(seed + 3);
          const dy = 1 + phase * 1.8;
          if (layer === 0) {
            ctx.moveTo(x, y + 2); ctx.quadraticCurveTo(x + w * 0.5, y + dy + 4, x + w, y + 2);
          } else {
            ctx.moveTo(x, y); ctx.quadraticCurveTo(x + w * 0.5, y + dy, x + w, y);
            ctx.quadraticCurveTo(x + w * 0.4, y + dy + 2.6, x, y);
            if (seed % 3 === 0) ctx.rect(x + w * 0.5, y + 5, w * 0.38, 1);
            const sparkle = Math.max(0, phase - 0.8) * 17;
            if (sparkle > 0) {
              const sx = x + w * 0.35;
              ctx.moveTo(sx, y - sparkle * 1.6); ctx.lineTo(sx + 1, y - 1);
              ctx.lineTo(sx + sparkle * 1.8, y); ctx.lineTo(sx + 1, y + 1);
              ctx.lineTo(sx, y + sparkle * 1.6); ctx.lineTo(sx - 1, y + 1);
              ctx.lineTo(sx - sparkle * 1.8, y); ctx.lineTo(sx - 1, y - 1); ctx.closePath();
            }
          }
        }
      }
      if (layer === 0) { ctx.strokeStyle = '#00679926'; ctx.lineWidth = 2; ctx.stroke(); }
      else { ctx.fillStyle = '#E0FFFAB8'; ctx.fill(); }
    }
    ctx.restore();
  };
}
