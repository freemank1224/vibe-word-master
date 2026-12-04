/** Stable, equal-area claiming cells underneath the finer visible dot atlas. */
export interface PlanetPlot {
  id: string;
  col: number;
  row: number;
  lat: number;
  lon: number;
}

export const columns = 48;
export const rows = 24;
export const radians = Math.PI / 180;
export const rowLatitude = (row: number) => Math.asin(1 - (2 * row) / rows) / radians;
const plotKey = (col: number, row: number) => `${(col + columns) % columns},${row}`;
const wrapLongitude = (value: number) => ((((value + 540) % 360) + 360) % 360) - 180;

type Point = [number, number];
type Outline = { points: Point[]; west: number; east: number; south: number; north: number };

function outline(points: Point[]): Outline {
  // Round the joins of the hand-drawn coastline before sampling the fine dot grid.
  points = points.flatMap(([x, y], i) => {
    const next = points[(i + 1) % points.length];
    return [
      [0.82 * x + 0.18 * next[0], 0.82 * y + 0.18 * next[1]],
      [0.18 * x + 0.82 * next[0], 0.18 * y + 0.82 * next[1]],
    ] as Point[];
  });
  const x = points.map((p) => p[0]);
  const y = points.map((p) => p[1]);
  return { points, west: Math.min(...x), east: Math.max(...x), south: Math.min(...y), north: Math.max(...y) };
}

// The caldera is open to the west. A three-pronged cape stretches into its eastern sea.
const shores = [
  outline([
    [-81, 22],
    [-76, 36],
    [-65, 39],
    [-64, 47],
    [-54, 48],
    [-48, 57],
    [-34, 58],
    [-29, 65],
    [-20, 62],
    [-15, 53],
    [-3, 57],
    [4, 51],
    [2, 44],
    [13, 38],
    [24, 40],
    [36, 47],
    [45, 45],
    [40, 35],
    [31, 31],
    [41, 29],
    [54, 36],
    [62, 30],
    [51, 21],
    [34, 16],
    [45, 13],
    [61, 17],
    [66, 12],
    [54, 4],
    [37, 2],
    [44, -4],
    [57, -7],
    [50, -11],
    [34, -7],
    [25, -9],
    [19, -17],
    [11, -16],
    [5, -20],
    [-8, -17],
    [-17, -26],
    [-25, -23],
    [-27, -13],
    [-36, -11],
    [-44, -16],
    [-54, -10],
    [-50, -2],
    [-60, 0],
    [-68, 8],
    [-65, 14],
    [-53, 10],
    [-44, 12],
    [-39, 8],
    [-29, 13],
    [-23, 13],
    [-16, 20],
    [-14, 29],
    [-19, 37],
    [-31, 40],
    [-42, 38],
    [-49, 29],
    [-58, 25],
    [-65, 29],
    [-73, 21],
  ]),
  outline([
    [-39, 24],
    [-34, 30],
    [-27, 31],
    [-27, 26],
    [-33, 21],
  ]),
  outline([
    [-97, 9],
    [-85, 7],
    [-81, 0],
    [-78, -3],
    [-81, -8],
    [-90, -6],
    [-95, -1],
  ]),
  outline([
    [-85, -17],
    [-73, -19],
    [-66, -16],
    [-63, -20],
    [-69, -25],
    [-79, -24],
  ]),
  outline([
    [-68, -31],
    [-57, -25],
    [-53, -26],
    [-55, -32],
    [-61, -35],
  ]),
  outline([
    [-49, -39],
    [-44, -32],
    [-38, -34],
    [-35, -40],
    [-42, -42],
  ]),
  outline([
    [-34, -47],
    [-26, -40],
    [-18, -43],
    [-21, -48],
    [-27, -50],
  ]),
  outline([
    [-12, -51],
    [-3, -45],
    [2, -49],
    [-2, -55],
    [-9, -56],
  ]),
  outline([
    [7, -40],
    [15, -35],
    [22, -37],
    [21, -43],
    [15, -47],
    [8, -46],
  ]),
  outline([
    [25, -34],
    [32, -27],
    [45, -25],
    [52, -20],
    [62, -22],
    [72, -18],
    [80, -12],
    [88, -11],
    [86, -23],
    [77, -29],
    [85, -31],
    [97, -26],
    [101, -29],
    [89, -39],
    [79, -40],
    [80, -47],
    [90, -52],
    [85, -57],
    [72, -51],
    [65, -42],
    [52, -47],
    [47, -55],
    [35, -61],
    [30, -57],
    [39, -48],
    [35, -42],
    [28, -45],
  ]),
  outline([
    [85, 49],
    [91, 60],
    [105, 67],
    [117, 62],
    [124, 68],
    [138, 66],
    [140, 55],
    [149, 50],
    [143, 38],
    [153, 30],
    [151, 17],
    [143, 16],
    [137, 27],
    [126, 25],
    [119, 15],
    [111, 10],
    [104, 14],
    [107, 28],
    [99, 36],
    [91, 32],
    [83, 23],
    [79, 27],
    [83, 39],
  ]),
  outline([
    [116, -11],
    [127, -8],
    [133, -12],
    [138, -22],
    [149, -17],
    [161, -19],
    [166, -27],
    [153, -29],
    [147, -35],
    [153, -43],
    [148, -51],
    [137, -45],
    [130, -34],
    [119, -29],
    [113, -20],
  ]),
  outline([
    [-175, 30],
    [-166, 42],
    [-153, 43],
    [-145, 54],
    [-134, 57],
    [-126, 50],
    [-128, 40],
    [-116, 33],
    [-114, 25],
    [-124, 27],
    [-129, 19],
    [-129, 9],
    [-139, 4],
    [-147, 11],
    [-142, 20],
    [-156, 22],
    [-168, 14],
  ]),
  outline([
    [-165, -17],
    [-150, -12],
    [-139, -19],
    [-135, -30],
    [-122, -33],
    [-117, -40],
    [-125, -45],
    [-139, -38],
    [-143, -51],
    [-153, -57],
    [-160, -45],
    [-157, -31],
    [-170, -25],
  ]),
  outline([
    [61, 62],
    [69, 66],
    [77, 62],
    [72, 56],
    [66, 55],
  ]),
  outline([
    [-117, 67],
    [-109, 70],
    [-102, 64],
    [-106, 58],
    [-115, 61],
  ]),
];

