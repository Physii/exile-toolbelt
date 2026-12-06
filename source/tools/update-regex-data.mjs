// Rebuilds static/regex-data.json: what each kind of item can have on it, and text that tells each one apart.
// Sources: RePoE (https://github.com/repoe-fork/repoe, MIT code; its game data belongs to Grinding Gear Games) for
// modifiers and descriptions, and Awakened PoE Trade (MIT) for beast, gem and bulk item names.
// Usage: npm run update-regex-data. Run it after a patch changes modifiers, and after npm run update-data, then npm test.
import fs from 'node:fs';
import { asLine, patterns, pieces } from '../src/shared/regex-match.ts';

const REPOE = 'https://repoe-fork.github.io';
const trade = JSON.parse(fs.readFileSync('static/trade-data.json', 'utf8'));
const ref = trade.source.split('@')[1];
async function get(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: error ${res.status}`);
  return res.text();
}
const json = async (name) => JSON.parse(await get(`${REPOE}/${name}.min.json`));
const [version, allMods, baseItems, itemClasses, clusterJewels, itemText, licence] = await Promise.all([
  get(`${REPOE}/version.txt`), json('mods'), json('base_items'), json('item_classes'), json('cluster_jewels'),
  get(`https://raw.githubusercontent.com/SnosMe/awakened-poe-trade/${ref}/renderer/public/data/en/items.ndjson`),
  get('https://raw.githubusercontent.com/repoe-fork/repoe/master/LICENSE.md'),
]);
const mods = Object.entries(allMods).filter(([id, m]) => m.text && !/Royale/.test(id)).map(([, m]) => m);
const bases = Object.values(baseItems).filter((b) => b.release_state !== 'unreleased' && !/UNUSED|DO NOT USE/.test(b.name));
const named = itemText.trim().split('\n').map((l) => JSON.parse(l));

// ---- Modifier text ----

const NUMBER = /[+-]?\(-?[\d.]+--?[\d.]+\)|(?<![\w.])[+-]?\d+(?:\.\d+)?/g;
/** "+(130-139) to maximum Life" becomes "# to maximum Life", its label and its roll. */
function readLine(line) {
  const ranges = [];
  const key = line.replace(NUMBER, (n) => {
    const [a, b] = [...n.replace(/^[+-](?=\()/, '').matchAll(/-?[\d.]+(?=-|\)|$)|[\d.]+/g)].map((m) => Math.abs(Number(m[0])));
    ranges.push([Math.min(a, b ?? a), Math.max(a, b ?? a)]);
    return '#';
  });
  const label = line.replace(NUMBER, (n) => (n[0] === '+' || n[0] === '-' ? `${n[0]}#` : '#'));
  return { key, label, range: ranges.length === 1 ? ranges[0] : undefined };
}
const linesOf = (mod) => mod.text.replace(/\[(?:[^\]|]*\|)?([^\]]*)\]/g, '$1').replace(/\r/g, '').split('\n')
  .map((l) => l.trim()).filter(Boolean);

const isAffix = (m) => m.generation_type === 'prefix' || m.generation_type === 'suffix';
/** PoE uses the first tag that the item has. */
const canSpawn = (mod, tags) => (mod.spawn_weights.find((w) => tags.has(w.tag))?.weight ?? 0) > 0;

// ---- Text that's on every item, including labels from the advanced descriptions ----

const LABELS = [
  'Item Class:', 'Rarity: Normal', 'Rarity: Magic', 'Rarity: Rare', 'Rarity: Unique', 'Item Level: #', 'Quality: #%',
  'Requirements:', 'Level: #', 'Str: #', 'Dex: #', 'Int: #', 'Corrupted', 'Twice Corrupted', 'Unidentified', 'Mirrored', 'Split',
  'Prefix Modifier', 'Suffix Modifier', 'Implicit Modifier', 'Unique Modifier', 'Corruption Implicit Modifier',
  'Fractured Prefix Modifier', 'Master Crafted Suffix Modifier', 'Searing Exarch Implicit Modifier (Lesser)',
  'Eater of Worlds Implicit Modifier (Grand)', '(Tier: #)', '(Rank: #)', 'Unscalable Value', '#% Increased', '(augmented)',
  '(implicit)', '(crafted)', '(fractured)', '(enchant)', 'Fractured Item', 'Synthesised Item', 'Searing Exarch Item',
  'Eater of Worlds Item', 'Shaper Item', 'Elder Item', 'Crusader Item', 'Redeemer Item', 'Hunter Item', 'Warlord Item',
  // Modifier tags
  'Attribute, Life, Mana, Attack, Defences, Energy Shield, Physical, Damage, Elemental, Fire, Cold, Lightning, Chaos, Caster',
  'Speed, Block, Armour, Evasion, Minion, Flask, Gem, Critical, Drop, Resistance, Curse, Ailment, Aura, Influence, Resource',
];
const GEAR = [
  'Sockets: R-G-B-W', 'Armour: #', 'Evasion Rating: #', 'Energy Shield: #', 'Ward: #', 'Chance to Block: #%',
  'Physical Damage: #-#', 'Elemental Damage: #-#', 'Chaos Damage: #-#', 'Critical Strike Chance: #%', 'Attacks per Second: #',
  'Weapon Range: # metres',
];

