// Builds search text for PoE's stash, vendor and other search boxes. Spaces mean AND, quotes group words, ! excludes
// and | means OR. Since 3.29, search also reads advanced descriptions, so "35% increased" can be "35(31-35)% increased".
import { asLine, cover, type Rules } from './regex-match.ts';

export const MAX_SEARCH = 250;

// ---- Data (static/regex-data.json) ----

export interface RegexOption {
  /** The line's text, with # for numbers. Saved searches use this, so they still work after the data is updated. */
  key: string;
  label?: string;
  section?: string;
  /** Text that's only on this option. */
  match: string;
  /** For a lowest value: what's just before and after the number. */
  value?: [before: string, after: string];
  /** What it can roll, highest first. */
  tiers?: [min: number, max: number][];
  /** The rest of this item's own text. */
  more?: string[];
}
export interface RegexPool extends Rules {
  options: RegexOption[];
  /** Other text these items can have. */
  noise: string[];
  /** Options nothing can tell apart from something else. */
  left: string[];
  /** Picks can share a piece of text. */
  share?: boolean;
  /** The options are whole items, so one item can't be two of them. */
  names?: boolean;
}
export interface RegexData { source: string; pools: Record<string, RegexPool> }

export const labelOf = (o: RegexOption) => o.label ?? o.key;

// ---- Numbers ----

/** Matches whole numbers from `min` up: 84 becomes 8[4-9]|9\d|\d{3}. `digits` is the most digits it could have. */
export function atLeast(min: number, digits = 3): string {
  const text = String(Math.max(0, Math.floor(min)));
  const out: string[] = [];
  const rest = (n: number) => '\\d'.repeat(n);
  const from = (n: number) => (n === 0 ? '\\d' : n === 9 ? '9' : `[${n}-9]`);
  const size = text.length;
  if (/^\d0*$/.test(text)) {
    out.push(from(Number(text[0]) || (size > 1 ? 1 : 0)) + rest(size - 1));
  } else {
    for (let i = size - 1; i >= 0; i--) {
      const digit = Number(text[i]);
      if (i === size - 1) out.push(text.slice(0, i) + from(digit));
      else if (digit < 9) out.push(text.slice(0, i) + from(digit + 1) + rest(size - 1 - i));
    }
  }
  if (digits > size) out.push(digits === size + 1 ? `\\d{${digits}}` : `\\d{${size + 1},}`);
  return out.join('|');
}

/** Every whole number between two others, for short ranges such as map tiers. */
export function between(min: number, max: number): string {
  const groups = new Map<string, number[]>();
  for (let n = min; n <= max; n++) {
    const tens = String(n).slice(0, -1);
    groups.set(tens, [...(groups.get(tens) ?? []), n % 10]);
  }
  return [...groups].map(([tens, ones]) => tens
    + (ones.length === 10 ? '\\d' : ones.length === 1 ? ones[0] : `[${ones[0]}${ones.length > 2 ? '-' : ''}${ones.at(-1)}]`)).join('|');
}

// ---- What you can search for ----

export interface RegexFilter {
  id: string; label: string;
  /** A list to choose from, a lowest number, or text to type. */
  choices?: [value: string, label: string][];
  max?: number;
  hint?: string;
  /** The search for a value, or undefined if the value doesn't work. `all` has every filter's value. */
  term: (value: string, all: Record<string, string>) => string | undefined;
}

const quote = (term: string) => `"${term}"`;
const choice = (id: string, label: string, options: [value: string, label: string, term: string][]): RegexFilter => ({
  id, label, choices: options.map(([value, text]) => [value, text]), term: (v) => options.find(([value]) => value === v)?.[2],
});
/** A lowest number, written just after `before` on the item. */
const lowest = (id: string, label: string, before: string, after = '', max = 999): RegexFilter => ({
  id, label, max,
  term: (v) => (/^\d+$/.test(v) && Number(v) > 0 && Number(v) <= max
    ? quote(`${before}(${atLeast(Number(v), String(max).length)})${after}`) : undefined),
});

const RARITY = choice('rarity', 'Rarity', [
  ['normal', 'Normal', '"rarity: normal"'], ['magic', 'Magic', '"rarity: magic"'], ['rare', 'Rare', '"rarity: rare"'],
  ['magic-rare', 'Magic or rare', '"rarity: (magic|rare)"'], ['unique', 'Unique', '"rarity: unique"'],
  ['not-unique', 'Not unique', '"!rarity: unique"'],
]);
const CORRUPTED = choice('corrupted', 'Corrupted', [['no', 'No', '!corrupted'], ['yes', 'Yes', 'corrupted']]);
const IDENTIFIED = choice('identified', 'Identified', [['yes', 'Yes', '!unidentified'], ['no', 'No', 'unidentified']]);
const ITEM_LEVEL = lowest('level', 'Lowest item level', 'item level: ', '', 100);
const QUALITY = lowest('quality', 'Lowest quality', 'quality[^:]*: \\+', '%', 100);
const BASICS = [RARITY, CORRUPTED, IDENTIFIED, ITEM_LEVEL];

