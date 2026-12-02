// Tests the in-game price panel's page in a hidden window, with a stand-in for the rest of the app. Safe to run
// while playing: it never shows a window, presses a key, takes focus or opens the trade site.
// Run with Electron: npm run panel
import { app, BrowserWindow } from 'electron';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'toolbelt-panel-')));
app.disableHardwareAcceleration();
const { searchBuilder } = await import(`file://${path.resolve('dist/test-search.mjs').replaceAll('\\', '/')}`);
const build = searchBuilder(JSON.parse(fs.readFileSync('static/trade-data.json', 'utf8')));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const REGALIA = `Item Class: Body Armours
Rarity: Rare
Doom Shelter
Vaal Regalia
--------
Quality: +20% (augmented)
Energy Shield: 218 (augmented)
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
{ Prefix Modifier "Seething" (Tier: 1) — Defences, Energy Shield }
+15(14-16) to maximum Energy Shield
17(16-17)% increased Stun and Block Recovery
{ Suffix Modifier "of Shaping" (Tier: 2) — Attribute }
11(9-12)% increased Intelligence
--------
Shaper Item`;

async function main() {
  const preload = path.join(app.getPath('userData'), 'preload.cjs');
  fs.writeFileSync(preload, `
    const { contextBridge } = require('electron');
    const calls = []; const on = {};
    let settings = { readListingsNote: false };
    const log = (name) => async (value) => { calls.push([name, value]); };
    let answer;
    contextBridge.exposeInMainWorld('toolbelt', {
      popupSize: log('size'), openTool: log('tool'), lookUp: log('lookup'), hide: log('hide'),
      getSettings: async () => ({ settings, failedHotkeys: [] }),
      saveSettings: async (p) => { calls.push(['save', p]); settings = { ...settings, ...p }; return { settings, failedHotkeys: [] }; },
      searchListings: (r) => { calls.push(['search', r]); return new Promise((done, fail) => { answer = { done, fail }; }); },
      moreListings: async (id) => { calls.push(['more', id]); return { id, total: 2387, more: false, listings: [
        { price: '9 chaos', detail: '84', corrupted: false, listed: new Date().toISOString(), seller: 'Offline', count: 1 }] }; },
      onCheck: (f) => { on.check = f; },
    });
    contextBridge.exposeInMainWorld('fake', {
      check: (r) => on.check(r), answer: (page) => answer.done(page), refuse: (text) => answer.fail(new Error(text)), calls: (name) => calls.filter((c) => c[0] === name).map((c) => c[1]),
    });`);
  const win = new BrowserWindow({
    show: false, width: 560, height: 1440, frame: false, useContentSize: true,
    webPreferences: { preload, offscreen: true, contextIsolation: true, sandbox: true },
  });
  win.setContentSize(560, 1440);
  const problems = [];
  win.webContents.on('console-message', (e) => { if (e.level === 'error') problems.push(e.message); });
  await win.loadFile(path.resolve('dist/index.html'), { hash: 'check' });
  await sleep(300);

  const run = (code) => win.webContents.executeJavaScript(code);
  const send = (r) => run(`fake.check(${JSON.stringify(r)})`);
  const calls = (name) => run(`fake.calls(${JSON.stringify(name)})`);
  const lastQuery = async () => (await calls('search')).at(-1).query;
  const shot = async (name) => {
    await sleep(400);
    fs.mkdirSync('tests/shots', { recursive: true });
    fs.writeFileSync(`tests/shots/${name}.png`, (await win.webContents.capturePage()).toPNG());
  };

  const item = { itemClass: 'Body Armours', rarity: 'Rare', name: 'Doom Shelter', baseType: 'Vaal Regalia', itemLevel: 85,
    links: 3, quality: 20, stack: 1, corrupted: false, identified: true };
  const search = build(REGALIA);
  const links = { wikiUrl: 'https://www.poewiki.net/', tradeUrl: 'https://www.pathofexile.com/trade' };
  await send({ id: 1, item, search, loading: true, exact: [], other: [] });
  await sleep(100);
  assert.equal((await calls('search')).length, 0);
  const first = (await calls('size')).at(-1);
  assert.ok(first > 250 && first < 800, `the panel asked to be ${first}px tall`);
  assert.equal(await run(`document.querySelector('.listings').hidden`), true);
  console.log(`ok: it opens ${Math.round(first)}px tall with only the price and filters`);

  win.setContentSize(560, Math.ceil(first));
  await sleep(300);
  const fits = `(() => { const f = document.querySelector('.filters'); const last = [...popup.children].filter((c) => !c.hidden).at(-1);
    return f.scrollHeight <= f.clientHeight + 1 && last.getBoundingClientRect().bottom <= innerHeight - 8; })()`;
  assert.equal(await run(fits), true);
  await shot('panel-filters');
  console.log('ok: everything fits in that window without scrolling');

  await run(`document.querySelector('.about-listings button').click()`);
  await sleep(50);
  assert.deepEqual(await calls('save'), [{ readListingsNote: true }]);
  assert.ok((await calls('size')).at(-1) < first);
  console.log('ok: the note about live listings can be turned off');

  await run(`(() => { const i = [...document.querySelectorAll('.filter')].find((r) => r.innerText.includes('Energy Shield: 218')).querySelector('.limit'); i.value = '210'; i.dispatchEvent(new Event('input')); })()`);
  const ticked = () => run(`[...document.querySelectorAll('.filter')].map((r) => [r.querySelector('label').innerText.split('\\n')[0], r.querySelector('input').checked, r.querySelector('.limit')?.value])`);
  assert.deepEqual(await ticked(), [['+139 to maximum Life', true, '139'], ['+30% to Fire Resistance', true, '30'],
    ['+27% to Cold Resistance', true, '27'], ['+15 to maximum Energy Shield', true, '15'],
    ['17% increased Stun and Block Recovery', true, '17'], ['11% increased Intelligence', true, '11'], ['Energy Shield: 218', true, '210']]);
  const press = (label) => run(`[...document.querySelectorAll('.ticks button')].find((b) => b.innerText === '${label}').click()`);
  await press('Untick all');
  assert.ok((await ticked()).every((row) => !row[1]));
  await press('Tick all');
  assert.ok((await ticked()).every((row) => row[1]));
  console.log('ok: every number is the one on the item, and Tick all and Untick all work');

  await send({ id: 1, item, search, league: 'Covens', exact: [], other: [], ...links });
  await sleep(100);
  assert.equal((await calls('search')).length, 0);
  await run(`(() => { const s = document.querySelector('select[aria-label="Which listings to show"]'); s.value = 'available'; s.dispatchEvent(new Event('change')); })()`);
  assert.equal((await calls('search')).length, 0);
  await run(`document.querySelector('.search-bar .primary').click()`);
  win.setContentSize(560, 1440);
  await sleep(300);
  assert.equal((await calls('search')).length, 1);
  assert.equal((await calls('size')).at(-1), null);
  assert.equal((await lastQuery()).status.option, 'available');
  assert.equal((await lastQuery()).filters.armour_filters.filters.es.min, 210);
  console.log('ok: nothing is searched until Search is pressed, and it uses the edited filters');

  assert.equal(await run(`document.querySelector('.search-bar .primary').disabled`), true);
  const listing = (price, more = {}) => ({ price, detail: '85', corrupted: false, listed: new Date(Date.now() - 5 * 3600_000).toISOString(), seller: 'Instant', count: 1, ...more });
  const page = { id: 'abc', total: 2387, more: true, listings: [listing('2 chaos', { count: 3 }), listing('1.5 div', { corrupted: true, seller: 'Online' }),
    ...Array.from({ length: 38 }, (_, i) => listing(`${i + 3} div`, { seller: i % 2 ? 'AFK' : 'Offline' }))] };
  await run(`fake.answer(${JSON.stringify(page)})`);
  await sleep(100);
  const shown = () => run(`document.querySelector('.listings').innerText`);
  for (const words of ['2,387 found', '2 chaos ×3', '1.5 div', 'Corrupted', '5h ago', 'Instant', 'Item level']) assert.ok((await shown()).includes(words), words);
  assert.equal(await run(`document.querySelector('.search-bar .primary').disabled`), false);
  await shot('panel-rare');
  await run(`document.querySelector('.more-listings').click()`);
  await sleep(100);
  assert.deepEqual(await calls('more'), ['abc']);
  assert.equal(await run(`document.querySelectorAll('.listing-table tbody tr').length`), 41);
  assert.equal(await run(`document.querySelector('.more-listings').hidden`), true);
  console.log('ok: listings show in a table, and More adds to it');
  const [slot, height, sideways] = await run(`[document.querySelector('.listings').getBoundingClientRect().height, innerHeight,
    document.documentElement.scrollWidth > innerWidth || document.querySelector('.filters').scrollWidth > document.querySelector('.filters').clientWidth]`);
  assert.ok(slot > height * 0.35, `listings are only ${slot}px of ${height}px tall`);
  assert.equal(sideways, false);
  assert.equal(await run(`document.querySelector('.listing-table').scrollHeight > document.querySelector('.listing-table').clientHeight`), true);
  console.log(`ok: listings get ${Math.round(slot)} of ${height}px, and nothing scrolls sideways`);

  await run(`[...document.querySelectorAll('.filter')].find((r) => r.innerText.includes('Stun')).querySelector('input').click()`);
  await run(`document.querySelector('.search-bar .primary').click()`);
  assert.ok(!(await lastQuery()).stats[0].filters.some((f) => f.id.endsWith('stat_2511217560')));
  await run(`(() => { const s = document.querySelector('select[aria-label="Which listings to show"]'); s.value = 'any'; s.dispatchEvent(new Event('change')); })()`);
  assert.equal(await run(`document.querySelector('.listings').hidden`), true);
  await run(`fake.answer(${JSON.stringify(page)})`); // for the search before this change
  await sleep(50);
  assert.equal(await run(`document.querySelectorAll('.listing-table tbody tr').length`), 0);
  await run(`document.querySelector('.search-bar .primary').click()`);
  assert.equal((await lastQuery()).status.option, 'any');
  console.log('ok: unticking a mod and choosing which listings to show change the search');

  const before = await run(`document.querySelectorAll('.filter').length`);
  await run(`document.querySelector('.more').click()`);
  assert.ok(await run(`document.querySelectorAll('.filter').length`) > before);
  await run(`document.querySelectorAll('.presets button')[1].click()`);
  await sleep(100);
  assert.equal(await run(`document.querySelector('.listings').hidden`), true);
  await run(`document.querySelector('.search-bar .primary').click()`);
  const base = await lastQuery();
  assert.equal(base.type, 'Vaal Regalia');
  assert.equal(base.filters.misc_filters.filters.ilvl.min, 85);
  console.log('ok: hidden mods can be shown, and Base item hides the old listings until you search');
  await run(`fake.refuse("Error invoking remote method 'search-listings': Error: Try again in 40 seconds.")`);
  await sleep(100);
  assert.equal((await shown()).trim(), 'Try again in 40 seconds.');
  assert.equal(await run(`document.querySelector('.search-bar .primary').disabled`), false);
  await shot('panel-base');

  const orbText = 'Item Class: Stackable Currency\nRarity: Currency\nDivine Orb\n--------\nStack Size: 3/20';
  await send({ id: 2, search: build(orbText), item: { ...item, name: 'Divine Orb', baseType: 'Divine Orb', rarity: 'Currency', stack: 3, quality: 0, itemLevel: undefined },
    league: 'Covens', exact: [{ name: 'Divine Orb', chaos: 200 }], other: [], ...links });
  await sleep(200);
  assert.ok((await calls('size')).at(-1) < 300);
  await run(`document.querySelector('.search-bar .primary').click()`);
  assert.deepEqual((await calls('search')).at(-1), { kind: 'bulk', league: 'Covens', want: 'divine', have: 'chaos', status: 'any' });
  await run(`fake.answer(${JSON.stringify({ id: 'x', total: 60, more: false, listings: [
    listing('118 chaos each', { detail: '12', seller: 'Online' }), listing('119.5 chaos each', { note: '239 chaos for 2', detail: '40', seller: 'AFK' })] })})`);
  await sleep(100);
  for (const words of ['118 chaos each', '239 chaos for 2', 'Stock']) assert.ok((await shown()).includes(words), words);
  await shot('panel-currency');
  console.log('ok: currency opens a short card, and Search shows bulk offers');

  const count = (await calls('search')).length;
  await send({ id: 3, item, search, exact: [], other: [], message: 'Can\'t reach the price server.' });
  await run(`document.querySelector('.search-bar .primary').click()`);
  await sleep(100);
  assert.equal((await calls('search')).length, count);
  assert.match(await run(`document.querySelector('.listings').innerText`), /Enter your league/);
  console.log('ok: it says what to do when the league isn\'t known');

  await send({ id: 4, item, search, loading: true, exact: [], other: [] });
  assert.equal(await run(`document.querySelector('.about-listings').hidden`), true);
  await run(`document.querySelector('.search-bar .primary').click()`);
  await sleep(100);
  assert.equal((await calls('search')).length, count);
  await send({ id: 4, item, search, league: 'Covens', exact: [], other: [], ...links });
  await send({ id: 4, item, search, league: 'Covens', exact: [], other: [], ...links });
  await sleep(100);
  assert.equal((await calls('search')).length, count + 1);
  console.log('ok: searching before the league is known waits for it, then searches once');

  // An unidentified Vaal Aspect could be any of four uniques. Picking one searches for it by name.
  const aspectText = ['Item Class: Pieces', 'Rarity: Unique', 'Vaal Aspect', '--------', 'Item Level: 85', '--------', 'Unidentified',
    '--------', 'This item will transform when correctly arranged with other items.'].join('\r\n');
  const aspect = { itemClass: 'Pieces', rarity: 'Unique', name: 'Vaal Aspect', baseType: 'Vaal Aspect', itemLevel: 85, links: 0, quality: 0,
    stack: 1, corrupted: false, identified: false };
  const four = [['Cooperation', 1549], ['Ambition', 516], ['Curiosity', 66.8], ['Beauty', 50]]
    .map(([name, chaos]) => ({ name, chaos, divine: chaos / 174, detail: 'Vaal Aspect' }));
  const aspectSearch = build(aspectText);
  await send({ id: 5, item: aspect, search: aspectSearch, league: 'Covens', exact: [], other: four, divineInChaos: 174, ...links,
    message: 'It\'s unidentified, so it could be any of these 4.' });
  const picks = () => run(`[...document.querySelectorAll('.card .pick')].map((b) => b.firstChild.textContent + ':' + b.getAttribute('aria-pressed'))`);
  assert.deepEqual(await picks(), ['Cooperation:false', 'Ambition:false', 'Curiosity:false', 'Beauty:false']);
  const searches = (await calls('search')).length;
  await run(`document.querySelector('.card .pick').click()`);
  await sleep(100);
  assert.equal((await calls('search')).length, searches + 1);
  const named = await lastQuery();
  assert.equal(named.name, 'Cooperation');
  assert.equal(named.type, 'Vaal Aspect');
  assert.equal(named.filters.misc_filters?.filters.identified, undefined);
  assert.equal(await run(`document.querySelector('.chips .target').textContent`), 'Cooperation');
  assert.deepEqual(await picks(), ['Cooperation:true', 'Ambition:false', 'Curiosity:false', 'Beauty:false']);
  await run(`fake.answer({ id: 'a', total: 55, more: false, listings: [{ price: '8 divine', detail: '85', corrupted: false, listed: new Date().toISOString(), seller: 'Instant', count: 1 }] })`);
  // The price card can arrive again, and the choice stays.
  await send({ id: 5, item: aspect, search: aspectSearch, league: 'Covens', exact: [], other: four, divineInChaos: 174, ...links });
  assert.deepEqual(await picks(), ['Cooperation:true', 'Ambition:false', 'Curiosity:false', 'Beauty:false']);
  await shot('panel-aspect');
  await run(`document.querySelector('.card .pick[aria-pressed=true]').click()`);
  await sleep(100);
  const back = await lastQuery();
  assert.deepEqual([back.name, back.filters.misc_filters.filters.identified], [undefined, { option: 'false' }]);
  assert.equal((await picks())[0], 'Cooperation:false');
  console.log('ok: an unidentified Vaal Aspect lists the four uniques, and picking one searches for it by name');

  // An Onyx Amulet has 19 uniques in Covens. Every one is listed with its art, down to the 1c Carnage Heart.
  const onyxText = ['Item Class: Amulets', 'Rarity: Unique', 'Onyx Amulet', '--------', 'Item Level: 84', '--------',
    '+16 to all Attributes (implicit)', '--------', 'Unidentified'].join('\r\n');
  const onyx = { ...aspect, itemClass: 'Amulets', name: 'Onyx Amulet', baseType: 'Onyx Amulet', itemLevel: 84 };
  const art = 'https://web.poecdn.com/gen/image/WzI1LDE0LHsiZiI6IjJESXRlbXMvQW11bGV0cy9BbXVsZXQzNyIsInciOjEsImgiOjEsInNjYWxlIjoxfV0/451ac32a56/Amulet37.png';
  const nineteen = Array.from({ length: 18 }, (_, i) => ({ name: `Amulet ${i + 1}`, chaos: 100 - i, icon: art, detail: 'Onyx Amulet' }))
    .concat({ name: 'Carnage Heart', chaos: 1, icon: art, detail: 'Onyx Amulet' });
  await send({ id: 6, item: onyx, search: build(onyxText), league: 'Covens', exact: [], other: nineteen, divineInChaos: 174, ...links,
    message: 'It\'s unidentified, so it could be any of these 19.' });
  const onyxPicks = await picks();
  assert.equal(onyxPicks.length, 19);
  assert.equal(onyxPicks.at(-1), 'Carnage Heart:false');
  const loaded = () => run(`[...document.querySelectorAll('.card ul.uniques img')].every((i) => i.complete && i.naturalWidth > 0)`);
  for (let i = 0; i < 50 && !await loaded(); i++) await sleep(100);
  assert.ok(await loaded(), 'The unique art did not load');
  assert.equal(await run(`document.querySelectorAll('.card ul.uniques img').length`), 19);
  // The list scrolls rather than pushing the search off the panel.
  assert.ok(await run(`(() => { const u = document.querySelector('.card ul.uniques'); return u.scrollHeight > u.clientHeight; })()`));
  await shot('panel-onyx');
  console.log('ok: an unidentified Onyx Amulet lists all 19 uniques with their art, Carnage Heart included');

  assert.deepEqual(problems, []);
  console.log('Price panel test passed');
}

setTimeout(() => {
  console.error('The test took longer than 45 seconds');
  app.exit(1);
}, 45_000);

// Electron isn't ready until this file has finished loading, so don't await this.
app.whenReady().then(main).then(() => app.exit(0), (err) => {
  console.error(err);
  app.exit(1);
});
