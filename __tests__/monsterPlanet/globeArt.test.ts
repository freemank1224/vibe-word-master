import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import {
  cameraFrame,
  drawPlanet,
  flyToDot,
  hitTest,
  isRecentClaim,
  projectPlanetDot,
  recentClaimWindow,
  type Camera,
  type DotRipple,
  type Frame,
} from '../../features/monster-planet/planetGlobeArt.ts';
import { initialPlanetOwners, type PlanetOwnerMap } from '../../features/monster-planet/planetOwners.ts';
import { radians, surfaceId } from '../../features/monster-planet/planetWorld.ts';
import { dotSpacingDegrees, mineHomeDot, planetDotNeighbors, planetDots } from '../../features/monster-planet/planetDots.ts';

type Circle = { x: number; y: number; radius: number };
class RecordedPath {
  circles: Circle[] = [];
  moveTo() {}
  arc(x: number, y: number, radius: number) {
    this.circles.push({ x, y, radius });
  }
}

const originalPath = Object.getOwnPropertyDescriptor(globalThis, 'Path2D');
before(() => Object.defineProperty(globalThis, 'Path2D', { configurable: true, value: RecordedPath }));
after(() => {
  if (originalPath) Object.defineProperty(globalThis, 'Path2D', originalPath);
  else Reflect.deleteProperty(globalThis, 'Path2D');
});

type SurfaceDot = {
  lon: number;
  lat: number;
  tile: string;
  color: string;
  owner?: string;
  opacity: number;
  haloOpacity?: number;
  radius: number;
};
type Surface = Map<string, SurfaceDot>;
const noop = () => {};
const gradient = () => ({ addColorStop: noop });
const dotKey = (lon: number, lat: number) => `${Math.round(lon * 1e5)},${Math.round(lat * 1e5)}`;

// Undo the orthographic projection and the cartographic roll to identify points
// by geography, independently of the renderer’s choice of sample grid or index.
function geography({ x, y }: Circle, f: Frame) {
  const sx = (x - f.cx) / f.radius,
    sy = (f.cy - y) / f.radius;
  const dz = Math.sqrt(Math.max(0, 1 - sx * sx - sy * sy));
  const roll = -7 * radians;
  const dx = sx * Math.cos(roll) + sy * Math.sin(roll);
  const dy = sy * Math.cos(roll) - sx * Math.sin(roll);
  const lat = Math.asin(Math.max(-1, Math.min(1, dy * f.tiltCos + dz * f.tiltSin))) / radians;
  const lon = (Math.atan2(dx, dz * f.tiltCos - dy * f.tiltSin) + Math.atan2(f.yawSin, f.yawCos)) / radians;
  return { lat, lon: ((lon + 540) % 360) - 180 };
}

function colorChannels(color: string) {
  if (color.startsWith('#')) {
    const rgb = [1, 3, 5].map((start) => Number.parseInt(color.slice(start, start + 2), 16));
    if (color.length === 9) rgb.push(Number.parseInt(color.slice(7), 16) / 255);
    return rgb;
  }
  return (color.match(/[\d.]+/g) ?? []).map(Number);
}

function render(
  owners: PlanetOwnerMap,
  camera: Camera,
  mini = false,
  pulse = 0.5,
  ripple?: DotRipple,
  strokes?: Circle[],
  labels?: string[],
  recentClaims?: ReadonlyMap<string, number>,
): Surface {
  let pending: Circle | undefined;
  const w = mini ? 350 : 770,
    h = mini ? 250 : 605;
  const frame = cameraFrame(w, h, camera, mini);
  const surface: Surface = new Map();
  // The final fill at a center is the point's core, above any halo. Ignore
  // immediate-mode stars, ocean, labels and flag lines, which are outside these dot paths.
  const ctx = {
    globalAlpha: 1,
    fillStyle: '',
    fill(path?: RecordedPath) {
      if (!(path instanceof RecordedPath)) return;
      const color = this.fillStyle;
      const [r, g, b, alpha = 1] = colorChannels(color);
      const owner = g > r && g > b ? 'mine' : b > r && r > g ? 'rival' : r > g && g > b ? 'third' : undefined;
      for (const circle of path.circles) {
        const { lon, lat } = geography(circle, frame);
        const key = dotKey(lon, lat);
        surface.set(key, {
          lon,
          lat,
          tile: surfaceId(lon, lat),
          color,
          owner,
          radius: circle.radius,
          opacity: this.globalAlpha * alpha,
          haloOpacity: surface.get(key)?.opacity,
        });
      }
    },
    createRadialGradient: gradient,
    createLinearGradient: gradient,
    clearRect: noop,
    fillRect: noop,
    beginPath: () => {
      pending = undefined;
    },
    arc: (x: number, y: number, radius: number) => {
      pending = { x, y, radius };
    },
    clip: noop,
    stroke: (path?: RecordedPath) => {
      if (path) strokes?.push(...path.circles);
      else if (pending) strokes?.push(pending);
    },
    save: noop,
    restore: noop,
    translate: noop,
    rotate: noop,
    ellipse: noop,
    roundRect: noop,
    measureText: (text: string) => ({ width: text.length * 10 }),
    moveTo: noop,
    lineTo: noop,
    closePath: noop,
    strokeText: noop,
    fillText: (name: string) => labels?.push(name),
  };
  drawPlanet(ctx as unknown as CanvasRenderingContext2D, w, h, frame, { mini, owners, recentClaims }, pulse, ripple);
  return surface;
}

