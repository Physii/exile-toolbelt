import { wikiSearch } from '../shared/item.ts';
import { searchQuery, searchUrl } from '../shared/search.ts';
import { customId, isWebUrl, TOOLS } from '../shared/tools.ts';
import type {
  Catalog, CheckResult, Filter, Listing, ListingsPage, ListingStatus, Prices, Row, SearchForm, SearchPreset, Settings, SettingsPatch, ToolsState, UpdateState,
} from '../shared/types.ts';
import { $, api, drawIcons, el, errorText, format, icon, note, priceText } from './dom.ts';
import { setupNotes } from './notes.ts';
import { setupBar } from './bar.ts';
import { setupRegex } from './regex.ts';

const changeText = (n?: number) => (n == null ? '' : `${n > 0 ? '+' : ''}${n.toFixed(Math.abs(n) < 10 ? 1 : 0)}%`);

let settings: Settings;
let failedHotkeys: string[] = [];

async function save(patch: SettingsPatch) {
  ({ settings, failedHotkeys } = await api.saveSettings(patch));
}

// ---- Price check card, shared by the Price check tab and the in-game price panel ----

/** For an unidentified unique: which of the uniques it could be to search for. */
interface UniquePick { chosen?: string; choose: (name?: string) => void }

function checkCard(r: CheckResult, onClose?: () => void, pick?: UniquePick): HTMLElement {
  const item = r.item;
  const isUnknownUnique = !!item && item.rarity === 'Unique' && !item.identified;
  const rarity = item ? `r-${item.rarity.toLowerCase().replace('divination card', 'currency')}` : '';
  const best = r.exact[0];
  const facts = item && [
    item.baseType !== item.name && item.baseType, item.links >= 5 && `${item.links}-link`,
    item.gemLevel && `level ${item.gemLevel}`, item.quality && `${item.quality}% quality`,
    item.itemLevel && `item level ${item.itemLevel}`, item.corrupted && 'corrupted',
  ].filter(Boolean).join(', ');

  const card = el('div', { class: `card ${rarity}` },
    el('div', { class: 'card-head' },
      el('h2', {}, item?.name ?? 'No item found'),
      onClose && el('button', { class: 'plain', onclick: onClose, attrs: { 'aria-label': 'Close' } }, icon('close'))),
    facts ? el('p', { class: 'note' }, facts) : undefined,
    item && el('div', { class: 'seam', attrs: { 'aria-hidden': 'true' } }));

  if (best && item) {
    const values = r.exact.map((x) => x.chaos);
    const low = priceText(Math.min(...values), r.divineInChaos);
    const high = priceText(Math.max(...values), r.divineInChaos);
    card.append(el('p', { class: 'price' }, low === high ? low : `${low} to ${high}`));
    if (low.endsWith('div')) card.append(el('p', { class: 'note' }, `${format(best.chaos)} chaos`));
    if (item.stack > 1) {
      card.append(el('p', {}, `${item.stack.toLocaleString('en-US')} in this stack: ${priceText(best.chaos * item.stack, r.divineInChaos)}`));
    }
    if (best.change != null) card.append(el('p', { class: 'note' }, `${changeText(best.change)} over 7 days`));
    if (r.exact.length > 1) card.append(el('p', { class: 'note' }, 'The price depends on which version you have.'));
    if (best.lowConfidence) card.append(el('p', { class: 'note' }, 'Few of these are for sale, so check the price on the trade site.'));
  } else if (r.other.length) {
    card.append(el('p', {}, item?.viscera ? 'Average price of parts with each stat:'
      : isUnknownUnique ? (pick ? 'Uniques on this base. Pick one to search for it:' : 'Uniques on this base:')
        : 'No price for this exact version. These are the closest:'));
  }

  // An unidentified unique lists every unique on its base with its art, so it can be matched to the item by eye.
  const variants = [...(r.exact.length > 1 ? r.exact : []), ...r.other].slice(0, isUnknownUnique ? undefined : 6);
  if (variants.length) {
    const label = (v: Row) => (isUnknownUnique ? v.name : v.detail) || v.name;
    card.append(el('ul', { class: isUnknownUnique ? 'uniques' : undefined }, ...variants.map((v) => {
      const name = el('span', {}, label(v));
      if (isUnknownUnique && v.icon) name.prepend(el('img', { attrs: { src: v.icon, alt: '', loading: 'lazy' } }));
      const parts = [name, el('span', {}, priceText(v.chaos, r.divineInChaos))];
      if (!isUnknownUnique || !pick || r.exact.length) return el('li', {}, ...parts);
      // Pressing the chosen one again goes back to searching for unidentified ones.
      const chosen = pick.chosen === v.name;
      return el('li', {}, el('button', {
        class: 'pick', attrs: { 'aria-pressed': String(chosen), title: chosen ? 'Search unidentified ones again' : `Search for ${v.name}` },
        onclick: () => pick.choose(chosen ? undefined : v.name),
      }, ...parts));
    })));
  }
  if (r.message) card.append(el('p', {}, r.message));

  if (r.loading) card.append(el('p', { class: 'note' }, 'Checking price…'));
  const { tradeUrl, wikiUrl } = r;
  if (tradeUrl && wikiUrl && !r.search) {
    card.append(el('div', { class: 'actions' },
      el('button', { class: 'primary', onclick: () => void api.lookUp(tradeUrl) }, 'Open trade site'),
      el('button', { onclick: () => void api.lookUp(wikiUrl) }, 'Open wiki')));
  }
  return card;
}