/** Every order for a few linked sockets. */
function linkOrders(colours: string): string[] {
  if (colours.length < 2) return [colours];
  return [...new Set([...colours].flatMap((c, i) => linkOrders(colours.slice(0, i) + colours.slice(i + 1)).map((rest) => c + rest)))];
}
const SOCKETS: RegexFilter[] = [
  choice('links', 'Linked sockets', [3, 4, 5, 6].map((n) => [String(n), n === 6 ? '6' : `${n} or more`, `"sockets: .*(-\\w){${n - 1}}"`])),
  choice('sockets', 'Sockets', [3, 4, 5, 6].map((n) => [String(n), n === 6 ? '6' : `${n} or more`, `"sockets: (\\w[ -]){${n - 1}}\\w"`])),
  {
    id: 'colours', label: 'Linked colours', hint: 'RRB, in any order',
    term: (v) => (/^[rgbw]{2,4}$/i.test(v.trim())
      ? quote(`sockets: .*(${linkOrders(v.trim().toLowerCase()).map((o) => [...o].join('-')).join('|')})`) : undefined),
  },
];

const MAP_TOTALS = [
  lowest('drops', 'Lowest Atlas Drops', 'atlas drops: \\+', '%'), lowest('pack', 'Lowest pack size', 'pack size: \\+', '%'),
  lowest('item-rarity', 'Lowest item rarity', 'item rarity: \\+', '%'), lowest('maps', 'Lowest more maps', 'more maps: \\+', '%'),
  lowest('threads', 'Lowest more Threads', 'more threads: \\+', '%'), lowest('currency', 'Lowest more currency', 'more currency: \\+', '%'),
  lowest('cards', 'Lowest more cards', 'more divination cards: \\+', '%'),
];
const TIERS = Array.from({ length: 17 }, (_, i): [string, string] => [String(i + 1), String(i + 1)]);
const MAP_TIERS: RegexFilter[] = [
  {
    id: 'tier', label: 'Lowest tier', choices: TIERS,
    term: (v, all) => {
      const [min, max] = [Number(v), Number(all['tier-max'] || 17)];
      // Modifiers have tiers too, written "(Tier: 1)", so this needs the word map.
      return min <= max ? quote(`map \\(?tier:? (${between(min, max)})(\\)|$)`) : undefined;
    },
  },
  { id: 'tier-max', label: 'Highest tier', choices: TIERS, term: (v, all) => (all.tier ? '' : MAP_TIERS[0].term('1', { 'tier-max': v })) },
];

export interface RegexTarget {
  id: string; name: string;
  /** Where new searches go, and how the list of targets is grouped. */
  folder: string;
  pool?: string;
  filters: RegexFilter[];
  /** poe.ninja lists with prices for these names. */
  prices?: string[];
  note?: string;
}

const gear = (id: string, name: string, more: RegexFilter[] = []): RegexTarget =>
  ({ id, name, folder: 'Gear', pool: id, filters: [...BASICS, ...more] });
const bulk = (id: string, name: string, prices: string[], note?: string): RegexTarget =>
  ({ id, name, folder: 'Currency and cards', pool: id, filters: [], prices, note });
const NAMES_ONLY = 'Toolbelt doesn\'t have all the text on these, so check the results before selling or using anything.';

