// Pure item logic: parse the text PoE copies with Ctrl+C, match it to prices, build links.
import type { Category, Item, Row } from './types.ts';

const num = (s: string) => Number(s.replace(/[^\d]/g, ''));

const SLOTS = { Head: 'head', Torso: 'body', 'Upper Limb': 'arm', 'Lower Limb': 'leg' } as const;
const CANNOT_USE = 'You cannot use this item';
const BEAST_HELP = 'Right-click to add this to your bestiary.';

/** "6(5-7)% more Maximum Life" becomes "#% more maximum life", to compare with poe.ninja's versions. */
const statKey = (line: string) => line.replace(/ — Unscalable Value$/, '').replace(/ \((?:implicit|enchant|crafted|fractured)\)$/, '')
  .replace(/(\d)\([^)]*\)/g, '$1').replace(/\d+(?:\.\d+)?/g, '#').trim().toLowerCase();

export function parseItem(text: string): Item | undefined {
  // PoE adds invisible characters to some copied items.
  const sections = text.replace(/[\r\u200b\ufeff]/g, '').trim().split(/\n-{4,}(?:\n|$)/)
    .map((s) => s.split('\n').map((l) => l.trim()).filter(Boolean));
  let head = sections[0] ?? [];
  // This warning can have its own divider, which puts the name in the next section.
  if (head.at(-1)?.startsWith(CANNOT_USE)) head = [...head, ...(sections[1] ?? [])];
  // Some items, such as Viscera, have no rarity.
  const rarityAt = head.findIndex((l) => l.startsWith('Rarity: '));
  if (rarityAt < 0 && !head[0]?.startsWith('Item Class: ')) return undefined;
  const rarity = rarityAt < 0 ? 'Normal' : head[rarityAt].slice(8);
  const itemClass = head.find((l) => l.startsWith('Item Class: '))?.slice(12) ?? '';
  const names = head.slice(Math.max(0, rarityAt) + 1).filter((l) => !l.startsWith(CANNOT_USE));
  if (!names.length) return undefined;
  const lines = sections.flat();
  const field = (label: string) => lines.find((l) => l.startsWith(`${label}: `))?.slice(label.length + 2);
  const clean = (s: string) => s.replace(/^Superior /, '').replace(/^Synthesised /, '');

  let name = clean(names[0]);
  const baseType = clean(names[1] ?? names[0]);
  // A Vaal gem copies as the normal gem, with the Vaal name further down.
  if (rarity === 'Gem' && lines.includes(`Vaal ${name}`)) name = `Vaal ${name}`;

  const groups = (field('Sockets') ?? '').split(' ').filter(Boolean);
  const level = field('Level');
  const itemLevel = field('Item Level');
  const slot = Object.entries(SLOTS).find(([label]) => sections.some((s) => s.length === 1 && s[0] === label))?.[1];
  return {
    itemClass, rarity, name,
    baseType: rarity === 'Gem' ? name : baseType,
    links: Math.max(0, ...groups.map((g) => g.split('-').length)),
    itemLevel: itemLevel ? num(itemLevel) : undefined,
    gemLevel: rarity === 'Gem' && level ? num(level) : undefined,
    quality: num(field('Quality') ?? '0'),
    stack: num((field('Stack Size') ?? '1').split('/')[0]) || 1,
    corrupted: lines.includes('Corrupted'),
    identified: !lines.includes('Unidentified'),
    // Captured beasts copy as currency with a random name, and the kind of beast after it.
    ...(lines.includes(BEAST_HELP) && { beast: names[1] ?? names[0] }),
    ...(itemClass === 'Viscera' && { viscera: { slot, lines: lines.map(statKey) } }),
  };
}

export const isStackable = (item: Item) => item.rarity === 'Currency' || item.rarity === 'Divination Card'
  || /Stackable|Divination/.test(item.itemClass);

const CLASS_HINTS: [RegExp, string[]][] = [
  [/Divination/, ['DivinationCard']],
  [/Map Fragment|Misc Map/, ['Fragment', 'Thread', 'Scarab', 'Invitation', 'Astrolabe']],
  [/Delve|Resonator/, ['Resonator', 'Fossil']],
  [/Corpse/, ['Corpse']],
  [/Wombgift/, ['Wombgift']],
];

