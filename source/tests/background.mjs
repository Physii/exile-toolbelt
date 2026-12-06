// Starts the real app hidden, with its hotkeys off and a throwaway profile. Safe to run while playing: it shows no
// window, presses no keys and doesn't touch your clipboard or saved settings. Needs the internet. Prices come from
// poe.ninja, and the tools open local test pages. It never opens GGG's site,
// where a hidden browser only gets Cloudflare's security check.
// Pass a path to test a packaged .exe.
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import electron from 'electron';
import koffi from 'koffi';

const PORT = 9337;
const exe = process.argv[2];
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'toolbelt-background-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const targets = () => fetch(`http://127.0.0.1:${PORT}/json`).then((r) => r.json()).catch(() => []);

// Two test sites: localhost and 127.0.0.1 count as different sites.
let visits = [];
const pages = http.createServer((req, res) => {
  visits.push(`${req.headers.host.split(':')[0]}${req.url}`);
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end(`<!doctype html><title>${req.url}</title><div style="height:5000px"><a id="next" href="/next">next</a></div>`);
});
await new Promise((resolve) => pages.listen(0, resolve));
const site = (host, page) => `http://${host}:${pages.address().port}/${page}`;
const craft = site('localhost', 'craft');
const notes = site('127.0.0.1', 'notes');
fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({
  version: 4, serverUrl: 'http://127.0.0.1:1', hotkeys: // an old price server, which must be ignored
    { panel: '', check: '', wiki: '', bar: '' },
  opacity: 0.96, notes: 'notes from an older version', regexes: [{ name: 'Old search', text: '"six links"' }],
  links: [{ name: 'Craft', text: craft }, { name: 'Notes', text: notes }],
}));

const user32 = koffi.load('user32.dll');
const FindWindowExW = user32.func('intptr_t __stdcall FindWindowExW(intptr_t parent, intptr_t after, str16 cls, str16 title)');
const IsWindowVisible = user32.func('bool __stdcall IsWindowVisible(intptr_t hwnd)');
const GetWindowThreadProcessId = user32.func('uint32_t __stdcall GetWindowThreadProcessId(intptr_t hwnd, void *pid)');
/** This app's windows, according to Windows. (Electron pages can say they're visible before they're ever shown.) */
function appWindows(pid) {
  const found = [];
  const owner = Buffer.alloc(4);
  for (let hwnd = FindWindowExW(0, 0, 'Chrome_WidgetWin_1', null); hwnd; hwnd = FindWindowExW(0, hwnd, 'Chrome_WidgetWin_1', null)) {
    GetWindowThreadProcessId(hwnd, owner);
    if (owner.readUInt32LE(0) === pid) found.push(!!IsWindowVisible(hwnd));
  }
  return found;
}

async function connect(match, what) {
  for (let i = 0; i < 100; i++, await sleep(250)) {
    const target = (await targets()).find(match);
    if (!target) continue;
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    return (expression) => new Promise((resolve, reject) => {
      ws.onmessage = (e) => {
        const { result } = JSON.parse(e.data);
        if (result.exceptionDetails) reject(new Error(result.exceptionDetails.exception?.description));
        else resolve(result.result.value);
      };
      ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
    });
  }
  throw new Error(`Timed out waiting for ${what}`);
}

// A stand-in for GitHub Releases. Only the packaged app checks for updates. It downloads this small file, never installs it.
const fakeInstaller = crypto.randomBytes(256 * 1024);
let feed = { version: JSON.parse(fs.readFileSync('package.json', 'utf8')).version, sha512: crypto.createHash('sha512').update(fakeInstaller).digest('base64') };
const updates = http.createServer((req, res) => {
  if (req.url.startsWith('/latest.yml')) {
    res.end(`version: ${feed.version}\nfiles:\n  - url: Exile-Toolbelt-Setup.exe\n    sha512: ${feed.sha512}\n    size: ${fakeInstaller.length}\n`
      + `path: Exile-Toolbelt-Setup.exe\nsha512: ${feed.sha512}\nreleaseDate: '2026-12-01T00:00:00.000Z'\n`);
  } else if (req.url.startsWith('/Exile-Toolbelt-Setup.exe')) {
    res.end(fakeInstaller);
  } else {
    res.writeHead(404).end();
  }
});
await new Promise((resolve) => updates.listen(0, '127.0.0.1', resolve));
const updaterCache = path.join(process.env.LOCALAPPDATA, 'exile-toolbelt-updater');
const hadCache = fs.existsSync(updaterCache);

