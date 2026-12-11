import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import type { PlanetTerritoryEvent } from '../../features/monster-planet/planetCloudTypes.ts';
import { formatPlanetArea } from '../../features/monster-planet/planetOwners.ts';

test('the planet inbox prioritizes personal alerts, while public rows show only public details', async () => {
  const server = await createServer({
    configFile: false, appType: 'custom', logLevel: 'silent', esbuild: { jsx: 'automatic' },
    server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true, include: [] },
  });
  try {
    const { PlanetActivityEntries, PlanetActivityInbox } = await server.ssrLoadModule('/features/monster-planet/PlanetActivityInbox.tsx');
    const event: PlanetTerritoryEvent = {
      id: 41, dot: 'P22-090', ownerId: 'winner', ownerName: '北风', occurredAt: '2026-12-11T20:45:00Z',
      cause: 'duel', previousOwnerId: 'viewer', beforeCount: 2, afterCount: 1,
    };
    const activity = { broadcasts: [event], losses: [event], broadcastUnread: 41, lossUnread: 1 };
    const world = { viewerId: 'viewer', activity };
    for (const isZh of [true, false]) {
      const renderRows = (channel: string) => renderToStaticMarkup(createElement(PlanetActivityEntries, { isZh, channel, entries: [event] }));
      for (const html of [renderRows('broadcasts'), renderRows('losses')]) {
        assert.ok(html.includes('北风') && html.includes('P22-090') && html.includes(event.occurredAt));
        assert.match(html, /04:45/);
      }
      assert.doesNotMatch(renderRows('broadcasts'), /我的陆地占比|Your land share/);
      assert.ok(renderRows('losses').includes(formatPlanetArea(2)) && renderRows('losses').includes(formatPlanetArea(1)));
      const renderBadge = (userId: string) => renderToStaticMarkup(createElement(PlanetActivityInbox, {
        isZh, active: true, placement: 'card', onRanking() {}, shared: { userId, world },
      }));
      assert.match(renderBadge('viewer'), /data-signal="warning"/);
      assert.equal(renderBadge('another-player'), '');
      world.activity = { ...activity, lossUnread: 0 };
      assert.match(renderBadge('viewer'), /data-signal="unread"/);
      world.activity = activity;
    }
  } finally { await server.close(); }
});
