// Reads an item's mods and matches each one to the trade site's stat ids (static/trade-data.json).

export type ModType = 'explicit' | 'implicit' | 'fractured' | 'crafted' | 'enchant';
export interface Matcher { text: string; advanced?: string; negate?: boolean; value?: number }
export interface Stat {
  ref: string; better: number; inverted?: boolean; ids: Partial<Record<ModType, string[]>>; matchers: Matcher[];
}
interface StatGroup { strat: string; test?: (string | null)[]; stats: Stat[] }
export interface TradeData {
  stats: (Stat | StatGroup)[];
  /** Base type to category, such as "Vaal Regalia" to "Body Armour". */
  bases: Record<string, string>;
  /** Transfigured gem to its variant code and normal gem. */
  gems: Record<string, [variant: string, gem: string]>;
  /** Items sold in bulk to their trade tags, such as "Divine Orb" to "divine". */
  tags: Record<string, string>;
  /** Beasts that can be captured, such as "Vivid Vulture". */
  beasts: string[];
}

export interface Mod {
  stat: Stat; type: ModType;
  /** The line as the item shows it, without roll ranges. */
  text: string;
  /** As shown on the item. Damage ranges ("Adds 5 to 10") use their average, like the trade site. */
  value?: number; min?: number; max?: number;
  /** The item's wording is the reverse of the stat's ("reduced" instead of "increased"). */
  negate: boolean;
  tier?: number; source?: string;
}

export const ARMOUR = ['Body Armour', 'Boots', 'Gloves', 'Helmet', 'Shield'];
export const WEAPON = [
  'Bow', 'Claw', 'Dagger', 'Rune Dagger', 'Sceptre', 'Wand', 'Staff', 'Warstaff', 'Fishing Rod',
  'One-Handed Axe', 'One-Handed Mace', 'One-Handed Sword', 'Two-Handed Axe', 'Two-Handed Mace', 'Two-Handed Sword',
];

const inGroup = (category: string | undefined, test: string) => !!category && (test === 'WEAPON' ? WEAPON.includes(category)
  : test === 'ARMOUR' ? ARMOUR.includes(category)
    : test === 'HEIST_EQUIPMENT' ? /^Heist (Tool|Brooch|Gear|Cloak)$/.test(category) : test === category);

const SOURCES: [RegExp, string][] = [
  [/^The Shaper's$|^of Shaping$/, 'Shaper'], [/^Eldritch$|^of the Elder$|^The Elder's$/, 'Elder'],
  [/^Crusader's$|^of the Crusade$/, 'Crusader'], [/^Hunter's$|^of the Hunt$/, 'Hunter'],
  [/^Redeemer's$|^of Redemption$/, 'Redeemer'], [/^Warlord's$|^of the Conquest$/, 'Warlord'],
];

interface Header { type: ModType; tier?: number; source?: string; increased: number }

/** Reads a line such as: { Prefix Modifier "Hale" (Tier: 8) — Life — 20% Increased } */
function parseHeader(line: string): Header {
  const [info, ...rest] = line.slice(1, -1).split('—').map((s) => s.trim());
  const name = /"([^"]*)"/.exec(info)?.[1];
  const tier = Number(/\(Tier: (\d+)\)/.exec(info)?.[1]) || undefined;
  const increased = Number(rest.map((r) => /^([\d.]+)% Increased$/.exec(r)?.[1]).find(Boolean) ?? 0);
  return {
    type: /Implicit/.test(info) ? 'implicit' : /^Fractured/.test(info) ? 'fractured'
      : /^Master Crafted/.test(info) ? 'crafted' : 'explicit',
    tier, increased,
    source: /^Searing Exarch/.test(info) ? 'Exarch' : /^Eater of Worlds/.test(info) ? 'Eater'
      : /^Corruption/.test(info) ? 'Corrupted' : SOURCES.find(([re]) => name && re.test(name))?.[1],
  };
}

const SUFFIX = / \((implicit|enchant|crafted|fractured|scourge)\)$/;
const SUFFIXES = / \((?:implicit|enchant|crafted|fractured|scourge)\)(?=\n|$)/g;
const UNSCALABLE = / — Unscalable Value$/;
const NUMBER = /(?<![\d)])[+-]?\d+(?:\.\d+)?(?:\([^)]*\))?/g;

interface Roll { literal: string; value: number; min: number; max: number }

