import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import type { CloudPlanetDuel, CloudPlanetSnapshot } from '../../features/monster-planet/planetCloudTypes.ts';

test('live duel controls depend on the signed-in participant, server task date and current status in both languages', async () => {
  const server = await createServer({ configFile: false, logLevel: 'silent', appType: 'custom',
    esbuild: { jsx: 'automatic' }, server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] } });
  try {
    const { CloudDuelPanel } = await server.ssrLoadModule('/features/monster-planet/CloudDuelPanel.tsx');
    const invite: CloudPlanetDuel = { id: 'duel', attacker: 'A', defender: 'B', stake: 'Dot A', target: 'Dot B',
      day: '2026-12-03', taskDay: '2026-12-04', status: 'invited', attackerScore: 31, defenderScore: 42, winner: null };
    const initial: CloudPlanetSnapshot = { viewerId: 'B', day: invite.day, revision: 1, duel: invite, owners: [], opened: 0,
      totalLearning: 0, players: [{ id: 'A', name: 'River', learningScore: 24 }, { id: 'B', name: 'Lake', learningScore: 30 }] };
    for (const isZh of [true, false]) {
      const html = (update: Partial<CloudPlanetSnapshot>, duel: CloudPlanetDuel | null, busy = false) =>
        renderToStaticMarkup(createElement(CloudDuelPanel, { world: { ...initial, ...update, duel }, busy, isZh,
          onCommand() {}, onStudy() {} }));
      const accept = isZh ? '接受挑战' : 'Accept challenge', study = isZh ? '去做单词测试' : 'Take a word test';
      assert.equal(html({}, null), '');
      assert.equal(html({ viewerId: 'C' }, invite), '');
      const received = html({}, invite, true);
      assert.ok(received.includes(accept));
      assert.match(received, /disabled=""/);
      assert.ok(received.indexOf('Dot B') < received.indexOf('Dot A'));
      assert.doesNotMatch(html({ viewerId: 'A' }, invite), /<button/);
      const booked = { ...invite, status: 'accepted' } as const;
      assert.ok(!html({}, booked).includes(study));
      assert.ok(html({}, booked).includes('2026-12-04'));
      const active = html({ day: booked.taskDay }, booked);
      assert.ok(active.includes(study));
      assert.ok(active.includes('<dd>42</dd>') && active.indexOf('<dd>42</dd>') < active.indexOf('<dd>31</dd>'));
      assert.ok(!html({ day: '2026-12-05' }, booked).includes(study));
      const won = { ...booked, status: 'settled', winner: 'B' } as const;
      assert.ok(html({}, won).includes('Dot A'));
      assert.ok(html({ viewerId: 'A' }, won).includes('Lake'));
      assert.ok(html({}, { ...won, winner: null }).includes(isZh ? '平局' : 'Draw'));
      for (const status of ['declined','expired','void'] as const) {
        assert.doesNotMatch(html({}, { ...invite, status }), /<button/);
      }
    }
  } finally {
    await server.close();
  }
});