// ---- In-game price panel: price and search filters, then live listings once you search ----

const STATUSES: [ListingStatus, string][] = [
  ['securable', 'Instant buyout'], ['available', 'Buyout or in person'], ['any', 'Any, even offline'],
];
let listingStatus: ListingStatus = 'securable';
const BULK_STATUSES: [ListingStatus, string][] = [['available', 'Online sellers'], ['any', 'Any, even offline']];

function filterRow(f: Filter, search: () => void): HTMLElement {
  const box = el('input', { type: 'checkbox', attrs: { 'aria-label': f.label } });
  box.checked = f.on;
  const row = el('div', { class: f.on ? 'filter on' : 'filter' });
  const setOn = (on: boolean) => {
    f.on = box.checked = on;
    row.classList.toggle('on', on);
  };
  box.addEventListener('change', () => setOn(box.checked));

  const limit = (key: 'min' | 'max') => {
    const input = el('input', {
      class: 'limit', attrs: { inputmode: 'decimal', placeholder: key, 'aria-label': `${key === 'min' ? 'Lowest' : 'Highest'} value for ${f.label}` },
    });
    input.value = f[key] === undefined ? '' : String(f[key]);
    input.addEventListener('focus', () => input.select());
    input.addEventListener('input', () => {
      const text = input.value.trim();
      const value = Number(text);
      const isValid = !text || Number.isFinite(value);
      input.classList.toggle('bad', !isValid);
      f[key] = text && isValid ? value : undefined;
      setOn(true);
    });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') search(); });
    return input;
  };

  const tags = [
    f.tier && el('span', { class: f.tier === 1 ? 'tag top' : 'tag' }, `Tier ${f.tier}`),
    ...f.tags.map((t) => el('span', { class: 'tag' }, t)),
    f.roll && el('span', { class: 'tag' }, `Rolls ${f.roll}`),
  ].filter((t): t is HTMLSpanElement => !!t);
  row.append(
    el('label', {}, box, el('span', {}, f.label, el('span', { class: 'tags' }, ...tags))),
    ...(f.flag ? [] : [limit('min'), limit('max')]));
  return row;
}

const ago = (time: string) => {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(time)) / 60_000));
  if (!Number.isFinite(minutes)) return '';
  if (minutes < 60) return `${minutes}m ago`;
  return minutes < 48 * 60 ? `${Math.round(minutes / 60)}h ago` : `${Math.round(minutes / 1440)}d ago`;
};

function listingRow(l: Listing): HTMLElement {
  return el('tr', {},
    el('td', {}, el('strong', {}, l.price), l.count > 1 && el('span', { class: 'note' }, ` ×${l.count}`),
      l.note && el('div', { class: 'note' }, l.note)),
    el('td', {}, l.detail, l.corrupted && el('span', { class: 'corrupted' }, ' Corrupted')),
    el('td', {}, ago(l.listed)),
    el('td', { class: `seller-${l.seller.toLowerCase()}` }, l.seller));
}

