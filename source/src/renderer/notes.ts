// The Notes tab: plain text notes in folders.
import { $ } from './dom.ts';
import { setupLibrary } from './library.ts';

/** Returns a function that picks up changes made outside Toolbelt. */
export function setupNotes(): () => void {
  const area = $<HTMLTextAreaElement>('note-text');
  const notes = setupLibrary({
    kind: 'notes', prefix: 'note', words: { one: 'note', many: 'notes', all: 'All notes' },
    editor: {
      element: area,
      get: () => area.value,
      set: (text) => {
        area.value = text;
        area.scrollTop = 0;
      },
      lock: (locked) => { area.readOnly = locked; },
      focus: () => area.focus(),
    },
  });
  area.addEventListener('input', notes.edited);
  area.addEventListener('blur', notes.left);
  $('note-new-here').addEventListener('click', () => void notes.create(false));
  return notes.refresh;
}
