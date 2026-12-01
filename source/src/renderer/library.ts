// Folders and files on the left, and the open one on the right. The Notes and Regex tabs both use this.
import { afterMove, isInside, nameOf, nameProblem, parentOf } from '../shared/note-paths.ts';
import type { FileEntry, LibraryKind } from '../shared/types.ts';
import { $, api, el, errorText, icon, note } from './dom.ts';

const SAVE_DELAY = 500;

/** Whatever edits the open file. */
export interface Editor {
  element: HTMLElement;
  /** Gives back exactly what `set` was given until the user changes something. */
  get(): string;
  set(text: string): void;
  lock(locked: boolean): void;
  focus(): void;
}

export interface LibraryView {
  kind: LibraryKind;
  /** The start of each element's id, such as "note" for #note-tree. */
  prefix: string;
  /** What one of these is called, what several are called, and the name for the top level. */
  words: { one: string; many: string; all: string };
  editor: Editor;
  /** Called when the New button can't just make an empty file. */
  onNew?: () => void;
  /** Called when a folder is shown, with the files in it. */
  onFolder?: (files: string[]) => void;
}

export interface Library {
  /** Picks up changes made outside Toolbelt. */
  refresh(): void;
  /** Call this whenever the user changes something, and when they leave the editor. */
  edited(): void;
  left(): void;
  select(path: string): Promise<void>;
  create(folder: boolean, where?: string, newName?: string, text?: string): Promise<void>;
  currentFolder(): string;
  status(text: string, isError?: boolean): void;
}