/** Nothing is searched until the user asks. `fit` resizes the panel after its content changes. */
function searchForm(form: SearchForm, check: () => CheckResult, fit: () => void) {
  let preset: SearchPreset | undefined = form.presets[0];
  let have: 'chaos' | 'divine' = form.bulk === 'chaos' ? 'divine' : 'chaos';
  let showExtra = false;
  let waiting = false; // for the league
  let request = 0;
  const body = el('div', { class: 'filters' });
  const message = el('p', { class: 'note', attrs: { role: 'status' } });
  const table = el('div', { class: 'listing-table' });
  const slot = el('div', { class: 'listings' }, message, table);
  slot.hidden = true;
  const status = (text: string, isError = false) => {
    message.textContent = text;
    message.classList.toggle('error', isError);
  };
  const searchButton = el('button', { class: 'primary', onclick: () => void search() }, 'Search');

  const showPage = (first: ListingsPage, detail: string) => {
    if (!first.listings.length) {
      status(first.total && !first.more ? 'No listings match in this currency. Try the other one.' : 'Nothing for sale has everything you ticked. Untick what matters least, or lower its number, then press Search again.');
      return;
    }
    const rows = el('tbody', {}, ...first.listings.map(listingRow));
    const more = el('button', { class: 'more-listings' }, 'More');
    let id = first.id;
    more.hidden = !first.more;
    more.addEventListener('click', async () => {
      const current = request;
      more.disabled = true;
      status('Loading more…');
      try {
        const page = await api.moreListings(id);
        if (current !== request) return;
        id = page.id;
        rows.append(...page.listings.map(listingRow));
        more.hidden = !page.more;
        status(count);
      } catch (err) {
        if (current === request) status(errorText(err), true);
      } finally {
        more.disabled = false;
      }
    });
    const count = `${first.total.toLocaleString('en-US')}${first.total >= 10000 ? ' or more' : ''} found, cheapest first`;
    status(count);
    table.replaceChildren(el('table', {},
      el('thead', {}, el('tr', {}, ...['Price', detail, 'Listed', 'Seller'].map((h) => el('th', {}, h)))), rows), more);
  };

  async function search() {
    const { league, loading, item } = check();
    const current = ++request;
    slot.hidden = false;
    table.replaceChildren();
    table.scrollTop = 0;
    fit();
    waiting = !league && !!loading;
    if (waiting) {
      status('Finding the current league…');
      return;
    }
    if (!league) {
      status('The current league isn\'t known yet. Enter your league in Settings to search anyway.', true);
      return;
    }
    status('Searching…');
    searchButton.disabled = true;
    try {
      const page = await api.searchListings(form.bulk
        ? { kind: 'bulk', league, want: form.bulk, have, status: listingStatus === 'any' ? 'any' : 'online' }
        : { kind: 'items', league, query: searchQuery(preset!, listingStatus) });
      if (current === request) showPage(page, form.bulk ? 'Stock' : item?.rarity === 'Gem' ? 'Gem level' : 'Item level');
    } catch (err) {
      if (current === request) status(errorText(err), true);
    } finally {
      if (current === request) searchButton.disabled = false;
    }
  }

  /** The listings shown are for something else now. */
  const clear = () => {
    request++;
    waiting = false;
    searchButton.disabled = false;
    slot.hidden = true;
  };

  /** A row of buttons where one is on. */
  const choices = <T>(options: [string, T][], chosen: T, pick: (value: T) => void, label: string) => {
    const row = el('div', { class: 'switch presets', attrs: { role: 'group', 'aria-label': label } });
    row.append(...options.map(([name, value]) => {
      const button: HTMLButtonElement = el('button', {
        attrs: { 'aria-pressed': String(value === chosen) },
        onclick: () => {
          for (const b of row.children) b.setAttribute('aria-pressed', String(b === button));
          clear();
          pick(value);
          render();
        },
      }, name);
      return button;
    }));
    return row;
  };

  const render = () => {
    if (!preset) {
      body.replaceChildren(el('p', { class: 'note' }, 'Offers from players selling this in bulk. Very cheap ones are often bait, so compare a few.'));
      fit();
      return;
    }
    const chips = preset.filters.filter((f) => f.chip).map((f) => {
      const button: HTMLButtonElement = el('button', {
        class: 'chip', attrs: { 'aria-pressed': String(f.on) },
        onclick: () => {
          f.on = !f.on;
          button.setAttribute('aria-pressed', String(f.on));
        },
      }, f.label);
      return button;
    });
    const rows = preset.filters.filter((f) => !f.chip);
    const extra = rows.filter((f) => f.extra);
    const visible = showExtra ? rows : rows.filter((f) => !f.extra || f.on);
    const tick = (label: string, change: () => void) => el('button', { class: 'plain tick', onclick: () => { change(); render(); } }, label);
    body.replaceChildren(
      el('div', { class: 'chips' }, el('span', { class: 'target' }, preset.title ?? preset.categoryName ?? preset.type ?? ''), ...chips),
      ...(rows.length > 1 ? [el('div', { class: 'ticks' },
        tick('Tick all', () => { for (const f of rows) if (!f.extra) f.on = true; }),
        tick('Untick all', () => { for (const f of rows) f.on = false; }))] : []),
      ...visible.map((f) => filterRow(f, () => { if (!searchButton.disabled) void search(); })),
      ...(extra.length ? [el('button', {
        class: 'plain more', onclick: () => { showExtra = !showExtra; render(); },
      }, showExtra ? 'Show fewer' : `Show ${extra.length} more`)] : []),
      ...(form.unknown.length ? [el('p', { class: 'note' }, `Can't search for: ${form.unknown.join('; ')}`)] : []));
    fit();
  };

  const tabs = form.bulk
    ? form.bulk !== 'chaos' && form.bulk !== 'divine' && choices([['Pay with chaos', 'chaos'], ['Pay with divines', 'divine']],
      have, (value) => { have = value as typeof have; }, 'What to pay with')
    : form.presets.length > 1 && choices(form.presets.map((p) => [p.name, p]), preset, (value) => {
      preset = value;
      showExtra = false;
    }, 'What to search for');

  const select = el('select', { attrs: { 'aria-label': 'Which listings to show' } });
  select.append(...(form.bulk ? BULK_STATUSES : STATUSES).map(([value, label]) => new Option(label, value)));
  select.value = form.bulk && listingStatus !== 'any' ? 'available' : listingStatus;
  select.addEventListener('change', () => {
    listingStatus = select.value as ListingStatus;
    clear(); // press Search to use the new choice
    fit();
  });

  const about = el('div', { class: 'about-listings' },
    el('p', { class: 'note' }, 'Live listings use the trade site\'s web API, without signing in. GGG doesn\'t support apps using it and its rules don\'t officially allow it, so use it at your own risk.'),
    el('button', {
      onclick: () => {
        about.hidden = true;
        fit();
        void save({ readListingsNote: true }).catch((err) => console.error(err));
      },
    }, 'Got it'));
  about.hidden = !settings || settings.readListingsNote;

  const openInTools = () => {
    const { league, tradeUrl } = check();
    const link = preset && league ? searchUrl(preset, league, listingStatus) : tradeUrl;
    if (link) void api.lookUp(link);
  };

  const unidentified = preset;
  render();
  return {
    slot, body,
    /** Searches for one unique an unidentified item could be, by name, or for unidentified ones again. */
    searchUnique: (name?: string) => {
      if (!unidentified) return;
      clear();
      preset = name
        ? { ...unidentified, title: name, filters: unidentified.filters.filter((f) => f.path?.[1] !== 'identified') }
        : unidentified;
      showExtra = false;
      render();
      void search();
    },
    /** Call this when the league may have arrived. */
    update: () => { if (waiting) void search(); },
    /** Call this when another item replaces this one. */
    stop: () => { request++; },
    parts: [
      ...(tabs ? [tabs] : []), body,
      el('div', { class: 'search-bar' }, searchButton, select, el('button', {
        class: 'plain', title: 'Open this on the trade site, in the Tools tab', onclick: openInTools,
      }, 'Open in Tools')),
      about, slot,
    ],
  };
}

