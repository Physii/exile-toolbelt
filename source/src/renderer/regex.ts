// The Regex tab: a search builder for each kind of item, with saved searches in folders.
import { nameOf, parentOf } from '../shared/note-paths.ts';
import {
  buildRegex, canBeOn, FOLDERS, labelOf, MAX_SEARCH, newState, readState, saveState, TARGETS, wouldMatch,
  type RegexData, type RegexFilter, type RegexOption, type RegexPool, type RegexState,
} from '../shared/regex.ts';
import { canPaste, MAX_GROUPS, MAX_SEARCHES } from '../shared/quick-bar.ts';
import type { QuickGroup, Settings } from '../shared/types.ts';
import { $, api, copyFrom, el, errorText, note, pasteFrom, priceText } from './dom.ts';
import { setupLibrary, type Library } from './library.ts';

const PASTE_TITLE = 'Types this into the search box of your open stash or vendor in game';

/** Returns a function that picks up changes made outside Toolbelt. */
export function setupRegex(): () => void {
  const builder = $('regex-builder');
  const results = $('regex-results');
  const options = $('regex-options');
  const find = $<HTMLInputElement>('regex-find');
  const show = $<HTMLSelectElement>('regex-show');
  const need = $<HTMLSelectElement>('regex-need');
  const extra = $<HTMLInputElement>('regex-extra');
  const tryText = $<HTMLTextAreaElement>('regex-try');
  const worth = $<HTMLInputElement>('regex-worth');

  let raw = ''; // the saved text, kept as it is until something changes
  let state: RegexState | undefined;
  let searches: string[] = [];
  let prices = new Map<string, number>();
  let divine: number | undefined;
  let opened = 0;
  let timer = 0;
  let data: RegexData | undefined;
  let loading: Promise<RegexData> | undefined;
  let library: Library;
  let settings: Settings | undefined;
  void api.getSettings().then((s) => { settings = s.settings; renderResult(); });
  api.onSettings((s) => { settings = s.settings; });

  /** A list to add the search to one of the quick bar's groups, or a new one. */
  function addToBar(text: string): HTMLSelectElement {
    const groups = settings?.quickBar ?? [];
    const pick = el('select', { class: 'add-bar', attrs: { 'aria-label': 'Add to the quick bar' } });
    pick.append(new Option('Add to quick bar', ''),
      ...groups.map((g, i) => new Option(`In ${g.name || 'Untitled'}`, String(i))),
      ...(groups.length < MAX_GROUPS ? [new Option('In a new group', 'new')] : []));
    pick.disabled = !settings || !canPaste(text);
    pick.addEventListener('change', async () => {
      const name = $<HTMLInputElement>('regex-name').value.trim().slice(0, 40) || 'My search';
      const next: QuickGroup[] = structuredClone(groups);
      const group = pick.value === 'new'
        ? next[next.push({ name: (library.currentFolder().split('/').pop() || 'My searches').slice(0, 40), searches: [] }) - 1]
        : next[Number(pick.value)];
      pick.value = '';
      if (!group) return;
      if (group.searches.length >= MAX_SEARCHES) {
        note('regex-status', `${group.name || 'That group'} is full. A group can have up to ${MAX_SEARCHES} searches.`, true);
        return;
      }
      group.searches.push({ name, text });
      try {
        settings = (await api.saveSettings({ quickBar: next })).settings;
        note('regex-status', `Added to ${group.name || 'Untitled'} on the quick bar. Press ${settings.hotkeys.bar || 'its hotkey'} in PoE to show it.`);
        renderResult();
      } catch (err) {
        note('regex-status', errorText(err), true);
      }
    });
    return pick;
  }

  const loadData = async () => {
    loading ??= api.regexData().catch((err) => {
      loading = undefined; // try again next time
      throw err;
    });
    data = await loading;
    return data;
  };
  const targetOf = () => TARGETS.find((t) => t.id === state?.target);
  const poolOf = (): RegexPool | undefined => {
    const id = targetOf()?.pool;
    return id ? data?.pools[id] : undefined;
  };
  const kindOf = () => poolOf()?.kinds?.find((k) => k.id === state?.filters.kind);

  /** The type of item, such as a cluster jewel's enchantment. Choosing one lists only what can be on it. */
  function renderKind() {
    const box = $('regex-filters');
    box.querySelector('.kind-field')?.remove();
    const kinds = poolOf()?.kinds;
    if (!kinds?.length || !state) return;
    const select = el('select', { attrs: { 'aria-label': 'Type' } });
    select.append(new Option('Any', ''));
    for (const group of [...new Set(kinds.map((k) => k.group ?? ''))]) {
      const list = kinds.filter((k) => (k.group ?? '') === group).map((k) => new Option(k.label, k.id));
      if (!group) select.append(...list);
      else select.append(Object.assign(el('optgroup', {}, ...list), { label: group }));
    }
    select.value = state.filters.kind ?? '';
    select.addEventListener('change', () => {
      if (select.value) state!.filters.kind = select.value;
      else delete state!.filters.kind;
      renderOptions();
      changed();
    });
    box.prepend(el('label', { class: 'kind-field' }, el('span', {}, 'Type'), select));
  }

  // ---- The finished search ----

  function renderResult() {
    clearTimeout(timer);
    if (!state) return;
    const isWaiting = !!targetOf()?.pool && !data;
    const result = isWaiting ? { searches: [], problems: [] } : buildRegex(state, data);
    searches = result.searches;
    const tooLong = searches.some((s) => s.length > MAX_SEARCH);
    results.replaceChildren(
      ...searches.map((text, i) => {
        const paste: HTMLButtonElement = el('button', { class: 'primary', title: PASTE_TITLE, onclick: () => void pasteFrom(paste, text, 'regex-status') }, 'Paste in game');
        const copy: HTMLButtonElement = el('button', { onclick: () => void copyFrom(copy, text) }, 'Copy');
        paste.disabled = copy.disabled = text.length > MAX_SEARCH;
        return el('div', { class: 'regex-result' },
          el('div', {}, el('code', {}, text),
            el('span', { class: paste.disabled ? 'note error' : 'note' },
              `${searches.length > 1 ? `Search ${i + 1} of ${searches.length}. ` : ''}${text.length} of ${MAX_SEARCH} characters`)), paste, copy, addToBar(text));
      }),
      ...(!searches.length && !isWaiting ? [el('p', { class: 'note' }, state.target === 'custom'
        ? 'Type your search below.' : 'Pick something below, and the search appears here.')] : []),
      ...(searches.length > 1 && !tooLong ? [el('p', { class: 'note' }, 'This is too long for one search, so use these one after another.')] : []),
      ...result.problems.map((p) => el('p', { class: 'note error' }, p)));
    renderTry();
  }

  function renderTry() {
    const text = tryText.value.trim();
    const answer = $('regex-try-answer');
    if (!text || !searches.length) {
      answer.textContent = '';
      return;
    }
    try {
      answer.textContent = searches.some((s) => wouldMatch(s, text)) ? 'This item should be highlighted.' : 'This item shouldn\'t be highlighted.';
    } catch {
      answer.textContent = 'This search has a mistake in it, such as a missing bracket.';
    }
  }

  function changed() {
    if (!state) return;
    raw = saveState(state);
    library.edited();
    clearTimeout(timer);
    timer = window.setTimeout(renderResult, 120); // finding shared text takes a moment
  }

  // ---- Picks ----

  function optionRow(option: RegexOption): HTMLElement {
    const row = el('div', { class: 'pick' });
    const render = () => {
      const pick = state!.picks[option.key];
      row.className = `pick${pick ? (pick.avoid ? ' avoid' : ' want') : ''}`;
      const toggle = (label: string, avoid: boolean) => el('button', {
        class: avoid ? 'avoid' : 'want',
        attrs: { 'aria-pressed': String(!!pick && !!pick.avoid === avoid), 'aria-label': `${label}: ${labelOf(option)}` },
        onclick: () => {
          if (pick && !!pick.avoid === avoid) delete state!.picks[option.key];
          else state!.picks[option.key] = { ...(pick?.min && { min: pick.min }), ...(avoid && { avoid }) };
          render();
          row.querySelector<HTMLElement>(avoid ? 'button.avoid' : 'button.want')?.focus();
          changed();
        },
      }, label);
      const price = prices.get(labelOf(option));
      row.replaceChildren(toggle('Want', false), toggle('Avoid', true), el('span', { class: 'label' }, labelOf(option)),
        ...(price !== undefined ? [el('span', { class: 'note' }, priceText(price, divine))] : []),
        ...(pick && option.value && option.tiers ? valueBoxes(option) : []));
    };
    render();
    return row;
  }

  function valueBoxes(option: RegexOption): HTMLElement[] {
    const pick = state!.picks[option.key];
    const input = el('input', { class: 'limit', attrs: { inputmode: 'numeric', placeholder: 'any', 'aria-label': `Lowest value for ${option.key}` } });
    input.value = pick.min ? String(pick.min) : '';
    const rolls = el('select', { attrs: { 'aria-label': `Rolls for ${option.key}` } });
    rolls.append(new Option('Rolls', ''), ...option.tiers!.map(([min, max]) => new Option(min === max ? String(min) : `${min} to ${max}`, String(min))));
    const set = (text: string) => {
      const isValid = !text || /^[1-9]\d{0,3}$/.test(text);
      input.classList.toggle('bad', !isValid);
      if (!isValid) return;
      if (text) state!.picks[option.key].min = Number(text);
      else delete state!.picks[option.key].min;
      changed();
    };
    input.addEventListener('input', () => {
      rolls.value = '';
      set(input.value.trim());
    });
    rolls.addEventListener('change', () => {
      input.value = rolls.value;
      set(rolls.value);
    });
    return [el('span', { class: 'note' }, 'at least'), input, rolls];
  }

  function renderOptions() {
    const pool = poolOf();
    $('regex-pool').hidden = !pool;
    if (!pool || !state) {
      options.replaceChildren(...(targetOf()?.pool && !data ? [el('p', { class: 'empty' }, 'Loading…')] : []));
      return;
    }
    const words = find.value.toLowerCase().split(/\s+/).filter(Boolean);
    const kind = kindOf();
    const shown = pool.options.filter((o) => (show.value === 'all' || state!.picks[o.key]) && canBeOn(o, kind)
      && words.every((w) => `${labelOf(o)} ${o.section ?? ''}`.toLowerCase().includes(w)));
    const sections = [...new Set(shown.map((o) => o.section ?? ''))];
    const value = (o: RegexOption) => prices.get(labelOf(o)) ?? -1;
    options.replaceChildren(
      ...sections.flatMap((section) => {
        const list = shown.filter((o) => (o.section ?? '') === section);
        if (prices.size) list.sort((a, b) => value(b) - value(a) || labelOf(a).localeCompare(labelOf(b)));
        return [...(section ? [el('h3', {}, section)] : []), ...list.map(optionRow)];
      }),
      ...(shown.length ? [] : [el('p', { class: 'empty' }, words.length ? 'Nothing matches.' : 'You haven\'t picked anything yet.')]),
      ...(pool.left.length && !words.length && show.value === 'all'
        ? [el('p', { class: 'note' }, `PoE's search can't tell these apart from other text, so they're left out: ${pool.left.join('; ')}`)] : []));
  }

  function filterField(filter: RegexFilter): HTMLElement {
    const current = state!.filters[filter.id] ?? '';
    const set = (value: string) => {
      if (value) state!.filters[filter.id] = value;
      else delete state!.filters[filter.id];
      changed();
    };
    if (filter.choices) {
      const select = el('select');
      select.append(new Option('Any', ''), ...filter.choices.map(([value, label]) => new Option(label, value)));
      select.value = current;
      select.addEventListener('change', () => set(select.value));
      return el('label', {}, el('span', {}, filter.label), select);
    }
    const input = el('input', {
      attrs: { placeholder: filter.hint ?? 'Any', spellcheck: 'false', ...(filter.max && { inputmode: 'numeric' }) },
    });
    input.value = current;
    input.addEventListener('input', () => set(input.value.trim()));
    return el('label', {}, el('span', {}, filter.label), input);
  }

  // ---- Opening a saved search ----

  async function loadPrices(types: string[], current: number) {
    const lists = await Promise.allSettled(types.map((type) => api.prices(type)));
    if (current !== opened) return;
    for (const list of lists) {
      if (list.status !== 'fulfilled') continue;
      divine = list.value.divineInChaos ?? divine;
      for (const row of list.value.rows) prices.set(row.name, Math.max(row.chaos, prices.get(row.name) ?? 0));
    }
    $('regex-price-row').hidden = !prices.size;
    if (prices.size) renderOptions();
    else library.status('Prices didn\'t load, so they aren\'t shown. You can still build a search.');
  }

  function open(text: string) {
    const current = ++opened;
    raw = text;
    state = text ? readState(text) : undefined;
    searches = [];
    prices = new Map();
    find.value = '';
    show.value = 'all';
    tryText.value = '';
    const target = targetOf();
    $('regex-body').hidden = !state;
    $('regex-price-row').hidden = true;
    if (!state || !target) {
      results.replaceChildren(...(text ? [el('p', { class: 'note error' }, 'Toolbelt can\'t read this saved search. The file hasn\'t been changed. Use Show files to check it.')] : []));
      return;
    }
    $('regex-target').textContent = target.name;
    $('regex-note').textContent = target.note ?? '';
    need.value = state.need;
    extra.value = state.extra;
    extra.placeholder = target.id === 'custom' ? 'Type or paste a search' : 'Optional';
    $('regex-filters').replaceChildren(...target.filters.map(filterField));
    renderKind();
    $('regex-need-row').hidden = !!target.prices || target.id === 'gems';
    renderOptions();
    renderResult();
    if (target.pool && !data) {
      loadData().then(() => {
        if (current !== opened) return;
        renderKind();
        renderOptions();
        renderResult();
      }, (err) => {
        if (current === opened) results.replaceChildren(el('p', { class: 'note error' }, `The search builder's data didn't load. ${errorText(err)}`));
      });
    }
    if (target.prices) void loadPrices(target.prices, current);
  }

  // ---- Folders: copy a saved search, or start a new one ----

  let folderShown = 0;
  async function showFolder(files: string[]) {
    const current = ++folderShown;
    const list = $('regex-saved');
    $('regex-saved-head').hidden = !files.length;
    const read = await Promise.all(files.slice(0, 100).map(async (path) => {
      try {
        return { path, saved: readState(await api.readFile('regexes', path)) };
      } catch {
        return { path, saved: undefined };
      }
    }));
    if (read.some((r) => r.saved)) await loadData().catch(() => undefined);
    if (current !== folderShown) return;
    list.replaceChildren(...read.map(({ path, saved }) => {
      const result = saved && data ? buildRegex(saved, data) : undefined;
      const text = result?.searches[0] ?? '';
      const canCopy = result?.searches.length === 1 && text.length <= MAX_SEARCH && !result.problems.length;
      const paste: HTMLButtonElement = el('button', { class: 'primary', title: PASTE_TITLE, onclick: () => void pasteFrom(paste, text, 'regex-status') }, 'Paste in game');
      const copy: HTMLButtonElement = el('button', { onclick: () => void copyFrom(copy, text) }, 'Copy');
      const buttons = canCopy ? [paste, copy] : [el('button', { onclick: () => void library.select(path) }, 'Open')];
      const folder = parentOf(path);
      return el('li', {},
        el('div', {}, el('button', { class: 'plain', onclick: () => void library.select(path) }, nameOf(path, false)),
          folder && el('span', { class: 'note' }, folder.replaceAll('/', ' / ')),
          el('small', {}, !saved ? 'Can\'t be read' : result && !text ? 'Nothing picked yet'
            : (result?.searches.length ?? 0) > 1 ? `${result!.searches.length} searches` : text)),
        ...buttons);
    }));
  }

  /** New searches go in the open folder, unless that's the starting folder for something else. */
  function folderFor(home: string): string {
    const current = library.currentFolder();
    const top = current.split('/')[0];
    return !current || (FOLDERS.includes(top) && top !== home) ? home : current;
  }

  $('regex-targets').replaceChildren(...FOLDERS.map((folder) => el('div', { class: 'target-group' }, el('h3', {}, folder),
    el('div', {}, ...TARGETS.filter((t) => t.folder === folder).map((t) => el('button', {
      onclick: () => void library.create(false, folderFor(folder), `${t.id === 'custom' ? 'My' : t.name} search`, saveState(newState(t.id))),
    }, t.name))))));

  library = setupLibrary({
    kind: 'regexes', prefix: 'regex', words: { one: 'search', many: 'searches', all: 'All searches' },
    editor: {
      element: builder,
      get: () => raw,
      set: open,
      lock: (locked) => { builder.inert = locked && !!state; },
      focus: () => (targetOf()?.id === 'custom' ? extra : find).focus(),
    },
    onNew: () => {
      void library.select(library.currentFolder()).then(() => {
        $('regex-targets').scrollIntoView({ block: 'nearest' });
        $('regex-targets').querySelector('button')?.focus();
      });
    },
    onFolder: (files) => void showFolder(files),
  });

  builder.addEventListener('focusout', (e) => {
    if (!builder.contains(e.relatedTarget as Node | null)) library.left();
  });
  find.addEventListener('input', renderOptions);
  show.addEventListener('change', renderOptions);
  need.addEventListener('change', () => {
    if (!state) return;
    state.need = need.value === 'all' ? 'all' : 'any';
    changed();
  });
  extra.addEventListener('input', () => {
    if (!state) return;
    state.extra = extra.value;
    changed();
  });
  tryText.addEventListener('input', renderTry);
  $('regex-clear').addEventListener('click', () => {
    if (!state) return;
    state.picks = {};
    renderOptions();
    changed();
  });
  $('regex-worth-pick').addEventListener('click', () => {
    const pool = poolOf();
    const least = Number(worth.value);
    if (!state || !pool || !(least > 0)) return;
    for (const option of pool.options) {
      const price = prices.get(labelOf(option));
      if (state.picks[option.key]?.avoid) continue;
      if (price !== undefined && price >= least) state.picks[option.key] = {};
      else delete state.picks[option.key];
    }
    renderOptions();
    changed();
  });
  return library.refresh;
}