const center = { lon: -4, lat: 8, zoom: 1 };
const mineOnly = new Map([...initialPlanetOwners].filter(([, owner]) => owner === 'mine'));
const mineDots = (surface: Surface) => [...surface.entries()].filter(([, dot]) => dot.owner === 'mine');

test('every territory color breathes visibly in both atlases without moving or dimming neutral dots', () => {
  const players = ['mine', 'rival', 'third', 'online-a', 'online-b', 'online-c', 'online-d', 'online-e', 'online-f'];
  const owners = new Map<string, string>();
  const ownedCoordinates = new Map<string, string>();
  [...planetDots.values()].forEach((dot, index) => {
    const player = players[index % (players.length + 1)];
    if (player) {
      owners.set(dot.id, player);
      ownedCoordinates.set(dotKey(dot.lon, dot.lat), player);
    }
  });
  for (const mini of [true, false]) {
    const trough = render(owners, center, mini, 0);
    const middle = render(owners, center, mini, 0.5);
    const peak = render(owners, center, mini, 1);
    assert.deepEqual([...trough.keys()].sort(), [...peak.keys()].sort());
    const seen = new Set<string>();
    let neutral = 0;
    for (const [key, dark] of trough) {
      const player = ownedCoordinates.get(key);
      const mid = middle.get(key)!;
      const bright = peak.get(key)!;
      if (!player) {
        neutral++;
        assert.deepEqual(bright, dark);
        assert.deepEqual(mid, dark);
        continue;
      }
      seen.add(player);
      const brightestChannel = (dot: SurfaceDot) => Math.max(...colorChannels(dot.color));
      const low = brightestChannel(dark), high = brightestChannel(bright);
      assert.ok(high - low >= 70, `${player} must visibly change brightness in ${mini ? 'preview' : 'detail'}`);
      assert.ok(low > high / 2 && low < brightestChannel(mid) && brightestChannel(mid) < high);
      assert.ok(bright.haloOpacity! - dark.haloOpacity! > 0.15);
      for (const phase of [dark, mid, bright]) {
        assert.equal(phase.opacity, 1);
        assert.equal(phase.radius, dark.radius);
      }
    }
    assert.deepEqual(seen, new Set(players));
    assert.ok(neutral > 0);
  }
});

test('preview, detail, zoom, small rotations and pulse preserve every occupied geographic point', () => {
  const views = [
    { camera: center, mini: false, pulse: 0.5 },
    { camera: center, mini: true, pulse: 0 },
    { camera: center, mini: true, pulse: 1 },
    { camera: { ...center, zoom: 0.72 }, mini: false, pulse: 0 },
    { camera: { lon: -3.4, lat: 7.5, zoom: 1.8 }, mini: false, pulse: 1 },
  ];
  for (const { camera, mini, pulse } of views) {
    const width = mini ? 350 : 770, height = mini ? 250 : 605;
    const frame = cameraFrame(width, height, camera, mini);
    const radius = Math.max(0.8, Math.min(5.1, frame.radius * dotSpacingDegrees * radians * 0.21));
    const expected = [...mineOnly.keys()].filter(id => {
      const point = projectPlanetDot(id, frame)!;
      return point.z > 0 && point.x >= -radius && point.x <= width + radius &&
        point.y >= -radius && point.y <= height + radius;
    }).map(id => {
      const dot = planetDots.get(id)!;
      return dotKey(dot.lon, dot.lat);
    });
    assert.ok(expected.length > 10);
    const actual = mineDots(render(mineOnly, camera, mini, pulse));
    assert.deepEqual(actual.map(([key]) => key).sort(), expected.sort(), JSON.stringify({ camera, mini, pulse }));
    assert.ok(actual.every(([, dot]) => dot.opacity >= 0.99));
  }
});

