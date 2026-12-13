import { SURF_ISLAND_ART, SURF_ISLAND_SOURCE_TO_WORLD } from './islandArt.ts';

// SVG contours in the same coordinate system as the navigation data. The origin
// is the centre of the walkable sand, independent of the canopy and roof height.
const shores = [
  'M-82 0Q-71-26-35-28Q13-36 46-30C78-25 97 0 71 13Q27 36-13 30C-37 28-86 21-82 0Z',
  'M-86-5C-86-24-35-31-18-29Q15-34 44-27C87-20 104 6 62 19Q15 36-17 28Q-80 18-86-5Z',
  'M-110-5Q-108-40-32-37Q13-47 45-34C92-31 132-6 100 9Q55 38 1 31Q-106 15-110-5Z',
  'M-131 5C-126-31-33-66 59-55C130-51 157 3 107 5C73 6 59-26 13-14C-31-3 21 40-22 50C-51 58-132 32-131 5Z',
  'M-136-2C-133-34-52-50-20-50Q46-58 87-40C141-34 158-4 114 11C96 17 78 34 45 35C12 40-7 48-36 37Q-136 22-136-2Z',
  'M-143-11C-123-52-71-57-31-60Q58-68 113-42C164-22 147 12 109 26C83 58 50 53 36 38C22 12-5 10-37 13C-79 22-160 14-143-11Z',
  'M-157-9C-152-39-96-54-58-54Q-9-68 42-54C115-55 176-24 148 2Q131 13 104 25C47 64-57 61-99 26Q-164 7-157-9Z',
  'M-149-9Q-122-50-56-51C-2-65 90-44 117-31Q163-11 128 17Q109 30 67 30C23 43-6 57-48 34C-79 17-159 14-149-9Z',
];

type Ink = string | CanvasGradient;
const wood = '#61372d';
const leaf = '#0b5147';
const stone = '#38435c';

