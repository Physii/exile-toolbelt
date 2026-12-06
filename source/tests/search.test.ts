import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { modReader, type TradeData } from '../src/shared/mods.ts';
import { searchBuilder, searchUrl } from '../src/shared/search.ts';
import { parseItem, tradeUrl } from '../src/shared/item.ts';
import type { SearchPreset } from '../src/shared/types.ts';

const data = JSON.parse(fs.readFileSync('static/trade-data.json', 'utf8')) as TradeData;
const build = searchBuilder(data);
const read = modReader(data);
const text = (...lines: string[]) => lines.join('\r\n');
const find = (p: SearchPreset, label: string) => {
  const f = p.filters.find((x) => x.label.includes(label));
  assert.ok(f, `${label} is missing from: ${p.filters.map((x) => x.label).join(', ')}`);
  return f;
};
const query = (p: SearchPreset) => JSON.parse(new URL(searchUrl(p, 'Covens', 'securable')).searchParams.get('q')!).query;

// The body armour from the user's Awakened PoE Trade screenshot, copied with Ctrl+Alt+C.
const regalia = text('Item Class: Body Armours', 'Rarity: Rare', 'Doom Shelter', 'Vaal Regalia', '--------',
  'Quality: +20% (augmented)', 'Energy Shield: 218 (augmented)', '--------', 'Requirements:', 'Level: 68', 'Int: 194', '--------',
  'Sockets: B-B-B ', '--------', 'Item Level: 85', '--------',
  '{ Prefix Modifier "Fecund" (Tier: 1) — Life }', '+139(130-139) to maximum Life',
  '{ Suffix Modifier "of the Salamander" (Tier: 4) — Elemental, Fire, Resistance }', '+30(30-35)% to Fire Resistance',
  '{ Suffix Modifier "of the Seal" (Tier: 5) — Elemental, Cold, Resistance }', '+27(24-29)% to Cold Resistance',
  '{ Prefix Modifier "Seething" (Tier: 1) — Defences, Energy Shield }', '+15(14-16) to maximum Energy Shield',
  '17(16-17)% increased Stun and Block Recovery', '(Explanation of the mod', 'over two lines)',
  '{ Suffix Modifier "of Shaping" (Tier: 2) — Attribute }', '11(9-12)% increased Intelligence', '--------', 'Shaper Item');

test('builds the filters from the screenshot item', () => {
  const form = build(regalia)!;
  assert.deepEqual(form.unknown, []);
  assert.deepEqual(form.presets.map((p) => p.name), ['Similar items', 'Base item']);
  const [similar, base] = form.presets;
  assert.equal(similar.category, 'armour.chest');
  assert.equal(similar.type, undefined);
  const shown = similar.filters.filter((f) => !f.chip && !f.extra).map((f) => [f.label, f.on, f.min, f.max]);
  assert.deepEqual(shown, [['+139 to maximum Life', true, 139, undefined], ['+30% to Fire Resistance', true, 30, undefined],
    ['+27% to Cold Resistance', true, 27, undefined], ['+15 to maximum Energy Shield', true, 15, undefined],
    ['17% increased Stun and Block Recovery', true, 17, undefined], ['11% increased Intelligence', true, 11, undefined],
    ['Energy Shield: 218', false, 218, undefined]]);
  for (const [label, value] of [['+57% total Elemental Resistance', 57], ['+139 total maximum Life', 139]] as const) {
    const total = find(similar, label);
    assert.deepEqual([total.on, total.extra, total.min], [false, true, value]);
    assert.match(total.tags[0], /^Worked out from/);
  }
  const stun = find(similar, 'Stun and Block Recovery');
  assert.deepEqual([stun.on, stun.tier, stun.min, stun.roll], [true, 1, 17, '16 to 17']);
  const int = find(similar, 'increased Intelligence');
  assert.deepEqual([int.on, int.min, int.tags], [true, 11, ['Explicit', 'Shaper']]);
  assert.equal(find(similar, 'Item level 85').on, false);
  assert.equal(base.type, 'Vaal Regalia');
  assert.equal(find(base, 'Item level 85').on, true);
  assert.equal(find(base, 'Shaper').on, true);
});