const args = [...(exe ? [] : ['.']), `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`];
const child = spawn(exe ?? electron, args, {
  stdio: 'ignore', env: { ...process.env, ...(exe && { TOOLBELT_UPDATE_URL: `http://127.0.0.1:${updates.address().port}/` }) },
});
let failed = false;
try {
  const panel = await connect((t) => t.url.endsWith('#panel'), 'the panel');
  const popup = await connect((t) => t.url.endsWith('#check'), 'the price panel');
  const checkHidden = () => {
    const windows = appWindows(child.pid);
    assert.ok(windows.length >= 2, `found ${windows.length} windows`);
    assert.ok(!windows.includes(true), 'A window is showing');
  };
  await sleep(2500);
  checkHidden();
  assert.deepEqual((await panel('window.toolbelt.getSettings()')).failedHotkeys, []);
  assert.equal('serverUrl' in (await panel('window.toolbelt.getSettings()')).settings, false);
  assert.equal((await panel('window.toolbelt.getSettings()')).settings.opacity, 1);
  console.log('ok: starts without showing a window, drops the old price server and updates the old opacity');

  const ring = ['Item Class: Rings', 'Rarity: Rare', 'Doom Coil', 'Two-Stone Ring', '--------', 'Item Level: 84', '--------',
    '+85 to maximum Life'].join('\n');
  const result = await panel(`window.toolbelt.checkText(${JSON.stringify(ring)})`);
  assert.ok(result.league, result.message);
  const { query } = JSON.parse(new URL(result.tradeUrl).searchParams.get('q'));
  assert.deepEqual(query.stats[0].filters, [{ id: 'explicit.stat_3299347043', value: { min: 85 } }]);
  console.log(`ok: trade data loads, and a rare becomes a ${result.league} search`);

  // Wickerman parts have no "Rarity:" line, and poe.ninja prices each stat separately.
  const crown = ['Item Class: Viscera', "Coven Queen's Crown", '--------', 'Head', '--------', 'Item Level: 85', '--------',
    '6% more Maximum Life', '11% more Maximum Lightning Damage', '--------', 'Take this to the Wickerman in a town or hideout to attach it.'].join('\n');
  const part = await panel(`window.toolbelt.checkText(${JSON.stringify(crown)})`);
  assert.deepEqual([part.exact.length, part.other.map((r) => r.detail).sort()], [0, ['#% more Maximum Life', '#% more Maximum Lightning Damage']]);
  assert.equal(JSON.parse(new URL(part.tradeUrl).searchParams.get('q')).query.filters.type_filters.filters.category.option, 'viscera.head');
  console.log(`ok: a Wickerman part shows a price for each stat (${part.other.map((r) => `${Math.round(r.chaos)} chaos`).join(', ')})`);

  // Updates, in the Settings box
  const updateBox = () => panel(`[document.getElementById('update-box').className, document.getElementById('update-title').textContent,
    document.getElementById('update-action').hidden ? '' : document.getElementById('update-action').textContent,
    document.querySelector('[data-tab=settings]').classList.contains('badge')]`);
  const waitFor = async (what, test) => {
    for (let i = 0; i < 80; i++, await sleep(250)) if (test(await updateBox())) return updateBox();
    throw new Error(`Timed out waiting for ${what}: ${JSON.stringify(await updateBox())}`);
  };
  const press = (id) => panel(`document.getElementById('${id}').click()`);
  if (!exe) {
    await press('update-check');
    await waitFor('updates to be off', (b) => b[1] === 'Updates are off');
    console.log('ok: updates are off when Toolbelt isn\'t installed');
  } else {
    await press('update-check');
    assert.deepEqual(await waitFor('Up to Date!', (b) => b[0].endsWith('current')), ['update-box current', 'Up to Date!', '', false]);
    console.log('ok: Settings says Up to Date! when there\'s no newer version');
    feed = { version: '99.0.0', sha512: crypto.createHash('sha512').update('something else').digest('base64') };
    await press('update-check');
    assert.deepEqual(await waitFor('the new version', (b) => b[0].endsWith('available')), ['update-box available', 'Version 99.0.0 is out', 'Update now', true]);
    await press('update-action');
    assert.deepEqual(await waitFor('the bad download to be refused', (b) => b[0].endsWith('error')),
      ['update-box error', 'Update problem', 'Try again', false]);
    assert.match(await panel(`document.getElementById('update-text').textContent`), /didn't match its fingerprint/);
    console.log('ok: a download that doesn\'t match its fingerprint is refused');
    feed.sha512 = crypto.createHash('sha512').update(fakeInstaller).digest('base64');
    await press('update-action'); // Try again checks GitHub again
    await waitFor('the new version again', (b) => b[0].endsWith('available'));
    await press('update-action');
    assert.deepEqual(await waitFor('the download', (b) => b[0].endsWith('ready')), ['update-box ready', 'Version 99.0.0 is ready', 'Restart now', true]);
    console.log('ok: a good update downloads and waits for Restart now (not pressed)');
  }

  await assert.rejects(popup('window.toolbelt.moreListings("old")'), /out of date/);
  console.log('ok: More only continues the latest search');

  for (const type of ['Currency', 'SkillGem']) {
    const list = await panel(`window.toolbelt.prices('${type}').then((p) => ({ ...p, rows: p.rows.length }))`);
    assert.ok(list.rows > 50 && list.divineInChaos > 0 && !list.stale, JSON.stringify(list));
    console.log(`ok: ${list.rows} ${type} prices, made ${Math.round((Date.now() - list.fetchedAt) / 60000)} minutes ago`);
  }

  const until = async (check, what) => {
    for (let i = 0; i < 80; i++, await sleep(250)) if (await check()) return;
    throw new Error(`Timed out waiting for ${what}`);
  };
  // The search builder
  const regexFile = (...parts) => path.join(profile, 'Regex', ...parts);
  const savedSearch = (...parts) => (fs.existsSync(regexFile(...parts)) ? JSON.parse(fs.readFileSync(regexFile(...parts), 'utf8')) : undefined);
  const regex = (code) => panel(`(() => { ${code} })()`);
  const inRegex = () => panel(`[...document.querySelectorAll('#regex-tree .name')].map((n) => n.innerText)`);
  const pickRegex = (name) => regex(`[...document.querySelectorAll('#regex-tree button')].find((b) => b.querySelector('.name').innerText === ${JSON.stringify(name)}).click()`);
  const shownSearch = () => panel(`[...document.querySelectorAll('#regex-results code')].map((c) => c.innerText).join('\\n')`);
  const start = (name) => regex(`[...document.querySelectorAll('#regex-targets button')].find((b) => b.innerText === ${JSON.stringify(name)}).click()`);
  const title = (id) => panel(`document.getElementById('${id}-name').value`);
  const choose = (button, label) => regex(`[...document.querySelectorAll('#regex-options .pick')].find((r) => r.querySelector('.label').innerText === ${JSON.stringify(label)}).querySelector('button.${button}').click()`);
  await panel(`document.querySelector('[data-tab=regex]').click()`);
  await until(async () => (await inRegex()).includes('Beasts'), 'the search folders');
  assert.deepEqual((await panel('window.toolbelt.getSettings()')).settings.regexes, []);
  assert.equal(savedSearch('Old search.json').extra, '"six links"');
  await until(() => panel(`document.querySelectorAll('#regex-saved li').length === 5 && [...document.querySelectorAll('#regex-saved li')].every((li) => [...li.querySelectorAll(':scope > button')].map((b) => b.innerText).join() === 'Paste in game,Copy')`), 'the saved searches to be ready to paste and copy');
  console.log('ok: there are folders and examples, and a search from an older version is kept');

  await start('Maps');
  await until(async () => await title('regex') === 'Maps search' && await panel(`document.querySelectorAll('#regex-options .pick').length > 100`), 'the map builder');
  await choose('avoid', 'Rare Monsters have Physical Thorns reflecting # Physical Damage');
  await choose('want', 'Area contains two Unique Bosses');
  await regex(`const s = [...document.querySelectorAll('#regex-filters label')].find((l) => l.innerText.startsWith('Lowest tier')).querySelector('select'); s.value = '16'; s.dispatchEvent(new Event('change'));`);
  await until(async () => /^"[^"!]+" "![^"]+" "map /.test(await shownSearch()), 'the finished map search');
  console.log('    ' + await shownSearch());
  await regex(`const n = document.getElementById('regex-name'); n.value = 'Juicy'; n.dispatchEvent(new Event('change'));`);
  await until(() => savedSearch('Maps', 'Juicy.json')?.filters.tier === '16', 'the renamed search');
  assert.deepEqual(savedSearch('Maps', 'Juicy.json').picks, {
    'Rare Monsters have Physical Thorns reflecting # Physical Damage': { avoid: true }, 'Area contains two Unique Bosses': {} });
  assert.equal(savedSearch('Maps', 'Maps search.json'), undefined);
  const mapSearch = await shownSearch();

  // Picking beasts while in the Maps folder still saves in Beasts. These use real poe.ninja prices.
  await regex(`document.getElementById('regex-new').click()`);
  await until(() => panel(`!document.getElementById('regex-empty').hidden`), 'the list of builders');
  await start('Beasts');
  await until(() => panel(`!document.getElementById('regex-price-row').hidden && document.querySelectorAll('#regex-options .pick .note').length > 40`), 'beast prices');
  await regex(`document.getElementById('regex-worth').value = '10'; document.getElementById('regex-worth-pick').click();`);
  await until(() => Object.keys(savedSearch('Beasts', 'Beasts search.json')?.picks ?? {}).length > 0, 'the valuable beasts');
  const valuable = await panel(`window.toolbelt.prices('Beast').then((p) => p.rows.filter((r) => r.chaos >= 10).length)`);
  assert.equal(Object.keys(savedSearch('Beasts', 'Beasts search.json').picks).length, valuable);
  await sleep(300);
  console.log(`    ${valuable} beasts worth 10 chaos or more: ${await shownSearch()}`);
  await regex(`const t = document.getElementById('regex-try'); t.value = 'Rarity: Rare\\nFarric Goatman'; t.dispatchEvent(new Event('input'));`);
  assert.match(await panel(`document.getElementById('regex-try-answer').textContent`), /This item should/);

  await pickRegex('Maps');
  await until(async () => (await inRegex()).includes('Juicy'), 'the Maps folder');
  await pickRegex('Juicy');
  await until(async () => await title('regex') === 'Juicy' && await shownSearch() === mapSearch, 'the same map search again');
  assert.equal(await panel(`document.querySelectorAll('#regex-options .pick.want, #regex-options .pick.avoid').length`), 2);
  // Opening one doesn't change its file, and an unreadable file is left alone.
  fs.writeFileSync(regexFile('Maps', 'Broken.json'), '{ oops');
  await pickRegex('Maps');
  await until(async () => (await inRegex()).includes('Broken'), 'the broken file');
  await pickRegex('Broken');
  await until(() => panel(`document.getElementById('regex-results').innerText.includes("can't read this saved search")`), 'the warning');
  await pickRegex('Juicy');
  await until(async () => await title('regex') === 'Juicy', 'the good search');
  assert.equal(fs.readFileSync(regexFile('Maps', 'Broken.json'), 'utf8'), '{ oops');
  console.log('ok: searches can be built, saved, renamed, priced, tried and opened again');

  // Deleting isn't tested here, because it would use the real Recycle Bin. The unit tests cover it.
  const noteFile = (...parts) => path.join(profile, 'Notes', ...parts);
  const onDisk = (...parts) => (fs.existsSync(noteFile(...parts)) ? fs.readFileSync(noteFile(...parts), 'utf8') : undefined);
  assert.equal(onDisk('My notes.md'), 'notes from an older version');
  assert.equal((await panel('window.toolbelt.getSettings()')).settings.notes, '');
  console.log('ok: notes from an older version become a file');
  const set = (id, value, event) => panel(`(() => { const e = document.getElementById('${id}'); e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event('${event}')); })()`);
  const pick = (name) => panel(`[...document.querySelectorAll('#note-tree button')].find((b) => b.querySelector('.name').innerText === ${JSON.stringify(name)}).click()`);
  const inTree = () => panel(`[...document.querySelectorAll('#note-tree .name')].map((n) => n.innerText)`);
  await panel(`document.querySelector('[data-tab=notes]').click()`);
  await until(async () => (await inTree()).includes('Crafting'), 'the folders');
  assert.deepEqual(await inTree(), ['All notes', 'Builds', 'Crafting', 'Currency and trade', 'Leveling', 'Maps and bosses', 'My notes']);
  await pick('Crafting');
  await until(async () => await title('note') === 'Crafting', 'the Crafting folder');
  await panel(`document.getElementById('note-new').click()`);
  await until(async () => await title('note') === 'New note', 'a new note');
  // Rename straight after typing, before the note has had time to save.
  await set('note-text', 'Essence spam, then bench', 'input');
  await set('note-name', 'Boots', 'change');
  await until(() => onDisk('Crafting', 'Boots.md') === 'Essence spam, then bench', 'the renamed note');
  await until(async () => (await inTree()).includes('Boots'), 'the new name');
  await sleep(800);
  assert.equal(onDisk('Crafting', 'New note.md'), undefined);
  await set('note-text', 'Essence spam, then bench. Done.', 'input');
  await pick('My notes'); // switching saves first
  await until(async () => await panel(`document.getElementById('note-text').value`) === 'notes from an older version', 'the other note');
  assert.equal(onDisk('Crafting', 'Boots.md'), 'Essence spam, then bench. Done.');
  await set('note-place', 'Builds', 'change');
  await until(() => onDisk('Builds', 'My notes.md') === 'notes from an older version', 'the moved note');
  assert.equal(onDisk('My notes.md'), undefined);
  console.log('ok: notes save, rename and move between folders, and nothing typed is lost');

  await panel(`(() => {
    const row = (name) => [...document.querySelectorAll('#note-tree button')].find((b) => b.querySelector('.name').innerText === name);
    const dataTransfer = new DataTransfer();
    const fire = (target, type) => target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }));
    const to = row('Leveling');
    fire(row('Boots'), 'dragstart');
    fire(to, 'dragover');
    fire(to, 'drop');
  })()`);
  await until(() => onDisk('Leveling', 'Boots.md') === 'Essence spam, then bench. Done.', 'the dragged note');
  assert.equal(onDisk('Crafting', 'Boots.md'), undefined);
  await set('note-search', 'bench', 'input');
  await until(async () => (await inTree()).join() === 'Boots', 'the search result');
  await set('note-search', '', 'input');
  console.log('ok: dragging a note moves it, and search finds its text');

  await pick('Boots');
  await until(async () => await title('note') === 'Boots', 'the dragged note to open');
  fs.writeFileSync(noteFile('Leveling', 'Boots.md'), 'changed in another app');
  await set('note-text', 'changed in Toolbelt', 'input');
  await until(() => onDisk('Leveling', 'Boots (Toolbelt copy).md') === 'changed in Toolbelt', 'the copy');
  assert.equal(onDisk('Leveling', 'Boots.md'), 'changed in another app');
  await until(async () => await title('note') === 'Boots (Toolbelt copy)', 'the copy to open');
  await panel(`document.getElementById('note-delete').click()`);
  assert.equal(await panel(`document.getElementById('note-delete').innerText`), 'Move to Recycle Bin?');
  assert.ok(onDisk('Leveling', 'Boots (Toolbelt copy).md'));
  console.log('ok: a note changed in another app keeps both versions, and deleting asks first');

  await panel(`window.__states = []; window.toolbelt.onTools((s) => window.__states.push(s)); document.querySelector('[data-tab=tools]').click()`);
  const state = () => panel('window.__states.at(-1)');
  const click = (name) => panel(`[...document.querySelectorAll('.tool-row button')].find((b) => b.innerText === ${JSON.stringify(name)}).click()`);
  await click('Craft');
  await sleep(300);
  checkHidden();
  const craftPage = await connect((t) => t.url === craft, 'the first tool');
  await until(async () => !(await state()).loading, 'the first tool to load');
  await craftPage(`window.work = 'half-finished craft'; scrollTo(0, 1200); document.getElementById('next').dataset.kept = 'yes'`);
  await click('Notes');
  const notesPage = await connect((t) => t.url === notes, 'the second tool');
  await until(async () => (await state()).active === `custom:${notes}` && !(await state()).loading, 'the second tool to load');
  await click('Craft');
  await until(async () => (await state()).active === `custom:${craft}`, 'the first tool again');
  const kept = () => craftPage(`[window.work, Math.round(scrollY), document.getElementById('next').dataset.kept]`);
  assert.deepEqual(await kept(), ['half-finished craft', 1200, 'yes']);
  assert.equal(visits.filter((v) => v === 'localhost/craft').length, 1);
  console.log('ok: switching tools and back keeps the page, its scroll position and unsaved work, without reloading');

  const other = site('127.0.0.1', 'other');
  await craftPage(`location.href = ${JSON.stringify(other)}`);
  await connect((t) => t.url === other, 'the linked page');
  await until(async () => (await state()).pages.some((p) => p.name === '/other'), 'the linked page in the list');
  assert.deepEqual(await kept(), ['half-finished craft', 1200, 'yes']);
  await panel(`document.querySelector('[aria-label="Close /other"]').click()`);
  await until(async () => (await state()).active === `custom:${craft}`, 'the first tool after closing the page');
  assert.equal((await state()).pages.length, 0);
  console.log('ok: a link to another site opens as its own page, and closing it goes back to the tool');

  const lookup = site('127.0.0.1', 'lookup');
  await panel(`window.toolbelt.lookUp(${JSON.stringify(`${lookup}1`)})`);
  await connect((t) => t.url === `${lookup}1`, 'the lookup');
  await panel(`window.toolbelt.lookUp(${JSON.stringify(`${lookup}2`)})`);
  await connect((t) => t.url === `${lookup}2`, 'the second lookup');
  assert.equal((await state()).pages.length, 1);
  assert.equal(await notesPage('document.title'), '/notes');
  assert.deepEqual(await kept(), ['half-finished craft', 1200, 'yes']);
  console.log('ok: lookups share one page and leave the tools alone');

  // These requests never leave this PC if the ad blocker works. The second address shows that others still load.
  const loads = (url) => notesPage(`fetch(${JSON.stringify(url)}, { mode: 'no-cors' }).then(() => true, () => false)`);
  assert.equal(await loads('https://securepubads.g.doubleclick.net/tag/js/gpt.js?test'), false);
  assert.equal(await loads(site('127.0.0.1', 'fine')), true);
  assert.equal((await state()).message, '');
  assert.ok(fs.existsSync(path.join(profile, 'ad-lists.bin')));
  console.log('ok: ads are blocked, and other requests still work');

  checkHidden();
  console.log('Background test passed');
} catch (err) {
  failed = true;
  console.error(err);
} finally {
  child.kill();
  pages.close();
  updates.close();
  updates.closeAllConnections();
  pages.closeAllConnections();
  if (child.exitCode === null && child.signalCode === null) await new Promise((r) => child.once('exit', r));
  // Windows can hold on to the app's files for a few seconds after it closes.
  for (let i = 0; i < 20 && fs.existsSync(profile); i++) {
    await sleep(500);
    try {
      fs.rmSync(profile, { recursive: true, force: true });
    } catch { /* try again */ }
  }
  if (fs.existsSync(profile)) console.warn(`Couldn't delete ${profile}`);
  // The stand-in update was only downloaded, but don't leave it where a real update goes.
  if (exe && !hadCache) fs.rmSync(updaterCache, { recursive: true, force: true });
  else if (exe) fs.rmSync(path.join(updaterCache, 'pending'), { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
