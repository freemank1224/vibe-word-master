import { SURF_WORLD_WIDTH } from './constants.ts';

const TAU = Math.PI * 2;
const TILE_WIDTH = 640;
const TILE_HEIGHT = 384;
const random = (n: number) => { const v = Math.sin(n * 127.1 + 311.7) * 43758.5453; return v - Math.floor(v); };
let seabed: HTMLCanvasElement | undefined;

/** Bake shallow-water light once, at a fixed resolution and independent of screen DPR.
 * Both the cell seeds and the displacement waves wrap vertically for endless scrolling. */
function paintSeabed() {
  const tile = document.createElement('canvas');
  tile.width = TILE_WIDTH; tile.height = TILE_HEIGHT;
  const bed = tile.getContext('2d', { alpha: false });
  if (!bed) return;
  const image = bed.createImageData(TILE_WIDTH, TILE_HEIGHT);
  const rows = 14, columns = 12;
  const seeds = Array.from({ length: rows * columns }, (_, i) =>
    ({ x: 0.1 + random(i) * 0.8, y: 0.1 + random(i + 300) * 0.8 }));
  const shoals = Array.from({ length: TILE_WIDTH }, (_, x) => Math.pow(Math.abs(2 * x / TILE_WIDTH - 1), 1.6));
  let index = 0;
  for (let y = 0; y < TILE_HEIGHT; y++) {
    const v = y / TILE_HEIGHT;
    for (let x = 0; x < TILE_WIDTH; x++) {
      const u = x / TILE_WIDTH;
      const swell = Math.sin(TAU * (v * 2 + u * 3)) + 0.55 * Math.cos(TAU * (v * 3 - u * 5));
      const px = u * columns + 0.28 * swell + 0.13 * Math.sin(TAU * (v * 11 - u * 6));
      const py = v * rows + 0.32 * Math.sin(TAU * (u * 5 - v)) + 0.14 * Math.sin(TAU * (u * 13 + v * 4));
      // The narrow bands between adjacent cells are the sunlit caustics.
      let near = Infinity, next = Infinity;
      for (let j = Math.floor(py) - 1; j <= Math.floor(py) + 1; j++) {
        const offset = ((j + rows) % rows) * columns;
        for (let i = Math.floor(px) - 1; i <= Math.floor(px) + 1; i++) {
          const seed = seeds[offset + (i + columns) % columns];
          const dx = i + seed.x - px, dy = j + seed.y - py;
          const d = dx * dx + dy * dy;
          if (d < near) { next = near; near = d; }
          else if (d < next) next = d;
        }
      }
      const shore = shoals[x];
      const band = (next - near) * 12;
      const light = (8 + 29 * shore + 6 * swell) / (1 + band * band);
      image.data[index++] = 21 + shore * 85 + light + swell * 10;
      image.data[index++] = 178 + shore * 58 + light * 0.65 + swell * 7;
      image.data[index++] = 214 + shore * 5 + light * 0.55 + swell * 4;
      image.data[index++] = 255;
    }
  }
  bed.putImageData(image, 0, 0);
  return tile;
}

export function createSeaSurface(ctx: CanvasRenderingContext2D) {
  if (!seabed && typeof document !== 'undefined') seabed = paintSeabed();
  const pattern = seabed && ctx.createPattern(seabed, 'repeat');
  const scale = SURF_WORLD_WIDTH / TILE_WIDTH;
  return (distance: number, top: number, height: number, unit: number, time: number) => {
    ctx.save();
    ctx.scale(unit, unit);
    const scroll = distance * 0.72 - top;
    ctx.fillStyle = pattern || '#38C6D9';
    ctx.save();
    ctx.scale(scale, scale);
    const offset = (scroll / scale) % TILE_HEIGHT;
    ctx.translate(0, -offset);
    ctx.imageSmoothingQuality = 'low';
    ctx.fillRect(0, offset, TILE_WIDTH, height / scale);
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