function setupPopup() {
  const popup = $('popup');
  popup.hidden = false;
  const head = el('div', { class: 'popup-head' });
  let id: number | undefined;
  let latest: CheckResult;
  let form: ReturnType<typeof searchForm> | undefined;
  let chosen: string | undefined;
  void api.getSettings().then((s) => { settings = s.settings; });

  /** Fits the window to its content, or makes it as tall as the game once there are listings. */
  const fit = () => {
    const hasListings = !!form && !form.slot.hidden;
    popup.classList.toggle('tall', !!form);
    popup.classList.toggle('results', hasListings);
    if (hasListings) {
      void api.popupSize(null);
      return;
    }
    const style = getComputedStyle(popup);
    const edges = [style.paddingTop, style.paddingBottom, style.borderTopWidth, style.borderBottomWidth];
    const shown = ([...popup.children] as HTMLElement[]).filter((c) => !c.hidden);
    const gaps = form ? parseFloat(style.rowGap) * (shown.length - 1) : 0;
    // The filters scroll when they don't fit, so count all of them, not only the part on screen.
    const content = shown.reduce((sum, c) => sum + (c === form?.body ? c.scrollHeight : c.getBoundingClientRect().height), 0);
    void api.popupSize(edges.reduce((sum, v) => sum + parseFloat(v), content + gaps));
  };
  let width = innerWidth;
  window.addEventListener('resize', () => {
    if (innerWidth === width) return;
    width = innerWidth; // text wraps differently now
    if (latest) fit();
  });

  const showHead = () => {
    const choose = (name?: string) => {
      chosen = name;
      showHead();
      form?.searchUnique(name);
    };
    head.replaceChildren(checkCard(latest, () => void api.hide(), form && { chosen, choose }));
  };

  api.onCheck((r) => {
    latest = r;
    // The price arrives after the filters. Don't reset any the user has already changed.
    if (r.id === undefined || r.id !== id) {
      id = r.id;
      chosen = undefined;
      form?.stop();
      form = undefined;
      form = r.search && searchForm(r.search, () => latest, () => { if (form) fit(); });
      popup.replaceChildren(head, ...(form?.parts ?? []));
    }
    showHead();
    fit();
    form?.update();
  });
}

// ---- Tabs ----

let tab = '';
/** Tabs that read their files again when they're shown. */
const refresh: Record<string, () => void> = {};
function showTab(name: string) {
  tab = name;
  refresh[name]?.();
  for (const s of document.querySelectorAll('main > section')) s.classList.toggle('on', s.id === name);
  for (const b of document.querySelectorAll<HTMLElement>('nav button')) {
    b.setAttribute('aria-selected', String(b.dataset.tab === name));
  }
  $('tip').hidden = true;
  placeTool();
}

// ---- Market ----

const WATCHLIST = 'watchlist';
let catalog: Catalog | undefined;
let category = 'Currency';
let heat = false;
let sort: { key: 'name' | 'chaos' | 'change' | 'traded'; dir: 1 | -1 } = { key: 'chaos', dir: -1 };
let marketData: { rows: { row: Row; type: string }[]; divine?: number; note: string } = { rows: [], note: '' };
let marketRequest = 0;

const watchKey = (type: string, r: { name: string; detail?: string }) => `${type}|${r.name}|${r.detail ?? ''}`;

function renderCategories() {
  const button = (type: string, ...label: (Node | string)[]) => el('button', {
    onclick: () => { category = type; renderCategories(); void loadMarket(true); },
    attrs: { 'aria-current': String(type === category) },
  }, ...label);
  const out: Node[] = [button(WATCHLIST, icon('star'), 'Watchlist')];
  let group = '';
  for (const c of catalog?.categories ?? []) {
    if (c.group !== group) out.push(el('h3', {}, (group = c.group)));
    out.push(button(c.type, c.label));
  }
  $('categories').replaceChildren(...out);
}