const NAME_HINTS: [RegExp, string][] = [
  [/Scarab/, 'Scarab'], [/Essence|^Remnant of Corruption$/, 'Essence'], [/Fossil$/, 'Fossil'], [/Resonator$/, 'Resonator'],
  [/(?<!Tainted) Oil$/, 'Oil'], [/Delirium Orb$/, 'DeliriumOrb'], [/Omen/, 'Omen'], [/Tattoo/, 'Tattoo'],
  [/Runegraft/, 'Runegraft'], [/Allflame Ember/, 'AllflameEmber'], [/Thread/, 'Thread'], [/Astrolabe/, 'Astrolabe'],
  [/Ducat/, 'Ducat'], [/Djinn/, 'DjinnCoin'], [/Enshrouding/, 'EnshroudingCrystal'], [/Incubator/, 'Incubator'],
  [/^Vial of/, 'Vial'], [/Wombgift/, 'Wombgift'], [/Invitation/, 'Invitation'],
  [/Artifact|Exotic Coinage|Astragali|Burial Medallion|Scrap Metal/, 'Artifact'],
];
const MAX_LISTS = 8;

/**
 * Price categories worth searching for this item, likeliest first. Empty means it can't be priced by name. There's a
 * limit, so one price check can't download every list.
 */
export function categoriesFor(item: Item, categories: Category[]): string[] {
  const known = new Set(categories.map((c) => c.type));
  const pick = (types: string[]) => [...new Set(types)].filter((t) => known.has(t));
  if (item.viscera) return pick(['Viscera']);
  if (item.beast) return pick(['Beast']);
  if (item.rarity === 'Gem') return pick(['SkillGem']);
  if (item.rarity === 'Unique') {
    const c = item.itemClass;
    // Vaal Aspects (Pieces) are in poe.ninja's unique jewels.
    const first = /Map/.test(c) ? 'UniqueMap'
      : /Pieces/.test(c) ? 'UniqueJewel'
      : /Flask/.test(c) ? 'UniqueFlask'
      : /Tincture/.test(c) ? 'UniqueTincture'
        : /Jewel/.test(c) ? 'UniqueJewel'
          : /Amulet|Ring|Belt/.test(c) ? 'UniqueAccessory'
            : /Helmet|Body Armour|Glove|Boot|Shield|Quiver/.test(c) ? 'UniqueArmour' : 'UniqueWeapon';
    return pick([first, 'UniqueArmour', 'UniqueWeapon', 'UniqueAccessory', 'UniqueJewel', 'UniqueFlask', 'UniqueMap', 'UniqueTincture', 'UniqueRelic']);
  }
  if (!isStackable(item) && !/Map Fragment|Misc Map|Delve|Omen|Incubator|Tattoo|Corpse|Wombgift/.test(item.itemClass)) return [];
  const hinted = CLASS_HINTS.find(([re]) => re.test(item.itemClass))?.[1] ?? ['Currency', 'Essence', 'Oil', 'Fossil'];
  const rest = categories
    .filter((c) => c.source === 'exchange' || /Invitation|Vial|Wombgift|Incubator/.test(c.type))
    .map((c) => c.type);
  const named = NAME_HINTS.filter(([re]) => re.test(item.name)).map(([, type]) => type);
  return pick([...named, ...hinted, ...rest]).slice(0, MAX_LISTS);
}

const gemDetail = (r: Row) => {
  const m = /lvl (\d+)(?:\/(\d+)q)?( corrupted)?/.exec(r.detail ?? '');
  return m ? { level: Number(m[1]), quality: Number(m[2] ?? 0), corrupted: !!m[3] } : undefined;
};

/** Coven Queen's Crown is the only part that can have several stats, so one match might not be all of it. */
const hasSeveralStats = (item: Item, same: Row[]) => item.name === 'Coven Queen\'s Crown' || same.length > 20;

