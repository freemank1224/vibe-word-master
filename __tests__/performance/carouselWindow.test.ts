import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carouselWindow } from '../../utils/carouselWindow.ts';

test('a large carousel mounts only three images, including across the wrap', () => {
  for (const active of [0, 1, 2500, 4998, 4999]) {
    const { images, controls } = carouselWindow(5000, active);
    assert.deepEqual(images.map(item => item.index), [(active + 4999) % 5000, active, (active + 1) % 5000]);
    assert.equal(controls.length, 9);
    assert.ok(controls.includes(active) && controls.every(i => i >= 0 && i < 5000));
  }
});

test('small libraries do not duplicate pictures or controls', () => {
  assert.deepEqual(carouselWindow(0, 0), { images: [], controls: [] });
  for (let n = 1; n <= 9; n++) {
    for (let i = 0; i < n; i++) {
      const { images, controls } = carouselWindow(n, i);
      assert.equal(images.length, new Set(images.map(item => item.index)).size);
      assert.equal(images.find(item => !item.offset)?.index, i);
      assert.equal(controls.length, n);
    }
  }
});
