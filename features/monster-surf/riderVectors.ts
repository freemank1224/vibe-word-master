import type { SurfPhase } from './types';

export interface RiderFrame {
  monster: number;
  x: number;
  y: number;
  height: number;
  heading: number;
  time: number;
  phase: SurfPhase | null;
  phaseMs: number;
  fall: number;
  reduced: boolean;
}

type Paint = string | CanvasGradient;
const tau = Math.PI * 2;
const ink = '#30243b';
const smooth = (x: number) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

// Highlights, fur, shade, outline, lettering and build of the seven companions.
const riders = [
  ['#fce4ff', '#e5b7f1', '#ad79bc', '#613d73', '#674075', 1.21, 0.84],
  ['#b8e9ff', '#80c2ef', '#498ac6', '#284575', '#335783', 1.04, 1],
  ['#deffd3', '#91e7ad', '#45ac86', '#215e56', '#db611e', 1.01, 1],
  ['#ffe9ff', '#d7a9f2', '#9d65c9', '#523167', '#58416d', 1, 1.04],
  ['#fff2bd', '#ffbd77', '#f4874e', '#a3482b', '#176399', 0.98, 1.04],
  ['#ffba99', '#ff8269', '#e6554c', '#8e342e', '#9c391d', 1.01, 1],
  ['#fffdb1', '#ffe471', '#f6b533', '#92501e', '#1353a0', 1.04, 0.99],
] as const;

// Hand-lettered chest marks are part of the drawing, even before webfonts load.
const lettering = [
  'M6 1C0-2-2 4 3 4S6 10 0 8M9 0V5Q9 9 12 9T15 5V0M18 9V0L24 9V0',
  'M0 9V0L3 5 6 0V9M12 0C7 0 7 9 12 9S17 0 12 0M18 9V0L24 9V0',
  'M0 0H6M3 0V9M9 0V5Q9 9 12 9T15 5V0M24 0H18V9H24M18 4H23',
  'M-1 0L1 9 3 4 5 9 7 0M15 0H10V9H15M10 4H14M18 0V9C27 10 27-1 18 0',
  'M0 0H6M3 0V9M9 0V9M9 4H15M15 0V9M18 0V5Q18 9 21 9T24 5V0',
  'M7 0H1V9M1 4H6M10 9V0H13C18 0 18 5 13 5H10M13 5L16 9M20 0H24M22 0V9M20 9H24',
  'M6 1C0-2-2 4 3 4S6 10 0 8M9 9L12 0 16 9M10 6H15M18 0H24M21 0V9',
];

const soft = 'M-30-8Q-29-20-18-25L-22-25Q-16-30-9-29Q-13-32-13-34Q-7-35-3-31Q-4-37 5-38Q1-34 2-31Q12-37 14-33L10-29Q20-29 24-23L20-23Q31-18 31-7L29-9Q36 1 32 8L30 6Q31 18 23 23L24 19Q20 29 8 30L10 28Q-1 34-10 30L-8 28Q-20 29-26 18L-26 22Q-33 14-31 3L-33 6Q-36-1-29-11Z';
const spiky = 'M-31-7L-35-6Q-34-13-25-18L-30-18Q-25-24-16-26L-21-27Q-15-30-8-28L-12-33Q-4-32-1-29Q0-36 9-38L5-31Q13-35 21-33L14-28Q23-28 28-23L23-23Q31-19 34-13L29-15Q35-9 34-2L31-4Q35 7 31 12L30 9Q29 20 21 24L22 21Q15 31 4 31L7 28Q-4 34-16 28L-13 27Q-24 26-28 17L-28 20Q-34 13-32 2L-35 4Q-36-2-31-7Z';
const surfboard = 'M0 24C-13 20-25 0-24-31C-23-57-15-77-5-81Q0-83 5-81C16-77 23-55 24-31C25 0 13 20 0 24Z';

// Only constant SVG segments enter this cache. Joints and expressions use
// numeric canvas curves so a long session never accumulates pose geometry.
const paths = new Map<string, Path2D>();
function path(d: string) {
  let shape = paths.get(d);
  if (!shape) {
    shape = new Path2D(d);
    paths.set(d, shape);
  }
  return shape;
}

