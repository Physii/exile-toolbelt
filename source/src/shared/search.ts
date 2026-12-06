// Turns an item into trade search filters, and the chosen filters into a search.
import { isStackable, parseItem, TRADE, TYPE_VARIANTS } from './item.ts';
import { ARMOUR, modReader, WEAPON, type Mod, type TradeData } from './mods.ts';
import type { Filter, Item, ListingStatus, SearchForm, SearchPreset } from './types.ts';

const CATEGORY_IDS: Record<string, string> = {
  'Abyss Jewel': 'jewel.abyss', Amulet: 'accessory.amulet', Belt: 'accessory.belt', 'Body Armour': 'armour.chest',
  Boots: 'armour.boots', Bow: 'weapon.bow', Claw: 'weapon.claw', 'Cluster Jewel': 'jewel.cluster', Dagger: 'weapon.dagger',
  Flask: 'flask', Gloves: 'armour.gloves', Helmet: 'armour.helmet', Jewel: 'jewel', 'One-Handed Axe': 'weapon.oneaxe',
  'One-Handed Mace': 'weapon.onemace', 'One-Handed Sword': 'weapon.onesword', Quiver: 'armour.quiver',
  Ring: 'accessory.ring', 'Rune Dagger': 'weapon.runedagger', Sceptre: 'weapon.sceptre', Shield: 'armour.shield',
  Staff: 'weapon.staff', 'Two-Handed Axe': 'weapon.twoaxe', 'Two-Handed Mace': 'weapon.twomace',
  'Two-Handed Sword': 'weapon.twosword', Wand: 'weapon.wand', Warstaff: 'weapon.warstaff',
};
const SLOT_NAMES = { head: 'Any head', body: 'Any torso', arm: 'Any upper limb', leg: 'Any lower limb' };
/** Their base decides what they are, so similar items must share it. */
const BASE_MATTERS = ['Cluster Jewel', 'Flask', 'Jewel', 'Abyss Jewel'];
const INFLUENCES = ['Shaper', 'Elder', 'Crusader', 'Hunter', 'Redeemer', 'Warlord'];
const round = (n: number) => Math.round(n * 100) / 100;
// ---- Stats the trade site adds up for you ----