function illustrate(c: CanvasRenderingContext2D, variant: number) {
  c.lineJoin = 'round';
  c.lineCap = 'round';
  function paint(shape: Path2D, fill?: Ink, edge?: Ink, width = 1.6) {
    if (fill) { c.fillStyle = fill; c.fill(shape); }
    if (edge) { c.strokeStyle = edge; c.lineWidth = width; c.stroke(shape); }
  }
  function path(d: string, fill?: Ink, edge?: Ink, width?: number) {
    paint(new Path2D(d), fill, edge, width);
  }
  function line(d: string, color: Ink, width?: number) {
    path(d, undefined, color, width);
  }
  function oval(x: number, y: number, rx: number, ry: number, fill: Ink, edge?: Ink) {
    const shape = new Path2D();
    shape.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    paint(shape, fill, edge);
  }
  function group(x: number, y: number, scale = 1) {
    c.save(); c.translate(x, y); c.scale(scale, scale);
  }
  function gradient(x: number, y: number, x2: number, y2: number, ...colors: string[]) {
    const result = c.createLinearGradient(x, y, x2, y2);
    colors.forEach((color, i) => result.addColorStop(i / (colors.length - 1), color));
    return result;
  }

  const sand = new Path2D(shores[variant]);
  paint(sand, '#26d6bc', '#05a3ab48', 24);
  paint(sand, undefined, '#67f8ddae', 17);
  c.setLineDash([33, 8, 5, 7, 17, 19]);
  paint(sand, undefined, '#e1fffeaf', 14);
  c.setLineDash([]);
  paint(sand, undefined, '#b9ffed', 10);
  group(0, 3);
  paint(sand, '#f6b156', '#fff7ce', 2);
  c.restore();
  paint(sand, gradient(-10, -31, 5, 42, '#ec9b4a', '#ffcf73', '#ffea9d', '#fff1c5'), '#ffe6a6', 2);
  c.save();
  c.clip(sand);
  for (let i = 0; i < 102; i++) {
    const x = (i * 97 % 313) - 156, y = (i * i * 157 % 113) - 56;
    oval(x, y, .75 + i % 5 * .49, .9, i % 2 ? '#e483385f' : '#fffee6b3');
  }
  c.restore();

  function rock(x: number, y: number, size: number) {
    group(x, y, size / 20);
    oval(3, 1, 21, 5, '#a9563959');
    path('M-19-4L-12-21L-3-27L10-24L18-13L19-3L8 1L-7 1Z', '#657996', stone);
    path('M-19-4L-12-21L-3-26L8-23L1-18L-10-14L-13-4Z', '#c0d5d2');
    path('M-10-20L-3-26L7-23L0-21Z', '#f2f3d9');
    path('M7-21L17-13L18-3L6 0L10-7L3-11Z', '#415675');
    path('M-7-6L2-13L0-5L5-2L-6 0Z', '#536989');
    c.restore();
  }
  function shrub(x: number, y: number, size: number) {
    group(x, y, size / 22);
    oval(1, 1, 21, 5, '#99512559');
    for (let i = 0; i < 8; i++) {
      c.save(); c.rotate(i * .73 - 2.35 + .15 * Math.sin(size));
      c.scale(1, i % 2 ? 1 : .75);
      path('M0 0Q-11-17 4-24Q2-21 5-15Q6-6 0 0Z', i % 3 ? '#209657' : '#007461', leaf, 1.3);
      path('M0-1Q-7-16 4-24Q-1-17 0-1Z', i % 2 ? '#86ce3b' : '#52b64c');
      c.restore();
    }
    oval(0, -2, 2.5, 2.4, '#ffd75a');
    c.restore();
  }
  function coral(x: number, y: number, size = 1) {
    group(x, y, size);
    oval(0, 0, 15, 4, '#bf603951');
    const branches = 'M-2-1L-2-8L-10-12L-14-17M-10-12L-9-21M-2-6L4-14L1-22M3-14L11-16L13-21M0-2L10-7L16-12';
    line(branches, '#962f49', 5);
    line(branches, '#fd695a', 3.4);
    line('M-14-17L-12-15M-9-21V-19M1-22L2-20M13-21L12-19M16-12L14-10', '#ffce8a', 3);
    c.restore();
  }
  function palm(x: number, y: number, lean: number, scale = 1) {
    group(x, y, scale);
    oval(8, 1, 22, 6, '#8d573857');
    c.save();
    c.transform(1, 0, -lean / 83, 1, 0, 0);
    path('M-9 1Q4-33-3-85H5Q11-29 6-2L11 2L0 0L-4 4Z', '#b85d2d', wood, 2);
    path('M-7 1Q5-31-2-82H2Q8-42-3-2Z', '#efa845');
    line('M-4-11Q2-9 7-12M-1-23L7-24M1-35L8-38M1-47L7-50M0-59L6-62M0-70L6-73', '#85412c', 1.6);
    line('M0-14L2-15M1-26L3-27M3-39L4-40M2-52L4-53', '#ffe58a', 2);
    c.restore();
    c.translate(lean, -83);
    c.rotate(lean * .004);
    // The back fronds reach upward, the front ones fall around the coconuts.
    for (const [dir, tilt, length] of [[1, -.94, .8], [-1, -.75, .85], [1, -.39, 1], [-1, -.14, 1.05],
      [1, .25, 1], [-1, .46, .91], [1, .89, .81]]) {
      c.save(); c.scale(dir * length, length); c.rotate(tilt);
      path('M-3 0C9-28 50-25 53 9L46 3L47 9L38 3L39 7Q31 0 27 2L27 6Q15 0 1 4Z',
        gradient(0, -18, 0, 9, '#47c252', '#008c60', '#045354'), leaf, 1.75);
      path('M0 0C10-19 36-24 48-2Q27-16 0 0Z', dir < 0 ? '#97db43' : '#5bbf38');
      line('M1 1Q28-20 49 3M15-7L21-14M25-9L30-15M33-8L39-11', '#bdec67', 1.3);
      line('M13-5L17 0M22-8L26-3M32-7L35-1M39-5L43 1', '#07654b', 1.5);
      c.restore();
    }
    for (const [a, b] of [[-5, 2], [5, 0], [1, 8]]) {
      oval(a, b, 5, 5.8, '#bd5c1b', '#653821');
      oval(a - 1, b - 1.5, 3.5, 3.2, '#ffa327');
      oval(a - 2, b - 2.5, 1.6, 1.5, '#fff39d');
    }
    c.restore();
  }

  function hut(x: number, y: number, scale = 1) {
    group(x, y, scale);
    oval(4, 0, 45, 9, '#85412858');
    line('M-33-11V-2M2-3V4M35-14V-7', wood, 7);
    path('M-40-19L-6-31L41-18V-13L2 1L-40-12Z', '#be6129', wood, 2);
    path('M-40-19L3-6L41-18L0-31Z', '#fdbc65', wood, 1.3);
    path('M-36-18V-49L-18-74L4-49V-10Z', '#f9b765', wood, 2);
    path('M4-10V-49L38-60V-21Z', '#ce6832', wood, 2);
    line('M-27-44V-17M-19-47V-15M-9-46V-13M13-46V-14M21-48V-17M30-50V-19', '#9c5030', 1);
    path('M-26-17V-41L-10-37V-14Z', '#593035', wood);
    path('M-25-40L-15-36V-14L-25-17Z', '#ad5127');
    oval(-18, -25, 1.5, 1.5, '#ffe176');
    path('M14-27V-41L30-46V-32Z', '#26495d', wood, 2);
    line('M13-26L31-32M22-30V-44', '#ffbf60', 2);
    path('M-27-14L-8-10L-17 2L-38-2Z', '#e89549', wood);
    line('M-30-10L-12-6M-33-6L-15-2', wood, 2);
    path('M-45-48L-19-78L18-86L47-55L41-55L38-50L32-51L27-47L22-48L16-43L12-45L6-40L-19-69L-39-45Z',
      gradient(5, -83, 13, -42, '#cb4121', '#ff872e', '#ffca53'), wood, 2.5);
    line('M-19-76L18-85M-12-67L25-75M-3-57L33-66', '#ac3d22', 2.4);
    line('M-38-52L-18-76L5-46M-9-74L-4-69M3-77L9-71M14-80L19-74M-6-65L-1-60M3-67L8-62M13-70L18-65M24-71L27-68M6-56L14-47M17-59L24-51M29-62L35-54', '#ffcf63', 2.4);
    line('M-19-78L17-87', wood, 5);
    line('M-18-79L17-88', '#ffad4d', 2);
    oval(-18, -78, 3, 3.5, '#ffce6b', wood);
    c.restore();
  }
  function net(x: number, y: number) {
    group(x, y);
    line('M-20 0V-40M20 3V-37', wood, 5.5);
    line('M-21-3V-39M19 0V-37', '#eb9e4e', 2);
    path('M-19-33Q0-22 19-30Q14 12-11-6Q-17-15-19-33Z', '#556f777d', wood, 1.5);
    line('M-18-31L7-5M-9-26L12-11M0-26L16-18M18-29L-7-4M5-26L-12-10M-7-27L-15-19', '#91512f', 1);
    for (const [i, j] of [[-13, -30], [0, -27], [12, -28]]) oval(i, j, 3, 3, '#ffa846', wood);
    c.restore();
  }
  function lighthouse() {
    group(-21, -47);
    oval(4, 0, 33, 6, '#aa602e77');
    const tower = new Path2D('M-18-91H16L24-5Q3 7-25-4Z');
    paint(tower, '#fff0c6', stone, 2.2);
    c.save(); c.clip(tower);
    path('M-25-86Q0-77 25-86V-66Q0-56-25-66ZM-25-43Q0-32 25-43V-21Q0-10-25-21Z', '#f6513d');
    path('M-11-88L-5-86L-9 0L-17-2Z', '#ffffff69');
    path('M6-88L19-89L27-2L8 1L12-4Z', '#462d5b40');
    c.restore();
    path('M-9-2V-13A6 6 0 0 1 3-13V1Z', '#6e332d', stone);
    oval(-6, -51, 3.3, 4.3, '#245878', stone);
    line('M-20-8L-15-7M11-14L16-15M-14-33L-8-32M7-58L11-59', '#a24e3a8c', 2);
    oval(0, -95, 27, 9, '#923b2a', wood);
    oval(0, -99, 28, 8, '#f8933d', wood);
    path('M-18-101V-125H18V-101Q0-96-18-101Z', gradient(0, -124, 0, -99, '#ff952d', '#fffac2', '#ffe557'), wood, 3);
    line('M-10-124V-99M0-124V-98M10-124V-99M-18-111Q0-108 18-111', wood, 2.5);
    line('M-25-98V-108Q0-98 25-108V-98M-15-104V-93M15-104V-93M0-103V-92', stone, 1.9);
    line('M0-144V-159', stone, 3);
    path('M1-158Q7-162 18-155L12-153L16-148Q5-154 1-150Z', '#ff5c33', wood, 1.5);
    path('M-22-125L-16-132L0-146L17-132L22-125Q0-117-22-125Z', '#e34031', wood, 2.4);
    path('M-20-126L0-145L-7-124Z', '#ff9644');
    line('M0-145L9-125M-19-126L-6-124', '#a7342b', 1.5);
    c.restore();
  }
  function pier() {
    group(-38, -10);
    path('M-77 47L-58 56L15 12L-5 4Z', '#007a9899');
    for (const x of [0, -28, -53, -76]) {
      const y = -x * .55;
      line(`M${x} ${y}v12M${x + 20} ${y + 8}v13`, wood, 5);
    }
    path('M-76 42L-56 51L20 9L0 0Z', '#d57b40', wood, 2);
    for (let i = 0; i <= 8; i++) {
      group(-i * 9.5, i * 5.25);
      line('M1 0L20 9', '#793722', 1.3);
      line('M1 2L16 9', '#ffd27a', 1.2);
      if (i % 4 === 0) {
        line('M0 0V-6M20 9V3', wood, 6);
        oval(0, -6, 3, 2, '#ffcc71');
        oval(20, 3, 3, 2, '#ffcc71');
      }
      c.restore();
    }
    group(6, 34); c.rotate(.34);
    path('M-20 0Q-7 19 20 0Q1-17-20 0Z', '#d05c2e', wood, 2);
    path('M-17-1Q1-9 17 0Q1 8-17-1Z', '#844632', '#ffce79');
    line('M-3-4V4', '#ffbb5d', 4);
    c.restore();
    c.restore();
  }
  function arch() {
    group(-27, -24);
    const blocks = gradient(-33, 0, 22, -70, '#b69f82', '#efe4b0', '#e2c47e');
    path('M24-33L104-14V13L24-10Z', blocks, stone, 2);
    line('M29-22L103-1M43-27V-19M66-22V-12M88-17V-6M54-15V-4M78-9V3', '#8f7456');
    path('M-36-1V-48C-32-91 36-91 40-48V6L18 3V-45C16-67-15-68-18-45V-3Z', blocks, stone, 2.5);
    path('M40-49L47-54V0L40 6ZM-18-45L-10-52V-10L-18-3Z', '#877068', stone);
    line('M-36-15L-18-17M-35-30L-18-32M-36-45L-18-46M-32-60L-15-55M-18-72L-9-60M1-79V-63M20-72L11-59M35-61L16-55M18-46L40-43M19-32L40-29M19-14L40-11', '#8b715c');
    path('M-7-79L8-78L5-57L-5-58Z', '#f3d894', stone);
    path('M0-75L4-69L0-64L-4-69Z', '#00c3af', leaf, 1);
    for (const [x, y] of [[-69, 9], [12, 8], [101, 18]]) {
      group(x, y);
      path('M-9-1V-38L9-35V3ZM-9-38L-1-42L16-40L9-35Z', blocks, stone);
      path('M9-35L16-40V-2L9 3Z', '#988571', stone);
      line('M-9-25L8-22M-9-13L8-10', '#92694b', 1.3);
      c.restore();
    }
    c.restore();
  }

  switch (variant) {
    case 0:
      shrub(-21, -13, 25); rock(34, -19, 12);
      palm(2, -12, 34); shrub(17, -8, 15);
      rock(-35, 6, 21); rock(2, 14, 12); shrub(-48, 8, 9);
      break;
    case 1:
      shrub(34, -16, 24); palm(12, -10, 28); shrub(-8, -16, 21);
      coral(-40, -7); rock(-10, -4, 14); rock(-34, 7, 7);
      shrub(43, -5, 11); coral(18, 14, .85);
      break;
    case 2:
      shrub(-71, -18, 28); shrub(12, -28, 28); palm(23, -27, 17);
      net(76, -10); hut(-33, -10); rock(33, -8, 13);
      shrub(11, -5, 13); rock(66, 6, 14); rock(-46, 9, 7);
      break;
    case 3:
      shrub(-51, -36, 26); shrub(41, -39, 25); palm(-17, -42, 12);
      palm(59, -36, 26, .89); shrub(8, -38, 19); rock(29, -27, 16);
      rock(90, -18, 19); shrub(102, -12, 10); shrub(-95, -13, 22);
      palm(-64, -16, -17); shrub(-45, -11, 13); rock(-70, 10, 18);
      rock(-84, 16, 10); shrub(-40, 23, 11); rock(-29, 29, 6);
      break;
    case 4:
      palm(46, -39, 13, .84); shrub(18, -35, 29); shrub(-51, -33, 26);
      lighthouse(); shrub(5, -34, 18); shrub(87, -27, 26); hut(43, -13);
      shrub(-62, -21, 31); palm(-69, -19, -19, .92); shrub(-87, -10, 17);
      rock(-96, -2, 13); rock(96, -6, 15); rock(80, 8, 11); rock(57, 18, 6);
      break;
    case 5:
      palm(-6, -45, -3); palm(-87, -35, 11, .9); palm(84, -34, 12, .88);
      shrub(-105, -27, 23); shrub(15, -41, 24); shrub(75, -23, 24);
      hut(25, -39, .78); hut(-44, -18, .93); net(20, -11); hut(87, -8, .85);
      rock(-100, -10, 16); shrub(-88, -3, 12); shrub(117, 4, 15);
      rock(100, 19, 16); rock(80, 29, 11); pier();
      break;
    case 6:
      palm(12, -46, -19, 1.13); shrub(-62, -30, 39); shrub(60, -32, 38);
      palm(-81, -27, -6); palm(71, -23, 20); shrub(8, -23, 35); shrub(-112, -10, 22);
      palm(-24, -10, -9, .89); palm(34, -8, 8, .8); shrub(-75, -4, 29);
      shrub(102, -3, 26); shrub(40, 7, 24); shrub(-39, 11, 21); rock(-8, 22, 25);
      shrub(-23, 28, 15); shrub(13, 20, 13); rock(44, 27, 10); rock(68, 15, 6);
      break;
    case 7:
      shrub(-107, -20, 27); palm(-83, -25, -18); palm(40, -34, 16, .87);
      shrub(84, -19, 26); shrub(-55, -30, 34); arch(); shrub(-80, -12, 14);
      shrub(-22, -6, 17); shrub(83, -3, 14); rock(105, 7, 12);
      rock(4, 15, 21); rock(44, 21, 15); shrub(-9, 22, 11); rock(-22, 23, 8);
      break;
  }
}