async function loadMarket(changedList = false) {
  const request = ++marketRequest;
  if (changedList) $('market-out').scrollTop = 0;
  $('market-out').classList.add('loading');
  try {
    if (!catalog) {
      catalog = await api.catalog();
      renderCategories();
      fillLeagues();
    }
    const watched = settings.watchlist;
    const types = category === WATCHLIST ? [...new Set(watched.map((w) => w.type))] : [category];
    const results = await Promise.allSettled(types.map((t) => api.prices(t)));
    if (request !== marketRequest) return;
    const failed = results.filter((r) => r.status === 'rejected');
    if (failed.length && failed.length === results.length) throw failed[0].reason;

    const loaded = results.flatMap((r, i) => (r.status === 'fulfilled' ? [{ type: types[i], data: r.value as Prices }] : []));
    let rows = loaded.flatMap(({ type, data }) => data.rows.map((row) => ({ row, type })));
    if (category === WATCHLIST) {
      const keys = new Set(watched.map((w) => watchKey(w.type, w)));
      rows = rows.filter(({ row, type }) => keys.has(watchKey(type, row)));
    }
    const oldest = Math.min(...loaded.map((l) => l.data.fetchedAt));
    const time = new Date(oldest).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const warnings = [
      loaded.some((l) => l.data.stale) && `poe.ninja isn't answering. Showing prices from ${time}.`,
      failed.length && `${failed.length} of ${results.length} lists didn't load.`,
    ].filter(Boolean).join(' ');
    marketData = { rows, divine: loaded[0]?.data.divineInChaos, note: warnings || (loaded.length ? `Updated ${time}.` : '') };
    if (marketData.divine) $('divine').textContent = `1 div = ${format(marketData.divine)} chaos`;
    $('league').textContent = settings.league || catalog.leagues[0] || '';
    renderMarket(!!warnings);
  } catch (err) {
    if (request !== marketRequest) return;
    marketData = { rows: [], note: '' };
    note('market-note', errorText(err), true);
    $('market-out').replaceChildren(el('div', { class: 'empty' },
      el('button', { onclick: () => void loadMarket() }, 'Try again')));
  } finally {
    if (request === marketRequest) $('market-out').classList.remove('loading');
  }
}

function sparkline(data: (number | null)[] = []): Node | undefined {
  const pts = data.map((v, i) => ({ v, i })).filter((p): p is { v: number; i: number } => p.v != null);
  if (pts.length < 2) return undefined;
  const min = Math.min(...pts.map((p) => p.v));
  const span = Math.max(...pts.map((p) => p.v)) - min || 1;
  const [W, H] = [84, 26];
  const xy = pts.map((p) => [4 + (p.i / (data.length - 1)) * (W - 8), H - 4 - ((p.v - min) / span) * (H - 8)]);
  const make = (tag: string, attrs: Record<string, string | number>) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    return node;
  };
  const svg = make('svg', { width: W, height: H, 'aria-hidden': 'true' });
  const [x, y] = xy[xy.length - 1];
  svg.append(
    make('path', { class: 'spark-line', d: `M${xy.map((p) => p.map((n) => n.toFixed(1)).join(' ')).join('L')}` }),
    make('circle', { class: 'spark-dot', cx: x, cy: y, r: 2.5 }));
  return svg;
}

function renderMarket(warn = false) {
  const { divine } = marketData;
  const q = $<HTMLInputElement>('search').value.trim().toLowerCase();
  const showLow = $<HTMLInputElement>('low').checked || category === WATCHLIST;
  const traded = (r: Row) => r.volume ?? r.listings ?? 0;
  const matching = marketData.rows.filter(({ row }) => `${row.name} ${row.detail ?? ''}`.toLowerCase().includes(q));
  const list = matching.filter(({ row }) => showLow || !row.lowConfidence);
  const hidden = matching.length - list.length;
  $('view-table').setAttribute('aria-pressed', String(!heat));
  $('view-heat').setAttribute('aria-pressed', String(heat));

  const out = $('market-out');
  if (!list.length) {
    note('market-note', marketData.note, warn);
    const text = category === WATCHLIST && !settings.watchlist.length ? 'Your watchlist is empty. Click the star next to any item to add it.'
      : hidden ? `${hidden} thinly traded items are hidden. Turn on "Show thinly traded" to see them.`
        : q ? 'Nothing matches your search.' : 'No prices here for this league.';
    out.replaceChildren(el('p', { class: 'empty' }, text));
    return;
  }

  const max = heat ? 80 : 200;
  if (heat) list.sort((a, b) => traded(b.row) - traded(a.row));
  else {
    const value = (r: Row) => (sort.key === 'traded' ? traded(r) : sort.key === 'name' ? 0 : r[sort.key] ?? -Infinity);
    list.sort((a, b) => {
      if (sort.key === 'name') return sort.dir * a.row.name.localeCompare(b.row.name);
      const [x, y] = [value(a.row), value(b.row)];
      return x === y ? 0 : sort.dir * (x < y ? -1 : 1);
    });
  }
  const counts = [
    list.length > max ? `Showing ${max} of ${list.length.toLocaleString('en-US')} items.` : `${list.length} items.`,
    hidden && `${hidden.toLocaleString('en-US')} thinly traded hidden.`, marketData.note,
  ].filter(Boolean).join(' ');
  note('market-note', counts, warn);
  const visible = list.slice(0, max);
  out.replaceChildren(...(heat ? heatmap(visible, divine) : [priceTable(visible, divine)]));
}

const openWiki = (r: Row) => void api.lookUp(wikiSearch(r.name.replace(/^Foulborn /, '').replace(/ \(.*\)$/, '')));