test('turns the chosen filters into a trade search', () => {
  const [similar, base] = build(regalia)!.presets;
  const q = query(similar);
  assert.deepEqual(q.status, { option: 'securable' });
  assert.deepEqual(q.filters.type_filters.filters, { rarity: { option: 'nonunique' }, category: { option: 'armour.chest' } });
  assert.equal(q.filters.armour_filters, undefined);
  assert.deepEqual(q.filters.misc_filters.filters, { corrupted: { option: 'false' } });
  assert.deepEqual(q.stats, [{ type: 'and', filters: [
    { id: 'explicit.stat_3299347043', value: { min: 139 } }, { id: 'explicit.stat_3372524247', value: { min: 30 } },
    { id: 'explicit.stat_4220027924', value: { min: 27 } }, { id: 'explicit.stat_4052037485', value: { min: 15 } },
    { id: 'explicit.stat_2511217560', value: { min: 17 } }, { id: 'explicit.stat_656461285', value: { min: 11 } },
  ] }]);
  find(similar, 'Energy Shield: 218').on = true;
  assert.deepEqual(query(similar).filters.armour_filters.filters, { es: { min: 218 } });
  const b = query(base);
  assert.equal(b.type, 'Vaal Regalia');
  assert.deepEqual(b.filters.misc_filters.filters.ilvl, { min: 85 });
  assert.deepEqual(b.stats[0].filters, [{ id: 'pseudo.pseudo_has_shaper_influence' }]);
});

test('every total uses stat names that exist', () => {
  const refs = new Set(data.stats.flatMap((s) => ('stats' in s ? s.stats : [s])).map((s) => s.ref));
  for (const ref of ['+# to maximum Life', '+#% to Chaos Resistance', '+#% to all Elemental Resistances',
    '+#% to Fire and Chaos Resistances', '+# to Strength', '#% increased Movement Speed', '#% increased Energy Shield']) {
    assert.ok(refs.has(ref), ref);
  }
});

test('counts Strength in total life, and each half of a two-resistance mod', () => {
  const ring = build(text('Item Class: Rings', 'Rarity: Rare', 'Doom Coil', 'Two-Stone Ring', '--------', 'Item Level: 84', '--------',
    '+16% to Fire and Cold Resistances (implicit)', '--------', '+60 to maximum Life', '+30 to Strength',
    '+20% to Fire and Chaos Resistances'))!.presets[0];
  find(ring, '+75 total maximum Life');
  find(ring, '+52% total Elemental Resistance');
  find(ring, '+20% total Chaos Resistance');
  assert.ok(!find(ring, '+30 to Strength').extra);
});

test('uses the local or global stat depending on the item', () => {
  const line = ['--------', 'Item Level: 80', '--------', '10% increased Attack Speed'];
  const id = (category: string) => read(text('Rarity: Rare', 'A', 'B', ...line), category).mods[0].stat.ids.explicit;
  assert.deepEqual(id('Claw'), ['explicit.stat_210067635']);
  assert.deepEqual(id('Gloves'), ['explicit.stat_681332047']);
});

test('adds jewellery quality to the mods it raises, but not to unscalable ones', () => {
  const { mods } = read(text('Rarity: Rare', 'A', 'B', '--------', 'Item Level: 80', '--------',
    '{ Prefix Modifier "Rotund" (Tier: 3) — Life — 20% Increased }', '+75(70-79) to maximum Life',
    '{ Prefix Modifier "Rotund" (Tier: 3) — Life — 20% Increased }', '+75(70-79) to maximum Life — Unscalable Value'), 'Amulet');
  assert.deepEqual(mods.map((m) => [m.value, m.text]), [[90, '+90 to maximum Life'], [75, '+75 to maximum Life']]);
});

test('flips the numbers of reduced mods for the trade site', () => {
  const p = build(text('Item Class: Rings', 'Rarity: Rare', 'Doom Coil', 'Two-Stone Ring', '--------', 'Item Level: 84', '--------',
    '10% reduced Attribute Requirements', '+60 to maximum Life'))!.presets[0];
  const f = find(p, 'reduced Attribute Requirements');
  assert.deepEqual([f.min, f.max, f.flip], [10, undefined, true]);
  assert.deepEqual(query(p).stats[0].filters.find((s: { id: string }) => s.id === f.ids![0]).value, { max: -10 });
});

test('finds ordinary versions of crafted and fractured mods', () => {
  const [similar, base] = build(text('Item Class: Boots', 'Rarity: Rare', 'Doom Stride', 'Slink Boots', '--------', 'Evasion Rating: 246',
    '--------', 'Item Level: 86', '--------',
    '{ Fractured Prefix Modifier "Hellion\'s" (Tier: 1) — Speed }', '35% increased Movement Speed (fractured)',
    '{ Master Crafted Suffix Modifier "of Craft" (Rank: 3) — Chaos, Resistance }', '+20(16-20)% to Chaos Resistance (crafted)',
    '--------', 'Fractured Item'))!.presets;
  const speed = find(similar, '35% increased Movement Speed');
  assert.equal(speed.on, true);
  assert.deepEqual(speed.ids?.map((i) => i.split('.')[0]), ['fractured', 'explicit']);
  assert.equal(query(similar).stats[1].type, 'count');
  assert.deepEqual(find(base, '35% increased Movement Speed').ids?.map((i) => i.split('.')[0]), ['fractured']);
  assert.equal(find(similar, 'Evasion Rating: 246').min, 246); // as written, whatever its quality
});