test('keeps every front-facing territory core opaque near the horizon', () => {
  const reference = mineDots(render(mineOnly, center));
  const camera = { lon: 84, lat: 0, zoom: 1 };
  const depth = (dot: SurfaceDot) => Math.cos(dot.lat * radians) * Math.cos((dot.lon - camera.lon) * radians);
  const rim = reference.filter(([, dot]) => depth(dot) > 0.018 && depth(dot) < 0.14);
  assert.ok(rim.length >= 2, 'the exercise must place occupied points just inside the visible horizon');
  for (const mini of [true, false]) {
    const actual = render(mineOnly, camera, mini, 0);
    for (const [key, dot] of reference) {
      if (depth(dot) <= 0.018) continue;
      const seen = actual.get(key);
      assert.equal(
        seen?.owner,
        'mine',
        `missing occupied point at ${key}, depth=${depth(dot)}, mini=${mini}`,
      );
      assert.ok(seen.radius > 0.5, `subpixel occupied point at ${key}`);
      assert.ok(seen.opacity >= 0.99, `faded occupied point at ${key}, alpha=${seen.opacity}`);
    }
  }
});

test('claiming or transferring one border point recolors exactly one existing core', () => {
  const dot = [...planetDots.values()].find(p => !initialPlanetOwners.has(p.id) &&
    planetDotNeighbors(p.id).some(id => initialPlanetOwners.get(id) === 'mine'));
  assert.ok(dot, 'the seeded world has a vacant dot on my border');
  const camera = { lon: dot.lon, lat: dot.lat, zoom: 1 };
  const changed = dotKey(dot.lon, dot.lat);
  const claimed = new Map(initialPlanetOwners).set(dot.id, 'mine');
  const transferred = new Map(claimed).set(dot.id, 'rival');
  for (const mini of [false, true]) {
    const a = render(initialPlanetOwners, camera, mini),
      b = render(claimed, camera, mini),
      c = render(transferred, camera, mini);
    assert.equal(a.get(changed)?.owner, undefined);
    assert.equal(b.get(changed)?.owner, 'mine');
    assert.equal(c.get(changed)?.owner, 'rival');
    assert.equal(b.get(changed)?.radius, a.get(changed)?.radius);
    assert.equal(c.get(changed)?.radius, a.get(changed)?.radius);
    assert.equal(a.size, b.size);
    assert.equal(b.size, c.size);
    for (const [coordinate, initial] of a)
      if (coordinate !== changed) {
        assert.deepEqual(b.get(coordinate), initial);
        assert.deepEqual(c.get(coordinate), initial);
      }
  }
});

test('a tiny coastal dot is renderable, selectable and carries the same single share', () => {
  const sliver = [...planetDots.values()].find((dot) => dot.id.startsWith('C'))!;
  assert.ok(sliver);
  const camera = { lon: sliver.lon, lat: sliver.lat, zoom: 1 },
    key = dotKey(sliver.lon, sliver.lat);
  for (const mini of [true, false]) {
    const vacant = render(new Map(), camera, mini),
      owned = render(new Map([[sliver.id, 'third']]), camera, mini);
    assert.ok(vacant.has(key));
    assert.deepEqual(
      [...owned].filter(([, d]) => d.owner === 'third').map(([k]) => k),
      [key],
    );
    const frame = cameraFrame(740, 505, camera, mini);
    assert.equal(hitTest(frame.cx, frame.cy, frame), sliver.id);
    assert.equal(hitTest(0, 0, frame), null);
  }
});

test('selects the visible colored core when it covers a neutral center near the horizon', () => {
  const frame = cameraFrame(350, 250, { lon: 0, lat: 0, zoom: 1 }, true);
  const neutral = projectPlanetDot('C35-2', frame)!;
  assert.equal(hitTest(neutral.x, neutral.y, frame), 'C35-2');
  assert.equal(hitTest(neutral.x, neutral.y, frame, new Map([['P12-048', 'rival']])), 'P12-048');
});

test('claim ripple follows its exact point and uses a static ring for reduced motion', () => {
  const marker = planetDots.get([...mineOnly.keys()][0])!;
  for (const mini of [true, false]) {
    const w = mini ? 350 : 770,
      h = mini ? 250 : 605;
    for (const camera of [{ lon: marker.lon, lat: marker.lat, zoom: 1 }, { lon: marker.lon + 5, lat: marker.lat + 3, zoom: 1.5 }]) {
      const frame = cameraFrame(w, h, camera, mini),
        pin = projectPlanetDot(marker.id, frame)!;
      assert.equal(hitTest(pin.x, pin.y, frame), marker.id);
      const radius = (progress: number, still: boolean) => {
        const arcs: Circle[] = [];
        render(initialPlanetOwners, camera, mini, 0.5, { id: marker.id, progress, still }, arcs);
        return arcs.find(a => a.radius < frame.radius / 2 && Math.hypot(a.x - pin.x, a.y - pin.y) < 0.00001)!.radius;
      };
      assert.ok(radius(0.75, false) > radius(0.15, false));
      assert.equal(radius(0.75, true), radius(0.15, true));
    }
  }
});