/** Split the prices sharing this item's name into this exact variant and the others. */
export function matchRows(item: Item, rows: Row[]): { exact: Row[]; other: Row[] } {
  // A red beast's own name may be the one poe.ninja lists, so both are checked.
  const same = rows.filter((r) => r.name === item.name || (!!item.beast && r.name === item.beast));
  const split = (test: (r: Row) => boolean) => ({ exact: same.filter(test), other: same.filter((r) => !test(r)) });

  if (item.viscera) {
    // poe.ninja has a price for each stat, such as "#% more Maximum Life". A few parts have lines joined with " / ".
    const { lines } = item.viscera;
    const partsOf = (r: Row) => (r.detail ?? '').split(' / ').map(statKey);
    const found = same.filter((r) => partsOf(r).every((p) => lines.includes(p)))
      .sort((a, b) => b.chaos - a.chaos);
    if (!found.length) return { exact: [], other: [] };
    // A part can have several stats, and their prices can't just be added up.
    const isOneStat = new Set(found.map((r) => r.detail)).size === 1;
    return isOneStat && !hasSeveralStats(item, same) ? { exact: found, other: [] } : { exact: [], other: found };
  }

  if (item.rarity === 'Gem') {
    const distance = (r: Row) => {
      const g = gemDetail(r);
      if (!g) return 999;
      return Math.abs(g.level - (item.gemLevel ?? 1)) * 10 + Math.abs(g.quality - item.quality)
        + (g.corrupted === item.corrupted ? 0 : 15);
    };
    const result = split((r) => distance(r) === 0);
    result.other.sort((a, b) => distance(a) - distance(b));
    return result;
  }

  if (item.rarity === 'Unique' && !item.identified) {
    // Unidentified, it copies with only its base, which several uniques can share, such as the four Vaal Aspects.
    const onBase = rows.filter((r) => (r.detail ?? '').split(' · ').includes(item.baseType));
    const names = [...new Set(onBase.map((r) => r.name))];
    if (names.length === 1) return matchRows({ ...item, name: names[0], identified: true }, rows);
    // One price for each unique it could be, dearest first.
    const best = names.map((n) => onBase.filter((r) => r.name === n).sort((a, b) => (b.listings ?? 0) - (a.listings ?? 0))[0]);
    return { exact: [], other: best.sort((a, b) => b.chaos - a.chaos) };
  }

  if (item.rarity === 'Unique') {
    const parts = (r: Row) => (r.detail ?? '').split(' · ');
    const wantLinks = item.links >= 5 ? item.links : 0;
    // Unique maps don't list their base, so only compare it when some price does.
    const hasBase = same.some((r) => parts(r).includes(item.baseType));
    const result = split((r) => {
      const links = Number(parts(r).find((p) => /^\dL$/.test(p))?.[0] ?? 0);
      return links === wantLinks && (!hasBase || parts(r).includes(item.baseType));
    });
    const byListings = (a: Row, b: Row) => (b.listings ?? 0) - (a.listings ?? 0);
    result.exact.sort(byListings);
    result.other.sort(byListings);
    return result;
  }
  return { exact: same, other: [] };
}

export const TRADE = 'https://www.pathofexile.com/trade';

/** Bases the trade site only finds with a discriminator. Every ordinary map has been plain "Map" since Covens. */
export const TYPE_VARIANTS: Record<string, string> = { Map: 'map' };

/** Official trade site with the item filled in. The site runs the search itself. */
export function tradeUrl(item: Item, league: string): string {
  const lg = encodeURIComponent(league);
  if (item.beast) {
    return `${TRADE}/search/${lg}?q=${encodeURIComponent(JSON.stringify({ query: { status: { option: 'any' }, type: item.beast }, sort: { price: 'asc' } }))}`;
  }
  if (isStackable(item)) return `${TRADE}/exchange/${lg}`;
  // A magic item's name mixes the base with its affixes, so there is no clean base to search for.
  if (item.rarity === 'Magic') return `${TRADE}/search/${lg}`;

  const misc: Record<string, unknown> = {};
  const filters: Record<string, unknown> = {};
  const base = item.baseType.replace(/ \(Tier \d+\)$/, '');
  const type = Object.hasOwn(TYPE_VARIANTS, base) ? { option: base, discriminator: TYPE_VARIANTS[base] } : base;
  const query: Record<string, unknown> = {
    status: { option: 'any' }, type, stats: [{ type: 'and', filters: [] }], filters,
  };
  if (item.rarity === 'Unique' && item.identified) query.name = item.name.replace(/^Foulborn /, '');
  if (item.rarity === 'Gem') {
    if (item.gemLevel) misc.gem_level = { min: item.gemLevel };
    if (item.quality) misc.quality = { min: item.quality };
  } else if (!item.viscera) {
    filters.type_filters = { filters: { rarity: { option: item.rarity.toLowerCase() } } };
    if (item.rarity !== 'Unique' && item.itemLevel) misc.ilvl = { min: item.itemLevel };
  }
  if (item.corrupted) misc.corrupted = { option: 'true' };
  if (Object.keys(misc).length) filters.misc_filters = { filters: misc };
  if (item.links >= 5) filters.socket_filters = { filters: { links: { min: item.links } } };
  return `${TRADE}/search/${lg}?q=${encodeURIComponent(JSON.stringify({ query, sort: { price: 'asc' } }))}`;
}

export const wikiSearch = (q: string) => `https://www.poewiki.net/w/index.php?search=${encodeURIComponent(q)}`;

export function wikiUrl(item: Item): string {
  if (item.rarity === 'Magic') return wikiSearch(item.name);
  const usesBase = item.rarity === 'Rare' || (item.rarity === 'Unique' && !item.identified);
  const title = (usesBase ? item.baseType : item.name).replace(/^Foulborn /, '');
  return `https://www.poewiki.net/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`;
}