export function setupLibrary({ kind, prefix, words, editor, onNew, onFolder }: LibraryView): Library {
  const id = (end: string) => `${prefix}-${end}`;
  const tree = $(id('tree'));
  const name = $<HTMLInputElement>(id('name'));
  const place = $<HTMLSelectElement>(id('place'));
  const remove = $<HTMLButtonElement>(id('delete'));
  const find = $<HTMLInputElement>(id('search'));
  const memoryKey = `${kind}-view`;

  let entries: FileEntry[] = [];
  let selected = ''; // "" = the top level
  let openFile: string | undefined; // the file in the editor
  let saved = ''; // its text when it was last read or saved
  let expanded = new Set<string>();
  let dragged = '';
  let timer = 0;
  let searches = 0;
  try {
    const memory = JSON.parse(localStorage.getItem(memoryKey) ?? '{}');
    if (typeof memory.selected === 'string') selected = memory.selected;
    if (Array.isArray(memory.expanded)) expanded = new Set(memory.expanded);
  } catch { /* start fresh */ }

  // Replacing the list halfway through a click would lose the click, so wait until the button is released.
  let isPressed = false;
  let isStale = false;
  tree.addEventListener('pointerdown', () => { isPressed = true; });
  for (const event of ['pointerup', 'pointercancel']) {
    window.addEventListener(event, () => {
      isPressed = false;
      if (isStale) setTimeout(render);
    });
  }

  const status = (text: string, isError = false) => note(id('status'), text, isError);
  const entry = (path: string) => entries.find((e) => e.path === path);
  const isFolder = (path: string) => !path || !!entry(path)?.folder;
  /** Where new files and folders go. */
  const currentFolder = () => (isFolder(selected) ? selected : parentOf(selected));
  const remember = () => localStorage.setItem(memoryKey, JSON.stringify({ selected, expanded: [...expanded] }));
  const expandTo = (path: string) => {
    for (let p = parentOf(path); p; p = parentOf(p)) expanded.add(p);
  };
  const byName = (a: FileEntry, b: FileEntry) => Number(b.folder) - Number(a.folder)
    || nameOf(a.path, a.folder).localeCompare(nameOf(b.path, b.folder), undefined, { numeric: true });

  // Saving and every other change wait their turn, so a save can't bring back a file that was just moved or deleted.
  let queue: Promise<unknown> = Promise.resolve();
  function inOrder(action: () => Promise<void>): Promise<void> {
    const job = queue.then(action).catch((err) => status(errorText(err), true));
    queue = job;
    return job;
  }

  /** Saves what's typed. If it fails, it throws, so nothing that would lose the text can happen next. */
  async function flush() {
    clearTimeout(timer);
    while (openFile !== undefined && editor.get() !== saved) {
      const text = editor.get();
      const before = openFile;
      try {
        const path = await api.saveFile(kind, before, text, saved);
        saved = text;
        if (path === before) {
          status('Saved.');
          continue;
        }
        if (selected === before) selected = path;
        openFile = path;
        entries = await api.listFiles(kind);
        render();
        status('Another app changed this file, so both versions were kept. This is your copy.');
      } catch (err) {
        clearTimeout(timer);
        timer = window.setTimeout(() => void inOrder(flush), 5000);
        throw new Error(`This ${words.one} isn't saved yet. ${errorText(err)}`);
      }
    }
  }

  /** Saves, makes a change, then shows the result. Editing is paused so none of it can be lost. */
  function change(action: () => Promise<void>): Promise<void> {
    return inOrder(async () => {
      await flush();
      editor.lock(true);
      try {
        await action();
      } finally {
        try {
          entries = await api.listFiles(kind);
          if (selected && !entry(selected)) selected = parentOf(selected);
          while (selected && !entry(selected)) selected = parentOf(selected);
          await load();
        } finally {
          editor.lock(openFile === undefined); // it has nowhere to save to
          render();
        }
      }
    });
  }

  /** Puts the selected file in the editor. */
  async function load() {
    if (isFolder(selected)) {
      openFile = undefined;
      return;
    }
    if (openFile !== selected) { // if it can't be read, don't leave the last file's text under its name
      openFile = undefined;
      editor.set('');
    }
    const text = await api.readFile(kind, selected);
    if (openFile === selected && text === saved) return; // keeps the cursor where it is
    openFile = selected;
    saved = text;
    editor.set(text);
  }

  function select(path: string) {
    return change(async () => {
      selected = path;
      expandTo(path);
      status('');
    });
  }

  const moveTo = (path: string, parent: string, newName: string) => change(async () => {
    const next = await api.moveFile(kind, path, parent, newName);
    selected = afterMove(selected, path, next);
    if (openFile !== undefined) openFile = afterMove(openFile, path, next);
    expanded = new Set([...expanded].map((p) => afterMove(p, path, next)));
    expandTo(next);
    status(next === path ? '' : parentOf(next) === parentOf(path) ? 'Renamed.' : `Moved to ${parent || words.all}.`);
  });

  const create = async (folder: boolean, parent = currentFolder(), newName?: string, text?: string) => {
    let made = '';
    await change(async () => {
      find.value = '';
      made = await api.createFile(kind, parent, folder, newName, text);
      selected = made;
      expandTo(made);
      status('');
    });
    if (!made || selected !== made) return;
    name.focus();
    name.select();
  };

  // ---- The list ----

  /** Lets files and folders be dropped here. */
  function acceptDrops(row: HTMLElement, parent: string) {
    const isAllowed = () => dragged && parentOf(dragged) !== parent && !isInside(parent, dragged);
    row.addEventListener('dragover', (e) => {
      if (!isAllowed()) return;
      e.preventDefault();
      row.classList.add('drop');
    });
    row.addEventListener('dragleave', () => row.classList.remove('drop'));
    row.addEventListener('drop', (e) => {
      e.preventDefault();
      row.classList.remove('drop');
      if (isAllowed()) void moveTo(dragged, parent, nameOf(dragged, isFolder(dragged)));
    });
  }

  function renderTree() {
    const focused = (document.activeElement as HTMLElement | null)?.dataset.path;
    const rowFor = (e: FileEntry, depth: number): HTMLElement => {
      const isOpen = expanded.has(e.path);
      const button = el('button', {
        class: e.folder ? 'folder' : '', title: e.path.replace(/\.(md|json)$/i, ''),
        attrs: {
          'data-path': e.path, 'aria-current': String(e.path === selected), draggable: 'true',
          ...(e.folder && { 'aria-expanded': String(isOpen) }),
        },
        onclick: () => {
          // Clicking a folder opens it. Clicking it again closes it.
          if (e.folder && isOpen && selected === e.path) expanded.delete(e.path);
          else if (e.folder) expanded.add(e.path);
          void select(e.path);
        },
      }, el('span', { class: 'arrow', attrs: { 'aria-hidden': 'true' } }, e.folder && icon(isOpen ? 'down' : 'forward')),
      el('span', { class: 'name' }, nameOf(e.path, e.folder)));
      button.style.paddingLeft = `${8 + depth * 14}px`;
      button.addEventListener('dragstart', (event) => {
        dragged = e.path;
        event.dataTransfer!.effectAllowed = 'move';
        event.dataTransfer!.setData('text/plain', nameOf(e.path, e.folder));
      });
      button.addEventListener('dragend', () => { dragged = ''; });
      acceptDrops(button, e.folder ? e.path : parentOf(e.path));
      return button;
    };
    const rows = (parent: string, depth: number): HTMLElement[] => entries
      .filter((e) => parentOf(e.path) === parent).sort(byName)
      .flatMap((e) => [rowFor(e, depth), ...(e.folder && expanded.has(e.path) ? rows(e.path, depth + 1) : [])]);
    const all = el('button', { class: 'folder', attrs: { 'data-path': '', 'aria-current': String(!selected) }, onclick: () => void select('') },
      el('span', { class: 'name' }, words.all));
    acceptDrops(all, '');
    tree.replaceChildren(all, ...rows('', 0));
    if (focused !== undefined) tree.querySelector<HTMLElement>(`[data-path="${CSS.escape(focused)}"]`)?.focus();
  }

  async function renderSearch(query: string) {
    const current = ++searches;
    try {
      const matches = await api.searchFiles(kind, query);
      if (current !== searches) return;
      matches.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
      tree.replaceChildren(...(matches.length ? matches.map((m) => el('button', {
        class: 'match', attrs: { 'data-path': m.path, 'aria-current': String(m.path === selected) }, onclick: () => void select(m.path),
      }, el('span', { class: 'name' }, nameOf(m.path, false)),
      el('span', { class: 'note' }, [parentOf(m.path), m.line].filter(Boolean).join(': ')))) : [el('p', { class: 'empty' }, `No ${words.many} match.`)]));
    } catch (err) {
      if (current === searches) status(errorText(err), true);
    }
  }

  function render() {
    remember();
    const query = find.value.trim();
    searches++;
    isStale = isPressed;
    if (isPressed) { /* drawn when the button is released */ } else if (query) void renderSearch(query);
    else renderTree();

    const folder = isFolder(selected);
    resetDelete();
    $(id('head')).hidden = !selected;
    if (document.activeElement !== name || name.dataset.path !== selected) name.value = nameOf(selected, folder);
    name.dataset.path = selected;
    place.replaceChildren(new Option(words.all, ''), ...entries
      .filter((e) => e.folder && !(folder && isInside(e.path, selected)))
      .sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }))
      .map((e) => new Option(e.path.replaceAll('/', ' / '), e.path)));
    place.value = parentOf(selected);
    editor.element.hidden = folder;
    $(id('empty')).hidden = !folder;
    if (!folder) return;
    const inside = entries.filter((e) => !e.folder && (!selected || isInside(e.path, selected)));
    if (onFolder) {
      onFolder(inside.map((e) => e.path));
      return;
    }
    const count = inside.length;
    $(id('count')).textContent = count ? `${count} ${count === 1 ? words.one : words.many} in ${selected ? 'this folder' : 'all folders'}. Pick one on the left, or add another.`
      : selected ? `This folder has no ${words.many} yet.` : `You don't have any ${words.many} yet. Pick a folder on the left, then add one.`;
  }

  // ---- Buttons and boxes ----

  let deleteTimer = 0;
  function resetDelete() {
    clearTimeout(deleteTimer);
    remove.textContent = 'Delete';
    remove.classList.remove('confirm');
  }
  remove.addEventListener('click', () => {
    if (!remove.classList.contains('confirm')) {
      const inside = entries.filter((e) => e.path !== selected && isInside(e.path, selected)).length;
      remove.textContent = inside ? `Recycle this and ${inside} item${inside === 1 ? '' : 's'} inside?` : 'Move to Recycle Bin?';
      remove.classList.add('confirm');
      deleteTimer = window.setTimeout(resetDelete, 5000);
      return;
    }
    const path = selected;
    void change(async () => {
      await api.deleteFile(kind, path);
      if (openFile !== undefined && isInside(openFile, path)) openFile = undefined;
      expanded = new Set([...expanded].filter((p) => !isInside(p, path)));
      if (isInside(selected, path)) selected = parentOf(path);
      status('Moved to the Recycle Bin.');
    });
  });

  const rename = () => {
    const path = name.dataset.path ?? '';
    const text = name.value.trim();
    if (!path || path !== selected || text === nameOf(path, isFolder(path))) return;
    const problem = nameProblem(text);
    if (problem) status(problem, true);
    else void moveTo(path, parentOf(path), text);
  };
  name.addEventListener('change', rename);
  name.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation(); // don't hide the panel as well
      name.value = nameOf(selected, isFolder(selected));
      status('');
      name.blur();
    }
    if (e.key !== 'Enter') return;
    name.blur(); // leaving the box renames it
    if (!editor.element.hidden) editor.focus();
  });
  place.addEventListener('change', () => void moveTo(selected, place.value, nameOf(selected, isFolder(selected))));
  $(id('new')).addEventListener('click', () => { if (onNew) onNew(); else void create(false); });
  $(id('folder')).addEventListener('click', () => void create(true));
  $(id('files')).addEventListener('click', () => { api.openFolder(kind).catch((err) => status(errorText(err), true)); });
  find.addEventListener('input', render);

  return {
    refresh: () => void change(async () => { /* only reads the files again */ }),
    edited: () => {
      status('');
      clearTimeout(timer);
      timer = window.setTimeout(() => void inOrder(flush), SAVE_DELAY);
    },
    left: () => void inOrder(flush),
    select, create, currentFolder, status,
  };
}
