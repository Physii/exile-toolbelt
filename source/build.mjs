import { build } from 'esbuild';
import fs from 'node:fs';

fs.rmSync('dist', { recursive: true, force: true });
const common = { bundle: true, sourcemap: true, logLevel: 'warning' };
const node = { ...common, platform: 'node', format: 'cjs', external: ['electron', 'koffi', '@ghostery/adblocker-electron'] };
await build({ ...node, entryPoints: ['src/main/main.ts'], outfile: 'dist/main.cjs' });
await build({ ...node, entryPoints: ['src/main/preload.ts'], outfile: 'dist/preload.cjs' });
await build({ ...common, entryPoints: ['src/renderer/app.ts'], outfile: 'dist/app.js', platform: 'browser', format: 'iife' });
for (const f of ['index.html', 'app.css']) fs.copyFileSync(`src/renderer/${f}`, `dist/${f}`);
for (const f of ['icon.png', 'trade-data.json', 'trade-data-LICENSE.txt', 'regex-data.json', 'regex-data-LICENSE.txt']) fs.copyFileSync(`static/${f}`, `dist/${f}`);

// Both fonts use the SIL Open Font License, which has to be included with them.
fs.mkdirSync('dist/fonts');
for (const [font, weights] of [['alegreya-sans', [400, 500, 700]], ['alegreya', [500]]]) {
  const from = `node_modules/@fontsource/${font}`;
  for (const weight of weights) fs.copyFileSync(`${from}/files/${font}-latin-${weight}-normal.woff2`, `dist/fonts/${font}-${weight}.woff2`);
  fs.copyFileSync(`${from}/LICENSE`, `dist/fonts/${font}-LICENSE.txt`);
}

fs.copyFileSync('../LICENSE', 'dist/LICENSE.txt');
