// The Tools tab. Every tool keeps its own page, so switching between them never reloads or replaces one.
// Links to other sites open as separate pages that can be closed.
import { type BrowserWindow, dialog, type WebContentsView } from 'electron';
import { customId, isPoe, isSameSite, isWebUrl, TOOLS } from '../shared/tools.ts';
import type { NamedText, Rect, ToolAction, ToolsState } from '../shared/types.ts';
import { startAdBlocker } from './ad-blocker.ts';
import { loadPage, siteSession, type SiteSession, webView } from './web-view.ts';

const MAX_PAGES = 8;

interface Tab {
  id: string; view: WebContentsView; session: SiteSession;
  /** A tool's first page. Other pages don't have one. */
  home?: string;
  /** What to go back to when this page closes. */
  from?: string;
  /** What to load, until something has loaded. */
  url: string;
  waiting: boolean; error?: string;
}

export function createTools(parent: BrowserWindow, customTools: () => NamedText[], tradeUrl: () => string) {
  const tabs = new Map<string, Tab>();
  let active = '';
  let rect: Rect | null = null;
  let pageCount = 0;
  let message = '';
  let adsBlocked = true;

  const pages = () => [...tabs.values()].filter((t) => !t.home);
  const urlOf = (tab: Tab) => tab.view.webContents.getURL() || tab.url;

  function update() {
    if (parent.isDestroyed()) return;
    for (const tab of tabs.values()) {
      const show = tab.id === active && !!rect && !tab.error;
      if (show) tab.view.setBounds(rect!);
      tab.view.setVisible(show);
    }
    const tab = tabs.get(active);
    const wc = tab?.view.webContents;
    const state: ToolsState = {
      active, open: [...tabs.keys()], url: tab ? urlOf(tab) : '', title: wc?.getTitle() ?? '',
      pages: pages().map((t) => ({ id: t.id, name: t.view.webContents.getTitle() || new URL(urlOf(t)).hostname })),
      loading: !!tab && (tab.waiting || !!wc?.isLoading()), hasHome: !!tab?.home,
      canGoBack: !!wc?.navigationHistory.canGoBack(), canGoForward: !!wc?.navigationHistory.canGoForward(),
      error: tab?.error,
      message: message || (!adsBlocked && tab?.session === 'sites' ? 'The ad blocker didn\'t load, so you may see ads. It tries again with the next page you open.' : ''),
    };
    parent.webContents.send('tools-state', state);
  }

  async function load(tab: Tab, url: string) {
    tab.url = url;
    tab.error = undefined;
    if (tab.session === 'sites') {
      // The first time, wait for the ad blocker, but don't let it hold up the page for long.
      tab.waiting = true;
      update();
      const slow = new Promise<undefined>((done) => { setTimeout(done, 8000); });
      const started = startAdBlocker(siteSession('sites')).then((ok) => {
        adsBlocked = ok;
        update();
      });
      await Promise.race([started, slow]);
      tab.waiting = false;
      if (tabs.get(tab.id) !== tab || tab.url !== url) return; // closed, or asked for another page meanwhile
    }
    await loadPage(tab.view, url);
  }

  function create(id: string, url: string, name: SiteSession, home?: string): Tab {
    const tab: Tab = { id, view: webView(parent, name), session: name, home, url, waiting: false };
    tabs.set(id, tab);
    const wc = tab.view.webContents;
    for (const event of ['did-stop-loading', 'did-navigate', 'did-navigate-in-page', 'page-title-updated'] as const) {
      wc.on(event as 'did-stop-loading', update);
    }
    wc.on('did-start-loading', () => {
      tab.error = undefined;
      update();
    });
    wc.on('did-fail-load', (_e, code, description, _url, isMainFrame) => {
      if (!isMainFrame || code === -3) return; // -3 = replaced by another navigation
      tab.error = `This page didn't load (${description}).`;
      update();
    });
    wc.on('render-process-gone', () => {
      tab.error = 'This page stopped working.';
      update();
    });
    wc.on('will-prevent-unload', (e) => { // the page has unsaved work
      const choice = dialog.showMessageBoxSync(parent, {
        type: 'question', buttons: ['Leave', 'Stay'], defaultId: 1, cancelId: 1, noLink: true,
        message: 'Leave this page?', detail: 'It has changes that may not be saved.',
      });
      if (choice === 0) e.preventDefault(); // ignores the page's objection
    });

    if (name === 'sites') {
      // A tool stays on its own site, and GGG's site only ever opens in GGG's session.
      wc.on('will-navigate', (e) => {
        if (!isWebUrl(e.url) || !(isPoe(e.url) || (home && !isSameSite(e.url, urlOf(tab))))) return;
        e.preventDefault();
        openPage(e.url, tab);
      });
      wc.on('will-redirect', (e) => {
        if (!e.isMainFrame || !isPoe(e.url)) return;
        e.preventDefault();
        openPage(e.url, tab);
      });
    }
    wc.setWindowOpenHandler(({ url: target, disposition }) => {
      // Only the page being used can open others.
      if (isWebUrl(target) && tab.id === active && rect && parent.isVisible()) {
        openPage(target, tab, disposition !== 'background-tab');
      }
      return { action: 'deny' };
    });
    void load(tab, url);
    return tab;
  }

  function openPage(url: string, from: Tab, show = true) {
    if (pages().length >= MAX_PAGES) {
      message = `You have ${MAX_PAGES} extra pages open. Close one to open another.`;
      update();
      return;
    }
    message = '';
    // Signing in to GGG's site can pass through other sites, so pages it opens stay in its session.
    const name = isPoe(url) || from.session === 'poe' ? 'poe' : 'sites';
    const tab = create(`page:${++pageCount}`, url, name);
    tab.from = from.id;
    if (show) active = tab.id;
    update();
  }

  /** Switches to a tool or an open page. A tool that's already open stays exactly as it was. */
  function open(id: string) {
    if (!tabs.has(id)) {
      const url = id === 'trade' ? tradeUrl() : TOOLS.find((t) => t.id === id)?.url
        ?? customTools().find((t) => customId(t.text) === id)?.text;
      if (!url || !isWebUrl(url)) throw new Error('That tool isn\'t available.');
      create(id, url, isPoe(url) ? 'poe' : 'sites', url);
    }
    message = '';
    active = id;
    update();
  }

  /** Looks something up without replacing the page in any tool. Each site reuses one lookup page. */
  function lookUp(url: string) {
    if (!isWebUrl(url)) throw new Error('Only http and https links can be opened.');
    const name = isPoe(url) ? 'poe' : 'sites';
    const id = `lookup:${name}`;
    const tab = tabs.get(id);
    if (tab) {
      void load(tab, url);
    } else {
      create(id, url, name).from = active;
    }
    message = '';
    active = id;
    update();
  }

  function close(id: string) {
    const tab = tabs.get(id);
    if (!tab) return;
    tabs.delete(id);
    parent.contentView.removeChildView(tab.view);
    tab.view.webContents.close();
    message = '';
    if (active === id) active = tab.from && tabs.has(tab.from) ? tab.from : '';
    update();
  }

  function act(action: ToolAction) {
    const tab = tabs.get(active);
    if (!tab) return;
    const { webContents: wc } = tab.view;
    if (action === 'back') wc.navigationHistory.goBack();
    else if (action === 'forward') wc.navigationHistory.goForward();
    else if (action === 'home' && tab.home) void load(tab, tab.home);
    else if (action === 'reload' && wc.getURL() && !tab.error) wc.reload();
    else if (action === 'reload') void load(tab, tab.url);
  }

  function place(next: Rect | null) {
    rect = next;
    update();
  }

  return { open, lookUp, close, act, place };
}
