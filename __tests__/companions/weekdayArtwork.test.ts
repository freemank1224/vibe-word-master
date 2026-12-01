import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('every weekday has a lightweight WebP for each companion interaction', () => {
  const art = new URL('../../public/monsterImages/', import.meta.url);
  for (const pose of ['think', 'welcome', 'read', 'calendar', 'celebrate', 'reward', 'wait']) {
    for (let day = 0; day < 7; day++) {
      const file = `${pose === 'think' ? 'meaning' : 'companion'}/M${day}-${pose}.webp`;
      const bytes = readFileSync(new URL(file, art));
      assert.equal(bytes.toString('ascii', 0, 4), 'RIFF', file);
      assert.equal(bytes.toString('ascii', 8, 12), 'WEBP', file);
      assert.equal(bytes.readUInt32LE(4) + 8, bytes.length, file);
      assert.ok(bytes.length <= 25_000, `${file} exceeds the 25 KB artwork budget`);
    }
  }
});