test('a home flag survives zero holdings and transfer of the point underneath it', () => {
  const home = planetDots.get(mineHomeDot)!;
  const camera = { lon: home.lon, lat: home.lat, zoom: 1 };
  for (const owner of [undefined, 'rival']) {
    const political = owner ? new Map([[home.id, owner]]) : new Map<string, string>();
    const labels: string[] = [];
    const surface = render(political, camera, false, 0.5, undefined, undefined, labels);
    assert.ok(labels.includes('雾岬'));
    assert.equal(surface.get(dotKey(home.lon, home.lat))?.owner, owner);
    assert.equal(political.size, owner ? 1 : 0);
  }
});

test('the unlock camera takes the short route across the date line and centers the exact claimed point', () => {
  const dot = [...planetDots.values()].find(p => p.lon < -160)!;
  const from = { lon: 178 + 720, lat: 33, zoom: 1.6 };
  const midpoint = flyToDot(from, dot, .5);
  assert.ok(midpoint.lon > from.lon && midpoint.lon - from.lon < 12);
  for (const mini of [true, false]) {
    const camera = { ...from, ...flyToDot(from, dot, 1) };
    const frame = cameraFrame(810, 540, camera, mini);
    const pin = projectPlanetDot(dot.id, frame)!;
    assert.ok(Math.hypot(pin.x - frame.cx, pin.y - frame.cy) < 1e-8);
    assert.ok(pin.z > .999999);
  }
});

test('only occupied dots acquired within the rolling 24 hours carry the gold ring in both globes', () => {
  const at = Date.now() - 1000;
  assert.ok(isRecentClaim(at, at + recentClaimWindow - 1));
  assert.equal(isRecentClaim(at, at + recentClaimWindow), false);
  assert.equal(isRecentClaim(undefined, at), false);
  const territory = [...mineOnly.keys()].find(id => id !== mineHomeDot)!;
  const dot = planetDots.get(territory)!;
  const camera = { lon: dot.lon, lat: dot.lat, zoom: 1 };
  for (const mini of [true, false]) {
    const ringCount = (timestamp: number, owned: boolean) => {
      const rings: Circle[] = [];
      const frame = cameraFrame(mini ? 350 : 770, mini ? 250 : 605, camera, mini);
      render(owned ? mineOnly : new Map(), camera, mini, .5, undefined, rings, undefined, new Map([[dot.id, timestamp]]));
      return rings.filter(r => Math.hypot(r.x - frame.cx, r.y - frame.cy) < 1e-8 && r.radius < 12).length;
    };
    assert.equal(ringCount(at, true), 1);
    assert.equal(ringCount(at - recentClaimWindow, true), 0);
    assert.equal(ringCount(at, false), 0);
  }
});

test('stationary pulses reuse geometry while a new claim, expiration or camera move invalidates it', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  let skyPaints = 0;
  const sky = new Proxy({ createRadialGradient: gradient, createLinearGradient: gradient }, {
    get: (obj, key) => key === 'setTransform' ? () => skyPaints++ : Reflect.get(obj, key) ?? noop,
  });
  const layer = { width: 0, height: 0, getContext: () => sky };
  let lastCore: RecordedPath | undefined;
  let ringCount = 0;
  const context = new Proxy({
    canvas: { width: 1200, height: 900, ownerDocument: { createElement: () => layer } },
    fill(path: RecordedPath) { lastCore = path; },
    stroke(path: RecordedPath) { ringCount += path.circles.length; },
  }, { get: (obj, key) => Reflect.get(obj, key) ?? noop });
  const dot = planetDots.get(mineHomeDot)!;
  const camera = { lon: dot.lon, lat: dot.lat, zoom: 1 };
  let owners = new Map([[dot.id, 'mine']]);
  const recentClaims = new Map([[dot.id, now + 1]]);
  const draw = (pulse = .5) => {
    ringCount = 0;
    const f = cameraFrame(600, 450, camera, true);
    drawPlanet(context as unknown as CanvasRenderingContext2D, 600, 450, f, { owners, recentClaims, mini: true }, pulse);
    return lastCore;
  };
  draw();
  assert.equal(ringCount, 0);
  now++;
  const first = draw(0);
  assert.ok(first);
  assert.equal(ringCount, 1);
  assert.equal(draw(1), first);
  now += recentClaimWindow;
  const expired = draw();
  assert.equal(ringCount, 0);
  owners = new Map([[dot.id, 'rival']]);
  const transferred = draw();
  assert.notEqual(transferred, expired);
  camera.lon += 5;
  assert.notEqual(draw(), transferred);
  assert.equal(skyPaints, 1, 'rotating land does not repaint the sky');
  camera.zoom = 1.5;
  draw();
  assert.equal(skyPaints, 2);
  assert.equal(layer.width, 900, 'the backdrop is capped at 1.5x');
});