test('works out weapon damage per second', () => {
  const p = build(text('Item Class: Claws', 'Rarity: Rare', 'Doom Fang', 'Gemini Claw', '--------', 'Claw', 'Quality: +20% (augmented)',
    'Physical Damage: 100-200 (augmented)', 'Elemental Damage: 10-30 (augmented), 20-40 (augmented)',
    'Critical Strike Chance: 6.50%', 'Attacks per Second: 2.00 (augmented)', '--------', 'Item Level: 84', '--------',
    'Adds 20 to 40 Cold Damage', '+20 to Dexterity'))!.presets[0];
  assert.equal(find(p, 'Physical DPS').label, 'Physical DPS: 300');
  assert.equal(find(p, 'Elemental DPS').label, 'Elemental DPS: 100');
  const dps = p.filters.find((f) => f.label.startsWith('DPS'))!;
  assert.deepEqual([dps.min, dps.on, dps.extra], [400, false, true]);
  assert.deepEqual([find(p, 'Critical Strike Chance').min, find(p, 'Attacks per Second').min], [6.5, 2]);
  const cold = find(p, 'Adds 20 to 40 Cold Damage');
  assert.deepEqual([cold.on, cold.min, cold.tags], [true, 30, ['Explicit', 'Uses the average']]);
});

test('searches uniques by name, with the mods that roll', () => {
  const p = build(text('Item Class: Belts', 'Rarity: Unique', 'Headhunter', 'Leather Belt', '--------', 'Item Level: 84', '--------',
    '{ Implicit Modifier — Life }', '+35(25-40) to maximum Life (implicit)', '--------',
    '{ Unique Modifier — Attribute }', '+50(40-55) to Strength',
    '{ Unique Modifier — Damage }', '10% increased Movement Speed', '--------', 'Flavour text'))!.presets[0];
  assert.deepEqual([p.title, p.type, p.rarity], ['Headhunter', 'Leather Belt', 'unique']);
  assert.deepEqual([find(p, '+50 to Strength').extra, find(p, 'Movement Speed').extra], [false, true]);
  const q = query(p);
  assert.equal(q.name, 'Headhunter');
  assert.deepEqual(q.stats[0].filters.map((f: { value: object }) => f.value), [{ min: 35 }, { min: 50 }]);
});

test('finds the base of magic items and map tiers', () => {
  const flask = build(text('Item Class: Utility Flasks', 'Rarity: Magic', 'Chemist\'s Granite Flask of the Armadillo', '--------',
    'Item Level: 80', '--------', '10% reduced Charges per use'))!.presets[0];
  assert.equal(flask.type, 'Granite Flask');
  const map = build(text('Item Class: Maps', 'Rarity: Normal', 'Map (Tier 16)', '--------', 'Item Level: 83'))!.presets[0];
  assert.equal(map.type, 'Map');
  assert.deepEqual(query(map).filters.map_filters.filters, { map_tier: { min: 16, max: 16 } });
});

test('searches cluster jewels by enchant, passive count and notables', () => {
  const p = build(text('Item Class: Jewels', 'Rarity: Rare', 'Doom Heart', 'Large Cluster Jewel', '--------', 'Item Level: 84', '--------',
    'Adds 8 Passive Skills (enchant)', 'Added Small Passive Skills grant: 12% increased Cold Damage (enchant)', '--------',
    '1 Added Passive Skill is Adrenaline', '1 Added Passive Skill is Aerialist', '+5 to Strength'))!;
  const on = p.presets[0].filters.filter((f) => f.on && !f.chip).map((f) => f.label);
  assert.deepEqual(on, ['Adds 8 Passive Skills', 'Added Small Passive Skills grant: 12% increased Cold Damage',
    '1 Added Passive Skill is Adrenaline', '1 Added Passive Skill is Aerialist', '+5 to Strength']);
  assert.deepEqual([find(p.presets[0], 'Adds 8').min, find(p.presets[0], 'Adds 8').max], [8, 8]);
});

