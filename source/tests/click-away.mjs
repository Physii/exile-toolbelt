// Checks "Hide Toolbelt when you click outside it": opens the app with a throwaway profile and no hotkeys, then
// focuses a blank test window. It takes focus for about a second, so don't run it while playing.
// Run: npm run build && node tests/click-away.mjs
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import electron from 'electron';
import koffi from 'koffi';

const PORT = 9339;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const user32 = koffi.load('user32.dll');
const FindWindowW = user32.func('intptr_t __stdcall FindWindowW(str16 cls, str16 title)');
const GetForegroundWindow = user32.func('intptr_t __stdcall GetForegroundWindow()');
const SetForegroundWindow = user32.func('bool __stdcall SetForegroundWindow(intptr_t hwnd)');
const keybd_event = user32.func('void __stdcall keybd_event(uint8_t vk, uint8_t scan, uint32_t flags, uintptr_t extra)');

async function until(check, what, ms = 8000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(60)) if (await check()) return;
  throw new Error(`Timed out waiting for ${what}`);
}

async function connect() {
  for (let i = 0; i < 100; i++, await sleep(250)) {
    const list = await fetch(`http://127.0.0.1:${PORT}/json`).then((r) => r.json()).catch(() => []);
    const target = list.find((t) => t.url.endsWith('#panel'));
    if (!target) continue;
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    let id = 0;
    const waiting = new Map();
    ws.onmessage = (e) => { const m = JSON.parse(e.data); waiting.get(m.id)?.(m.result); waiting.delete(m.id); };
    const send = (method, params = {}) => new Promise((r) => { waiting.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
    return async (expression) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value;
  }
  throw new Error('The panel never opened');
}

/** Gives focus to the blank window, like clicking another app. */
async function focus(hwnd) {
  for (let i = 0; i < 10 && Number(GetForegroundWindow()) !== hwnd; i++) {
    keybd_event(0x12, 0, 2, 0); // a key event lets this process change the focused window
    SetForegroundWindow(hwnd);
    await sleep(150);
  }
  assert.equal(Number(GetForegroundWindow()), hwnd, 'Could not focus the test window');
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'toolbelt-away-'));
fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({ hotkeys: { panel: '', check: '', wiki: '' } }));
const title = `Toolbelt focus test ${process.pid}`;
const other = spawn('powershell', ['-NoProfile', '-STA', '-Command',
  `Add-Type -AssemblyName System.Windows.Forms; $f = New-Object Windows.Forms.Form; $f.Text = '${title}'; $f.Width = 300; $f.Height = 200; [Windows.Forms.Application]::Run($f)`],
{ stdio: 'ignore' });
const app = spawn(electron, ['.', '--show', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`], { stdio: 'ignore' });
let failed = false;
try {
  let hwnd = 0;
  await until(() => (hwnd = Number(FindWindowW(null, title))), 'the test window', 15000);
  const run = await connect();
  const shown = async () => (await run('document.visibilityState')) === 'visible';
  await until(shown, 'the panel to open');
  assert.equal((await run('window.toolbelt.getSettings()')).settings.hideOnClickAway, false);

  await focus(hwnd);
  await sleep(600);
  assert.ok(await shown(), 'The panel hid with the setting off');
  console.log('ok: off by default, and the panel stays open when another window is clicked');

  await run('window.toolbelt.saveSettings({ hideOnClickAway: true })');
  // Its own message boxes and the price panel don't count, so the panel must still be open after the setting changes.
  assert.ok(await shown());
  await focus(hwnd);
  await until(async () => !await shown(), 'the panel to hide');
  console.log('ok: with the setting on, clicking another window hides the panel');
  console.log('Click-away test passed');
} catch (err) {
  failed = true;
  console.error(err);
} finally {
  app.kill();
  other.kill();
  await sleep(1500);
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
process.exit(failed ? 1 : 0);
