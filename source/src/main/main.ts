// Windows, hotkeys and tray.
//
// Never touches the game's process or files. Each press of an item hotkey sends one copy (one action) and reads
// the clipboard at most once. Without a press, it does neither. Live listings are in trade-api.ts.
import {
  app, BrowserWindow, clipboard, globalShortcut, ipcMain, Menu, nativeImage, screen, shell, Tray,
} from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { itemKeyCode } from '../shared/hotkey.ts';
import { parseItem, TRADE, wikiUrl } from '../shared/item.ts';
import { searchBuilder, searchUrl } from '../shared/search.ts';
import { EXAMPLES, FOLDERS, MAX_SEARCH, newState, saveState } from '../shared/regex.ts';
import { cleanBar, starterBar } from '../shared/quick-bar.ts';
import { isWebUrl } from '../shared/tools.ts';
import type {
  CheckResult, LibraryKind, ListingsRequest, Rect, SearchForm, SettingsPatch, SettingsState, ToolAction,
} from '../shared/types.ts';
import {
  copyHoveredItem, focusGame, gameBounds, isGameFocused, isKeyDown, pasteInSearch, pressedSinceLastCall,
} from './game.ts';
import { catalog, checkItem, prices, resolveLeague } from './market.ts';
import { createLibrary, type LibraryOptions } from './library.ts';
import { loadSettings, saveSettings } from './store.ts';
import { createTools } from './tools.ts';
import { createUpdates, notify } from './updates.ts';
import { moreListings, searchListings } from './trade-api.ts';

const asset = (name: string) => path.join(__dirname, name);

let panel: BrowserWindow;
let popup: BrowserWindow;
let bar: BrowserWindow;
let tools: ReturnType<typeof createTools>;
let updates: ReturnType<typeof createUpdates>;
let tray: Tray | undefined;
let quitting = false;
let settings = loadSettings();
let failedHotkeys: string[] = [];
let currentLeague = '';
let checkId = 0;
let lastChecked = '';

// ---- Windows ----

