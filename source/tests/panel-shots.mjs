// Saves pictures of the Tools, Regex, Notes and Settings tabs to tests/shots, using hidden windows and a stand-in for the rest of
// the app. Safe to run while playing. Run with Electron: npm run shots
import { app, BrowserWindow } from 'electron';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'toolbelt-shots-')));
app.disableHardwareAcceleration();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const regexData = fs.readFileSync('dist/regex-data.json', 'utf8');
  const preload = path.join(app.getPath('userData'), 'preload.cjs');
  fs.writeFileSync(preload, `
    const { contextBridge } = require('electron');
    const settings = { league: '', opacity: 1, hotkeys: { panel: 'Alt+Q', check: 'Ctrl+D', wiki: 'F6', bar: 'Alt+R' }, notes: '', regexes: [],
      quickBar: [{ name: "Check'ms", searches: [{ name: 'Mapping', text: '"rarity: rare" !corrupted' }, { name: 'Card big $$$', text: 'doctor|apothecary|fiend' }] },
        { name: 'Rolling', searches: [{ name: 'Map win 1', text: '"m q.*1[0-9]%"' }, { name: 'Far too long', text: 'x'.repeat(260) }] }, { name: 'Cards', searches: [] }],
      links: [{ name: 'My crafting guide', text: 'https://example.com/' }], watchlist: [{ type: 'Currency', name: 'Mirror Shard' }] };
    const nothing = async () => {};
    const data = ${regexData};
    const search = (target, picks = {}, filters = {}) => JSON.stringify({ target, need: 'any', picks, filters, extra: '' });
    const regexes = {
      'Maps/Safe for RF.json': search('maps', { 'Rare Monsters have Elemental Thorns reflecting # Elemental Damage': { avoid: true },
        'Players cannot Regenerate Life, Mana or Energy Shield': { avoid: true }, 'Players have #% less Recovery Rate of Life and Energy Shield': { avoid: true, min: 60 },
        'Area contains two Unique Bosses': {} }, { tier: '16', drops: '80', identified: 'yes' }),
      'Beasts/Worth selling.json': search('beasts', { 'Vivid Vulture': {} }),
      'Vendors/Three or more links.json': search('vendor', {}, { links: '3' }),
      'Jewels/Chaos large cluster.json': search('cluster-jewels', { '# Added Passive Skill is Unholy Grace': {}, '# Added Passive Skill is Wicked Pall': {} },
        { kind: 'affliction_chaos_damage', size: 'large', open: 'prefix' }),
    };
    let online = false;
    const group = (name, ...labels) => labels.map((label) => ({ type: label, label, group: name, source: 'exchange' }));
    const catalog = { leagues: ['Covens'], categories: [...group('General', 'Currency', 'Fragments', 'Divination Cards', 'Ducats'),
      ...group('Atlas', 'Threads', 'Maps', 'Blighted Maps', 'Invitations', 'Astrolabes'), ...group('Crafting', 'Essences', 'Fossils', 'Oils', 'Omens', 'Tattoos'),
      ...group('Equipment', 'Unique Weapons', 'Unique Armours', 'Skill Gems')] };
    const market = { divineInChaos: 122, fetchedAt: Date.now() - 600000, rows: [['Mirror of Kalandra', 120886, 75], ["Hinekora's Lock", 18844, 117],
      ['Mirror Shard', 6349, 83], ['Soul Core of Intellect', 1862, -18], ['Fracturing Orb', 956, 16], ['Refracting Fog', 951, 1.2], ['Volatile Vaal Orb', 813, -104 / 2],
      ['Tailoring Orb', 647, 185], ['Tempering Orb', 568, -6.4], ['Divine Orb', 122, -43], ['Orb of Annulment', 61, -24], ['Exalted Orb', 14, 6.2], ['Orb of Dominance', 9.4, 0],
      ['Vaal Orb', 1.2, -13], ['Orb of Regret', 0.8, 22], ['Chromatic Orb', 0.09, -10]].map(([name, chaos, change], i) => ({ name, chaos, change,
        divine: chaos / 122, volume: Math.round(9e6 / (i + 1)), spark: [0, .1, .05, .3, .25, .6, 1].map((n) => n * change + i) })) };
    const on = {};
    contextBridge.exposeInMainWorld('toolbelt', {
      getSettings: async () => ({ settings, failedHotkeys: [] }),
      catalog: async () => { if (online) return catalog; throw new Error('Can\\'t reach poe.ninja. Check your internet connection, then try again.'); },
      saveSettings: async (patch) => { Object.assign(settings, patch); return { settings, failedHotkeys: [] }; },
      onSettings: () => {}, pasteSearch: nothing, barSize: nothing,
      toolsBounds: nothing, openTool: nothing, closeTool: nothing, lookUp: nothing, toolAction: nothing, hide: nothing,
      getUpdate: async () => ({ status: 'current', version: '0.9.6', checkedAt: Date.now() }), onUpdate: () => {},
      regexData: async () => data,
      prices: async (type) => type === 'Currency' ? market : ({ divineInChaos: 120, fetchedAt: 0, rows: [['Black Mórrigan', 480], ['Vivid Vulture', 60], ['Craicic Croaker', 3]].map(([name, chaos]) => ({ name, chaos })) }),
      createFile: async (kind, parent, folder, name, text) => { const p = parent + '/' + name + '.json'; regexes[p] = text; return p; },
      saveFile: async (kind, p, text) => { regexes[p] = text; return p; },
      listFiles: async (kind) => kind === 'regexes' ? [...new Set(Object.keys(regexes).map((p) => p.split('/')[0]))].map((path) => ({ path, folder: true }))
        .concat(Object.keys(regexes).map((path) => ({ path, folder: false }))) : [['Builds', 1], ['Builds/RF Chieftain', 1], ['Builds/RF Chieftain/Gear to buy.md', 0],
        ['Builds/RF Chieftain/A note with a really long name that has to be cut short.md', 0], ['Crafting', 1], ['Crafting/Boots.md', 0],
        ['Leveling', 1], ['Maps and bosses', 1], ['To do.md', 0]].map(([path, folder]) => ({ path, folder: !!folder })),
      readFile: async (kind, p) => kind === 'regexes' ? regexes[p] : 'Fractured move speed boots\\n\\n1. Buy a base with item level 86\\n2. Use Deafening Essence of Greed until it has resistances\\n3. Finish on the bench',
      searchFiles: async () => [{ path: 'Crafting/Boots.md', line: '2. Use Deafening Essence of Greed until it has resistances' }],
      onTools: (f) => { on.tools = f; }, onShowTab: nothing,
    });
    contextBridge.exposeInMainWorld('fake', { online: () => { online = true; }, tools: (s) => on.tools(s) });`);
  const win = new BrowserWindow({
    show: false, width: 1120, height: 740, frame: false, useContentSize: true,
    webPreferences: { preload, offscreen: true, contextIsolation: true, sandbox: true },
  });
  const problems = [];
  win.webContents.on('console-message', (e) => { if (e.level === 'error') { problems.push(e.message); console.error(e.message); } });
  await win.loadFile(path.resolve('dist/index.html'), { hash: 'panel' });
  await sleep(500);
  const run = (code) => win.webContents.executeJavaScript(code);
  const shot = async (name) => {
    await sleep(400);
    fs.mkdirSync('tests/shots', { recursive: true });
    fs.writeFileSync(`tests/shots/${name}.png`, (await win.webContents.capturePage()).toPNG());
  };
  await shot('market-offline');
  await run(`fake.online(); document.querySelector('#market-out button').click()`);
  await sleep(300);
  await shot('market-new');
  await run(`document.getElementById('view-heat').click()`);
  await shot('heatmap-new');
  await run(`document.querySelector('[data-tab=tools]').click()`);
  await shot('tools-start');
  await run(`fake.tools({ active: 'craft', open: ['craft', 'wiki', 'lookup:sites', 'page:1'], url: 'https://www.craftofexile.com/',
    title: 'Craft of Exile', loading: false, canGoBack: true, canGoForward: false, hasHome: true,
    pages: [{ id: 'lookup:sites', name: 'Headhunter - PoE Wiki' }, { id: 'page:1', name: 'A page with a really long name that has to be cut short' }] })`);
  await run(`document.getElementById('tool-add').click()`);
  await shot('tools-open');
  assert.equal(await run(`document.documentElement.scrollWidth <= innerWidth`), true);
  const pick = async (name, tree = 'note-tree') => {
    await run(`[...document.querySelectorAll('#${tree} button')].find((b) => b.querySelector('.name').innerText === '${name}').click()`);
    await sleep(150);
  };
  await run(`document.querySelector('[data-tab=regex]').click()`);
  await sleep(600);
  await shot('regex-start');
  await pick('Maps', 'regex-tree');
  await pick('Safe for RF', 'regex-tree');
  await sleep(500);
  await shot('regex-maps');
  await pick('Beasts', 'regex-tree');
  await pick('Worth selling', 'regex-tree');
  await sleep(500);
  await run(`document.getElementById('regex-worth-pick').click()`);
  await shot('regex-beasts');
  await pick('Jewels', 'regex-tree');
  await pick('Chaos large cluster', 'regex-tree');
  await sleep(500);
  await shot('regex-cluster');
  assert.equal(await run(`document.querySelector('.kind-field select').value`), 'affliction_chaos_damage');
  assert.equal(await run(`document.querySelectorAll('#regex-options .pick').length < 40`), true);
  assert.equal(await run(`document.documentElement.scrollWidth <= innerWidth && document.getElementById('regex-builder').scrollWidth <= document.getElementById('regex-builder').clientWidth`), true);
  await run(`document.querySelector('[data-tab=notes]').click()`);
  await sleep(200);
  await pick('Builds');
  await pick('RF Chieftain');
  await shot('notes-folder');
  await pick('Crafting');
  await pick('Boots');
  await shot('notes-open');
  assert.equal(await run(`document.documentElement.scrollWidth <= innerWidth && document.getElementById('note-tree').scrollWidth <= document.getElementById('note-tree').clientWidth`), true);
  await run(`(() => { const s = document.getElementById('note-search'); s.value = 'essence'; s.dispatchEvent(new Event('input')); document.getElementById('note-delete').click(); })()`);
  await shot('notes-search');
  await run(`document.querySelector('[data-tab=settings]').click()`);
  await shot('settings-new');

  // The quick bar, on its own as it is over the game.
  const barWin = new BrowserWindow({
    show: false, width: 700, height: 720, frame: false, useContentSize: true,
    webPreferences: { preload, offscreen: true, contextIsolation: true, sandbox: true },
  });
  barWin.webContents.on('console-message', (e) => { if (e.level === 'error') { problems.push(e.message); console.error(e.message); } });
  await barWin.loadFile(path.resolve('dist/index.html'), { hash: 'bar' });
  await sleep(500);
  const barRun = (code) => barWin.webContents.executeJavaScript(code);
  const barShot = async (name) => {
    await sleep(300);
    const r = await barRun(`JSON.parse(JSON.stringify(document.getElementById('bar').getBoundingClientRect()))`);
    fs.writeFileSync(`tests/shots/${name}.png`, (await barWin.webContents.capturePage({ x: 0, y: 0, width: Math.ceil(r.width), height: Math.ceil(r.height) })).toPNG());
  };
  await barShot('bar');
  await barRun(`[...document.querySelectorAll('.bar-row button')].find((b) => b.innerText === 'Rolling').click()`);
  await barShot('bar-open');
  assert.equal(await barRun(`[...document.querySelectorAll('.bar-menu button')].map((b) => b.disabled).join()`), 'false,true');
  await barRun(`[...document.querySelectorAll('.bar-row button')].find((b) => b.innerText === 'Edit').click()`);
  await barShot('bar-edit');
  assert.equal(await barRun(`document.querySelectorAll('.edit-group').length`), 3);
  assert.deepEqual(problems, []);
  console.log('Pictures saved');
}

setTimeout(() => {
  console.error('This took longer than 30 seconds');
  app.exit(1);
}, 30_000);

// Electron isn't ready until this file has finished loading, so don't await this.
app.whenReady().then(main).then(() => app.exit(0), (err) => {
  console.error(err);
  app.exit(1);
});