/** "+120(110-119) to X" becomes "# to X" and its rolls, then versions with some numbers left as they are. */
function* patterns(line: string): Generator<{ text: string; rolls: Roll[] }> {
  const rolls: Roll[] = [];
  const base = line.replaceAll('()', '').replaceAll('(...)', '').replace(NUMBER, (match) => {
    const [, literal, range] = /^([^(]+)(?:\((.*)\))?$/.exec(match)!;
    const value = Number(literal);
    const bounds = /^(-?[\d.]+)(?:-(-?[\d.]+))?$/.exec(range ?? '');
    const [a, b] = bounds ? [Number(bounds[1]), Number(bounds[2] ?? bounds[1])] : [value, value];
    rolls.push({ literal, value, min: Math.min(a, b), max: Math.max(a, b) });
    return range !== undefined && !bounds ? `#(${range})` : '#';
  });
  if (rolls.length <= 4) {
    const bits = (n: number) => n.toString(2).replaceAll('0', '').length;
    const masks = Array.from({ length: 2 ** rolls.length }, (_, i) => i).sort((a, b) => bits(a) - bits(b));
    for (const literal of masks) {
      let i = -1;
      const text = base.replace(/#/g, () => { i++; return literal & (1 << i) ? rolls[i].literal : '#'; });
      yield { text, rolls: rolls.filter((_, n) => !(literal & (1 << n))) };
    }
  }
  yield { text: line, rolls: [] };
}

const average = (n: number[]) => Math.round((n.reduce((a, b) => a + b, 0) / n.length) * 100) / 100;

function cleanLine(line: string): string {
  return line.replace(UNSCALABLE, '').replace(SUFFIXES, '').replace(/(\d)\([^)]*\)/g, '$1').replaceAll('()', '');
}

export function modReader(data: TradeData) {
  const index = new Map<string, Stat | StatGroup>();
  for (const entry of data.stats) {
    for (const stat of 'stats' in entry ? entry.stats : [entry]) {
      for (const m of stat.matchers) {
        for (const text of [m.text, m.advanced]) if (text && !index.has(text)) index.set(text, entry);
      }
    }
  }

  function pickStat(entry: Stat | StatGroup, text: string, type: ModType, category?: string): Stat | undefined {
    if (!('stats' in entry)) return entry.ids[type] ? entry : undefined;
    if (entry.test) { // the same wording means a different stat on weapons or armour
      const exact = entry.test.findIndex((t) => t !== null && inGroup(category, t));
      const stat = entry.stats[exact >= 0 ? exact : entry.test.indexOf(null)];
      return stat?.ids[type] ? stat : undefined;
    }
    const usable = entry.stats.filter((s) => s.ids[type] && s.matchers.some((m) => m.text === text || m.advanced === text));
    if (entry.strat !== 'trivial-merge' || usable.length < 2) return usable[0];
    return { ...usable[0], ids: { [type]: [...new Set(usable.flatMap((s) => s.ids[type]!))] } };
  }

  function match(line: string, header: Header, category?: string): Mod | undefined {
    const source = line.replace(SUFFIXES, '');
    const fixed = UNSCALABLE.test(source);
    for (const { text, rolls } of patterns(source.replace(UNSCALABLE, ''))) {
      const entry = index.get(text);
      const stat = entry && pickStat(entry, text, header.type, category);
      const matcher = stat?.matchers.find((m) => m.text === text || m.advanced === text);
      if (!stat || !matcher) continue;
      const decimals = rolls.some((r) => r.literal.includes('.')) ? 100 : 1;
      // Quality on jewellery raises its mods, but the copied numbers don't include it.
      const scales = header.increased > 0 && !fixed;
      const scale = (n: number) => (scales
        ? Math.trunc((n * (1 + header.increased / 100) + 1e-9) * decimals) / decimals : n);
      const roll = rolls.length ? {
        value: average(rolls.map((r) => scale(r.value))),
        min: average(rolls.map((r) => scale(r.min))), max: average(rolls.map((r) => scale(r.max))),
      } : matcher.value !== undefined && stat.ref.includes('#')
        ? { value: matcher.value, min: matcher.value, max: matcher.value } : {};
      let shown = cleanLine(source);
      if (scales) for (const r of rolls) shown = shown.replace(r.literal, (r.literal[0] === '+' ? '+' : '') + scale(r.value));
      return {
        stat, type: header.type, text: shown, ...roll, negate: !!matcher.negate, tier: header.tier, source: header.source,
      };
    }
    return undefined;
  }

  /** Every mod on the item, plus the lines that should be mods but have no trade stat. */
  return function readMods(itemText: string, category?: string): { mods: Mod[]; unknown: string[] } {
    const sections = itemText.replace(/\r/g, '').trim().split(/\n-{4,}(?:\n|$)/)
      .map((s) => s.split('\n').map((l) => l.trim()).filter(Boolean)).slice(1);
    const advanced = sections.some((s) => s.some((l) => l.startsWith('{ ')));
    const mods: Mod[] = [];
    const unknown: string[] = [];

    const readLines = (all: string[], header: Header, isMod: boolean) => {
      let inNote = false;
      const lines = all.filter((line) => { // explanations in brackets, sometimes over several lines
        if (line.startsWith('(')) inNote = true;
        const skip = inNote;
        if (line.endsWith(')')) inNote = false;
        return !skip;
      });
      for (let i = 0; i < lines.length; i++) {
        const type = SUFFIX.exec(lines[i])?.[1];
        if (!isMod && advanced && !type) continue; // flavour text and the like
        const use = type && type !== 'scourge' ? { ...header, type: type as ModType } : header;
        const start = i;
        let found: Mod | undefined;
        for (let end = start + 1; end <= Math.min(lines.length, start + 5) && !found; end++) {
          found = match(lines.slice(start, end).join('\n'), use, category);
          if (found) i = end - 1;
        }
        if (found) mods.push(found);
        else if (isMod || type) unknown.push(cleanLine(lines[start]));
      }
    };

    for (const section of sections) {
      const first = section.findIndex((l) => l.startsWith('{ '));
      readLines(first < 0 ? section : section.slice(0, first), { type: 'explicit', increased: 0 }, false);
      for (let i = first; i >= 0 && i < section.length;) {
        let end = i + 1;
        while (end < section.length && !section[end].startsWith('{ ')) end++;
        readLines(section.slice(i + 1, end), parseHeader(section[i]), true);
        i = end;
      }
    }
    return { mods, unknown };
  };
}
