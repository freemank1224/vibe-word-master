import test from 'node:test';
import assert from 'node:assert/strict';
import { createVectorRider, type RiderFrame } from '../../features/monster-surf/riderVectors.ts';

test('weekday riders steer continuously, settle from reactions and hold still on pause', t => {
  // Record the vector geometry without depending on fonts, a rasterizer or a DOM.
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'Path2D');
  Object.defineProperty(globalThis, 'Path2D', { configurable: true, value: class {
    d: string;
    constructor(d: string) { this.d = d; }
  } });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'Path2D', previous);
    else Reflect.deleteProperty(globalThis, 'Path2D');
  });

  let depth = 0;
  let geometry: (number | string)[] = [];
  const ctx = new Proxy({} as CanvasRenderingContext2D, {
    get(_, name) {
      if (name === 'createLinearGradient') return () => ({ addColorStop() {} });
      return (...args: (number | { d: string })[]) => {
        if (name === 'save') depth++;
        if (name === 'restore') depth--;
        assert.ok(depth >= 0);
        geometry.push(String(name));
        for (const arg of args) {
          if (typeof arg === 'number') assert.ok(Number.isFinite(arg));
          geometry.push(typeof arg === 'number' ? arg : arg.d);
        }
      };
    },
  });
  const rider = createVectorRider(ctx);
  function sample(patch: Partial<RiderFrame>) {
    geometry = [];
    rider.draw({ monster: 0, x: 500, y: 400, height: 120, heading: 38, time: 1.2,
      phase: 'surfing', phaseMs: 0, reduced: false, fall: 0, ...patch });
    assert.equal(depth, 0, 'canvas stack restored after painting');
    return geometry;
  }

  for (let monster = 0; monster < 7; monster++) {
    const riding = sample({ monster });
    assert.ok(riding.includes('fill') && !riding.includes('drawImage'));
    const turning = sample({ monster, heading: 38.01 });
    assert.notDeepEqual(turning, riding);
    assert.equal(turning.length, riding.length);
    // Passing a former sprite threshold must not switch drawing or limb angles.
    riding.forEach((op, i) => {
      if (typeof op === 'number') assert.ok(Math.abs(op - Number(turning[i])) < 0.01);
      else assert.equal(op, turning[i]);
    });

    for (const phase of ['cleared', 'hurt'] as const) {
      assert.deepEqual(sample({ monster, phase, phaseMs: 0 }), riding);
      assert.notDeepEqual(sample({ monster, phase, phaseMs: 275 }), riding);
      assert.deepEqual(sample({ monster, phase, phaseMs: 650 }), riding);
    }
    assert.notDeepEqual(sample({ monster, phase: 'sinking', fall: 0.5 }), riding);
    assert.deepEqual(sample({ monster }), riding, 'a replay at the same simulation time is identical');
    assert.deepEqual(sample({ monster, reduced: true }), sample({ monster, reduced: true, time: 8 }));
  }
});
