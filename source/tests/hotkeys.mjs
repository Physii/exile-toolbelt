// Presses the real item hotkeys over a stand-in PoE window (fake-game.ps1). Takes over the keyboard and mouse for
// about 30 seconds. Close PoE, Toolbelt and Awakened PoE Trade first. Pass a path to test a packaged .exe.
import { execFileSync, spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import electron from 'electron';
import koffi from 'koffi';

const PORT = 9335;
const exe = process.argv[2];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolbelt-keys-'));
const profile = path.join(dir, 'profile');
const shots = path.resolve('tests/shots');
const file = (name) => path.join(dir, name);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(profile);
fs.mkdirSync(shots, { recursive: true });

const running = execFileSync('tasklist', { encoding: 'utf8' });
if (/PathOfExile|Exile Toolbelt|Awakened PoE/i.test(running)) {
  console.error('Close PoE, Toolbelt and Awakened PoE Trade before running this test.');
  process.exit(1);
}

const user32 = koffi.load('user32.dll');
const GetForegroundWindow = user32.func('intptr_t __stdcall GetForegroundWindow()');
const SetForegroundWindow = user32.func('bool __stdcall SetForegroundWindow(intptr_t hwnd)');
const SetWindowTextW = user32.func('bool __stdcall SetWindowTextW(intptr_t hwnd, str16 text)');
const keybd_event = user32.func('void __stdcall keybd_event(uint8_t vk, uint8_t scan, uint32_t flags, uintptr_t extra)');
const mouse_event = user32.func('void __stdcall mouse_event(uint32_t flags, uint32_t x, uint32_t y, uint32_t data, uintptr_t extra)');
const SetCursorPos = user32.func('bool __stdcall SetCursorPos(int x, int y)');
const RegisterHotKey = user32.func('bool __stdcall RegisterHotKey(intptr_t hwnd, int id, uint32_t mods, uint32_t vk)');
const UnregisterHotKey = user32.func('bool __stdcall UnregisterHotKey(intptr_t hwnd, int id)');

const [F6, CTRL, ALT, D, R] = [0x75, 0x11, 0x12, 0x44, 0x52];
let game = 0;
const focused = () => Number(GetForegroundWindow()) === game;
const down = (vk) => {
  assert.ok(focused(), 'The stand-in game lost focus, so no key was pressed');
  keybd_event(vk, 0, 0, 0);
};
const up = (vk) => keybd_event(vk, 0, 2, 0);
async function press(...keys) {
  for (const k of keys) down(k);
  await sleep(40);
  for (const k of keys.reverse()) up(k);
}
/** Whether another program (here, Toolbelt) has taken Ctrl+D or F6 as a global hotkey. Presses nothing. */
function isTaken(vk) {
  if (!RegisterHotKey(0, 1, vk === D ? 2 : 0, vk)) return true; // 2 = with Ctrl
  UnregisterHotKey(0, 1);
  return false;
}
async function until(check, what, ms = 8000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(60)) if (await check()) return;
  throw new Error(`Timed out waiting for ${what}`);
}
async function focusGame() {
  for (let i = 0; i < 10 && !focused(); i++) {
    up(ALT); // a key event lets this process change the focused window
    SetForegroundWindow(game);
    await sleep(150);
  }
  assert.ok(focused(), 'Could not focus the stand-in game');
}

async function connect(hash) {
  let target;
  await until(async () => {
    const list = await fetch(`http://127.0.0.1:${PORT}/json`).then((r) => r.json()).catch(() => []);
    target = list.find((t) => t.url.endsWith(hash));
    return target;
  }, hash, 20000);
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let id = 0;
  const waiting = new Map();
  ws.onmessage = (e) => { const m = JSON.parse(e.data); waiting.get(m.id)?.(m.result); waiting.delete(m.id); };
  const send = (method, params = {}) => new Promise((r) => { waiting.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  return {
    run: async (expression) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value,
    shot: async (name) => {
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from(data, 'base64'));
    },
  };
}

const orb = (name, stack) => ['Item Class: Stackable Currency', 'Rarity: Currency', name, '--------', `Stack Size: ${stack}/20`].join('\r\n');
const hover = (text) => fs.writeFileSync(file('item.txt'), text);
const copies = () => (fs.existsSync(file('copies.log')) ? fs.readFileSync(file('copies.log'), 'utf8').trim().split('\n').length : 0);

// Settings from version 1, to check that they're kept and only the old default hotkeys change.
fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({
  notes: 'keep me', hotkeys: { panel: 'Alt+Q', check: 'Alt+D', wiki: 'Alt+W' },
}));
fs.writeFileSync(file('old-clipboard.txt'), orb('Sacred Orb', '3')); // the older copy from the bug report
hover(orb('Jeweller\'s Orb', '1,651'));