function appWindow(options: Electron.BrowserWindowConstructorOptions, hash: string): BrowserWindow {
  const win = new BrowserWindow({
    show: false, frame: false, skipTaskbar: true, alwaysOnTop: true, fullscreenable: false, maximizable: false,
    backgroundColor: '#222423', icon: asset('icon.png'), ...options,
    webPreferences: { preload: asset('preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  win.setAlwaysOnTop(true, 'screen-saver'); // stays above borderless games
  win.setOpacity(settings.opacity);
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.on('close', (e) => {
    if (quitting) return;
    e.preventDefault();
    win.hide();
  });
  void win.loadFile(asset('index.html'), { hash });
  return win;
}

function onScreen(b?: Rect): Rect | undefined {
  if (!b) return undefined;
  const a = screen.getDisplayMatching(b).workArea;
  const visible = b.x < a.x + a.width - 80 && b.x + b.width > a.x + 80 && b.y >= a.y - 10 && b.y < a.y + a.height - 60;
  return visible ? b : undefined;
}

function createPanel() {
  panel = appWindow({ width: 1120, height: 740, ...onScreen(settings.bounds), minWidth: 760, minHeight: 480 }, 'panel');
  const remember = () => {
    settings.bounds = panel.getBounds();
    saveSettings(settings);
  };
  panel.on('moved', remember);
  panel.on('resized', remember);
  panel.on('blur', () => {
    if (!settings.hideOnClickAway) return;
    // A moment later, so focus moving to the price panel or a message box doesn't count as clicking away.
    setTimeout(() => {
      if (quitting || !settings.hideOnClickAway || !panel.isVisible() || BrowserWindow.getFocusedWindow()) return;
      panel.hide();
    }, 150);
  });
}

function showPanel(tab?: string) {
  if (tab) panel.webContents.send('show-tab', tab);
  panel.show();
  panel.focus();
}

function hideWindow(win: BrowserWindow) {
  win.blur(); // hands focus back to the game
  win.hide();
}

function togglePanel() {
  if (panel.isVisible()) hideWindow(panel);
  else showPanel();
}

// ---- Price panel ----

const POPUP_WIDTH = 560;
let popupOpen = false;
let popupAnchor = { x: 0, y: 0 };
let popupTimer: NodeJS.Timeout | undefined;
let timesAway = 0;

function openPopup(result: CheckResult, anchor: Electron.Point) {
  popupOpen = true;
  popupAnchor = anchor;
  popup.webContents.send('check', result); // it replies with its height, and placePopup shows it
}

/** Beside the stash or inventory, whichever side the mouse is on. */
function placePopup(height: number | null) {
  if (!popupOpen) return;
  const physical = gameBounds();
  const game = physical ? screen.screenToDipRect(null, physical) : screen.getDisplayNearestPoint(popupAnchor).bounds;
  const side = game.height * 0.616; // how wide PoE's stash and inventory are
  const width = Math.min(game.width, Math.max(420, Math.min(POPUP_WIDTH, game.width - side * 2)));
  const onLeft = popupAnchor.x < game.x + game.width / 2;
  const x = onLeft ? Math.min(game.x + side, game.x + game.width - width) : Math.max(game.x, game.x + game.width - side - width);
  popup.setBounds({
    x: Math.round(x), y: game.y, width: Math.round(width), height: Math.min(game.height, Math.ceil(height ?? game.height)),
  });
  if (popup.isVisible()) return;
  pressedSinceLastCall(); // ignore anything pressed before it opened
  timesAway = 0;
  popup.showInactive(); // the game keeps keyboard focus
  popupTimer ??= setInterval(closeIfDone, 50);
}

/** Closes on a click outside, Esc, or switching to another app. */
function closeIfDone() {
  const { click, escape } = pressedSinceLastCall();
  const { x, y } = screen.getCursorScreenPoint();
  const b = popup.getBounds();
  const isOver = x >= b.x && x < b.x + b.width && y >= b.y && y < b.y + b.height;
  // Focus passes between PoE and the panel, so neither may have it for a moment.
  timesAway = inGame() || copying ? 0 : timesAway + 1;
  if (escape || (click && !isOver) || timesAway >= 3) closePopup();
}

function closePopup(backToGame = true) {
  popupOpen = false;
  checkId++; // a price that's still loading must not reopen it
  clearInterval(popupTimer);
  popupTimer = undefined;
  if (backToGame && popup.isFocused()) void focusGame();
  popup.hide();
}

// ---- Quick bar (Alt+R in game) ----

let barSize = { width: 320, height: 40 };

/** Where the bar goes: where it was dragged to, or at the top of the game, just right of the stash. */
function placeBar() {
  const physical = gameBounds();
  const game = physical ? screen.screenToDipRect(null, physical) : screen.getPrimaryDisplay().workArea;
  const start = settings.barPosition ?? { x: game.x + Math.round(game.height * 0.64), y: game.y + Math.round(game.height * 0.08) };
  const area = screen.getDisplayNearestPoint(start).workArea;
  const width = Math.min(barSize.width, area.width);
  const height = Math.min(barSize.height, area.height);
  bar.setBounds({
    x: Math.max(area.x, Math.min(start.x, area.x + area.width - width)),
    y: Math.max(area.y, Math.min(start.y, area.y + area.height - height)),
    width, height,
  });
}

/** Shown only while it's turned on and PoE (or the bar) is in front, so it never sits over other apps. */
function updateBar() {
  const show = settings.barShown && (isGameFocused() || bar.isFocused());
  if (show === bar.isVisible()) return;
  if (!show) {
    bar.hide();
    return;
  }
  placeBar();
  bar.showInactive(); // the game keeps keyboard focus
}

function toggleBar() {
  settings = { ...settings, barShown: !settings.barShown };
  saveSettings(settings);
  if (!settings.barShown && bar.isFocused()) void focusGame();
  updateBar();
}

function createBar() {
  bar = appWindow({ width: barSize.width, height: barSize.height, resizable: false, minimizable: false }, 'bar');
  bar.on('moved', () => { // only when the user drags it
    const { x, y } = bar.getBounds();
    settings = { ...settings, barPosition: { x, y } };
    saveSettings(settings);
  });
  bar.on('blur', () => setTimeout(updateBar, 100)); // clicking another app hides it straight away
}

/** First run: start with the example searches, so there's something to click. */
function setUpBar() {
  if (settings.quickBar) return;
  try {
    settings = { ...settings, quickBar: starterBar(JSON.parse(fs.readFileSync(asset('regex-data.json'), 'utf8'))) };
    saveSettings(settings);
  } catch (err) {
    console.error(err);
  }
}

// ---- Hotkeys ----

const NO_ITEM: CheckResult = {
  exact: [], other: [], message: 'Hover an item, hold the mouse still and press the key again.',
};
let copying = false;
const heldKeys = new Set<number>();
/** Playing, or using the price panel over the game. */
const inGame = () => isGameFocused() || (popupOpen && popup.isFocused());
/** When the in-game hotkeys are on: playing, or using the price panel or the quick bar. */
const hotkeysOn = () => inGame() || bar.isFocused();

/** One key press, one copy: Windows repeats a held hotkey, so ignore it until the key is released. */
function oncePerPress(vk: number, action: () => Promise<void>) {
  if (heldKeys.has(vk)) return;
  heldKeys.add(vk);
  const timer = setInterval(() => {
    if (isKeyDown(vk)) return;
    clearInterval(timer);
    heldKeys.delete(vk);
  }, 15);
  if (copying || !inGame()) return;
  copying = true;
  void action().catch((err) => console.error(err)).finally(() => { copying = false; });
}

/** Copies the item under the cursor, then reads the clipboard once. Never returns an older copy. */
async function readHoveredItem(): Promise<string | undefined> {
  if (!await focusGame() || !await copyHoveredItem()) return undefined;
  const text = await clipboard.readText();
  return parseItem(text) ? text : undefined;
}

let buildSearch: ((text: string) => SearchForm | undefined) | undefined;

/** Search filters for an item. The trade data takes a moment to load, so it's only read once. */
function searchFor(text: string): SearchForm | undefined {
  try {
    buildSearch ??= searchBuilder(JSON.parse(fs.readFileSync(asset('trade-data.json'), 'utf8')));
    return buildSearch(text);
  } catch (err) {
    console.error(err); // the price and the plain trade link still work
    return undefined;
  }
}

async function priceCheck() {
  const anchor = screen.getCursorScreenPoint();
  const text = await readHoveredItem();
  if (popupOpen && (!text || text === lastChecked)) { // the same item again, or no item, closes the popup
    closePopup();
    return;
  }
  const id = ++checkId;
  lastChecked = text ?? '';
  if (!text) {
    openPopup(NO_ITEM, anchor);
    return;
  }
  // Show the filters straight away. The first lookup of a price list can take a moment.
  const search = searchFor(text);
  const start: CheckResult = { id, search, loading: true, item: parseItem(text), exact: [], other: [] };
  openPopup(start, anchor);
  void checkItem(text, settings.league).then((result) => {
    if (id !== checkId) return;
    // Live listings show the price, so a missing average doesn't need explaining.
    const hasPrice = result.exact.length > 0 || result.other.length > 0;
    const message = search && result.league && !hasPrice ? undefined : result.message;
    openPopup({ ...result, id, search, message }, anchor);
  });
}

async function wikiLookup() {
  const anchor = screen.getCursorScreenPoint();
  const text = await readHoveredItem();
  const item = text ? parseItem(text) : undefined;
  closePopup();
  if (!item) {
    lastChecked = '';
    openPopup(NO_ITEM, anchor);
    return;
  }
  showPanel('tools');
  tools.lookUp(wikiUrl(item));
}

const itemActions = { check: priceCheck, wiki: wikiLookup };

/** Alt+R: once per press, as Windows repeats a held hotkey. */
function barKey(vk: number) {
  if (heldKeys.has(vk)) return;
  heldKeys.add(vk);
  const timer = setInterval(() => {
    if (isKeyDown(vk)) return;
    clearInterval(timer);
    heldKeys.delete(vk);
  }, 15);
  if (hotkeysOn()) toggleBar();
}
let activeItemKeys: string[] = [];
let gameFocused = false;

function tryRegister(accelerator: string, action: () => void): boolean {
  try {
    return globalShortcut.register(accelerator, action);
  } catch {
    return false; // not a valid key combination
  }
}

/** Item hotkeys and the quick bar's exist only while PoE is focused, so Ctrl+D still works normally everywhere else. */
function setItemHotkeys(on: boolean): string[] {
  for (const key of activeItemKeys) globalShortcut.unregister(key);
  activeItemKeys = [];
  const failed: string[] = [];
  if (!on) return failed;
  for (const name of ['check', 'wiki', 'bar'] as const) {
    const accelerator = settings.hotkeys[name];
    if (!accelerator) continue; // left blank = turned off
    const vk = itemKeyCode(accelerator);
    const action = () => (name === 'bar' ? barKey(vk!) : oncePerPress(vk!, itemActions[name]));
    if (vk !== undefined && tryRegister(accelerator, action)) {
      activeItemKeys.push(accelerator);
    } else {
      failed.push(accelerator);
    }
  }
  return failed;
}

function watchGameFocus() {
  updateBar();
  const focused = hotkeysOn();
  if (focused === gameFocused) return;
  gameFocused = focused;
  const failed = setItemHotkeys(focused);
  if (!focused) return;
  const isNew = failed.some((key) => !failedHotkeys.includes(key));
  failedHotkeys = [...failedHotkeys.filter((key) => key === settings.hotkeys.panel), ...failed];
  if (isNew) {
    tray?.displayBalloon({
      title: `${failed.join(' and ')} didn't work`,
      content: 'Another app is using it. If Awakened PoE Trade is open, close it, then click back into PoE.',
    });
  }
}

function registerHotkeys() {
  globalShortcut.unregisterAll();
  activeItemKeys = [];
  const panelKey = settings.hotkeys.panel;
  failedHotkeys = panelKey && !tryRegister(panelKey, togglePanel) ? [panelKey] : [];
  failedHotkeys.push(...setItemHotkeys(true)); // try them now so Settings can report any that don't work
  gameFocused = hotkeysOn();
  if (!gameFocused) setItemHotkeys(false);
}

// ---- Requests from the app's own pages ----

const state = (): SettingsState => ({ settings, failedHotkeys });

function registerIpc() {
  const handle = (channel: string, fn: (e: Electron.IpcMainInvokeEvent, ...args: any[]) => unknown) => {
    ipcMain.handle(channel, (e, ...args) => {
      if (![panel, popup, bar].some((win) => e.sender === win.webContents)) throw new Error('Not allowed');
      return fn(e, ...args);
    });
  };
  handle('catalog', async () => {
    const result = await catalog();
    currentLeague = result.leagues[0] ?? '';
    return result;
  });
  handle('prices', async (_e, type: string) => {
    const league = await resolveLeague(settings.league);
    return prices(league, type);
  });
  handle('check-text', async (_e, text: string) => {
    const result = await checkItem(text, settings.league);
    const search = searchFor(text);
    if (search?.presets.length && result.league) result.tradeUrl = searchUrl(search.presets[0], result.league, 'securable');
    return result;
  });
  handle('get-settings', state);
  handle('save-settings', (_e, patch: SettingsPatch) => {
    for (const key of [patch.hotkeys?.check, patch.hotkeys?.wiki, patch.hotkeys?.bar]) {
      if (key && itemKeyCode(key) === undefined) {
        throw new Error(`${key} can't be an in-game hotkey. Use F1 to F24, or Ctrl or Alt with a letter (not C) or number.`);
      }
    }
    if (patch.quickBar !== undefined) patch = { ...patch, quickBar: cleanBar(patch.quickBar) };
    if (patch.updates !== undefined && patch.updates !== 'auto') patch = { ...patch, updates: 'ask' };
    if (patch.hideOnClickAway !== undefined) patch = { ...patch, hideOnClickAway: patch.hideOnClickAway === true };
    if (patch.opacity !== undefined) patch = { ...patch, opacity: Math.min(1, Math.max(0.4, patch.opacity)) };
    const next = { ...settings, ...patch };
    saveSettings(next);
    settings = next;
    if (patch.opacity !== undefined) for (const win of [panel, popup, bar]) win.setOpacity(settings.opacity);
    if (patch.hotkeys) registerHotkeys();
    for (const win of [panel, bar]) win.webContents.send('settings', state());
    return state();
  });
  handle('copy', (_e, text: string) => clipboard.writeText(text));
  handle('paste-search', async (e, text: string) => {
    text = String(text);
    if (!text.trim() || text.length > MAX_SEARCH || /[\r\n]/.test(text)) throw new Error(`A search has to be one line of ${MAX_SEARCH} characters or fewer.`);
    const fromBar = e.sender === bar.webContents;
    const before = await clipboard.readText();
    clipboard.writeText(text);
    if (!fromBar) hideWindow(panel); // the quick bar stays where it is
    const pasted = await pasteInSearch();
    // Put back what was on the clipboard, unless something else has been copied since.
    setTimeout(async () => { if (before && (await clipboard.readText()) === text) clipboard.writeText(before); }, 500);
    if (!pasted) {
      if (!fromBar) showPanel();
      throw new Error('Couldn\'t reach Path of Exile. Have it open with your stash or a vendor showing, then try again. The search is on the clipboard too.');
    }
  });
  const inTools = (e: Electron.IpcMainInvokeEvent, open: () => void) => {
    open();
    if (e.sender === popup.webContents) {
      closePopup(false);
      showPanel('tools');
    } else {
      panel.webContents.send('show-tab', 'tools'); // it's already open, so don't show or focus it
    }
  };
  handle('open-tool', (e, id: string) => inTools(e, () => tools.open(id)));
  handle('look-up', (e, url: string) => inTools(e, () => tools.lookUp(url)));
  handle('close-tool', (_e, id: string) => tools.close(id));
  handle('tool-action', (_e, action: ToolAction) => tools.act(action));
  handle('tools-bounds', (_e, rect: Rect | null) => tools.place(rect));
  handle('open-external', (_e, url: string) => {
    if (!isWebUrl(url)) throw new Error('Only http and https links can be opened.');
    return shell.openExternal(url);
  });
  handle('popup-size', (e, height: number | null) => {
    if (e.sender === popup.webContents) placePopup(height);
  });
  handle('bar-size', (e, width: number, height: number) => {
    if (e.sender !== bar.webContents || !(width > 0 && height > 0)) return;
    barSize = { width: Math.ceil(Math.min(width, 900)), height: Math.ceil(height) }; // placeBar keeps it on screen
    if (bar.isVisible()) placeBar();
  });
  handle('search-listings', (_e, request: ListingsRequest) => searchListings(request));
  handle('more-listings', (_e, id: string) => moreListings(id));
  const library = (folder: string, options: LibraryOptions) => {
    const root = path.join(app.getPath('userData'), folder);
    return { root, ...createLibrary(root, (file) => shell.trashItem(file), options) };
  };
  const libraries = {
    notes: library('Notes', {
      extension: '.md', noun: 'note', folders: ['Builds', 'Crafting', 'Currency and trade', 'Leveling', 'Maps and bosses'],
    }),
    regexes: library('Regex', {
      extension: '.json', noun: 'search', folders: FOLDERS, files: EXAMPLES.map(([file, example]) => [file, saveState(example)]),
    }),
  };
  const files = (kind: LibraryKind) => {
    if (!Object.hasOwn(libraries, kind)) throw new Error('Not allowed');
    return libraries[kind];
  };
  // Older versions kept these in the settings. Once they're in files, clear them so they're only moved once.
  void libraries.notes.start(settings.notes ? [{ name: 'My notes', text: settings.notes }] : []).then(() => {
    if (!settings.notes) return;
    settings = { ...settings, notes: '' };
    saveSettings(settings);
  }).catch((err) => console.error(err));
  const oldSearches = settings.regexes.map(({ name, text }) => ({ name, text: saveState(newState('custom', { extra: text })) }));
  void libraries.regexes.start(oldSearches).then(() => {
    if (!oldSearches.length) return;
    settings = { ...settings, regexes: [] };
    saveSettings(settings);
  }).catch((err) => console.error(err));
  handle('list-files', (_e, kind: LibraryKind) => files(kind).list());
  handle('read-file', (_e, kind: LibraryKind, file: string) => files(kind).read(file));
  handle('save-file', (_e, kind: LibraryKind, file: string, text: string, was: string) => files(kind).save(file, text, was));
  handle('create-file', (_e, kind: LibraryKind, parent: string, folder: boolean, name?: string, text?: string) =>
    files(kind).create(parent, folder, name, text));
  handle('move-file', (_e, kind: LibraryKind, file: string, parent: string, name: string) => files(kind).move(file, parent, name));
  handle('delete-file', (_e, kind: LibraryKind, file: string) => files(kind).remove(file));
  handle('search-files', (_e, kind: LibraryKind, query: string) => files(kind).search(query));
  handle('open-folder', async (_e, kind: LibraryKind) => {
    const problem = await shell.openPath(files(kind).root);
    if (problem) throw new Error(`Windows couldn't open the folder. ${problem}`);
  });
  handle('regex-data', async () => JSON.parse(await fs.promises.readFile(asset('regex-data.json'), 'utf8')));
  handle('get-update', () => updates.get());
  handle('check-update', () => updates.check());
  handle('download-update', () => updates.download());
  handle('install-update', () => updates.install());
  handle('hide', (e) => {
    if (e.sender === popup.webContents) closePopup();
    else if (e.sender === bar.webContents) toggleBar();
    else hideWindow(panel);
  });
}

// ---- Start ----

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => showPanel());
  app.on('before-quit', () => { quitting = true; });
  app.on('will-quit', () => globalShortcut.unregisterAll());
  app.on('window-all-closed', () => { /* stays in the tray */ });

  void app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    createPanel();
    tools = createTools(panel, () => settings.links, () => {
      const league = settings.league || currentLeague;
      return league ? `${TRADE}/search/${encodeURIComponent(league)}` : TRADE;
    });
    popup = appWindow({ width: POPUP_WIDTH, height: 200, resizable: false }, 'check');
    setUpBar();
    createBar();
    updates = createUpdates({
      mode: () => settings.updates,
      send: (state) => { if (!panel.isDestroyed()) panel.webContents.send('update', state); },
      notify,
    });
    registerIpc();
    registerHotkeys();
    setInterval(watchGameFocus, 250);

    tray = new Tray(nativeImage.createFromPath(asset('icon.png')).resize({ width: 16, height: 16 }));
    tray.setToolTip(settings.hotkeys.panel ? `Exile Toolbelt (${settings.hotkeys.panel})` : 'Exile Toolbelt');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Show or hide', click: togglePanel },
      { label: 'Turn the quick bar on or off', click: toggleBar },
      { label: 'Settings', click: () => showPanel('settings') },
      { type: 'separator' },
      { label: 'Quit', click: () => app.quit() },
    ]));
    tray.on('click', togglePanel);
    // Starts in the tray. Opening it again, the tray icon and the panel hotkey all show the panel.
    if (process.argv.includes('--show')) panel.once('ready-to-show', () => showPanel());
    setTimeout(() => searchFor(''), 2000); // load the trade data before the first price check
    updates.start();
  });
}