function priceTable(list: typeof marketData.rows, divine?: number): HTMLElement {
  const head = (key: typeof sort.key, label: string, left = false) => {
    const active = sort.key === key;
    const th = el('th', { class: left ? 'left' : '' }, el('button', {
      onclick: () => {
        sort = { key, dir: active ? (sort.dir === 1 ? -1 : 1) : key === 'name' ? 1 : -1 };
        renderMarket();
      },
    }, label, active && icon(sort.dir < 0 ? 'down' : 'up')));
    if (active) th.setAttribute('aria-sort', sort.dir < 0 ? 'descending' : 'ascending');
    return th;
  };
  const watched = new Set(settings.watchlist.map((w) => watchKey(w.type, w)));
  const usesVolume = list.some(({ row }) => row.volume != null);
  const usesListings = list.some(({ row }) => row.listings != null);
  const tradedLabel = usesVolume && usesListings ? 'Volume or listings' : usesVolume ? 'Volume (chaos)' : 'Listings';

  const body = list.map(({ row, type }) => {
    const key = watchKey(type, row);
    const on = watched.has(key);
    const star = el('button', {
      attrs: { 'aria-pressed': String(on), 'aria-label': `${on ? 'Remove' : 'Add'} ${row.name} ${on ? 'from' : 'to'} watchlist` },
      onclick: async () => {
        const others = settings.watchlist.filter((w) => watchKey(w.type, w) !== key);
        await save({ watchlist: on ? others : [...others, { type, name: row.name, detail: row.detail }] });
        if (category === WATCHLIST) void loadMarket();
        else renderMarket();
      },
    }, icon('star'));
    const main = priceText(row.chaos, divine);
    const second = main.endsWith('div') ? `${format(row.chaos)} chaos` : '';
    const trend = (row.change ?? 0) > 0 ? 'up' : (row.change ?? 0) < 0 ? 'down' : '';
    return el('tr', { class: `${row.lowConfidence ? 'low ' : ''}${trend}` },
      el('td', { class: 'star' }, star),
      el('td', { class: 'left' }, el('div', { class: 'item' },
        row.icon ? el('img', { attrs: { src: row.icon, alt: '', loading: 'lazy' } }) : undefined,
        el('div', {},
          el('button', { class: 'plain', title: 'Find on the wiki', onclick: () => openWiki(row) }, row.name),
          row.detail ? el('small', {}, row.detail) : undefined))),
      el('td', { class: 'amount' }, main, second ? el('small', {}, second) : undefined),
      el('td', { class: 'change' }, changeText(row.change)),
      el('td', {}, sparkline(row.spark)),
      el('td', {}, format(row.volume ?? row.listings ?? 0)));
  });
  return el('table', {},
    el('thead', {}, el('tr', {},
      el('th', {}), head('name', 'Item', true), head('chaos', 'Price'), head('change', '7 days'),
      el('th', { attrs: { 'aria-label': '7-day trend' } }), head('traded', tradedLabel))),
    el('tbody', {}, ...body));
}

/** Diverging steps: 2%, 10% and 25% moves either way. */
function heatStep(change = 0): number {
  const size = Math.abs(change);
  return Math.sign(change) * (size < 2 ? 0 : size < 10 ? 1 : size < 25 ? 2 : 3);
}

function heatmap(list: typeof marketData.rows, divine?: number): HTMLElement[] {
  const tip = $('tip');
  const tiles = list.map(({ row }) => {
    const tile = el('button', { class: `b${heatStep(row.change)}`, onclick: () => openWiki(row) },
      el('b', {}, changeText(row.change) || 'No trend'), el('span', {}, row.name));
    const show = () => {
      const amount = row.volume != null ? `${format(row.volume)} chaos traded` : `${format(row.listings ?? 0)} listed`;
      tip.replaceChildren(el('b', {}, priceText(row.chaos, divine)), row.name, row.detail ? ` (${row.detail})` : '',
        el('br'), `${changeText(row.change) || 'No trend'} over 7 days`, el('br'), amount);
      tip.hidden = false;
      const at = tile.getBoundingClientRect();
      const below = at.bottom + 6 + tip.offsetHeight < innerHeight;
      tip.style.left = `${Math.max(4, Math.min(at.left, innerWidth - tip.offsetWidth - 8))}px`;
      tip.style.top = `${below ? at.bottom + 6 : at.top - tip.offsetHeight - 6}px`;
    };
    const hide = () => { tip.hidden = true; };
    tile.addEventListener('pointerenter', show);
    tile.addEventListener('focus', show);
    tile.addEventListener('pointerleave', hide);
    tile.addEventListener('blur', hide);
    return tile;
  });
  const swatches = [-3, -2, -1, 0, 1, 2, 3].map((s) => el('i', { class: `b${s}` }));
  return [
    el('div', { class: 'legend' }, '7-day change, most traded first', el('span', {}, 'Down 25%+'), ...swatches, el('span', {}, 'Up 25%+')),
    el('div', { class: 'heat' }, ...tiles),
  ];
}

function setupMarket() {
  $('search').addEventListener('input', () => renderMarket());
  $('low').addEventListener('change', () => renderMarket());
  $('view-table').addEventListener('click', () => { heat = false; renderMarket(); });
  $('view-heat').addEventListener('click', () => { heat = true; renderMarket(); });
  $('market-out').addEventListener('scroll', () => { $('tip').hidden = true; });
  renderCategories();
  void loadMarket();
  setInterval(() => { if (tab === 'market' && !document.hidden) void loadMarket(); }, 2 * 60 * 1000); // only downloads prices that have expired
}

