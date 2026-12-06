// Opens the real app with a throwaway profile, uses every tab and saves screenshots to tests/shots.
// Needs the internet. Doesn't touch your clipboard or saved settings.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import electron from 'electron';

const PORT = 9333;
const shots = path.resolve('tests/shots');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'toolbelt-smoke-'));
fs.mkdirSync(shots, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function connect(match) {
  for (let i = 0; i < 60; i++) {
    const targets = await fetch(`http://127.0.0.1:${PORT}/json`).then((r) => r.json()).catch(() => []);
    const target = targets.find(match);
    if (target) return open(target.webSocketDebuggerUrl);
    await sleep(250);
  }
  throw new Error('The page never opened');
}

async function open(url) {
  const ws = new WebSocket(url);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let id = 0;
  const waiting = new Map();
  const problems = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id) { waiting.get(m.id)?.(m); waiting.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') problems.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') problems.push(`${m.params.entry.text} ${m.params.entry.url ?? ''}`);
  };
  const send = (method, params = {}) => new Promise((resolve) => {
    waiting.set(++id, resolve);
    ws.send(JSON.stringify({ id, method, params }));
  });
  const run = async (expression) => {
    const { result } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? 'Script failed');
    return result.result.value;
  };
  const until = async (expression, what) => {
    for (let i = 0; i < 100; i++) {
      if (await run(expression)) return;
      await sleep(250);
    }
    throw new Error(`Timed out waiting for ${what}`);
  };
  const shot = async (name) => {
    const { result } = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from(result.data, 'base64'));
  };
  await send('Runtime.enable');
  await send('Log.enable');
  return { run, until, shot, problems };
}

// Pass a path to test a packaged .exe instead of the source build.
const exe = process.argv[2];
const child = spawn(exe ?? electron, [...(exe ? [] : ['.']), '--show', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`], { stdio: 'inherit' });
let failed = false;
try {
  const page = await connect((t) => t.url.endsWith('#panel'));
  const click = (selector) => page.run(`document.querySelector(${JSON.stringify(selector)}).click()`);
  /** Prices an item the way Ctrl+D does in game. The price panel itself is tested by price-panel.mjs. */
  const check = async (lines, name, priced = true) => {
    const r = await page.run(`window.toolbelt.checkText(${JSON.stringify(lines.join('\n'))})`);
    const top = r.exact?.[0] ?? r.other?.[0];
    console.log(`${name}:`, r.item?.name ?? r.message ?? 'not an item', top ? `| ${top.name} ${top.chaos ?? ''}c` : '');
    if (priced !== !!r.item) throw new Error(`${name}: expected ${priced ? 'an item' : 'no item'}`);
  };

  await page.until('document.querySelectorAll("#market-out tbody tr").length > 10', 'market prices');
  await sleep(1500); // icons
  await page.shot('market');
  await click('#market-out td.star button');
  await page.until('!!document.querySelector("td.star [aria-pressed=true]")', 'a watched item');
  await click('#view-heat');
  await page.shot('heatmap');
  await click('#view-table');
  await click('#categories button');
  await page.until('document.querySelectorAll("#market-out tbody tr").length === 1', 'the watchlist');
  console.log('watchlist: ok');

  await check(['Item Class: Stackable Currency', 'Rarity: Currency', 'Divine Orb', '--------', 'Stack Size: 3/20'], 'check-currency');
  await check(['Item Class: Belts', 'Rarity: Unique', 'Headhunter', 'Leather Belt', '--------', 'Item Level: 84'], 'check-unique');
  await check(['Item Class: Rings', 'Rarity: Rare', 'Doom Coil', 'Two-Stone Ring', '--------', 'Item Level: 84'], 'check-rare');
  await check(['not an item'], 'check-invalid', false);

  await click('[data-tab=regex]');
  await page.until('document.querySelectorAll("#regex-targets button").length > 20', 'the search builders');
  await page.run('[...document.querySelectorAll("#regex-targets button")].find((b) => b.innerText === "Maps").click()');
  await page.until('document.querySelectorAll("#regex-options .pick").length > 100', 'map modifiers');
  await click('#regex-options button.avoid');
  await page.until('!!document.querySelector("#regex-results code")', 'the finished search');
  console.log('regex:', await page.run('document.querySelector("#regex-results code").textContent'));
  await page.shot('regex');
  await click('[data-tab=notes]');
  await page.until('document.querySelectorAll("#note-tree button").length > 3', 'note folders');
  await click('#note-new');
  await page.until('document.getElementById("note-name").value === "New note"', 'a new note');
  await page.run('document.getElementById("note-text").value = "Test"; document.getElementById("note-text").dispatchEvent(new Event("input"))');
  await page.until('document.getElementById("note-status").textContent === "Saved."', 'notes to save');
  console.log('notes: ok');
  await click('[data-tab=settings]');
  console.log('hotkeys:', await page.run('document.getElementById("settings-note").textContent') || 'all registered');
  await page.shot('settings');

  const trade = `https://www.pathofexile.com/trade/search/Covens?q=${encodeURIComponent(JSON.stringify({
    query: { status: { option: 'any' }, name: 'Headhunter', type: 'Leather Belt', stats: [{ type: 'and', filters: [] }], filters: {} },
    sort: { price: 'asc' },
  }))}`;
  await click('[data-tab=tools]');
  for (const [name, url] of [['web-wiki', 'https://www.poewiki.net/wiki/Headhunter'], ['web-ninja', 'https://poe.ninja/poe1/economy'], ['web-trade', trade]]) {
    await page.run(`window.toolbelt.lookUp(${JSON.stringify(url)})`);
    await page.until('document.getElementById("tools-note").textContent !== "Loading…"', name);
    const site = await connect((t) => t.type !== 'service_worker' && t.url.startsWith(new URL(url).origin));
    await sleep(5000);
    console.log(`${name}:`, await site.run('document.title + " | " + location.href.slice(0, 110)'));
    await site.shot(name);
  }
  await page.shot('web-frame');
  if (page.problems.length) throw new Error(`Page errors:\n${page.problems.join('\n')}`);
  console.log('Smoke test passed');
} catch (err) {
  failed = true;
  console.error(err);
} finally {
  child.kill();
  await sleep(1500);
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
process.exit(failed ? 1 : 0);