export function createVectorRider(c: CanvasRenderingContext2D) {
  function paint(d: string, fill?: Paint, outline?: Paint, width = 1.65) {
    const shape = path(d);
    if (fill) { c.fillStyle = fill; c.fill(shape); }
    if (outline) { c.strokeStyle = outline; c.lineWidth = width; c.stroke(shape); }
  }
  function oval(x: number, y: number, rx: number, ry: number, fill: Paint, edge?: Paint, width = 1.4) {
    c.beginPath(); c.ellipse(x, y, rx, ry, 0, 0, tau);
    c.fillStyle = fill; c.fill();
    if (edge) { c.strokeStyle = edge; c.lineWidth = width; c.stroke(); }
  }
  function gradient(x: number, y: number, x1: number, y1: number, ...colors: string[]) {
    const g = c.createLinearGradient(x, y, x1, y1);
    colors.forEach((color, i) => g.addColorStop(i / (colors.length - 1), color));
    return g;
  }
  function group(x: number, y: number, angle = 0, sx = 1, sy = 1) {
    c.save(); c.translate(x, y);
    if (angle) c.rotate(angle);
    if (sx !== 1 || sy !== 1) c.scale(sx, sy);
  }

  const deck = gradient(-22, 0, 22, 0, '#e1b275', '#fff9e8', '#fff8d7', '#ffeab3', '#c6884f');
  const stripe = gradient(0, -66, 0, 24, '#185765', '#15a6aa', '#58e3cf', '#17919a');
  const shades = riders.map(([light, main, shade]) => ({
    body: gradient(-14, -25, 11, 33, light, main, main, shade),
    arm: gradient(0, -8, 0, 8, light, main, shade),
    foot: gradient(0, -7, 2, 6, main, main, shade),
  }));

  function board(monday: boolean) {
    group(1.1, 2.5);
    paint(surfboard, '#80512e', '#44314a', 2);
    c.restore();
    paint(surfboard, deck, '#523449', 1.8);
    paint('M-5-81Q-10-23-4 21L0 24 4 21Q10-23 5-81Z', stripe, '#187886', 0.8);
    paint('M-8-13Q-8 10-5 18M9-23Q9 1 6 15', undefined, '#ffaf48', 1.3);
    paint('M-21-23Q-20 1-9 13M11 11Q20 1 21-15', undefined, '#fffcf0', 2.3);
    paint('M-19-47Q-12-82 0-79Q12-82 19-47L0-42Z', '#374456', '#30213a');
    paint('M-12-52L0-49 12-52M-10-60L0-57 10-60M-7-67L0-65 7-67', undefined, '#677889', 1.8);
    if (monday) {
      group(12, -47, 0.18);
      oval(5, 0, 3.1, 2.9, '#f9dfbc', ink, 1.1);
      paint('M-5-4H5L4 4Q0 7-4 4Z', '#fff6e6', ink, 1.2);
      oval(0, -4, 5, 2.3, '#74422b', '#ffebcf', 1.4);
      c.restore();
    }
  }

  function face(id: number, time: number, turn: number, joy: number, shock: number, reduced: boolean) {
    const [, main, , edge] = riders[id];
    const blinkTime = ((time + id * 0.47) % 3.84) - 3.4;
    const blink = reduced ? 0 : smooth(1 - Math.abs(blinkTime) / 0.105);
    const dreamy = id === 0;
    const glasses = id === 2;
    const starry = id === 4;
    const glossy = id >= 3 && id <= 5;
    const open = dreamy ? shock : (1 - blink) * (1 - joy * (starry || id === 5 ? 0.18 : 1));
    const gaze = turn * 2.8 + (id === 6 ? 1.4 : 0);
    const spacing = dreamy ? 12.5 : glasses ? 11 : 11.7;
    const iris = id === 3 ? 6.9 : 6.3;
    for (const side of [-1, 1]) {
      const x = spacing * side;
      oval(x + side * 5, 6, 5.4, 2.45, '#ff6e626f');
      group(x, 0, -side * shock * 0.08, 1 - side * turn * 0.09, 1);
      if (open > 0.06) {
        group(0, 0, 0, 1, open * (1 + 0.14 * shock));
        oval(0, 0, 8.2, glossy ? 9.1 : 8, '#fffcf2', edge, 1.3);
        const dx = gaze * (glossy ? 0.36 : 0.75) - side * 0.6;
        group(dx, id === 1 ? 1.5 : 0.3 - shock * 1.7, 0, 1 - shock * 0.23, 1 - shock * 0.23);
        if (glossy) {
          oval(0, 0, iris, iris + 1.3, id === 3 ? '#2567ac' : ink, ink, 1);
          if (id === 3) {
            oval(0, 3, 5.5, 4.4, '#41d3ff');
            oval(-0.3, -1, 5.4, 6.1, '#151b45');
          }
          if (starry) {
            paint('M0-5L1.7-1.6 5-1 2 1.5 3 5 0 3-3 5-2 1.5-5-1-1.7-1.6Z', '#ffd453');
          } else oval(-2, -3, 2.4, 2.5, '#fff');
          oval(3, starry ? -4 : 2.4, 1.2, 1.2, '#fff');
        } else {
          oval(0, 0, glasses ? 3.9 : 3.4, 4.2, ink);
          oval(-0.9, -1.8, 1.15, 1.25, '#fff');
        }
        c.restore();
        if (id === 1 && shock < 0.99) {
          group(0, -7.5, -side * 0.04, 1, 1 - shock);
          paint('M-8 9Q-9 0 0 0Q9 0 8 9Q1 7-8 9Z', main, edge, 1.3);
          c.restore();
        }
        c.restore();
      }
      if (open < 0.28) {
        group(0, 1, 0, 1, (dreamy ? 1 : -1) * (1 - open));
        paint('M-6-1C-4 5 4 5 6-1', undefined, ink, 2.2);
        c.restore();
      }
      if (glasses) {
        oval(0, 0, 10.2, 10, '#c5feff19', '#293b48', 2);
        paint('M-7-3Q-5-7-2-7', undefined, '#fffef9', 1.7);
        group(0, 0, 0, side, 1);
        paint('M10-1L19-8', undefined, '#30334a', 2);
        c.restore();
      }
      group(0, -12.5 - shock * 2, side * (shock * 0.32 - (glasses ? 0.44 : 0.08)));
      paint(glasses ? 'M-5 0L5-1' : 'M-4 0Q0-3 4 0', undefined, edge, glasses ? 2.6 : 1.7);
      c.restore();
      c.restore();
    }
    if (glasses) paint('M-2-1Q0-3 2-1', undefined, ink, 1.75);
    const smile = [0, 0, 0.28, 0.94, 0.7, 1, 0.04][id];
    const gap = (smile + (1 - smile) * joy) * (1 - shock) + 0.95 * shock;
    group(0, 10 + 1.5 * shock, 0, 0.93 - shock * 0.15, 1);
    const lip = 4.7 - 9.8 * shock;
    c.beginPath(); c.moveTo(-7.5, 0); c.quadraticCurveTo(0, lip, 7.5, 0);
    c.quadraticCurveTo(2, lip + 13 * gap, -7.5, 0);
    c.fillStyle = '#682339'; c.fill();
    c.strokeStyle = ink; c.lineWidth = 1.6; c.stroke();
    c.save(); c.clip();
    oval(0, 7 - shock * 5, 5.8, 3, '#ff978e');
    if (glasses) paint('M2 0L3 4.5 5 0Z', '#fff');
    c.restore();
    c.restore();
  }

  function body(id: number, time: number, turn: number, joy: number, shock: number, reduced: boolean) {
    const [light, main, shade, edge, letters] = riders[id];
    const outline = id === 0 || id === 1 || id === 3 ? soft : spiky;
    paint(outline, shades[id].body, edge, 1.9);
    c.save(); c.clip(path(outline));
    paint('M-32-25Q-37 9-12 17L-15 14C-1 21 24 18 29-7L29-1 35-17 39 35H-38Z', '#5c21462b');
    paint('M-33-11Q-14-30 7-23L5-26Q14-22 27-18L21-36H-20Z', '#fffcf040');
    paint('M-30-5l3-6 1 4 3-5M29 3l-3 5-1-4-2 5M-29 7l2 5 2-3 3 5M20 17l3-3-1 4 4-4', undefined, '#6c264951', 1.1);
    paint('M-20-20l5-3-2 3 5-2M-3-27l3 4 2-5 3 4M12-21l4 3 1-2 4 3', undefined, light, 1.65);
    c.restore();
    group(turn * 3, 20.25, -turn * 0.075, 1 - 0.07 * Math.abs(turn));
    oval(0, 0, 17.2, 9.6, id < 4 ? '#fff8e4ec' : '#fff8c263');
    group(0, -0.4, 0, 0.93, 0.91);
    c.translate(-12, -4);
    paint(lettering[id], undefined, letters, 1.92);
    c.restore(); c.restore();
    group(5 * turn, -9.2 - joy * 0.9, turn * 0.045);
    face(id, time, turn, joy, shock, reduced);
    c.restore();

    // The satin hat and the top locks lag behind the shoulders.
    group(0, -26, turn * 0.18 + (reduced ? 0 : 0.055 * Math.sin(5.7 * time)));
    if (id === 6) {
      group(12, -3, 0.24);
      paint('M-9 0Q-6-11 0-24Q6-12 9 0Q0 6-9 0Z', '#ff7536', '#973f28', 1.4);
      paint('M-7 0L0-20-2 1Z', '#ffba57');
      paint('M3-11L8 0 4 1Z', '#d44424');
      c.restore();
    }
    if (id === 2 || id === 3 || id === 5) {
      paint('M-9 1Q-9-5-14-9Q-4-7-2-4Q0-10 8-13Q4-9 4-5Q10-8 16-6L10-1', main, edge, 1.25);
      paint('M-5 0L-8-5-2-1 3-6 2-1 8-3 3 1Z', light);
    } else {
      paint('M-8 0Q-4 6-1 1Q0 7 4 6L4 1Q6 5 9 3L7 0', main, shade, 1.2);
    }
    c.restore();
  }

  function arm(id: number, side: number, time: number, turn: number, joy: number, shock: number, reduced: boolean) {
    const [light, main, shade, edge] = riders[id];
    const wind = reduced ? 0 : Math.sin(time * 4.2 + side * 1.3 + id) * 0.09;
    const relaxed = id === 0 || id === 1;
    const sweep = (relaxed ? 0.25 : 0.07) + (id % 2 ? -0.15 : 0.11) * side + wind + turn * side * 0.49;
    const lift = sweep + (-1.13 - sweep) * joy - (0.74 + side * 0.51) * shock;
    const reach = 1 + turn * side * 0.11 - (id === 0 ? 0.13 : 0);
    group(side * 23, 1 - side * turn * 3, side * lift, side * reach, 1);
    paint('M-3-6Q8-12 15-8L14-10Q24-9 29-4L27-4Q34-1 31 5Q20 10 14 8L15 10Q3 10-3 6Z', shades[id].arm, edge);
    paint('M2-4Q9-8 16-5L13-4Q18-5 23-3Q14-3 10-1L12-4Z', light);
    group(28, 0.6, wind * 1.1 - turn * side * 0.15 + joy * 0.3);
    paint('M-3-5Q-1-10 3-9Q5-8 3-5Q11-8 10-3Q16-1 11 3Q11 7 6 6Q0 9-4 5', main, edge);
    paint('M10-3L6-3M11 3L7 2M6 6L4 4', undefined, shade, 1.5);
    if (id === 2 && side > 0) {
      group(4, 0, -1.4 - lift * 0.5);
      paint('M-26-3H22L32 0 22 3H-26Z', '#ffe0a5', '#6e3820', 1.5);
      paint('M-23-3H21L19 0 21 3H-23Z', '#fa902a');
      paint('M-23-2H20', undefined, '#ffdf75', 1.25);
      paint('M27-1.8L32 0 27 1.8Z', ink);
      paint('M-26-3H-21V3H-26Z', '#ff6f74');
      c.restore();
      oval(5, 0, 4.2, 3, main, edge, 1);
    }
    c.restore();
    c.restore();
  }

  function leg(id: number, side: number, x: number, y: number, fx: number, fy: number, angle: number) {
    const [, main, shade, edge] = riders[id];
    const bend = Math.max(0, 1 - Math.hypot(x - fx, y - fy) / 42);
    const knee = side * (5 + 14 * bend);
    c.beginPath(); c.moveTo(x, y);
    c.bezierCurveTo(x + knee, y - 6 * bend, fx + knee, fy - 10, fx, fy);
    c.strokeStyle = edge; c.lineWidth = 16; c.stroke();
    c.strokeStyle = main; c.lineWidth = 13; c.stroke();
    group(fx, fy, angle, side, 1);
    paint('M-7-3Q-9 6-3 6Q1 8 4 6Q10 6 11 2Q15-2 6-5', shades[id].foot, edge, 1.45);
    paint('M4 6L4 3M9 4L8 1', undefined, shade, 1.6);
    c.restore();
  }

  function draw({ monster, x, y, height, heading, time, phase, phaseMs, fall, reduced }: RiderFrame) {
    if (typeof Path2D === 'undefined') return;
    const id = riders[monster] ? monster : 1;
    const [, , , , , buildX, buildY] = riders[id];
    const ready = phase === 'ready';
    const t = reduced ? 0 : time;
    const dive = phase === 'sinking' ? fall : 0;
    const p = Math.min(1, phaseMs / 650);
    // Enter and leave a gesture with zero velocity. The rider can be carving
    // throughout, so each gesture is added to the current steering pose.
    const gesture = smooth(p * 4.5) * smooth((1 - p) * 3.7);
    const joy = phase === 'cleared' ? gesture : 0;
    const hurt = phase === 'hurt' ? gesture : 0;
    const toss = smooth(dive * 2.1);
    const shock = hurt + toss;
    const turn = ready ? Math.sin(t * 1.45) * 0.22 : Math.tanh(heading / 126);
    const swell = reduced ? 0 : Math.sin(t * (ready ? 2.8 : 5.3) + id * 0.68);
    const movement = reduced ? 0 : 1;
    const spin = toss * movement;
    const wobble = movement * Math.sin(p * tau * 1.6) * hurt;
    const bank = -turn * (reduced ? 0.24 : 0.74) + 0.24 * wobble - 1.06 * spin + swell * 0.035;
    const jump = joy * movement * (9 + 4 * Math.sin(p * Math.PI));
    const splash = movement * 28 * Math.sin(dive * Math.PI);
    const bx = -20 * spin;
    const by = swell * 1.6 - jump * 0.39 + 13 * toss;
    const cx = 5 * turn + 6 * wobble + spin * 37;
    const cy = (id === 0 ? -44 : -51) + 3.5 * Math.abs(turn) + swell * 2.5 - jump - splash + 64 * smooth(dive);
    const lean = 0.25 * turn + 0.05 * swell - joy * 0.11 + 0.34 * wobble + spin * 1.6;
    group(x, y, 0, height / 120, height / 120);
    c.lineJoin = 'round'; c.lineCap = 'round';
    group(bx, by, bank, 1, id === 0 ? 0.79 : 1);
    board(id === 1);
    oval(0, -18, 19, 14, '#2c245838');
    c.restore();
    for (const side of [-1, 1]) {
      // Feet are planted on a rotating deck. The knees compress and extend
      // between these contact points and the independently turning hips.
      const footX = side * (id === 0 ? 11 : 9);
      const footY = (side === 1 ? -5 : -16) + 4 * turn * side;
      const lift = side === 1 ? hurt * movement : 0;
      const deckX = bx + Math.cos(bank) * footX - Math.sin(bank) * footY + lift * 19;
      const deckY = by + Math.sin(bank) * footX + Math.cos(bank) * footY - lift * 19;
      const hipX = cx + side * 12 * Math.cos(lean) - 19 * Math.sin(lean);
      const hipY = cy + side * 12 * Math.sin(lean) + 19 * Math.cos(lean);
      const fx = deckX + spin * (hipX - 21 - deckX);
      const fy = deckY + spin * (hipY + side * 9 - deckY);
      leg(id, side, hipX, hipY, fx, fy, bank * 0.56 + lift * 0.7 + spin);
    }
    group(cx, cy, lean);
    arm(id, -1, t, turn, joy, shock, reduced);
    arm(id, 1, t, turn, joy, shock, reduced);
    const breath = 0.018 * swell - 0.03 * joy + 0.02 * hurt;
    group(0, 0, 0, buildX * (1 + breath - 0.04 * Math.abs(turn)), buildY * (1 - breath));
    body(id, t, turn, joy, shock, reduced);
    c.restore(); c.restore(); c.restore();
  }

  // All timing belongs to the simulation. A paused or replayed frame draws
  // exactly the same pose, without a second timekeeper or a velocity backlog.
  return { draw };
}