export const TARGETS: RegexTarget[] = [
  {
    id: 'maps', name: 'Maps', folder: 'Maps', pool: 'maps', filters: [...MAP_TIERS, ...MAP_TOTALS, QUALITY, RARITY, CORRUPTED, IDENTIFIED],
    note: 'Unidentified maps hide their modifiers, so Avoid can\'t rule them out. Set Identified to Yes to leave them out.',
  },
  { id: 'idols', name: 'Idols', folder: 'Maps', pool: 'idols', filters: [...BASICS] },
  { id: 'charts', name: 'Charts', folder: 'Maps', pool: 'charts', filters: [...BASICS] },
  { id: 'vendor', name: 'Vendors and leveling', folder: 'Vendors', pool: 'gear', filters: [...SOCKETS, ...BASICS] },
  gear('boots', 'Boots', SOCKETS), gear('gloves', 'Gloves', SOCKETS), gear('helmets', 'Helmets', SOCKETS),
  gear('body', 'Body armour', SOCKETS), gear('shields', 'Shields', SOCKETS), gear('belts', 'Belts'), gear('rings', 'Rings'),
  gear('amulets', 'Amulets'), gear('quivers', 'Quivers'), gear('bows', 'Bows', SOCKETS), gear('wands', 'Wands', SOCKETS),
  gear('one-handed', 'One-handed weapons', SOCKETS), gear('two-handed', 'Two-handed weapons', SOCKETS),
  { id: 'jewels', name: 'Jewels', folder: 'Jewels', pool: 'jewels', filters: BASICS },
  { id: 'abyss-jewels', name: 'Abyss jewels', folder: 'Jewels', pool: 'abyss-jewels', filters: BASICS },
  { id: 'cluster-jewels', name: 'Cluster jewels', folder: 'Jewels', pool: 'cluster-jewels', filters: BASICS },
  { id: 'flasks', name: 'Flasks', folder: 'Flasks', pool: 'flasks', filters: [QUALITY, ...BASICS] },
  { id: 'tinctures', name: 'Tinctures', folder: 'Flasks', pool: 'tinctures', filters: [QUALITY, ...BASICS] },
  { id: 'beasts', name: 'Beasts', folder: 'Beasts', pool: 'beasts', filters: [], prices: ['Beast'], note: NAMES_ONLY },
  {
    id: 'gems', name: 'Gems', folder: 'Gems', pool: 'gems', note: NAMES_ONLY,
    filters: [choice('gem-level', 'Gem level', [['20', '20 or 21', '"^level: 2[01]"'], ['21', '21', '"^level: 21"']]), QUALITY, CORRUPTED],
  },
  {
    id: 'contracts', name: 'Contracts and blueprints', folder: 'Heist', pool: 'contracts',
    filters: [lowest('area', 'Lowest area level', 'area level: ', '', 100), RARITY, CORRUPTED, IDENTIFIED],
  },
  bulk('cards', 'Divination cards', ['DivinationCard'], NAMES_ONLY), bulk('currency', 'Currency and fragments', ['Currency', 'Fragment']),
  bulk('essences', 'Essences', ['Essence']), bulk('fossils', 'Fossils and resonators', ['Fossil', 'Resonator']),
  bulk('oils', 'Oils', ['Oil']), bulk('deliriums', 'Delirium Orbs', ['DeliriumOrb']), bulk('catalysts', 'Catalysts', ['Currency']),
  bulk('omens', 'Omens', ['Omen']), bulk('tattoos', 'Tattoos', ['Tattoo']), bulk('runegrafts', 'Runegrafts', ['Runegraft']),
  bulk('threads', 'Threads', ['Thread']),
  { id: 'custom', name: 'Write your own', folder: 'Other', filters: [] },
];
export const FOLDERS = [...new Set(TARGETS.map((t) => t.folder))];

// ---- Saved searches ----

export interface RegexPick { avoid?: boolean; min?: number }
export interface RegexState {
  target: string;
  /** Whether an item needs one of the wanted picks, or all of them. */
  need: 'any' | 'all';
  picks: Record<string, RegexPick>;
  filters: Record<string, string>;
  /** Search text to add as it is. */
  extra: string;
}

export const newState = (target: string, more: Partial<RegexState> = {}): RegexState =>
  ({ target, need: 'any', picks: {}, filters: {}, extra: '', ...more });
export const saveState = (s: RegexState) => `${JSON.stringify(s, null, 2)}\n`;

/** Reads a saved search, or returns undefined if it isn't one. Ignores any parts it doesn't understand. */
export function readState(text: string): RegexState | undefined {
  let saved: any;
  try {
    saved = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!saved || !TARGETS.some((t) => t.id === saved.target)) return undefined;
  const entries = (value: unknown) => (value && typeof value === 'object' ? Object.entries(value) : []);
  return newState(saved.target, {
    need: saved.need === 'all' ? 'all' : 'any',
    picks: Object.fromEntries(entries(saved.picks).map(([key, p]: [string, any]) => [key, {
      ...(p?.avoid === true && { avoid: true }), ...(Number.isInteger(p?.min) && p.min > 0 && { min: p.min }),
    }])),
    filters: Object.fromEntries(entries(saved.filters).filter(([, v]) => typeof v === 'string')) as Record<string, string>,
    extra: typeof saved.extra === 'string' ? saved.extra : '',
  });
}

// ---- Building the search ----

export interface RegexResult {
  /** More than one when it's too long for a single search. Use them one after another. */
  searches: string[];
  problems: string[];
}

/** In advanced descriptions the roll range comes straight after the number. */
const RANGE = '(\\([^)]*\\))?';

function termFor(option: RegexOption, min?: number): string {
  if (!min || !option.value) return option.match;
  const [before, after] = option.value;
  const sign = before ? '[+-]?' : '';
  return `${before}${sign}(${atLeast(min, 4)})${RANGE}${after}`;
}