const ELEMENTS = ['Fire', 'Cold', 'Lightning'];
const TOTALS: { id: string; label: (n: number) => string; parts: (ref: string) => number; needs?: string }[] = [
  {
    id: 'pseudo.pseudo_total_elemental_resistance', label: (n) => `+${n}% total Elemental Resistance`,
    parts: (ref) => (ref === '+#% to all Elemental Resistances' ? 3
      : /^\+#% to \w+(?: and \w+)? Resistances?$/.test(ref) ? ELEMENTS.filter((e) => ref.includes(e)).length : 0),
  },
  {
    id: 'pseudo.pseudo_total_chaos_resistance', label: (n) => `+${n}% total Chaos Resistance`,
    parts: (ref) => (/^\+#% to (?:\w+ and )?Chaos Resistances?$/.test(ref) ? 1 : 0),
  },
  {
    id: 'pseudo.pseudo_total_life', label: (n) => `+${n} total maximum Life`, needs: '+# to maximum Life',
    parts: (ref) => (ref === '+# to maximum Life' ? 1
      : /^\+# to (?:all Attributes|Strength(?: and \w+)?)$/.test(ref) ? 0.5 : 0),
  },
];

/** Totals aren't written on the item, so they start hidden and unticked. */
function totals(mods: Mod[]): Filter[] {
  return TOTALS.flatMap((total): Filter[] => {
    const parts = mods.filter((m) => m.value !== undefined && total.parts(m.stat.ref) > 0);
    if (!parts.length || (total.needs && !parts.some((m) => m.stat.ref === total.needs))) return [];
    const value = Math.floor(parts.reduce((sum, m) => sum + (m.negate ? -1 : 1) * m.value! * total.parts(m.stat.ref), 0));
    if (value <= 0) return [];
    return [{
      label: total.label(value), tags: [`Worked out from ${parts.length} mod${parts.length > 1 ? 's' : ''}`],
      on: false, extra: true, min: value, ids: [total.id],
    }];
  });
}

// ---- Defences and weapon damage ----

/** Uses the numbers written on the item. They start unticked, because its mods are already part of them. */
function properties(text: string, category?: string): Filter[] {
  const lines = text.replace(/\r/g, '').split('\n').map((l) => l.trim());
  const field = (name: string) => lines.find((l) => l.startsWith(`${name}: `))?.slice(name.length + 2);
  const add = (label: string, value: number, path: [string, string], more: Partial<Filter> = {}): Filter[] => (value > 0 ? [{
    label: `${label}: ${value}`, tags: [], on: false, min: value, path, ...more,
  }] : []);
  const written = (name: string, path: [string, string]) => add(name, parseFloat(field(name) ?? '') || 0, path);

  if (category && ARMOUR.includes(category)) {
    return [
      ...written('Armour', ['armour_filters', 'ar']), ...written('Evasion Rating', ['armour_filters', 'ev']),
      ...written('Energy Shield', ['armour_filters', 'es']), ...written('Ward', ['armour_filters', 'ward']),
      ...written('Chance to Block', ['armour_filters', 'block']),
    ];
  }
  if (category && WEAPON.includes(category)) {
    const damage = (name: string) => [...(field(name) ?? '').matchAll(/(\d+)-(\d+)/g)]
      .reduce((sum, m) => sum + (Number(m[1]) + Number(m[2])) / 2, 0);
    const speed = parseFloat(field('Attacks per Second') ?? '') || 0;
    const physical = Math.round(damage('Physical Damage') * speed * 10) / 10;
    const elemental = Math.round(damage('Elemental Damage') * speed * 10) / 10;
    const worked = { extra: true, tags: ['Worked out from damage and attack speed'] };
    return [
      ...written('Critical Strike Chance', ['weapon_filters', 'crit']), ...written('Attacks per Second', ['weapon_filters', 'aps']),
      ...(physical && elemental ? add('DPS', round(physical + elemental), ['weapon_filters', 'dps'], worked) : []),
      ...add('Physical DPS', physical, ['weapon_filters', 'pdps'], worked),
      ...add('Elemental DPS', elemental, ['weapon_filters', 'edps'], worked),
    ];
  }
  if (category === 'Map') {
    // Written like "Atlas Drops: +61% (augmented)". Drops are what a map is bought for, so those start ticked.
    const percent = (name: string) => parseFloat((field(name) ?? '').replace('+', '')) || 0;
    const map = (name: string, on: boolean, where: { path?: [string, string]; id?: string }) => {
      const value = percent(name);
      return value > 0 ? [{
        label: `${name}: ${value}%`, tags: [], on, min: value,
        ...(where.path ? { path: where.path } : { ids: [where.id!] }),
      }] : [];
    };
    return [
      ...map('Atlas Drops', true, { path: ['map_filters', 'map_bonus'] }),
      ...map('Item Quantity', true, { path: ['map_filters', 'map_iiq'] }),
      ...map('More Currency', true, { id: 'pseudo.pseudo_map_more_currency_drops' }),
      ...map('More Threads', true, { id: 'pseudo.pseudo_map_more_scarab_drops' }),
      ...map('More Scarabs', true, { id: 'pseudo.pseudo_map_more_scarab_drops' }),
      ...map('More Maps', true, { id: 'pseudo.pseudo_map_more_map_drops' }),
      ...map('More Divination Cards', true, { id: 'pseudo.pseudo_map_more_card_drops' }),
      ...map('Item Rarity', false, { path: ['map_filters', 'map_iir'] }),
      ...map('Monster Pack Size', false, { path: ['map_filters', 'map_packsize'] }),
    ];
  }
  return [];
}

// ---- Mods ----

const TYPE_TAGS: Record<Mod['type'], string> = {
  explicit: 'Explicit', implicit: 'Implicit', fractured: 'Fractured', crafted: 'Crafted', enchant: 'Enchant',
};

function modFilter(mod: Mod): Filter {
  const { value, stat, type } = mod;
  // Crafted and fractured mods work like ordinary ones, so items with the ordinary mod are found too.
  const types: Mod['type'][] = type === 'fractured' || type === 'crafted' ? [type, 'explicit'] : [type];
  const filter: Filter = {
    label: mod.text, tags: [TYPE_TAGS[type], ...(mod.source ? [mod.source] : [])], tier: mod.tier, on: false,
    ids: [...new Set(types.flatMap((t) => stat.ids[t] ?? []))],
  };
  if (value === undefined) return { ...filter, flag: true };
  // The boxes use the item's own number. The trade site may count the other way round.
  if (mod.negate !== !!stat.inverted) filter.flip = true;
  const { min = value, max = value } = mod;
  if (min !== max) filter.roll = `${min} to ${max}`;
  // The trade site compares one number, so "Adds 5 to 10" is searched as 7.5.
  if ((mod.text.match(/\d+(?:\.\d+)?/g) ?? []).length > 1 && !mod.text.includes(String(Math.abs(value)))) {
    filter.tags.push('Uses the average');
  }
  // Exactly what's on the item, or better.
  const better = stat.better * (mod.negate ? -1 : 1);
  const exact = /^Adds \d+ Passive/.test(mod.text); // cluster jewels are priced for an exact number of passives
  if (better >= 0 || exact) filter.min = value;
  if (better <= 0 || exact) filter.max = value;
  return filter;
}

/** The trade site adds up mods with the same stat, so search for their sum. */
function merged(mods: Mod[]): Mod[] {
  const out: Mod[] = [];
  for (const mod of mods) {
    const same = mod.value === undefined ? undefined : out.find((m) => m.value !== undefined
      && m.stat.ref === mod.stat.ref && m.type === mod.type && m.negate === mod.negate);
    if (!same) {
      out.push({ ...mod });
      continue;
    }
    const before = same.value!;
    const sum = (a?: number, b?: number) => round((a ?? 0) + (b ?? 0));
    Object.assign(same, {
      value: sum(before, mod.value), min: sum(same.min, mod.min), max: sum(same.max, mod.max),
      tier: undefined, source: same.source ?? mod.source,
    });
    // "Adds 5 to 10" shows two numbers, not their average, so its wording stays as it is.
    if ((same.stat.ref.match(/#/g) ?? []).length === 1) same.text = same.text.replace(String(before), String(same.value));
  }
  return out;
}

// ---- The whole search ----

const chip = (label: string, path: [string, string], extra: Partial<Filter>): Filter =>
  ({ label, tags: [], on: true, chip: true, path, ...extra });

const extrasLast = (a: Filter, b: Filter) => Number(!!a.extra) - Number(!!b.extra);

export function searchBuilder(data: TradeData) {
  const readMods = modReader(data);
  const baseNames = Object.keys(data.bases).sort((a, b) => b.length - a.length);

  function gemSearch(item: Item): SearchForm {
    const [variant, gem] = data.gems[item.name] ?? [];
    const filters = [chip(item.corrupted ? 'Corrupted' : 'Not corrupted', ['misc_filters', 'corrupted'], { option: String(item.corrupted) })];
    if (item.quality) {
      filters.unshift(chip(`${item.quality}% quality or more`, ['misc_filters', 'quality'], { min: item.quality }));
    }
    if (item.gemLevel) {
      filters.unshift(chip(`Level ${item.gemLevel} or more`, ['misc_filters', 'gem_level'], { min: item.gemLevel }));
    }
    return { presets: [{ name: 'Gem', type: gem ?? item.name, variant, filters }], unknown: [] };
  }

  /** Viscera (Wickerman parts) list their stats after the item level. They count as implicits. */
  function visceraSearch(item: Item, text: string): SearchForm {
    const marked = text.replace(/\r/g, '').replace(/^\{ .*\}$/gm, '{ Implicit Modifier }')
      .replace(/(^Item Level: \d+\n-{4,}\n)(?!\{)/m, '$1{ Implicit Modifier }\n');
    const { mods, unknown } = readMods(marked);
    const stats = () => merged(mods).map((mod) => ({ ...modFilter(mod), on: true }));
    const part: SearchPreset = { name: 'This part', type: item.baseType, filters: stats() };
    const slot = item.viscera?.slot;
    // If a stat can't be searched, other parts could match without it, so only search for this one.
    if (!slot || !mods.length || unknown.length) return { presets: [part], unknown };
    const anyPart: SearchPreset = {
      name: 'Same stats', category: `viscera.${slot}`, categoryName: SLOT_NAMES[slot], filters: stats(),
    };
    return { presets: [anyPart, part], unknown };
  }

  /** Filters for this item. Things sold in bulk have a tag instead. */
  return function buildSearch(text: string): SearchForm | undefined {
    const item = parseItem(text);
    if (!item) return undefined;
    if (item.beast) {
      // The kind of beast, which is usually the second name. A red beast's own name might be the kind.
      const type = [item.beast, item.name, item.baseType].find((n) => data.beasts.includes(n)) ?? item.beast;
      return { presets: [{ name: 'Beast', type, filters: [] }], unknown: [] };
    }
    if ((isStackable(item) || item.rarity === 'Normal') && Object.hasOwn(data.tags, item.name)) {
      return { presets: [], unknown: [], bulk: data.tags[item.name] };
    }
    if (isStackable(item)) return undefined;
    if (item.rarity === 'Gem') return gemSearch(item);
    if (item.viscera) return visceraSearch(item, text);

    // A magic item's name is its base with affixes around it.
    const named = item.baseType.replace(/ \(Tier \d+\)$/, '');
    const base = Object.hasOwn(data.bases, named) ? named
      : item.rarity === 'Magic' || /Map/.test(item.itemClass)
        ? baseNames.find((b) => ` ${named} `.includes(` ${b} `)) : named;
    if (!base) return undefined;
    const category: string | undefined = data.bases[base];
    const isMap = category === 'Map';
    const isCluster = category === 'Cluster Jewel';
    const isUnique = item.rarity === 'Unique';
    const ofBase = { type: base, ...(Object.hasOwn(TYPE_VARIANTS, base) && { variant: TYPE_VARIANTS[base] }) };
    const lines = text.replace(/\r/g, '').split('\n').map((l) => l.trim());

    // Each preset gets its own copies, so a change in one doesn't affect the other.
    const about = (options: { itemLevel?: boolean; influence?: boolean }): Filter[] => {
      const tier = Number(/\(Tier (\d+)\)/.exec(item.baseType)?.[1] ?? lines.find((l) => l.startsWith('Map Tier: '))?.slice(10));
      const chips = INFLUENCES.filter((n) => lines.includes(`${n} Item`)).map((n): Filter => ({
        label: n, tags: [], on: !!options.influence, chip: true, flag: true, ids: [`pseudo.pseudo_has_${n.toLowerCase()}_influence`],
      }));
      if (item.itemLevel && !isUnique && !isMap) {
        chips.unshift(chip(`Item level ${item.itemLevel} or more`, ['misc_filters', 'ilvl'], { min: item.itemLevel, on: !!options.itemLevel }));
      }
      if (item.links >= 5) chips.unshift(chip(`${item.links} links`, ['socket_filters', 'links'], { min: item.links }));
      if (tier) chips.unshift(chip(`Tier ${tier}`, ['map_filters', 'map_tier'], { min: tier, max: tier }));
      // A Valdo map is priced mostly by the unique it gives, written "Reward: Foil Death's Harp".
      // The trade site wants the unique's own name, without "Foil".
      const reward = isMap ? lines.find((l) => l.startsWith('Reward: '))?.slice(8).replace(/^Foil /, '') : undefined;
      if (reward) chips.push(chip(`Reward: ${reward}`, ['map_filters', 'map_completion_reward'], { option: reward }));
      chips.push(chip(item.corrupted ? 'Corrupted' : 'Not corrupted', ['misc_filters', 'corrupted'],
        { option: String(item.corrupted) }));
      if (!item.identified) chips.push(chip('Unidentified', ['misc_filters', 'identified'], { option: 'false' }));
      return chips;
    };

    const { mods, unknown } = readMods(text, category);
    const found = merged(mods);
    const props = properties(text, category);

    if (isUnique) {
      // Mods that are the same on every copy start hidden and unticked.
      const filters = found.map((mod): Filter => {
        const f = modFilter(mod);
        const same = !f.roll && mod.type === 'explicit';
        return { ...f, on: !same, extra: same };
      });
      return {
        presets: [{
          name: 'Unique', title: item.identified ? item.name.replace(/^Foulborn /, '') : undefined,
          ...ofBase, rarity: 'unique',
          filters: [...about({}), ...filters, ...props.map((f) => ({ ...f, extra: true }))].sort(extrasLast),
        }],
        unknown,
      };
    }

    // Every mod on the item starts ticked, except on maps, where they rarely matter.
    const rows = found.map((mod) => ({ mod, filter: { ...modFilter(mod), on: !isMap } }));
    const sums = category && !/Map|Jewel|Flask/.test(category) ? totals(found) : [];

    const categoryId = category && !BASE_MATTERS.includes(category) ? CATEGORY_IDS[category] : undefined;
    const similar: SearchPreset = {
      name: 'Similar items', rarity: 'nonunique',
      ...(categoryId ? { category: categoryId, categoryName: category } : ofBase),
      // On maps, what drops matters more than the mods.
      filters: [...about({ itemLevel: isCluster }), ...(isMap ? [...props, ...rows.map((r) => r.filter)] : [...rows.map((r) => r.filter), ...props]), ...sums]
        .sort(extrasLast),
    };
    // For crafting: the base itself, with only the mods that crafting keeps.
    const kept = rows.filter(({ mod }) => ['implicit', 'fractured', 'enchant'].includes(mod.type)).map(({ filter, mod }): Filter => ({
      ...filter, on: mod.type === 'fractured' || isCluster,
      ids: mod.type === 'fractured' ? mod.stat.ids.fractured : filter.ids,
    }));
    const crafting: SearchPreset = {
      name: 'Base item', ...ofBase, rarity: 'nonunique',
      filters: [...about({ itemLevel: true, influence: true }), ...kept, ...(isMap ? props.map((f) => ({ ...f, on: false })) : [])],
    };
    const hasMods = item.identified && found.some((m) => m.type === 'explicit' || m.type === 'crafted' || m.type === 'fractured');
    return { presets: hasMods ? [similar, crafting] : [crafting], unknown };
  };
}

/** The search in the trade site's own format. */
export function searchQuery(preset: SearchPreset, status: ListingStatus): object {
  const filters: Record<string, { filters: Record<string, unknown> }> = {};
  const set = (group: string, key: string, value: unknown) => { (filters[group] ??= { filters: {} }).filters[key] = value; };
  const all: unknown[] = [];
  const anyOf: unknown[] = [];
  if (preset.rarity) set('type_filters', 'rarity', { option: preset.rarity });
  if (preset.category) set('type_filters', 'category', { option: preset.category });

  for (const f of preset.filters) {
    if (!f.on) continue;
    let { min, max } = f;
    if (f.flip) [min, max] = [max === undefined ? undefined : -max, min === undefined ? undefined : -min];
    const range = { ...(min !== undefined && { min }), ...(max !== undefined && { max }) };
    const hasRange = Object.keys(range).length > 0;
    if (f.path && (f.option || hasRange)) set(...f.path, f.option ? { option: f.option } : range);
    const stats = (f.ids ?? []).map((id) => ({ id, ...(!f.flag && hasRange && { value: range }) }));
    if (stats.length > 1) anyOf.push({ type: 'count', value: { min: 1 }, filters: stats });
    else all.push(...stats);
  }
  return {
    status: { option: status },
    ...(preset.title && { name: preset.title }),
    ...(preset.type && { type: preset.variant ? { discriminator: preset.variant, option: preset.type } : preset.type }),
    stats: [{ type: 'and', filters: all }, ...anyOf],
    filters,
  };
}

/** A link that opens the search on the official trade site. */
export function searchUrl(preset: SearchPreset, league: string, status: ListingStatus): string {
  const query = searchQuery(preset, status);
  return `${TRADE}/search/${encodeURIComponent(league)}?q=${encodeURIComponent(JSON.stringify({ query, sort: { price: 'asc' } }))}`;
}