// Keep one set of layers at the current backing-store resolution. Zooming or
// moving to another display re-rasterizes the original paths at the new scale.
const caches = new WeakMap<CanvasRenderingContext2D, {
  density: number;
  layers: Map<number, HTMLCanvasElement>;
}>();

export function drawIsland(ctx: CanvasRenderingContext2D, variant: number, x: number, y: number, unit: number) {
  const index = variant % SURF_ISLAND_ART.length;
  const art = SURF_ISLAND_ART[index];
  if (!art) return;
  const scale = unit * SURF_ISLAND_SOURCE_TO_WORLD;
  // Leave enough detail for subpixel scrolling even on a 1x screen.
  const density = Math.max(2, Math.abs(ctx.getTransform().a) * scale);
  let cache = caches.get(ctx);
  if (!cache || cache.density !== density) {
    cache = { density, layers: new Map() };
    caches.set(ctx, cache);
  }
  const { layers } = cache;
  const offsetX = art.anchorX + 8, offsetY = art.anchorY + 8;
  let layer = layers.get(index);
  if (!layer) {
    layer = document.createElement('canvas');
    layer.width = Math.ceil((art.crop.width + 16) * density);
    layer.height = Math.ceil((art.crop.height + 16) * density);
    const buffer = layer.getContext('2d');
    if (!buffer) {
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(scale, scale);
      illustrate(ctx, index);
      ctx.restore();
      return;
    }
    buffer.scale(density, density);
    buffer.translate(offsetX, offsetY);
    illustrate(buffer, index);
    layers.set(index, layer);
  }
  ctx.drawImage(layer, x - offsetX * scale, y - offsetY * scale,
    layer.width * scale / density, layer.height * scale / density);
}
