// Checks GitHub Releases for a newer version. electron-updater downloads it and checks it against the fingerprint
// (sha512) published with it, so a damaged or changed download is rejected. The installer isn't code-signed, so
// there's no publisher check. Updates never open a window or take focus: Toolbelt shows a tray notification instead.
import { app, Notification } from 'electron';
import { autoUpdater, type UpdateInfo } from 'electron-updater';
import type { UpdateState } from '../shared/types.ts';

const HOUR = 60 * 60 * 1000;

export function createUpdates(options: { mode: () => 'ask' | 'auto'; send: (state: UpdateState) => void; notify: (title: string, text: string) => void }) {
  let state: UpdateState = { status: 'idle', version: app.getVersion() };
  const notified = new Set<string>();
  const set = (next: Partial<UpdateState>) => {
    state = { ...state, ...next, version: app.getVersion() };
    options.send(state);
  };
  const tell = (key: string, title: string, text: string) => {
    if (notified.has(key)) return;
    notified.add(key);
    options.notify(title, text);
  };

  // For tests only: a local copy of the update files.
  const testFeed = process.env.TOOLBELT_UPDATE_URL;
  if (testFeed) autoUpdater.setFeedURL({ provider: 'generic', url: testFeed });
  const isActive = app.isPackaged || !!testFeed;
  if (testFeed && !app.isPackaged) autoUpdater.forceDevUpdateConfig = true;
  autoUpdater.logger = null;
  autoUpdater.autoInstallOnAppQuit = true; // only once an update has been downloaded
  autoUpdater.allowPrerelease = false;

  autoUpdater.on('checking-for-update', () => set({ status: 'checking', error: undefined }));
  autoUpdater.on('update-not-available', () => set({ status: 'current', latest: undefined, checkedAt: Date.now() }));
  autoUpdater.on('update-available', (info: UpdateInfo) => {
    set({ status: options.mode() === 'auto' ? 'downloading' : 'available', latest: info.version, percent: 0, checkedAt: Date.now() });
    if (options.mode() === 'ask') {
      tell(`available ${info.version}`, `Exile Toolbelt ${info.version} is out`, 'Open Settings in Toolbelt to update.');
    }
  });
  autoUpdater.on('download-progress', (p) => set({ status: 'downloading', percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (info: UpdateInfo) => {
    set({ status: 'ready', latest: info.version, percent: 100 });
    tell(`ready ${info.version}`, `Exile Toolbelt ${info.version} is ready`,
      'It installs when you quit Toolbelt, or choose Restart now in Settings.');
  });
  autoUpdater.on('error', (err: Error) => {
    const offline = /ENOTFOUND|ETIMEDOUT|ECONNREFUSED|ECONNRESET|net::ERR/.test(err.message);
    const wasDownloading = state.status === 'downloading';
    set({
      status: 'error',
      error: offline ? 'Couldn\'t reach GitHub. Check your internet connection, then try again.'
        : /sha512|checksum/i.test(err.message) ? 'The download didn\'t match its fingerprint, so it wasn\'t installed. Try again later.'
          : wasDownloading ? 'The update didn\'t download. Try again later.' : 'Couldn\'t check for updates. Try again later.',
    });
  });

  async function check() {
    if (!isActive) {
      set({ status: 'dev' });
      return state;
    }
    if (['checking', 'downloading', 'ready'].includes(state.status)) return state;
    autoUpdater.autoDownload = options.mode() === 'auto';
    await autoUpdater.checkForUpdates().catch(() => undefined); // the error event reports it
    return state;
  }

  return {
    get: () => state,
    check,
    download: async () => {
      if (state.status !== 'available') return state;
      set({ status: 'downloading', percent: 0 });
      await autoUpdater.downloadUpdate().catch(() => undefined);
      return state;
    },
    /** Quits and installs the update without the setup screens, then opens Toolbelt again. */
    install: () => {
      if (state.status === 'ready') autoUpdater.quitAndInstall(true, true);
    },
    start: () => {
      setTimeout(() => void check(), 15_000);
      setInterval(() => void check(), 6 * HOUR);
    },
  };
}

/** A Windows notification, which doesn't take focus from the game. */
export function notify(title: string, body: string) {
  if (Notification.isSupported()) new Notification({ title, body, silent: true }).show();
}
