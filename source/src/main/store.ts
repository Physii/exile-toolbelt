// Settings saved as JSON in the app's user data folder.
import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type { Settings } from '../shared/types.ts';

const DEFAULTS: Settings = {
  version: 7,
  league: '', // empty = current challenge league
  opacity: 1,
  hotkeys: { panel: 'Alt+Q', check: 'Ctrl+D', wiki: 'F6', bar: 'Alt+R' },
  notes: '',
  regexes: [],
  links: [],
  watchlist: [],
  readListingsNote: false,
  updates: 'ask',
  hideOnClickAway: false,
  barShown: false,
};

const file = () => path.join(app.getPath('userData'), 'settings.json');

export function loadSettings(): Settings {
  let text: string;
  try {
    text = fs.readFileSync(file(), 'utf8');
  } catch {
    return structuredClone(DEFAULTS); // first run
  }
  try {
    const saved = JSON.parse(text) as Partial<Settings>;
    const hotkeys = { ...DEFAULTS.hotkeys, ...saved.hotkeys };
    // Move old defaults to the new ones, but keep any hotkeys the user chose.
    const version = saved.version ?? 1;
    if (version < 2 && hotkeys.check === 'Alt+D') hotkeys.check = DEFAULTS.hotkeys.check;
    if (version < 2 && hotkeys.wiki === 'Alt+W') hotkeys.wiki = DEFAULTS.hotkeys.wiki;
    if (version < 3 && hotkeys.check === 'F5') hotkeys.check = DEFAULTS.hotkeys.check;
    if (version < 7 && (saved.opacity === 0.96 || saved.opacity === 0.86)) saved.opacity = DEFAULTS.opacity;
    delete (saved as { serverUrl?: string }).serverUrl; // older versions used a price server
    return { ...DEFAULTS, ...saved, hotkeys, version: DEFAULTS.version };
  } catch {
    // Keep the unreadable file so notes and presets can be recovered by hand.
    fs.copyFileSync(file(), `${file()}.broken-${Date.now()}`);
    return structuredClone(DEFAULTS);
  }
}

export function saveSettings(settings: Settings): void {
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  const tmp = `${file()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(settings, null, 2));
  fs.renameSync(tmp, file());
}