/** The terms for some picks. They may share text, but never match anything that isn't picked. */
function termsFor(picked: [RegexOption, RegexPick][], pool: RegexPool, canShare: boolean): string[] {
  const separate = picked.map(([option, pick]) => termFor(option, pick.min));
  if (!canShare || !pool.share || picked.length < 2) return separate;
  const simple = picked.filter(([, pick]) => !pick.min).map(([option]) => option);
  const chosen = new Set(simple);
  const avoid = [
    ...pool.noise, ...pool.options.flatMap((o) => (chosen.has(o) ? [] : [o.key, ...(o.more ?? [])])),
  ].map(asLine).join('\n');
  const { pieces, missed } = cover(simple.map((o) => asLine(o.key)), avoid, pool);
  const shared = [
    ...pieces, ...simple.filter((o) => missed.includes(asLine(o.key))).map((o) => o.match),
    ...picked.filter(([, pick]) => pick.min).map(([option, pick]) => termFor(option, pick.min)),
  ];
  return shared.join('|').length < separate.join('|').length ? shared : separate;
}

export function buildRegex(state: RegexState, data?: RegexData): RegexResult {
  const target = TARGETS.find((t) => t.id === state.target)!;
  const pool = target.pool ? data?.pools[target.pool] : undefined;
  const problems: string[] = [];
  const picked: [RegexOption, RegexPick][] = [];
  const gone: string[] = [];
  if (pool) {
    const byKey = new Map(pool.options.map((o) => [o.key, o]));
    for (const [key, pick] of Object.entries(state.picks)) {
      const option = byKey.get(key);
      if (option) picked.push([option, pick]);
      else gone.push(key);
    }
  }
  if (gone.length) problems.push(`These aren't in the game data any more, so they're not in the search: ${gone.join('; ')}`);

  const wanted = picked.filter(([, p]) => !p.avoid);
  const avoided = picked.filter(([, p]) => p.avoid);
  const isAny = !!pool?.names || state.need === 'any';
  const fixed: string[] = [];
  if (pool && avoided.length) fixed.push(quote(`!${termsFor(avoided, pool, true).join('|')}`));
  for (const filter of target.filters) {
    const value = state.filters[filter.id]?.trim();
    if (!value) continue;
    const term = filter.term(value, state.filters);
    if (term) fixed.push(term);
    else if (term === undefined) problems.push(`"${filter.label}" doesn't work with ${value}.`);
  }
  if (state.extra.trim()) fixed.push(state.extra.trim());

  const wants = pool && wanted.length ? termsFor(wanted, pool, isAny) : [];
  if (!isAny) {
    const search = [...wants.map(quote), ...fixed].join(' ');
    if (search.length > MAX_SEARCH) problems.push(`This is ${search.length - MAX_SEARCH} characters too long for PoE. Remove something.`);
    return { searches: search ? [search] : [], problems };
  }

  // If one search is too long, share out the wanted terms. Everything else has to be in each of them.
  const searches: string[] = [];
  const build = (terms: string[]) => [...(terms.length ? [quote(terms.join('|'))] : []), ...fixed].join(' ');
  let group: string[] = [];
  for (const term of wants) {
    if (group.length && build([...group, term]).length > MAX_SEARCH) {
      searches.push(build(group));
      group = [];
    }
    group.push(term);
  }
  const last = build(group);
  if (last) searches.push(last);
  const longest = Math.max(0, ...searches.map((s) => s.length));
  if (longest > MAX_SEARCH) problems.push(`This is ${longest - MAX_SEARCH} characters too long for PoE. Remove something.`);
  return { searches, problems };
}

// ---- Trying a search ----

/** Whether a search would highlight an item with this text, as closely as JavaScript can copy PoE's search. */
export function wouldMatch(search: string, itemText: string): boolean {
  const text = itemText.replace(/\r/g, '');
  const terms = [...search.matchAll(/(!?)"([^"]*)"|(\S+)/g)].map((m) => `${m[1] ?? ''}${m[2] ?? m[3]}`);
  return terms.length > 0 && terms.every((term) => {
    const not = term.startsWith('!');
    return new RegExp(not ? term.slice(1) : term, 'im').test(text) !== not;
  });
}

/** Examples for new users. */
export const EXAMPLES: [path: string, state: RegexState][] = [
  ['Maps/No reflect or no-regen', newState('maps', {
    picks: {
      'Rare Monsters have Physical Thorns reflecting # Physical Damage': { avoid: true },
      'Rare Monsters have Elemental Thorns reflecting # Elemental Damage': { avoid: true },
      'Players cannot Regenerate Life, Mana or Energy Shield': { avoid: true },
    },
    filters: { identified: 'yes' },
  })],
  ['Vendors/Three or more links', newState('vendor', { filters: { links: '3' } })],
  ['Vendors/Movement speed boots', newState('boots', { picks: { '#% increased Movement Speed': { min: 15 } } })],
  ['Gear/Six links', newState('vendor', { filters: { links: '6' } })],
];
