// The quick bar: groups of searches that a click types into the game's open stash or vendor search (Alt+R in game).
import { buildRegex, EXAMPLES, MAX_SEARCH, type RegexData } from './regex.ts';
import type { QuickGroup } from './types.ts';

export const MAX_GROUPS = 20;
export const MAX_SEARCHES = 40;
const MAX_NAME = 40;
/** Longer than a search can be, so a long one can still be saved and shortened later. */
const MAX_TEXT = 1000;

const line = (value: unknown, max: number) => String(value ?? '').replace(/[\r\n\t]+/g, ' ').slice(0, max);

/** Makes saved or sent groups safe to keep: plain text, one line each, and not too many. */
export function cleanBar(value: unknown): QuickGroup[] {
  if (!Array.isArray(value)) throw new Error('The quick bar has to be a list of groups.');
  if (value.length > MAX_GROUPS) throw new Error(`The quick bar can have up to ${MAX_GROUPS} groups.`);
  return value.map((group: { name?: unknown; searches?: unknown }) => {
    const searches = Array.isArray(group?.searches) ? group.searches : [];
    if (searches.length > MAX_SEARCHES) throw new Error(`A group can have up to ${MAX_SEARCHES} searches.`);
    return {
      name: line(group?.name, MAX_NAME),
      searches: searches.map((s: { name?: unknown; text?: unknown }) => ({ name: line(s?.name, MAX_NAME), text: line(s?.text, MAX_TEXT) })),
    };
  });
}

/** Whether a click can type it in: one line, not empty, and short enough for PoE's search box. */
export const canPaste = (text: string) => !!text.trim() && text.length <= MAX_SEARCH;

/** The bar on first use: the example saved searches, grouped by their folder. */
export function starterBar(data: RegexData): QuickGroup[] {
  const groups: QuickGroup[] = [];
  for (const [file, state] of EXAMPLES) {
    const [folder, name] = file.split('/');
    const result = buildRegex(state, data);
    const text = result.searches[0];
    if (result.searches.length !== 1 || result.problems.length || !canPaste(text)) continue;
    let group = groups.find((g) => g.name === folder);
    if (!group) groups.push(group = { name: folder, searches: [] });
    group.searches.push({ name, text });
  }
  return groups;
}