// ---- Pools ----

const KNOWN = { shortest: 5, anchorBelow: 0 };
const PARTLY = { shortest: 5, anchorBelow: 8 }; // the rest of the item's text isn't in the data
const pools = {};

/**
 * Finds text for each option. `options` maps a key to { label, more, ... }: `more` is the rest of that item's own
 * text, which other options must avoid. `noise` is text anything in this pool can have.
 */
function addPool(id, options, noise, rules, extra = {}) {
  const keys = [...options.keys()];
  const all = [...new Set(noise)].map(asLine).join('\n');
  const own = keys.map((key) => [key, ...(options.get(key).more ?? [])].map(asLine).join('\n'));
  const whole = `${all}\n${own.join('\n')}`;
  const count = (text, piece) => text.split(piece).length - 1;
  const out = [];
  const dropped = [];
  keys.forEach((key, i) => {
    const { label, more, tiers, ...rest } = options.get(key);
    const line = asLine(key);
    // Safe if it's nowhere except this option's own text.
    const isSafe = (piece) => !all.includes(piece) && count(whole, piece) === count(own[i], piece);
    // Patterns are regular expressions, so they're checked against the text itself, without the ^ and $ marks.
    const others = () => [...new Set(noise), ...keys.flatMap((k, j) => (j === i ? [] : [k, ...(options.get(k).more ?? [])]))]
      .join('\n').toLowerCase();
    const fits = (p, text) => new RegExp(p, 'm').test(text);
    const match = pieces(line, rules).find(isSafe) ?? (rules.anchorBelow ? undefined
      : patterns(line).find((p) => fits(p, key.toLowerCase()) && !fits(p, others())));
    if (!match) {
      dropped.push(label);
      return;
    }
    // For a minimum value: the text straight after the number, and before it if that isn't enough.
    let value;
    const parts = line.split('#');
    if (tiers && parts.length === 2) {
      const after = parts[1]; // ends with $, for when nothing shorter is enough
      for (const before of ['', parts[0]]) {
        for (let n = 2; n <= after.length && !value; n++) {
          const tail = after.slice(0, n);
          if (/^[a-z0-9'% ,-]+\$?$/.test(tail) && !tail.endsWith(' ') && isSafe(`${before}#${tail}`)) value = [before, tail];
        }
        if (value || !/^\^[a-z0-9'% ,-]*$/.test(before || parts[0])) break;
      }
    }
    out.push({ key, ...(label !== key && { label }), match, ...(more?.length && { more }), ...rest, ...(value && { value, tiers }) });
  });
  pools[id] = { left: dropped, options: out, noise: [...new Set(noise)], ...rules, ...extra };
  console.log(`${id}: ${out.length} options${dropped.length ? `, left out ${dropped.length}: ${dropped.slice(0, 12).join(' / ')}` : ''}`);
}

/**
 * Makes one option for each line of text, because that's what PoE searches. `groups` is [section, modifiers].
 * `extra.kinds` are the types of item in the pool, such as a cluster jewel's enchantment, each with the tag sets of its
 * bases. Each option lists the types it can be on, so choosing one leaves out modifiers that can't be there. A type
 * has a search term (`match`), or a line of its own text (`line`) to find one in, or neither, when nothing on the item
 * shows the type for certain.
 */
function modPool(id, groups, noise, extra) {
  const options = new Map();
  const names = new Set();
  const kinds = extra?.kinds ?? [];
  for (const [section, list] of groups) {
    for (const mod of list) {
      if (mod.name) names.add(mod.name);
      const lines = linesOf(mod);
      const onKinds = kinds.filter((k) => k.tags.some((tags) => canSpawn(mod, tags))).map((k) => k.id);
      for (const text of lines) {
        const { key, label, range } = readLine(text);
        if (extra?.skip?.test(key)) {
          noise.push(key);
          continue;
        }
        if (!options.has(key)) options.set(key, { label, section: section(mod), ranges: new Map(), kinds: new Set() });
        for (const kind of onKinds) options.get(key).kinds.add(kind);
        if (range && range.every(Number.isInteger)) {
          // Tiers come from the modifier with this line alone and the most tiers, not from hybrids.
          const family = `${lines.length === 1 && isAffix(mod) ? 'a' : 'b'}${mod.generation_type}${mod.type}`;
          const { ranges } = options.get(key);
          if (!ranges.has(family)) ranges.set(family, []);
          ranges.get(family).push(range);
        }
      }
    }
  }
  for (const option of options.values()) {
    const families = [...option.ranges].sort(([a, x], [b, y]) => a[0].localeCompare(b[0]) || y.length - x.length);
    const tiers = [...new Map((families[0]?.[1] ?? []).map((r) => [r.join(), r])).values()].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
    delete option.ranges;
    if (tiers.length) option.tiers = tiers;
    // Leave it out when it can be on every type, or when the tags can't say (it then shows for every type).
    if (option.kinds.size && option.kinds.size < kinds.length) option.kinds = [...option.kinds];
    else delete option.kinds;
  }
  const { skip: _skip, kinds: _kinds, ...rest } = extra ?? {};
  const allNoise = [...noise, ...names];
  if (kinds.length) rest.kinds = kinds.map((k) => ({ id: k.id, label: k.label, ...(k.group && { group: k.group }), ...kindMatch(k, kinds, allNoise, options) }));
  addPool(id, options, allNoise, KNOWN, rest);
  if (!kinds.length) return;
  const counts = kinds.map((k) => [...options.values()].filter((o) => !o.kinds || o.kinds.includes(k.id)).length);
  console.log(`  ${kinds.length} types, ${Math.min(...counts)} to ${Math.max(...counts)} options each, ${rest.kinds.filter((k) => !k.match).length} without a search term`);
}

/** A type's search term: the one it was given, or the shortest piece of its own line that nothing else has. */
function kindMatch(kind, kinds, noise, options) {
  if (kind.match) return { match: kind.match };
  if (!kind.line) return {};
  const list = [...kinds.filter((k) => k !== kind && k.line).map((k) => k.line), ...noise, ...[...options.keys()]];
  const others = list.map(asLine).join('\n');
  const line = asLine(kind.line);
  // A plain piece, or failing that a pattern that runs across the number, or one from just before it (`near`).
  const fits = (p, text) => new RegExp(p, 'm').test(text);
  const parts = line.split('#');
  const near = kind.near && parts.length === 2 ? [`${kind.near}\\S+${parts[1]}`] : [];
  const piece = pieces(line, KNOWN).find((p) => !others.includes(p))
    ?? [...patterns(line), ...near].find((p) => fits(p, kind.line.toLowerCase()) && !fits(p, list.join('\n').toLowerCase()));
  if (!piece) console.warn(`  ${kind.label}: no search term`);
  return piece ? { match: `"${piece}"` } : {};
}

/** A type for each item class, found by the "Item Class:" line. */
const classKinds = (classes, tagsFor = (b) => [new Set(b.tags)]) => classes.map((c) => ({
  id: c, label: itemClasses[c]?.name ?? c, match: `"class: ${(itemClasses[c]?.name ?? c).toLowerCase()}"`,
  tags: bases.filter((b) => b.item_class === c).flatMap(tagsFor),
}));
/** Armour types, by the defence tag on their bases. Nothing on the item text shows it for certain, so no search term. */
const DEFENCES = [['str_armour', 'Armour'], ['dex_armour', 'Evasion'], ['int_armour', 'Energy Shield'], ['str_dex_armour', 'Armour and Evasion'],
  ['str_int_armour', 'Armour and Energy Shield'], ['dex_int_armour', 'Evasion and Energy Shield'], ['str_dex_int_armour', 'Armour, Evasion and Energy Shield']];
const defenceKinds = (classes, extraTags = []) => DEFENCES.map(([tag, label]) => ({
  id: tag, label, tags: bases.filter((b) => classes.includes(b.item_class) && b.tags.includes(tag)).map((b) => new Set([...b.tags, ...extraTags])),
})).filter((k) => k.tags.length);

const affixSection = (m) => (m.generation_type === 'prefix' ? 'Prefixes' : 'Suffixes');

// Maps. Every map modifier also has these three lines, which are searched with the map's own totals instead.
const BONUS = /^#% (increased (Atlas Drops|Rarity of Items found) in this Area|increased Pack size|more (Maps|Threads|Currency|Scarabs|Divination Cards) found in Area)$/i;
const mapMods = (tag) => mods.filter((m) => m.domain === 'area' && isAffix(m) && canSpawn(m, new Set([tag, 'high_level_map', 'map', 'default'])));
const normalMaps = ['low_tier_map', 'mid_tier_map', 'top_tier_map'].flatMap(mapMods);
modPool('maps', [
  [(m) => affixSection(m), normalMaps], [() => 'Only on tier 17', mapMods('uber_tier_map')],
], [
  ...LABELS, 'Map (Tier #)', 'Map Tier: #', 'Atlas Drops: #%', 'Item Quantity: #%', 'Item Rarity: #%', 'Monster Pack Size: #%',
  'More Maps: #%', 'More Threads: #%', 'More Currency: #%', 'More Scarabs: #%', 'More Divination Cards: #%', 'Monster Level: #',
  'Nightmare Map', 'Blighted Map', 'Blight-ravaged Map', 'Quality (Currency): #%', 'Map Area:',
  'Travel to this Map by using it in a personal Map Device. Maps can only be used once.',
  ...mods.filter((m) => m.domain === 'area' && m.generation_type === 'corrupted').flatMap((m) => linesOf(m).map((l) => readLine(l).key)),
], { skip: BONUS, share: true });

// Gear
const SLOTS = {
  boots: ['Boots'], gloves: ['Gloves'], helmets: ['Helmet'], body: ['Body Armour'], shields: ['Shield'], belts: ['Belt'],
  rings: ['Ring'], amulets: ['Amulet'], quivers: ['Quiver'], bows: ['Bow'], wands: ['Wand'],
  'one-handed': ['Claw', 'Dagger', 'Rune Dagger', 'One Hand Axe', 'One Hand Sword', 'Thrusting One Hand Sword', 'One Hand Mace', 'Sceptre'],
  'two-handed': ['Staff', 'Warstaff', 'Two Hand Axe', 'Two Hand Sword', 'Two Hand Mace'],
};
const INFLUENCE = ['shaper', 'elder', 'crusader', 'eyrie', 'basilisk', 'adjudicator'];
const classTags = (classes) => {
  const sets = new Map();
  for (const b of bases) if (classes.includes(b.item_class)) sets.set(b.tags.join(), new Set(b.tags));
  return [...sets.values()];
};
const influenceTags = (classes) => classes.flatMap((c) => Object.values(itemClasses).filter((x) => x.name === c || x.id === c || itemClasses[c] === x)
  .flatMap((x) => x.influence_tags ?? [])).map((t) => (typeof t === 'string' ? t : t.tag ?? t.name)).filter(Boolean);
const itemMods = mods.filter((m) => m.domain === 'item');
/** Modifiers from other sources, such as essences, the bench and corruption, can be on any gear. */
const otherGear = [...new Set(mods.filter((m) => (['item', 'crafted', 'unveiled', 'delve'].includes(m.domain)) && m.generation_type !== 'unique')
  .flatMap((m) => linesOf(m).map((l) => readLine(l).key)))];
const allGear = [];
for (const [id, classes] of Object.entries(SLOTS)) {
  const tagSets = classTags(classes);
  if (!tagSets.length) throw new Error(`No bases for ${id}`);
  const slotTags = new Set(tagSets.flatMap((s) => [...s]));
  const influenced = new Set(influenceTags(classes));
  const ordinary = itemMods.filter((m) => isAffix(m) && !m.is_essence_only && tagSets.some((tags) => canSpawn(m, tags)));
  const isInfluence = (m) => isAffix(m) && m.spawn_weights.some((w) => w.weight > 0 && influenced.has(w.tag));
  const eldritch = itemMods.filter((m) => /^(searing_exarch|eater_of_worlds)_implicit$/.test(m.generation_type) && tagSets.some((tags) => canSpawn(m, tags)));
  const influence = itemMods.filter((m) => isInfluence(m) && !ordinary.includes(m));
  if (!['belts', 'rings', 'amulets', 'quivers'].includes(id) && !influence.length) console.warn(`${id}: no influence modifiers`);
  const groups = [[affixSection, ordinary], [() => 'Influence', influence], [() => 'Eldritch implicits', eldritch]];
  allGear.push(...ordinary);
  // Other lines count as noise only if this kind of item could have them.
  const keys = new Set(groups.flatMap(([, list]) => list.flatMap((m) => linesOf(m).map((l) => readLine(l).key))));
  const crafted = mods.filter((m) => ['crafted', 'unveiled', 'delve'].includes(m.domain)
    || (m.domain === 'item' && (m.is_essence_only || m.generation_type === 'corrupted')))
    .filter((m) => m.is_essence_only || !m.spawn_weights.length || m.spawn_weights.some((w) => w.weight > 0 && (w.tag === 'default' || slotTags.has(w.tag))));
  const noise = [
    ...LABELS, ...GEAR, ...bases.filter((b) => classes.includes(b.item_class)).map((b) => b.name),
    ...crafted.flatMap((m) => [m.name, ...linesOf(m).map((l) => readLine(l).key)]),
  ].filter((l) => l && !keys.has(l));
  const weapons = !['boots', 'gloves', 'helmets', 'body', 'shields'].includes(id);
  const kinds = weapons ? (classes.length > 1 ? classKinds(classes, (b) => [new Set([...b.tags, ...influenced])]) : [])
    : defenceKinds(classes, [...influenced]);
  modPool(id, groups, noise, kinds.length ? { kinds } : undefined);
}
const anyKeys = new Set(allGear.flatMap((m) => linesOf(m).map((l) => readLine(l).key)));
modPool('gear', [[affixSection, [...new Set(allGear)]]], [
  ...LABELS, ...GEAR, ...otherGear.filter((k) => !anyKeys.has(k)),
  ...bases.filter((b) => Object.values(SLOTS).flat().includes(b.item_class)).map((b) => b.name),
]);

// Everything else with modifiers
const domainPool = (id, domain, classes, section = affixSection, more = [], extra = undefined) => {
  const tagSets = classTags(classes);
  const list = mods.filter((m) => m.domain === domain && isAffix(m) && tagSets.some((tags) => canSpawn(m, tags)));
  modPool(id, [[section, list]], [...LABELS, ...more, ...bases.filter((b) => classes.includes(b.item_class)).map((b) => b.name)], extra);
};
/** A type for each base, found by its name. */
const baseKinds = (names, label = (n) => n) => names.map((name) => ({
  id: name, label: label(name), match: `"${name.toLowerCase()}"`, tags: bases.filter((b) => b.name === name).map((b) => new Set(b.tags)),
}));
const FLASKS = ['LifeFlask', 'ManaFlask', 'HybridFlask', 'UtilityFlask'];
domainPool('flasks', 'flask', FLASKS, affixSection, [
  'Recovers # Life over # Seconds', 'Recovers # Mana over # Seconds', 'Lasts # Seconds', 'Consumes # of # Charges on use',
  'Currently has # Charges', 'Right click to drink. Can only hold charges while in belt. Refills as you kill monsters.',
], { kinds: classKinds(FLASKS) });
domainPool('tinctures', 'tincture', ['Tincture']);
domainPool('abyss-jewels', 'abyss_jewel', ['AbyssJewel'], affixSection, ['Place into an Abyssal Socket on an Item or into an allocated Jewel Socket on the Passive Skill Tree. Right click to remove from the Socket.', 'Abyss'],
  { kinds: baseKinds(['Murderous Eye Jewel', 'Searching Eye Jewel', 'Hypnotic Eye Jewel', 'Ghastly Eye Jewel'], (n) => n.replace(' Jewel', '')) });
{
  // Cluster jewels' weights depend on their enchantment, so this takes anything that can appear on one.
  const jewels = mods.filter((m) => m.domain === 'jewel' && isAffix(m) && classTags(['Jewel']).some((tags) => {
    const open = new Set([...tags, 'not_str', 'not_dex', 'not_int', 'strjewel', 'dexjewel', 'intjewel']);
    return m.spawn_weights.some((w) => w.weight > 0 && (open.has(w.tag) || w.tag === 'default' || !/jewel_(shaper|elder)/.test(w.tag)));
  }));
  const where = 'Place into an allocated Jewel Socket on the Passive Skill Tree. Right click to remove from the Socket.';
  modPool('jewels', [[affixSection, jewels]], [...LABELS, where, 'Crimson Jewel', 'Viridian Jewel', 'Cobalt Jewel', 'Prismatic Jewel'],
    { kinds: baseKinds(['Crimson Jewel', 'Viridian Jewel', 'Cobalt Jewel', 'Prismatic Jewel']) });
  const cluster = mods.filter((m) => m.domain === 'affliction_jewel' && isAffix(m) && m.spawn_weights.some((w) => w.weight > 0));
  // A cluster jewel's type is its enchantment ("Added Small Passive Skills grant: 12% increased Chaos Damage"), and
  // its modifiers use the enchantment's tag. Each size has its own enchantments.
  const clusterKinds = Object.values(clusterJewels).flatMap((size) => {
    const baseTags = bases.find((b) => b.name === `${size.size} Cluster Jewel`)?.tags ?? [];
    return size.passive_skills.filter((p) => !/do_not_use/.test(p.tag)).map((p) => ({
      id: p.tag, label: p.name, group: `${size.size} cluster jewels`, tags: [new Set([...baseTags, p.tag])],
      // "s grant:" is on the enchantment ("Skills grant:") but not on the modifiers ("also grant:").
      line: readLine(`Added Small Passive Skills grant: ${p.stat_text[0]}`).key, near: 's grant: ',
    }));
  });
  modPool('cluster-jewels', [[(m) => (/Added Passive Skill is/.test(m.text) ? 'Notables' : affixSection(m)), cluster]], [
    ...LABELS, where, 'Small Cluster Jewel', 'Medium Cluster Jewel', 'Large Cluster Jewel', 'Adds # Passive Skills',
    '# Added Passive Skills are Jewel Sockets', 'Added Small Passive Skills grant: # increased Damage',
    'Place into an allocated Small, Medium or Large Jewel Socket on the Passive Skill Tree. Added passives do not interact with jewel radiuses.',
  ], { kinds: clusterKinds });
}
domainPool('contracts', 'heist_area', ['HeistContract', 'HeistBlueprint'], affixSection, [
  'Client:', 'Heist Target:', 'Area Level: #', 'Requires Lockpicking (Level #)', 'Requires Brute Force (Level #)',
  'Requires Perception (Level #)', 'Requires Demolition (Level #)', 'Requires Counter-Thaumaturgy (Level #)',
  'Requires Trap Disarmament (Level #)', 'Requires Agility (Level #)', 'Requires Deception (Level #)', 'Requires Engineering (Level #)',
  'Wings Revealed: #/#', 'Escape Routes Revealed: #/#', 'Reward Rooms Revealed: #/#', 'Item Rarity: #%', 'Monster Pack Size: #%',
]);
domainPool('idols', 'map_relic', ['AtlasRelic'], affixSection, ['Place this item into the Idol inventory at a Map Device to affect Maps you open. Idols are not consumed when opening Maps.']);
domainPool('charts', 'deepwater_chart', ['DeepwaterChart']);

// ---- Pools of names ----

const describe = new Map();
for (const b of bases) {
  const { description = '', directions = '' } = b.properties;
  const text = `${description}\n${directions}`.replace(/<[^>]*>/g, '').replace(/[{}]/g, '').replace(/\r/g, '')
    .replace(/\[(?:[^\]|]*\|)?([^\]]*)\]/g, '$1');
  describe.set(b.name, text.split('\n').map((l) => l.trim().replace(/\d+/g, '#')).filter(Boolean));
}
const namePool = (id, names, rules, { groupOf, ...extra } = {}) => {
  const options = new Map([...new Set(names)].sort().map((name) => {
    // PoE search can't be relied on for accents, so these use the letters around them.
    const key = name.normalize('NFC').replace(/[^\x20-\x7e]/g, '#');
    return [key, { label: name, more: (describe.get(name) ?? []).filter((l) => l !== name), ...(groupOf && { section: groupOf(name) }) }];
  }));
  // Text that several of these share can't be one option's own.
  const seen = new Map();
  for (const o of options.values()) for (const l of new Set(o.more)) seen.set(l, (seen.get(l) ?? 0) + 1);
  const shared = [...seen].filter(([, n]) => n > 1).map(([l]) => l);
  for (const o of options.values()) o.more = o.more.filter((l) => seen.get(l) === 1);
  addPool(id, options, [...LABELS.slice(0, 2), 'Rarity: Currency', 'Stack Size: #/#', 'Currency', ...shared], rules, { share: true, names: true, ...extra });
};
const inSpace = (namespace) => named.filter((i) => i.namespace === namespace).map((i) => i.refName);
const beastGroup = (n) => ({ Craicic: 'The Deep', Craiceann: 'The Deep', Farric: 'The Wilds', Farrul: 'The Wilds', Fenumal: 'The Caverns', Fenumus: 'The Caverns', Saqawine: 'The Sands', Saqawal: 'The Sands' }[n.split(/[ ,]/)[0]] ?? 'Others');
namePool('beasts', inSpace('CAPTURED_BEAST'), PARTLY, { groupOf: beastGroup });
namePool('gems', inSpace('GEM'), PARTLY, { groupOf: (n) => (/ Support$/.test(n) ? 'Support gems' : trade.gems[n] ? 'Transfigured gems' : 'Skill gems') });

// Valdo maps: the unique a map gives on completion, on its own line ("Reward: Foil Death's Harp"). The app keeps the
// search on that line (`reward: .*(...)`), so the pieces only have to tell the uniques apart, not the map's modifiers.
{
  const classOf = new Map(bases.map((b) => [b.name, b.item_class]));
  const KIND = [[/Flask$/, 'Flasks'], [/Jewel$/, 'Jewels'], [/^(Ring|Amulet|Belt|Quiver)$/, 'Jewellery and quivers'],
    [/^(Helmet|Body Armour|Gloves|Boots|Shield)$/, 'Armour'], [/./, 'Weapons and others']];
  const uniques = named.filter((i) => i.namespace === 'UNIQUE');
  const options = new Map([...new Map(uniques.map((u) => [u.refName, u])).values()].sort((a, b) => a.refName.localeCompare(b.refName)).map((u) => {
    const itemClass = classOf.get(u.unique?.base) ?? '';
    return [`Foil ${u.refName.normalize('NFC').replace(/[^\x20-\x7e]/g, '#')}`, { label: u.refName, section: KIND.find(([re]) => re.test(itemClass))[1] }];
  }));
  addPool('valdo', options, [], KNOWN, { share: true, names: true });
}

const bulk = Object.keys(trade.tags);
const KINDS = {
  essences: /Essence of|^Remnant of Corruption$/, fossils: / Fossil$| Resonator$/, oils: /(?<!Tainted) Oil$/,
  deliriums: /Delirium Orb$/, catalysts: / Catalyst$/, omens: /^Omen /, tattoos: /Tattoo /, runegrafts: /^Runegraft /, threads: / Thread$/,
};
const taken = new Set();
for (const [id, pattern] of Object.entries(KINDS)) {
  const names = bulk.filter((n) => pattern.test(n));
  names.forEach((n) => taken.add(n));
  if (!names.length) console.warn(`${id}: none found`);
  else namePool(id, names, KNOWN);
}
const cards = new Set(inSpace('DIVINATION_CARD'));
namePool('cards', [...cards], PARTLY);
namePool('currency', bulk.filter((n) => !taken.has(n) && !cards.has(n)), KNOWN);

const out = {
  source: `repoe-fork/repoe ${version.trim()} and ${trade.source}`, pools,
};
fs.writeFileSync('static/regex-data.json', JSON.stringify(out));
fs.writeFileSync('static/regex-data-LICENSE.txt', `static/regex-data.json is adapted from:
- RePoE: https://github.com/repoe-fork/repoe (licence below). The game text belongs to Grinding Gear Games.
- Awakened PoE Trade: https://github.com/SnosMe/awakened-poe-trade (see trade-data-LICENSE.txt)

${licence}`);
console.log(`PoE ${version.trim()}, ${Math.round(fs.statSync('static/regex-data.json').size / 1024)} KB`);