function inside({ points, west, east, south, north }: Outline, x: number, y: number) {
  if (x < west || x > east || y < south || y > north) return false;
  let hit = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [ax, ay] = points[i];
    const [bx, by] = points[j];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) hit = !hit;
  }
  return hit;
}

const lakes = [
  outline([
    [8, 29],
    [15, 32],
    [21, 28],
    [17, 23],
    [11, 24],
  ]),
  outline([
    [118, 47],
    [126, 51],
    [132, 45],
    [127, 39],
    [120, 40],
  ]),
  outline([
    [-144, 36],
    [-139, 39],
    [-136, 35],
    [-140, 31],
  ]),
];

export function hasLand(lon: number, lat: number): boolean {
  lon = wrapLongitude(lon);
  const x = wrapLongitude(
    lon + 2.0 * Math.sin(lat * 0.24 + lon * 0.14) + 0.83 * Math.cos(lon * 0.52 - lat * 0.36),
  );
  const y = lat + 1.8 * Math.sin(lon * 0.21 - lat * 0.15) + 0.76 * Math.cos(lon * 0.48 + lat * 0.42);
  return shores.some((shape) => inside(shape, x, y)) && !lakes.some((shape) => inside(shape, x, y));
}

export const mineHome = plotKey(23, 10);
export const rivalHome = plotKey(26, 9);
export const defaultNeutral = plotKey(22, 9);
export const originalMine = ['23,9', '24,9', '22,10', '23,10', '24,10', '22,11', '23,11', '24,11', '23,12'];
export const originalRival = ['25,9', '26,9', '25,10', '26,10', '25,11'];
export const dotStep = 1.38;
interface LandSample {
  lon: number;
  lat: number;
  row: number;
  col: number;
  tile: string;
}
export const landSamples: LandSample[] = [];
const samplesByTile = new Map<string, LandSample[]>();
const bands = Math.ceil(180 / dotStep);

// Claiming and drawing share the exact coastline, including slivers and tiny islands.
for (let row = 0; row < bands; row++) {
  const lat = 90 - ((row + 0.5) * 180) / bands;
  const count = Math.max(1, Math.round((360 * Math.cos(lat * radians)) / dotStep));
  for (let col = 0; col < count; col++) {
    const lon = ((col + 0.5 * (row % 2)) * 360) / count - 180;
    if (!hasLand(lon, lat)) continue;
    const tile = surfaceId(lon, lat);
    const sample = { lon, lat, row, col, tile };
    landSamples.push(sample);
    const group = samplesByTile.get(tile);
    if (group) group.push(sample);
    else samplesByTile.set(tile, [sample]);
  }
}

export const plots = new Map<string, PlanetPlot>();
for (let row = 0; row < rows; row++) {
  for (let col = 0; col < columns; col++) {
    const id = plotKey(col, row);
    const samples = samplesByTile.get(id);
    if (!samples) continue;
    let lon = ((col + 0.5) * 360) / columns - 180;
    let lat = rowLatitude(row + 0.5);
    // A partial coastal tile's pin and camera target should land on its nearest visible dot.
    if (!hasLand(lon, lat)) {
      const scale = Math.cos(lat * radians);
      const distance = (s: LandSample) => ((s.lon - lon) * scale) ** 2 + (s.lat - lat) ** 2;
      const nearest = samples.reduce((best, s) => (distance(s) < distance(best) ? s : best));
      lon = nearest.lon;
      lat = nearest.lat;
    }
    plots.set(id, { id, col, row, lon, lat });
  }
}

export function neighbors(id: string): string[] {
  const p = plots.get(id);
  if (!p) return [];
  return [
    plotKey(p.col - 1, p.row),
    plotKey(p.col + 1, p.row),
    plotKey(p.col, p.row - 1),
    plotKey(p.col, p.row + 1),
  ].filter((key) => plots.has(key));
}

export function surfaceId(lon: number, lat: number): string {
  // Give points precisely on a meridian the same cell after a Float64 projection round-trip.
  const epsilon = 1e-9;
  const col = Math.floor(((wrapLongitude(lon) + 180) * columns) / 360 + epsilon);
  const row = Math.min(
    rows - 1,
    Math.max(0, Math.floor(((1 - Math.sin(lat * radians)) * rows) / 2 + epsilon)),
  );
  return plotKey(col, row);
}

export const planetWorld = {
  plots,
  neighbors,
  originalMine,
  originalRival,
  mineHome,
  rivalHome,
  defaultNeutral,
};