// ---- Tools: real sites, each keeping its own page open ----

let toolsState: ToolsState = {
  active: '', open: [], pages: [], url: '', title: '', loading: false, canGoBack: false, canGoForward: false, hasHome: false,
};

/** The page is drawn above this one, so it has to follow the space left for it. */
function placeTool() {
  const r = $('tool-slot').getBoundingClientRect();
  void api.toolsBounds(tab === 'tools' && r.width > 0
    ? { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) } : null);
}

function openTool(id: string) {
  api.openTool(id).catch((err) => note('tools-note', errorText(err), true));
}

function renderTools() {
  const { active, open, pages } = toolsState;
  const button = (id: string, name: string, title = '') => el('button', {
    class: open.includes(id) ? 'open' : '', title, attrs: { 'aria-pressed': String(id === active) }, onclick: () => openTool(id),
  }, name);
  const remove = (label: string, onclick: () => void) =>
    el('button', { class: 'plain', onclick, attrs: { 'aria-label': label } }, icon('close'));
  $('tool-list').replaceChildren(
    ...TOOLS.map((t) => button(t.id, t.name)),
    ...settings.links.map((link) => el('span', { class: 'closable' }, button(customId(link.text), link.name, link.text),
      remove(`Remove ${link.name}`, async () => {
        try {
          await save({ links: settings.links.filter((l) => l.text !== link.text) });
          await api.closeTool(customId(link.text));
        } catch (err) {
          note('tools-note', errorText(err), true);
        }
        renderTools();
      }))));
  $('page-list').hidden = !pages.length;
  $('page-list').replaceChildren(el('span', { class: 'note' }, 'Pages'), ...pages.map((p) => el('span', { class: 'closable' },
    button(p.id, p.name, p.name), remove(`Close ${p.name}`, () => void api.closeTool(p.id)))));
}

function setupTools() {
  const form = $<HTMLFormElement>('tool-form');
  const name = $<HTMLInputElement>('tool-name');
  const address = $<HTMLInputElement>('tool-url');
  for (const action of ['back', 'forward', 'reload', 'home'] as const) {
    $(`tool-${action}`).addEventListener('click', () => void api.toolAction(action));
  }
  $('tool-external').addEventListener('click', () => void api.openExternal(toolsState.url));
  $('tool-add').addEventListener('click', () => {
    form.hidden = !form.hidden;
    if (form.hidden) return;
    const isPage = !!toolsState.url && !toolsState.hasHome; // offer to keep the page they're looking at
    name.value = isPage ? toolsState.title.slice(0, 28) : '';
    address.value = isPage ? toolsState.url : '';
    name.focus();
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = address.value.trim();
    const full = /^https?:\/\//i.test(text) ? text : `https://${text}`;
    if (!isWebUrl(full)) {
      note('tools-note', 'That address doesn\'t work. Try one like example.com.', true);
      return;
    }
    const url = new URL(full).href;
    try {
      if (!settings.links.some((l) => l.text === url)) await save({ links: [...settings.links, { name: name.value.trim(), text: url }] });
      form.hidden = true;
      openTool(customId(url));
    } catch (err) {
      note('tools-note', errorText(err), true);
    }
  });

  const update = () => {
    const s = toolsState;
    renderTools();
    $<HTMLButtonElement>('tool-back').disabled = !s.canGoBack;
    $<HTMLButtonElement>('tool-forward').disabled = !s.canGoForward;
    $<HTMLButtonElement>('tool-home').disabled = !s.hasHome;
    for (const id of ['tool-reload', 'tool-external']) $<HTMLButtonElement>(id).disabled = !s.url;
    $('tool-title').textContent = s.title;
    note('tools-note', s.error ?? (s.message || (s.loading ? 'Loading…' : '')), !!s.error);
    $('tool-slot').querySelector('p')!.textContent = s.error ? 'Reload the page, or open it in your browser.'
      : s.active ? '' : 'Pick a tool above. Each one keeps its place when you switch.';
  };
  update();
  api.onTools((s) => {
    toolsState = s;
    update();
  });
  new ResizeObserver(placeTool).observe($('tool-slot'));
  new ResizeObserver(placeTool).observe($('tool-list'));
  new ResizeObserver(placeTool).observe($('page-list'));
  new ResizeObserver(placeTool).observe(form);
}

// ---- Price check tab, settings ----

function setupCheck() {
  $('check-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('check-out').replaceChildren(el('p', { class: 'note' }, 'Checking…'));
    const text = $<HTMLTextAreaElement>('check-text').value;
    const result = await api.checkText(text);
    if (!result.item) result.message = 'This isn\'t an item. Copy one in game with Ctrl+C, then paste it here.';
    $('check-out').replaceChildren(checkCard(result));
  });
}

function fillLeagues() {
  const input = $<HTMLInputElement>('set-league');
  const leagues = catalog?.leagues ?? [];
  input.placeholder = leagues[0] ? `Current league (${leagues[0]})` : 'Current league';
  $('leagues').replaceChildren(...leagues.map((l) => new Option(l, l)));
}