test('searches gems by level and quality, including transfigured gems', () => {
  const p = build(text('Item Class: Skill Gems', 'Rarity: Gem', 'Absolution of Inspiring', '--------', 'Level: 20 (Max)',
    'Quality: +20% (augmented)', '--------', 'Corrupted'))!.presets[0];
  const q = query(p);
  assert.deepEqual(q.type, { discriminator: 'alt_x', option: 'Absolution' });
  assert.deepEqual(q.filters.misc_filters.filters, { gem_level: { min: 20 }, quality: { min: 20 }, corrupted: { option: 'true' } });
});

test('leaves currency to the price list, and reports mods it can\'t search', () => {
  assert.deepEqual(build(text('Item Class: Stackable Currency', 'Rarity: Currency', 'Divine Orb', '--------', 'Stack Size: 1/20')),
    { presets: [], unknown: [], bulk: 'divine' });
  const form = build(text('Item Class: Rings', 'Rarity: Rare', 'Doom Coil', 'Two-Stone Ring', '--------', 'Item Level: 84', '--------',
    '{ Prefix Modifier "New" (Tier: 1) }', '12(10-15)% chance to do something brand new'))!;
  assert.deepEqual(form.unknown, ['12% chance to do something brand new']);
});

test('an unidentified item is searched by its base', () => {
  const form = build(text('Item Class: Body Armours', 'Rarity: Rare', 'Superior Vaal Regalia', '--------', 'Quality: +10% (augmented)',
    '--------', 'Item Level: 86', '--------', 'Unidentified'))!;
  assert.deepEqual(form.presets.map((p) => [p.name, p.type]), [['Base item', 'Vaal Regalia']]);
});

test('fills in the exact roll from a unique', () => {
  const p = build(text('Item Class: Bows', 'Rarity: Unique', 'Widowhail', 'Crude Bow', '--------',
    'Physical Damage: 5-13', 'Critical Strike Chance: 5.00%', 'Attacks per Second: 1.40', '--------', 'Item Level: 84', '--------',
    '{ Unique Modifier }', '208(150-250)% increased bonuses gained from Equipped Quiver'))!.presets[0];
  const quiver = find(p, 'Equipped Quiver');
  assert.deepEqual([quiver.on, quiver.min, quiver.max], [true, 208, undefined]);
  assert.deepEqual([find(p, 'Critical Strike Chance').min, find(p, 'Attacks per Second').min], [5, 1.4]);
});

test('searches Wickerman parts by slot and exact stats, or by name', () => {
  const crown = (...stats: string[]) => build(text('Item Class: Viscera', 'Coven Queen\'s Crown', '--------', 'Head', '--------',
    'Item Level: 85', '--------', ...stats, '--------', 'Sinew cleft from bone, the crown was placed atop her head,', '--------',
    'Take this to the Wickerman in a town or hideout to attach it.'))!;
  const stats = [{ id: 'implicit.stat_125218179', value: { min: 1 } }, { id: 'implicit.stat_1214232297', value: { min: 7 } }];
  const spectres = '+1 to maximum number of Spectres';
  for (const form of [
    crown(spectres, '7% chance to Recover all Life when you Kill an Enemy'),
    crown('{ Implicit Modifier }', spectres, '{ Implicit Modifier }', '7(5-7)% chance to Recover all Life when you Kill an Enemy'),
    crown('{ Some Other Modifier — Life }', `${spectres} (implicit)`, '7(5-7)% chance to Recover all Life when you Kill an Enemy (implicit)'),
  ]) {
    assert.deepEqual([form.unknown, form.presets.map((p) => p.name)], [[], ['Same stats', 'This part']]);
    const [any, part] = form.presets.map(query);
    assert.deepEqual(any.filters, { type_filters: { filters: { category: { option: 'viscera.head' } } } });
    assert.deepEqual([any.type, any.stats[0].filters], [undefined, stats]);
    assert.deepEqual([part.type, part.filters, part.stats[0].filters], ['Coven Queen\'s Crown', {}, stats]);
  }
  // Searching every head without its best stat would give the wrong price.
  const unsure = crown(spectres, '12% chance to do something brand new');
  assert.deepEqual([unsure.unknown, unsure.presets.map((p) => p.name)], [['12% chance to do something brand new'], ['This part']]);
});

test('searches captured beasts by kind', () => {
  const beast = (...names: string[]) => build(text('Item Class: Stackable Currency', 'Rarity: Rare', ...names, '--------',
    'Item Level: 83', '--------', 'Right-click to add this to your bestiary.'))!;
  for (const names of [['Assaultcrawl', 'Vivid Vulture'], ['Vivid Vulture', 'Something else'], ['Vivid Vulture']]) {
    const form = beast(...names);
    assert.deepEqual([form.presets.length, form.bulk], [1, undefined], names.join());
    assert.deepEqual(query(form.presets[0]), { status: { option: 'securable' }, type: 'Vivid Vulture', stats: [{ type: 'and', filters: [] }], filters: {} });
  }
  assert.equal(data.beasts.length, 51);
});