const app = spawn(exe ?? electron, [...(exe ? [] : ['.']), `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`], { stdio: 'ignore' });
let fake;
let failed = false;
try {
  const panel = await connect('#panel');
  const popup = await connect('#check');
  await until(() => panel.run('window.toolbelt.prices("Currency").then((p) => p.rows.length > 10, () => false)'), 'prices', 20000);
  const { settings, failedHotkeys } = await panel.run('window.toolbelt.getSettings()');
  assert.deepEqual(failedHotkeys, []);
  assert.deepEqual(settings.hotkeys, { panel: 'Alt+Q', check: 'Ctrl+D', wiki: 'F6', bar: 'Alt+R' });
  assert.equal(fs.readFileSync(path.join(profile, 'Notes', 'My notes.md'), 'utf8'), 'keep me');
  console.log('ok: old settings are kept and the hotkeys move to Ctrl+D and F6');
  assert.ok(!isTaken(D) && !isTaken(F6));
  console.log('ok: Ctrl+D and F6 are free when PoE isn\'t focused');
  await panel.run('window.toolbelt.hide()');

  fake = spawn('powershell', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', path.resolve('tests/fake-game.ps1'), '-Dir', dir], { stdio: 'inherit' });
  await until(() => fs.existsSync(file('ready.txt')) && fs.readFileSync(file('ready.txt'), 'utf8'), 'the stand-in game', 20000);
  game = Number(fs.readFileSync(file('ready.txt'), 'utf8'));
  await focusGame();
  await until(() => isTaken(D) && isTaken(F6), 'the item hotkeys');
  SetWindowTextW(game, 'Path of Exile 2');
  await until(() => !isTaken(D), 'PoE 2 to be ignored');
  SetWindowTextW(game, 'Path of Exile');
  await until(() => isTaken(D), 'the item hotkeys again');
  console.log('ok: they work in PoE 1, but not PoE 2');

  const text = () => popup.run('document.getElementById("popup").innerText');
  const visible = async () => (await popup.run('document.visibilityState')) === 'visible';
  const shows = (...words) => until(async () => {
    const t = await text();
    return await visible() && words.every((w) => t.includes(w));
  }, `the popup to show ${words.join(', ')}`);
  const closed = () => until(async () => !await visible(), 'the popup to close');
  const check = () => press(CTRL, D);
  // Clicks inside the stand-in game, away from the price panel.
  const clickAway = async () => {
    assert.ok(focused(), 'The stand-in game lost focus, so nothing was clicked');
    SetCursorPos(400, 300);
    mouse_event(2, 0, 0, 0, 0);
    mouse_event(4, 0, 0, 0, 0);
    await closed();
  };
  SetCursorPos(400, 300);

  const started = Date.now();
  await check();
  await shows('Jeweller\'s Orb', '1,651 in this stack', 'chaos');
  const took = Date.now() - started;
  assert.ok(!(await text()).includes('Sacred Orb'));
  assert.ok(focused(), 'The popup took focus from the game');
  assert.equal(copies(), 1);
  await sleep(300);
  const [inner, content] = await popup.run('[innerHeight, document.getElementById("popup").scrollHeight]');
  assert.ok(Math.abs(inner - content) <= 4, `popup is ${inner}px tall for ${content}px of content`);
  await popup.shot('popup');
  console.log(`ok: one press shows Jeweller's Orb, not the older Sacred Orb (${took} ms, popup ${inner}px tall, game keeps focus)`);
  console.log(`    ${(await text()).replace(/\n+/g, ' | ')}`);

  await check();
  await closed();
  console.log('ok: pressing again on the same item closes it');

  hover(orb('Sacred Orb', '3'));
  await check();
  await shows('Sacred Orb', '3 in this stack');
  hover(orb('Divine Orb', '2'));
  await check();
  await shows('Divine Orb', '2 in this stack');
  console.log('ok: pressing on another item updates the price');
  await clickAway();
  console.log('ok: clicking elsewhere closes it');

  hover('');
  await check();
  await shows('No item found');
  assert.ok(!(await text()).includes('Divine Orb'));
  await popup.shot('popup-no-item');
  await clickAway();
  console.log('ok: hovering nothing never shows an older item');

  hover(orb('Chaos Orb', '10'));
  let before = copies();
  down(CTRL);
  for (let i = 0; i < 25; i++) { down(D); await sleep(40); } // what Windows does while a key is held
  up(D);
  up(CTRL);
  await shows('Chaos Orb');
  await sleep(300);
  assert.equal(copies() - before, 1);
  await clickAway();
  console.log('ok: holding the key copies only once');

  await panel.run('window.toolbelt.saveSettings({ hotkeys: { panel: "Alt+Q", check: "Alt+D", wiki: "F6" } })');
  await focusGame();
  before = copies();
  await press(ALT, D);
  await shows('Chaos Orb');
  assert.equal(copies() - before, 1);
  await clickAway();
  console.log('ok: a hotkey with Alt works too');

  hover(['Item Class: Rings', 'Rarity: Rare', 'Doom Coil', 'Two-Stone Ring', '--------', 'Item Level: 84', '--------',
    '{ Prefix Modifier "Fecund" (Tier: 1) — Life }', '+85(80-89) to maximum Life'].join('\r\n'));
  await press(ALT, D);
  await shows('Doom Coil', '+85 to maximum Life', 'Similar items');
  await sleep(1000);
  assert.ok(!(await fetch(`http://127.0.0.1:${PORT}/json`).then((r) => r.json()))
    .some((t) => t.url.startsWith('https://www.pathofexile.com/')), 'It searched before Search was pressed');
  assert.ok(focused(), 'The price panel took focus from the game');
  await popup.shot('popup-rare');
  await clickAway();
  console.log('ok: a rare shows its filters without searching, and the game keeps focus');
  assert.ok(fs.readFileSync(file('copies.log'), 'utf8').trim().split('\n').every((l) => l === 'copy with Alt'));
  console.log('ok: every copy asks for tiers and roll ranges');

  hover(orb('Chaos Orb', '10'));
  await focusGame();
  await press(F6);
  await until(async () => (await fetch(`http://127.0.0.1:${PORT}/json`).then((r) => r.json()))
    .some((t) => t.url.endsWith('/wiki/Chaos_Orb')), 'the wiki page', 20000);
  console.log('ok: F6 opens the item\'s wiki page');

  // Going back to the game leaves the panel open, unless "Hide Toolbelt when you click outside it" is on.
  const Q = 0x51;
  const panelShown = async () => (await panel.run('document.visibilityState')) === 'visible';
  const openPanel = async () => {
    await panel.run('window.toolbelt.hide()');
    await until(async () => !await panelShown(), 'the panel to hide');
    await focusGame();
    await press(ALT, Q);
    await until(async () => await panelShown() && !focused(), 'the panel to open');
  };
  await openPanel();
  await focusGame();
  await sleep(600);
  assert.ok(await panelShown(), 'The panel hid with the setting off');
  await panel.run('window.toolbelt.saveSettings({ hideOnClickAway: true })');
  await openPanel();
  await focusGame();
  await until(async () => !await panelShown(), 'the panel to hide on clicking away');
  await press(ALT, Q);
  await until(panelShown, 'Alt+Q to bring it back');
  console.log('ok: with the setting on, going back to the game hides the panel, and Alt+Q brings it back');

  // Paste in game: types a search into the game's search box, then puts the old clipboard back.
  await panel.run('window.toolbelt.copy("my old clipboard")');
  await panel.run(`document.querySelector('[data-tab=regex]').click()`);
  await panel.run(`[...document.querySelectorAll('#regex-targets button')].find((b) => b.textContent === 'Write your own').click()`);
  await until(() => panel.run(`!document.getElementById('regex-builder').hidden`), 'a new search');
  await panel.run(`(() => { const t = document.getElementById('regex-extra'); t.value = '"tier 16"'; t.dispatchEvent(new Event('input')); })()`);
  await until(() => panel.run(`!!document.querySelector('#regex-results button.primary')`), 'the Paste in game button');
  assert.equal(await panel.run(`document.querySelector('#regex-results button.primary').textContent`), 'Paste in game');
  await panel.run(`document.querySelector('#regex-results button.primary').click()`);
  const searchLog = () => (fs.existsSync(file('search.log')) ? fs.readFileSync(file('search.log'), 'utf8').trim().split(/\r?\n/) : []);
  await until(() => searchLog().length >= 3, 'the search to be typed');
  assert.deepEqual(searchLog(), ['find', 'paste "tier 16"', 'enter']);
  assert.ok(focused(), 'The game should have focus after pasting');
  assert.ok(!await panelShown(), 'The panel should hide to paste');
  await sleep(800);
  const restored = execFileSync('powershell', ['-NoProfile', '-Command', 'Get-Clipboard'], { encoding: 'utf8' }).trim();
  assert.equal(restored, 'my old clipboard');
  console.log('ok: Paste in game hides the panel and types Ctrl+F, the search, Enter into the game, then puts the clipboard back');

  // The quick bar: Alt+R in game shows it, and a click on a search types it in. It starts with the example searches.

  const bar = await connect('#bar');
  const barShown = async () => (await bar.run('document.visibilityState')) === 'visible';
  assert.ok(!await barShown(), 'The quick bar starts hidden');
  fs.rmSync(file('search.log'), { force: true });
  await focusGame();
  await press(ALT, R);
  await until(barShown, 'Alt+R to show the quick bar');
  assert.ok(focused(), 'The game keeps focus when the bar shows');
  await bar.shot('bar-over-game');
  const groups = await bar.run(`[...document.querySelectorAll('.bar-row button.group')].map((b) => b.textContent)`);
  assert.deepEqual(groups, ['Maps', 'Vendors', 'Gear']);
  await bar.run(`document.querySelector('.bar-row button.group').click()`);
  await until(() => bar.run(`!!document.querySelector('.bar-menu button')`), 'the Maps searches');
  const barText = await bar.run(`document.querySelector('.bar-menu button').title`);
  await bar.run(`document.querySelector('.bar-menu button').click()`);
  await until(() => searchLog().length >= 3, 'the bar\'s search to be typed');
  assert.deepEqual(searchLog(), ['find', `paste ${barText}`, 'enter']);
  assert.ok(focused(), 'The game should have focus after the bar pastes');
  assert.ok(await barShown(), 'The bar stays up after pasting');
  assert.ok(!await bar.run(`!!document.querySelector('.bar-menu')`), 'The list closes after pasting');
  await press(ALT, R);
  await until(async () => !await barShown(), 'Alt+R to hide the quick bar');
  assert.equal((await panel.run('window.toolbelt.getSettings()')).settings.barShown, false);
  console.log('ok: Alt+R shows the quick bar over the game without taking focus, a click types its search in, and Alt+R hides it');

  // Without the game, it says so and the panel comes back.
  await press(ALT, Q);
  await until(panelShown, 'the panel');
  fs.writeFileSync(file('quit.txt'), '');
  await new Promise((r) => { fake.on('exit', r); setTimeout(r, 8000); });
  await panel.run(`document.querySelector('#regex-results button.primary').click()`);
  await until(async () => /Couldn't reach Path of Exile/.test(await panel.run(`document.getElementById('regex-status').textContent`)), 'the warning');
  assert.ok(await panelShown());
  console.log('ok: with no game open, it says so and the panel stays');
  console.log('Hotkey test passed');
} catch (err) {
  failed = true;
  console.error(err);
} finally {
  for (const vk of [F6, CTRL, ALT, D, R]) up(vk);
  fs.writeFileSync(file('quit.txt'), '');
  if (fake && fake.exitCode === null) await new Promise((r) => { fake.on('exit', r); setTimeout(r, 8000); });
  app.kill();
  await sleep(1500);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
process.exit(failed ? 1 : 0);
