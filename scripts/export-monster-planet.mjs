// Rebuild the file:// preview from the same React scene that the dashboard opens.
import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (relative, format = 'utf8') => readFile(path.join(root, relative), format);
const weekdayPortraits = await Promise.all(Array.from({ length: 7 }, async (_, day) => {
  const image = await read(`public/monsterImages/companion/M${day}-welcome.webp`, 'base64');
  return `data:image/webp;base64,${image}`;
}));
const preview = await build({
  root,
  configFile: false,
  publicDir: false,
  logLevel: 'warn',
  define: {
    'process.env.NODE_ENV': JSON.stringify('production'),
    __PLANET_WEEKDAY_PORTRAITS__: JSON.stringify(weekdayPortraits),
  },
  esbuild: { jsx: 'automatic' },
  build: {
    write: false,
    minify: 'esbuild',
    cssMinify: true,
    lib: { entry: 'features/monster-planet/standalone.tsx', formats: ['iife'], name: 'MonsterPlanetPreview' },
  },
});
const output = Array.isArray(preview) ? preview[0].output : preview.output;
const script = output.find(file => file.type === 'chunk' && file.isEntry).code;
const detailStyles = output.find(file => file.type === 'asset' && file.fileName.endsWith('.css')).source;

const fontDir = 'public/fonts/brand';
let brandStyles = await read(fontDir + '/brand.css');
for (const [original, name] of [...brandStyles.matchAll(/url\(["']?(?:\.\/)?([^"')]+\.woff2)["']?\)/g)]) {
  const font = await read(fontDir + '/' + name, 'base64');
  brandStyles = brandStyles.replace(original, `url(data:font/woff2;base64,${font})`);
}

const iconManifest = JSON.parse(await read('public/fonts/material-symbols-manifest.json'));
const iconFont = await read('public/fonts/' + iconManifest.file, 'base64');
const fontLicenses = (await readdir(path.join(root, fontDir))).filter(name => /license|ofl/i.test(name));
const notices = await Promise.all([
  ...fontLicenses.map(file => read(fontDir + '/' + file)),
  read('public/fonts/MaterialSymbols-LICENSE.txt'),
  ...['react', 'react-dom', 'scheduler'].map(name => read('node_modules/' + name + '/LICENSE')),
]);

const html = `<!doctype html>
<!-- Offline export of the dashboard's Monster Planet scene. Run node scripts/export-monster-planet.mjs to refresh. -->
<html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#0F0F20"><link rel="icon" href="data:,">
<title>Monster Planet · 点亮地球</title>
<style>
${brandStyles}
@font-face{font-family:'Material Symbols Outlined';font-style:normal;font-weight:400 600;src:url(data:font/woff2;base64,${iconFont}) format('woff2')}
.material-symbols-outlined{display:inline-block;flex-shrink:0;width:1em;height:1em;overflow:hidden;font:400 24px/1 'Material Symbols Outlined';letter-spacing:normal;text-transform:none;white-space:nowrap;direction:ltr;font-feature-settings:'liga';-webkit-font-smoothing:antialiased}
html,body,#planet-preview{margin:0;width:100%;height:100%;background:#0f0f20;color:#e4e4f0}
${detailStyles}
</style></head><body>
<div id="planet-preview"></div>
<script>${script.replaceAll('</script', '<\\/script')}</script>
<script type="text/plain" id="open-source-notices">${notices.join('\n\n').replaceAll('</script', '<\\/script')}</script>
</body></html>
`;
await writeFile(path.join(root, 'docs/monster-planet-demo.html'), html);
