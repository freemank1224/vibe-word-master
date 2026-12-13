import type { SeaMonsterFrame } from './seaMonsterRenderer.ts';

export type SeaMonsterPose = 'emerge' | 'paddle-left' | 'paddle-right' | 'close' | 'attack' | 'retreat';
// Shared envelope for camera framing and diagnostics, anchored on the waterline.
export const INKFIN_BOUNDS = { width: 512, height: 434, anchorX: 256, anchorY: 362 };
const paths = new Map<string, Path2D>();
const ink = '#172451';

/** Draw Inkfin in local coordinates. Each articulated part uses the same simulation clock. */
export function drawInkfin(ctx: CanvasRenderingContext2D, frame: SeaMonsterFrame) {
  const k = frame.scale / .32;
  const swim = frame.reduced ? 0 : Math.sin(frame.time * 5.2);
  const strike = Math.sin(frame.attack * Math.PI);
  const brace = frame.close * (1 - frame.close) * 4;
  const sides = [-1, 1];
  function shape(d: string, fill: string | CanvasGradient, width = 0) {
    let path = paths.get(d);
    if (!path) { path = new Path2D(d); paths.set(d, path); }
    ctx.fillStyle = fill; ctx.fill(path);
    if (width) { ctx.lineWidth = width; ctx.strokeStyle = ink; ctx.stroke(path); }
  }
  function spot(x: number, y: number, rx: number, ry: number, color: string) {
    ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fillStyle = color; ctx.fill();
  }
  function gradient(top: number, bottom: number, a: string, b: string, c: string) {
    const g = ctx.createLinearGradient(0, top, 0, bottom);
    g.addColorStop(0, a); g.addColorStop(.54, b); g.addColorStop(1, c);
    return g;
  }
  ctx.translate(frame.x, frame.y + frame.bob + frame.submerged);
  ctx.rotate(frame.angle);
  ctx.scale(k, k);
  ctx.lineJoin = 'round';
  // The outer pair coils up on the lunge, while the front arms push off the water.
  for (const side of sides) {
    ctx.save(); ctx.scale(side, 1); ctx.translate(15, -9);
    ctx.rotate(-.17 + side * swim * .15 - strike * .79 - brace * .18);
    shape('M0-12C27-15 34-45 53-33C68-24 57-4 48-12C44-16 53-20 48-22C40-24 32 16 1 14Z',
      gradient(-36, 8, '#686acd', '#454692', '#252854'), 2);
    shape('M10 7C37 0 34-23 48-25Q55-24 50-17C47-14 53-10 56-16Q52-7 47-13C44-17 49-20 47-20C39-17 34 17 10 9Z', '#ff858c');
    for (const [x,y] of [[30,-4],[36,-12],[42,-20],[48,-22]]) {
      spot(x,y,2.8,2.5,'#ffcfac'); spot(x,y,1.5,1.3,'#f16a7a');
    }
    ctx.restore();
  }
  shape('M-34-38Q-39 12 0 14Q39 12 34-38Z', gradient(-28, 13, '#383778', '#6265b4', '#28285e'), 2);
  shape('M-24-25Q-24 10 0 12Q24 10 24-25Z', gradient(-21, 12, '#7273ac', '#b7b1dc', '#eee6fa'), 1);
  shape('M-19-8Q0 2 19-8Q0 5-19-8M-15 0Q0 8 15 0Q0 11-15 0', '#807fac');
  ctx.save(); ctx.translate(0, -4 * strike + 3 * brace);
  for (const side of sides) {
    ctx.save(); ctx.scale(side,1);
    shape('M29-52Q44-73 61-68Q48-59 55-46Q43-48 36-34Z', gradient(-69,-35,'#55f2fa','#05bad2','#157495'),2);
    shape('M33-51Q41-60 54-65Q43-57 36-46L51-47Q38-45 36-38Z','#117a9a');
    shape('M17-66C21-82 47-80 32-94C22-104 36-115 43-104C36-106 34-101 42-97C64-83 37-74 33-58Z',
      gradient(-109,-61,'#ff9877','#ff6056','#c53361'),2);
    shape('M37-105Q31-104 36-98Q26-103 37-105M40-94Q52-86 34-79Q46-87 40-94','#ffcca1');
    ctx.restore();
  }
  shape('M-33-56Q-31-80-16-84L-17-77Q-10-93 3-95L1-85Q12-92 17-88L15-79Q26-83 31-61Z',
    gradient(-96,-58,'#1983b8','#4d4ca0','#292763'),1.9);
  shape('M-11-72Q-8-85-2-90L-6-78L10-86L-1-69Z','#7e88e6');
  shape('M0-73C22-76 38-62 38-44C50-18 18-11 0-12C-18-11-50-18-38-44C-38-62-22-76 0-73Z',
    gradient(-75,-14,'#393a87','#6666c4','#32336e'),2.2);
  shape('M-38-30Q-26-20 0-23Q26-20 38-30C31-7-31-7-38-30Z','#c7c5e9');
  const eye = gradient(-50,-31,'#fe7130','#ffbf34','#ffea87');
  for (const side of sides) {
    ctx.save(); ctx.scale(side,1);
    shape('M7-40Q15-53 29-53C33-26 7-26 7-40Z',eye,1.8);
    spot(16,-42,4.6,7.1,ink); spot(18,-45,1.9,2,'white');
    shape('M2-40Q13-68 30-58L35-52Q24-56 11-42Q3-34 2-40Z',ink);
    shape('M5-48Q17-68 28-60Q17-62 5-48','#8c8fe4');
    spot(30,-32,2.1,2.3,'#55ebef'); spot(34,-37,1.4,1.5,'#8dffe6'); spot(26,-29,1.4,1.3,'#69e5e7');
    shape('M3-59L6-66L9-65Z','#64e8e9');
    ctx.restore();
  }
  ctx.save(); ctx.translate(0,-25); ctx.scale(1, .53 + .93 * strike + .25 * brace);
  shape('M-21-3Q0 3 21-3C14 5 11 14 0 14C-11 14-14 5-21-3Z','#501b45',1.6);
  shape('M-9 10Q-6 5 0 7Q6 5 9 10Q0 16-9 10','#ff6a77');
  for (const side of sides) {
    ctx.save(); ctx.scale(side,1);
    shape('M10 0L17-2L12 7Z','#fffbe2',.8);
    ctx.restore();
  }
  ctx.restore(); ctx.restore();
  for (const side of sides) {
    ctx.save(); ctx.scale(side, 1); ctx.translate(19,-4);
    ctx.rotate(-.12 - side * swim * .14 + strike * .18);
    shape('M-6 9C3-18 35-23 45-6C51 4 43 19 36 13C42 1 32-1 24 7Q6 23-6 9Z',
      gradient(-16,17,'#7474d9','#44458d','#242657'),2);
    shape('M1 12C19 8 24-11 38-4Q48 1 38 13C42-4 26 6 21 12Q8 20 1 12','#ff888e');
    for (const [x,y] of [[14,10],[22,4],[30,0],[38,1],[40,8]]) {
      spot(x,y,3,2.7,'#ffd1ae'); spot(x,y,1.6,1.4,'#ee697a');
    }
    spot(14,-6,2,1.6,'#45d0e3'); spot(20,-9,1.2,1.1,'#81fff1');
    ctx.restore();
  }
}
