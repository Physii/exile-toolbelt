// The quick bar over the game (Alt+R): a button for each group, and a click on a search types it into the game's open
// stash or vendor search. It's also where the groups are edited.
import { nameOf } from '../shared/note-paths.ts';
import { canPaste, MAX_GROUPS, MAX_SEARCHES } from '../shared/quick-bar.ts';
import { buildRegex, MAX_SEARCH, readState, type RegexData } from '../shared/regex.ts';
import type { QuickGroup, Settings } from '../shared/types.ts';
import { $, api, el, errorText, icon, note } from './dom.ts';

const STATUS = 'bar-status';

export async function setupBar() {
  const root = $('bar');
  let settings: Settings = (await api.getSettings()).settings;
  let groups: QuickGroup[] = structuredClone(settings.quickBar ?? []);
  let open = -1; // the group whose searches are showing
  let editing = false;
  let saveTimer = 0;
  let statusTimer = 0;

  const status = (text: string, isError = false) => {
    clearTimeout(statusTimer);
    note(STATUS, text, isError);
    if (text) statusTimer = window.setTimeout(() => note(STATUS, ''), 6000);
  };
  const hotkey = () => settings.hotkeys.bar || 'its hotkey';

  // ---- Using it ----

  async function paste(text: string) {
    open = -1;
    render();
    try {
      await api.pasteSearch(text);
      status('');
    } catch (err) {
      status(errorText(err), true);
    }
  }

  function bar(): HTMLElement {
    const grip = el('div', { class: 'grip', title: 'Drag to move the bar' }, icon('grip'));
    const close = el('button', { class: 'plain', title: `Hide the bar (${hotkey()})`, attrs: { 'aria-label': 'Hide the bar' }, onclick: () => void api.hide() }, icon('close'));
    const edit = el('button', { class: 'plain', onclick: () => startEditing() }, groups.length ? 'Edit' : 'Add searches');
    const buttons = groups.map((group, i) => el('button', {
      class: i === open ? 'group open' : 'group',
      attrs: { 'aria-expanded': String(i === open) },
      onclick: () => {
        open = open === i ? -1 : i;
        render();
      },
    }, group.name || 'Untitled'));
    return el('div', { class: 'bar-row' }, grip, ...buttons, edit, close);
  }

  function menu(): HTMLElement | undefined {
    const group = groups[open];
    if (!group) return undefined;
    const items = group.searches.map((s) => {
      const usable = canPaste(s.text);
      const button = el('button', {
        title: usable ? s.text : s.text.trim() ? `Too long: ${s.text.length} of ${MAX_SEARCH} characters` : 'This search is empty',
        onclick: () => void paste(s.text),
      }, s.name || s.text || 'Untitled');
      button.disabled = !usable;
      return el('li', {}, button);
    });
    const list = el('ul', { class: 'bar-menu' }, ...(items.length ? items
      : [el('li', { class: 'note' }, 'No searches here yet. Click Edit to add some.')]));
    return list;
  }

  // ---- Editing ----

  let saved: { label: string; text: string }[] | undefined;

  /** Saved searches from the Regex tab that make one search, to add with a click. */
  async function loadSaved() {
    let data: RegexData | undefined;
    try {
      data = await api.regexData();
      const files = (await api.listFiles('regexes')).filter((f) => !f.folder).slice(0, 300);
      const read = await Promise.all(files.map(async (f) => {
        const state = readState(await api.readFile('regexes', f.path).catch(() => ''));
        const result = state ? buildRegex(state, data) : undefined;
        const text = result?.searches.length === 1 && !result.problems.length ? result.searches[0] : '';
        return { label: nameOf(f.path, false), folder: f.path.split('/').slice(0, -1).join(' / '), text };
      }));
      saved = read.filter((r) => canPaste(r.text)).map((r) => ({ label: r.folder ? `${r.folder} / ${r.label}` : r.label, text: r.text }));
    } catch {
      saved = [];
    }
    if (editing) render();
  }

  function startEditing() {
    editing = true;
    open = -1;
    saved = undefined;
    render();
    void loadSaved();
  }

  function changed(rerender = false) {
    if (rerender) render();
    clearTimeout(saveTimer);
    saveTimer = window.setTimeout(async () => {
      try {
        settings = (await api.saveSettings({ quickBar: groups })).settings;
      } catch (err) {
        status(errorText(err), true);
      }
    }, 300);
  }

  /** Up, down and delete buttons for something in a list. */
  function mover<T>(list: T[], i: number, what: string): HTMLElement[] {
    const move = (by: number) => {
      [list[i], list[i + by]] = [list[i + by], list[i]];
      changed(true);
    };
    const up = el('button', { class: 'plain', attrs: { 'aria-label': `Move ${what} up` }, onclick: () => move(-1) }, icon('up'));
    const down = el('button', { class: 'plain', attrs: { 'aria-label': `Move ${what} down` }, onclick: () => move(1) }, icon('down'));
    const remove = el('button', { class: 'plain', attrs: { 'aria-label': `Delete ${what}` }, title: `Delete ${what}`, onclick: () => {
      list.splice(i, 1);
      changed(true);
    } }, icon('close'));
    up.disabled = i === 0;
    down.disabled = i === list.length - 1;
    return [up, down, remove];
  }

  function textInput(value: string, placeholder: string, label: string, set: (v: string) => void, max = 40): HTMLInputElement {
    const input = el('input', { class: max > 40 ? 'search-text' : '', attrs: { placeholder, spellcheck: 'false', 'aria-label': label, maxlength: String(max) } });
    input.value = value;
    input.addEventListener('input', () => {
      set(input.value.replace(/[\r\n]+/g, ' '));
      changed();
    });
    return input;
  }

  function searchRow(group: QuickGroup, i: number): HTMLElement {
    const search = group.searches[i];
    const count = el('span', { class: 'note' });
    const showCount = () => {
      const long = search.text.length > MAX_SEARCH;
      count.textContent = long ? `${search.text.length} of ${MAX_SEARCH} characters, too long for PoE` : '';
      count.classList.toggle('error', long);
    };
    const name = textInput(search.name, 'Name', 'Search name', (v) => { search.name = v; });
    const text = textInput(search.text, 'Search text, such as "rarity: rare"', `Search text for ${search.name || 'this search'}`, (v) => {
      search.text = v;
      showCount();
    }, 1000);
    showCount();
    return el('li', {}, el('div', { class: 'edit-row' }, name, text, ...mover(group.searches, i, search.name || 'this search')), count);
  }

  function groupBlock(group: QuickGroup, i: number): HTMLElement {
    const add = el('button', { onclick: () => {
      group.searches.push({ name: '', text: '' });
      changed(true);
      root.querySelector<HTMLInputElement>(`[data-group="${i}"] li:last-child input`)?.focus();
    } }, 'Add search');
    const pick = el('select', { attrs: { 'aria-label': `Add a saved search to ${group.name || 'this group'}` } });
    pick.append(new Option(saved ? (saved.length ? 'Add a saved search' : 'No saved searches to add') : 'Loading saved searches…', ''),
      ...(saved ?? []).map((s, n) => new Option(s.label, String(n))));
    pick.disabled = !saved?.length;
    pick.addEventListener('change', () => {
      const chosen = saved?.[Number(pick.value)];
      if (!chosen) return;
      group.searches.push({ name: chosen.label.split(' / ').pop()!, text: chosen.text });
      changed(true);
    });
    const full = group.searches.length >= MAX_SEARCHES;
    add.disabled = pick.disabled = full || pick.disabled;
    return el('section', { class: 'edit-group', attrs: { 'data-group': String(i) } },
      el('div', { class: 'edit-row' }, textInput(group.name, 'Group name', 'Group name', (v) => { group.name = v; }), ...mover(groups, i, group.name || 'this group')),
      el('ul', {}, ...group.searches.map((_, n) => searchRow(group, n))),
      el('div', { class: 'edit-row' }, add, pick));
  }

  function editor(): HTMLElement {
    const addGroup = el('button', { onclick: () => {
      groups.push({ name: '', searches: [] });
      changed(true);
      root.querySelector<HTMLInputElement>('.edit-group:last-of-type input')?.focus();
    } }, 'Add group');
    addGroup.disabled = groups.length >= MAX_GROUPS;
    const done = el('button', { class: 'primary', onclick: () => {
      editing = false;
      render();
    } }, 'Done');
    return el('div', { class: 'bar-edit' },
      el('div', { class: 'edit-head' }, el('div', { class: 'grip', title: 'Drag to move the bar' }, icon('grip')), el('h2', {}, 'Quick bar'), done),
      el('p', { class: 'note' }, `Press ${hotkey()} in PoE to show or hide this bar. Open your stash or a vendor, then click a search to type it into the search box. Searches you build in the Regex tab can be added here.`),
      el('div', { class: 'edit-groups' }, ...groups.map(groupBlock), addGroup));
  }

  // ---- Drawing ----

  function render() {
    const focused = document.activeElement as HTMLElement | null;
    const focusLabel = focused?.getAttribute('aria-label');
    root.className = editing ? 'editing' : '';
    root.style.setProperty('--bar-max', `${screen.availHeight - 16}px`); // the screen it's on, less the taskbar
    root.replaceChildren(...(editing ? [editor()] : [bar(), menu()].filter((n): n is HTMLElement => !!n)),
      el('p', { class: 'note', attrs: { id: STATUS, role: 'status' } }));
    if (focusLabel) root.querySelector<HTMLElement>(`[aria-label="${CSS.escape(focusLabel)}"]`)?.focus();
  }

  new ResizeObserver(() => {
    const { width, height } = root.getBoundingClientRect();
    void api.barSize(width, height);
  }).observe(root);

  api.onSettings((state) => {
    settings = state.settings;
    if (editing) return; // the bar's own edits, already shown
    groups = structuredClone(settings.quickBar ?? []);
    if (open >= groups.length) open = -1;
    render();
  });
  window.addEventListener('blur', () => {
    if (open < 0 || editing) return;
    open = -1; // clicking back into the game closes the list
    render();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (editing) editing = false;
    else if (open >= 0) open = -1;
    else return void api.hide();
    render();
  });
  root.hidden = false;
  render();
}
