// Views for web pages. They have no access to the app.
import { type BrowserWindow, session, WebContentsView } from 'electron';
import { isWebUrl } from '../shared/tools.ts';

/**
 * Saved logins. GGG's site has its own session that nothing else touches, and everything else uses the one with the
 * ad blocker. (GGG's is called "web" because older versions used it for every site.)
 */
const PARTITIONS = { poe: 'persist:web', sites: 'persist:sites' };
export type SiteSession = keyof typeof PARTITIONS;

export function siteSession(name: SiteSession): Electron.Session {
  return session.fromPartition(PARTITIONS[name]);
}

export function webView(parent: BrowserWindow, name: SiteSession): WebContentsView {
  const ses = siteSession(name);
  const allowed = (permission: string) => permission === 'clipboard-sanitized-write'; // copy buttons
  ses.setPermissionRequestHandler((_wc, permission, done) => done(allowed(permission)));
  ses.setPermissionCheckHandler((_wc, permission) => allowed(permission));

  const view = new WebContentsView({
    webPreferences: { session: ses, contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  view.setVisible(false);
  parent.contentView.addChildView(view);
  const guard = (e: { preventDefault(): void }, url: string) => { if (!isWebUrl(url)) e.preventDefault(); };
  view.webContents.on('will-navigate', (e) => guard(e, e.url));
  view.webContents.on('will-redirect', (e) => guard(e, e.url));
  return view;
}

export async function loadPage(view: WebContentsView, url: string) {
  if (!isWebUrl(url)) throw new Error('Only http and https links can be opened.');
  await view.webContents.loadURL(url).catch(() => { /* did-fail-load reports it */ });
}
