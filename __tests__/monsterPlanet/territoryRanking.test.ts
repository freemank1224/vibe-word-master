import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { planetDots } from '../../features/monster-planet/planetDots.ts';
import { formatPlanetArea, type PlanetOwnerMap } from '../../features/monster-planet/planetOwners.ts';

test('the collapsed standing and full territory table include players outside the top three', async () => {
  const server = await createServer({
    configFile: false,
    logLevel: 'silent',
    appType: 'custom',
    esbuild: { jsx: 'automatic' },
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  try {
    const { PlanetTerritoryRanking } = await server.ssrLoadModule('/features/monster-planet/PlanetTerritoryRanking.tsx');
    const render = (owners: PlanetOwnerMap, isZh: boolean) =>
      renderToStaticMarkup(createElement(PlanetTerritoryRanking, { owners, isZh }));
    const dots = [...planetDots.keys()];
    const owners = new Map<string, string>();
    for (const [index, player] of ['fourth', 'third', 'rival', 'fifth', 'mine', 'sixth'].entries()) {
      for (const id of dots.splice(0, [6, 5, 4, 2, 2, 1][index])) owners.set(id, player);
    }
    owners.set('ocean', 'ghost');
    for (const isZh of [true, false]) {
      const html = render(owners, isZh);
      const summary = html.split('</summary>')[0];
      assert.doesNotMatch(summary, /<details[^>]*\bopen\b/);
      assert.match(summary, /#5/);
      assert.ok(summary.includes(isZh ? '雾岬' : 'Mist Cape'));
      assert.ok(summary.includes(isZh ? '>我<' : '>You<'));
      assert.ok(summary.includes(`2 <small>${isZh ? '点' : 'dots'}</small>`));
      assert.ok(summary.includes(formatPlanetArea(2)));
      assert.deepEqual(Array.from(html.matchAll(/data-owner="([^"]+)"/g), ([, id]) => id),
        ['fourth', 'third', 'rival', 'fifth', 'mine', 'sixth']);
      assert.match(html, /data-owner="mine" data-current="true"><td>5<\/td>/);
      assert.ok(html.includes(isZh ? '陆地占比' : 'Land share'));
    }
    const empty = render(new Map(), true);
    assert.match(empty, /未上榜/);
    assert.match(empty, /0\.00%/);
    assert.match(empty, /还没有玩家占领陆地点/);
    const otherOnly = render(new Map([[dots[0], 'other']]), false);
    assert.match(otherOnly, /Unranked/);
    assert.doesNotMatch(otherOnly, /data-owner="mine"/);
  } finally {
    await server.close();
  }
});