test('maps can be searched by what they drop', () => {
  // A Covens listing, December 2026
  const map = build(text('Item Class: Maps', 'Rarity: Rare', 'Insane Carving', 'Nightmare Map', '--------',
    'Atlas Drops: +78% (augmented)', 'Item Rarity: +116% (augmented)', 'Monster Pack Size: +32% (augmented)',
    'More Maps: +70% (augmented)', 'More Currency: +47% (augmented)', 'More Threads: +95% (augmented)', '--------',
    'Item Level: 84', '--------', 'Monster Level: 83', '--------', '39% increased Monster Damage', '--------',
    'Travel to a Map of this tier or lower by using this in a personal Map Device. Maps can only be used once.'))!;
  const [similar, base] = map.presets;
  assert.deepEqual(similar.filters.filter((f) => !f.chip).map((f) => [f.label, f.on]), [
    ['Atlas Drops: 78%', true], ['More Currency: 47%', true], ['More Threads: 95%', true], ['More Maps: 70%', true],
    ['Item Rarity: 116%', false], ['Monster Pack Size: 32%', false], ['39% increased Monster Damage', false]]);
  const q = query(similar);
  assert.deepEqual(q.filters.map_filters.filters, { map_bonus: { min: 78 } });
  assert.deepEqual(q.stats[0].filters, [{ id: 'pseudo.pseudo_map_more_currency_drops', value: { min: 47 } },
    { id: 'pseudo.pseudo_map_more_scarab_drops', value: { min: 95 } }, { id: 'pseudo.pseudo_map_more_map_drops', value: { min: 70 } }]);
  // The base item search shows them too, unticked.
  assert.ok(base.filters.some((f) => f.label === 'Atlas Drops: 78%' && !f.on));
});

test('Valdo maps are searched by the unique they reward', () => {
  // Physii's Ageless Core, December 2026. The trade site wants the unique's name without "Foil".
  const map = build(text('Item Class: Maps', 'Rarity: Rare', 'Ageless Core', 'Valdo Map', '--------',
    'Map Area: Colosseum', 'Reward: Foil Ashes of the Stars', 'Atlas Drops: +92% (augmented)', 'Item Rarity: +36% (augmented)',
    'Monster Pack Size: +18% (augmented)', '--------', 'Item Level: 100', '--------', 'Monster Level: 83', '--------',
    'Rare Monsters have Physical Thorns reflecting 4000 Physical Damage'))!;
  assert.ok(map.presets.length);
  for (const preset of map.presets) {
    const reward = preset.filters.find((f) => f.label === 'Reward: Ashes of the Stars');
    assert.ok(reward?.on && reward.chip, preset.name);
    assert.deepEqual(query(preset).filters.map_filters.filters.map_completion_reward, { option: 'Ashes of the Stars' });
  }
  // Other maps have no reward.
  const plain = build(text('Item Class: Maps', 'Rarity: Rare', 'Warped Liturgy', 'Map (Tier 16)', '--------', 'Item Level: 85'))!;
  assert.ok(plain.presets.every((p) => !p.filters.some((f) => f.label.startsWith('Reward'))));
});

test('plain maps are searched as the trade site calls them', () => {
  // Since Covens, ordinary maps are all one base, which the trade site only finds with its discriminator.
  const map = build(text('Item Class: Maps', 'Rarity: Rare', 'Warped Liturgy', 'Map (Tier 16)', '--------',
    'Atlas Drops: +93% (augmented)', 'More Currency: +47% (augmented)', '--------', 'Item Level: 85', '--------',
    '30% increased Monster Damage', '--------', 'Travel to a Map of this tier or lower by using this in a personal Map Device. Maps can only be used once.'))!;
  for (const preset of map.presets) {
    const q = query(preset);
    assert.deepEqual(q.type, { discriminator: 'map', option: 'Map' });
    assert.deepEqual(q.filters.map_filters.filters.map_tier, { min: 16, max: 16 });
  }
  const link = new URL(tradeUrl(parseItem(text('Item Class: Maps', 'Rarity: Rare', 'Warped Liturgy', 'Map (Tier 16)', '--------', 'Item Level: 85'))!, 'Covens'));
  assert.deepEqual(JSON.parse(link.searchParams.get('q')!).query.type, { option: 'Map', discriminator: 'map' });
});
