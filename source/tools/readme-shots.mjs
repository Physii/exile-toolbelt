// Takes the README's pictures from the real app, with live prices and listings: npm run readme-shots.
// It uses a new profile with every hotkey turned off and presses no keys, so it can run beside an installed Toolbelt.
// The windows show for a moment while the pictures are taken.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import electron from 'electron';

const PORT = 9341;
const out = path.resolve('docs');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'toolbelt-readme-'));
fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({
  hotkeys: { panel: '', check: '', wiki: '', bar: '' },
}));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(check, what, ms = 30000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) if (await check()) return;
  throw new Error(`Timed out waiting for ${what}`);
}

// A rare chest with common mods, so there are plenty of live listings.
const CHEST = `Item Class: Body Armours
Rarity: Rare
Doom Shelter
Vaal Regalia
--------
Quality: +20% (augmented)
Energy Shield: 218 (augmented)
--------
Requirements:
Level: 68
Int: 194
--------
Sockets: B-B-B
--------
Item Level: 85
--------
{ Prefix Modifier "Fecund" (Tier: 1) — Life }
+139(130-139) to maximum Life
{ Suffix Modifier "of the Salamander" (Tier: 4) — Elemental, Fire, Resistance }
+30(30-35)% to Fire Resistance
{ Suffix Modifier "of the Seal" (Tier: 5) — Elemental, Cold, Resistance }
+27(24-29)% to Cold Resistance
{ Prefix Modifier "Shining" (Tier: 1) — Defences, Energy Shield }
+15(14-16) to maximum Energy Shield
{ Suffix Modifier "of Equilibrium" (Tier: 1) }
17(16-17)% increased Stun and Block Recovery`;

const app = spawn(electron, ['.', `--inspect=${PORT}`, `--user-data-dir=${profile}`], { stdio: 'ignore' });
let failed = false;
try {
  let target;
  await until(async () => {
    const list = await fetch(`http://127.0.0.1:${PORT}/json/list`).then((r) => r.json()).catch(() => []);
    target = list[0];
    return target;
  }, 'the app');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let id = 0;
  const waiting = new Map();
  ws.onmessage = (e) => { const m = JSON.parse(e.data); waiting.get(m.id)?.(m); waiting.delete(m.id); };
  /** Runs code in the app's main process. */
  const main = async (code) => {
    const reply = await new Promise((r) => {
      waiting.set(++id, r);
      ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: `(async () => { ${code} })()`, awaitPromise: true, returnByValue: true } }));
    });
    if (reply.result?.exceptionDetails) throw new Error(reply.result.exceptionDetails.exception?.description ?? 'main process error');
    return reply.result?.result?.value;
  };

  await until(() => main(`return process.mainModule.require('electron').BrowserWindow.getAllWindows().length >= 3`), 'the windows');
  await main(`
    const { BrowserWindow } = process.mainModule.require('electron');
    const fs = process.mainModule.require('node:fs');
    const win = (hash) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith(hash));
    globalThis.shots = {
      win,
      js: (hash, code) => win(hash).webContents.executeJavaScript(code),
      save: async (hash, file, rect) => fs.writeFileSync(file, (await win(hash).webContents.capturePage(rect)).toPNG()),
    };
  `);
  const js = (hash, code) => main(`return shots.js(${JSON.stringify(hash)}, ${JSON.stringify(code)})`);
  const save = (hash, name, rect) => main(`await shots.save(${JSON.stringify(hash)}, ${JSON.stringify(path.join(out, `${name}.png`))}, ${JSON.stringify(rect)})`);
  const tab = (name) => js('#panel', `document.querySelector('[data-tab="${name}"]').click()`);

  await main(`const p = shots.win('#panel'); p.setBounds({ width: 1120, height: 740 }); p.center(); p.showInactive();`);

  // Market: live poe.ninja prices.
  await tab('market');
  await until(() => js('#panel', `document.querySelectorAll('#market-out tbody tr').length > 10`), 'prices');
  await sleep(800);
  await save('#panel', 'market');
  console.log('ok: market');

  // Price check: the window Ctrl+D opens, with the chest's filters and live listings. The app builds the same search.
  const result = await js('#panel', `window.toolbelt.checkText(${JSON.stringify(CHEST)})`);
  await main(`
    const { searchBuilder } = process.mainModule.require(${JSON.stringify(path.resolve('dist/readme-search.cjs'))});
    const data = JSON.parse(process.mainModule.require('node:fs').readFileSync(${JSON.stringify(path.resolve('static/trade-data.json'))}, 'utf8'));
    const search = searchBuilder(data)(${JSON.stringify(CHEST)});
    const p = shots.win('#check');
    p.webContents.send('check', { ...${JSON.stringify(result)}, id: 1, search });
    p.setBounds({ width: 560, height: 900 });
    p.center();
    p.showInactive();
  `);
  const searchButton = `[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Search')`;
  await until(() => js('#check', `!!${searchButton}`), 'the filters');
  // The first search shows a note about the trade site. The README says the same, so it's left out of the picture.
  await js('#check', `[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Got it')?.click()`);
  await js('#check', `${searchButton}.click()`);
  await until(() => js('#check', `/found, cheapest/.test(document.body.innerText)`), 'listings');
  await sleep(800);
  await save('#check', 'price-check');
  await main(`shots.win('#check').hide()`);
  console.log('ok: price check');

  // Search builder: an example map search.
  await tab('regex');
  await until(() => js('#panel', `[...document.querySelectorAll('#regex button, #regex [role="treeitem"], #regex li')].some((e) => e.textContent.trim() === 'No reflect or no-regen')`), 'the example searches');
  await js('#panel', `[...document.querySelectorAll('#regex button, #regex [role="treeitem"], #regex li')].filter((e) => e.textContent.trim() === 'No reflect or no-regen').at(-1).click()`);
  await sleep(800);
  await js('#panel', `const s = document.getElementById('regex-show'); s.value = 'picked'; s.dispatchEvent(new Event('change', { bubbles: true }));`);
  await sleep(800);
  await save('#panel', 'search-builder');
  console.log('ok: search builder');
  await main(`shots.win('#panel').hide()`);

  // Quick bar, with its Maps group open. Shown here without the game, so it mustn't hide itself.
  await main(`const b = shots.win('#bar'); b.hide = () => {}; b.setPosition(200, 200); b.showInactive();`);
  await until(() => js('#bar', `!!document.querySelector('.bar-row button.group')`), 'the quick bar');
  await js('#bar', `document.querySelector('.bar-row button.group').click()`);
  await sleep(600);
  const rect = await js('#bar', `(() => { const r = document.getElementById('bar').getBoundingClientRect(); return { x: 0, y: 0, width: Math.ceil(r.width), height: Math.ceil(r.height) }; })()`);
  await save('#bar', 'quick-bar', rect);
  console.log('ok: quick bar');
} catch (err) {
  failed = true;
  console.error(err);
} finally {
  app.kill();
  await sleep(1500);
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
process.exit(failed ? 1 : 0);