function showHotkeys() {
  const { check, panel } = settings.hotkeys;
  $('check-hint').textContent = check ? `Faster in game: hover an item and press ${check}. Click anywhere else to close the price.` : '';
  $('hide').title = panel ? `Hide (${panel})` : 'Hide';
  if (failedHotkeys.length) {
    note('settings-note', `${failedHotkeys.join(', ')} didn't work. Another app may be using it, or it isn't a valid hotkey.`, true);
  }
}

function showUpdate(s: UpdateState) {
  const box = $('update-box');
  const action = $<HTMLButtonElement>('update-action');
  const check = $<HTMLButtonElement>('update-check');
  const when = s.checkedAt ? ` Checked at ${new Date(s.checkedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.` : '';
  const [title, text, button] = ({
    idle: ['Checking for updates soon', `You have version ${s.version}.`, ''],
    checking: ['Checking for updates…', `You have version ${s.version}.`, ''],
    current: ['Up to Date!', `You have the latest version, ${s.version}.${when}`, ''],
    available: [`Version ${s.latest} is out`, `You have ${s.version}. Updating takes a minute, then Toolbelt opens again.`, 'Update now'],
    downloading: [`Downloading version ${s.latest}… ${s.percent ?? 0}%`, 'It installs when Toolbelt closes.', ''],
    ready: [`Version ${s.latest} is ready`, 'It installs when you quit Toolbelt, or restart now. It only takes a moment.', 'Restart now'],
    error: ['Update problem', s.error ?? 'Something went wrong.', s.latest ? 'Try again' : ''],
    dev: ['Updates are off', 'Toolbelt only checks for updates when it\'s installed.', ''],
  } as const)[s.status];
  box.className = `update-box ${s.status}`;
  $('update-title').textContent = title;
  $('update-text').textContent = text;
  action.textContent = button;
  action.hidden = !button;
  check.disabled = ['checking', 'downloading', 'ready', 'dev'].includes(s.status);
  // A dot on the Settings tab when there's something to do.
  document.querySelector('[data-tab=settings]')?.classList.toggle('badge', s.status === 'available' || s.status === 'ready');
}

function setupUpdates() {
  const select = $<HTMLSelectElement>('set-updates');
  select.value = settings.updates === 'auto' ? 'auto' : 'ask';
  select.addEventListener('change', () => {
    save({ updates: select.value === 'auto' ? 'auto' : 'ask' }).catch((err) => note('settings-note', errorText(err), true));
  });
  const run = (call: () => Promise<UpdateState>) => {
    call().then(showUpdate, (err) => note('settings-note', errorText(err), true));
  };
  $('update-check').addEventListener('click', () => run(api.checkUpdate));
  $('update-action').addEventListener('click', () => {
    const status = $('update-box').classList;
    if (status.contains('ready')) void api.installUpdate();
    else if (status.contains('error')) run(api.checkUpdate);
    else run(api.downloadUpdate);
  });
  api.onUpdate(showUpdate);
  run(api.getUpdate);
}

function setupSettings() {
  const value = (id: string) => $<HTMLInputElement>(id);
  setupUpdates();
  fillLeagues();
  value('set-league').value = settings.league;
  value('set-opacity').value = String(Math.round(settings.opacity * 100));
  value('set-panel').value = settings.hotkeys.panel;
  value('set-check').value = settings.hotkeys.check;
  value('set-wiki').value = settings.hotkeys.wiki;
  value('set-bar').value = settings.hotkeys.bar;
  value('set-hide-away').checked = settings.hideOnClickAway;
  $('set-hide-away').addEventListener('change', () => {
    save({ hideOnClickAway: value('set-hide-away').checked }).catch((err) => note('settings-note', errorText(err), true));
  });
  showHotkeys();
  // Changes as you drag it, so you can see the difference over the game.
  let opacityTimer = 0;
  $('set-opacity').addEventListener('input', () => {
    clearTimeout(opacityTimer);
    opacityTimer = window.setTimeout(() => {
      save({ opacity: Number(value('set-opacity').value) / 100 }).catch((err) => note('settings-note', errorText(err), true));
    }, 60);
  });
  $('settings-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await save({
        league: value('set-league').value.trim(),
        opacity: Number(value('set-opacity').value) / 100,
        hotkeys: {
          panel: value('set-panel').value.trim(), check: value('set-check').value.trim(),
          wiki: value('set-wiki').value.trim(), bar: value('set-bar').value.trim(),
        },
      });
      note('settings-note', 'Settings saved.');
      showHotkeys();
      catalog = undefined;
      void loadMarket();
    } catch (err) {
      note('settings-note', errorText(err), true);
    }
  });
}

// ---- Start ----

async function start() {
  drawIcons();
  if (location.hash === '#bar') {
    await setupBar();
    return;
  }
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') void api.hide(); });
  if (location.hash === '#check') {
    setupPopup();
    return;
  }
  ({ settings, failedHotkeys } = await api.getSettings());
  $('panel').hidden = false;
  $('hide').addEventListener('click', () => void api.hide());
  for (const b of document.querySelectorAll<HTMLElement>('nav button')) b.addEventListener('click', () => showTab(b.dataset.tab!));
  api.onShowTab(showTab);
  setupTools();
  setupCheck();
  refresh.regex = setupRegex();
  refresh.notes = setupNotes();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh[tab]?.(); });
  setupSettings();
  setupMarket();
  if (!tab) showTab('market');
}

void start();
