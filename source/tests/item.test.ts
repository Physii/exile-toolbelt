import test from 'node:test';
import assert from 'node:assert/strict';
import { categoriesFor, matchRows, parseItem, tradeUrl, wikiUrl } from '../src/shared/item.ts';
import { copyKeys, itemKeyCode } from '../src/shared/hotkey.ts';
import type { Category, Row } from '../src/shared/types.ts';

const item = (...lines: string[]) => parseItem(lines.join('\r\n'))!;
const query = (url: string) => JSON.parse(new URL(url).searchParams.get('q')!).query;
const row = (name: string, detail?: string): Row => ({ name, detail, chaos: 1 });
const cats: Category[] = ['Essence', 'Currency', 'DivinationCard', 'Thread', 'Fragment']
  .map((type) => ({ type, label: type, group: '', source: 'exchange' }));

const tabula = item('Item Class: Body Armours', 'Rarity: Unique', 'Tabula Rasa', 'Simple Robe', '--------',
  'Sockets: W-W-W-W-W-W ', '--------', 'Item Level: 68', '--------', 'Corrupted');
const vaalGem = item('Item Class: Skill Gems', 'Rarity: Gem', 'Grace', '--------', 'Aura, Vaal, Spell',
  'Level: 20 (Max)', 'Quality: +20% (augmented)', '--------', 'Requirements:', 'Level: 70', '--------',
  'Vaal Grace', '--------', 'Corrupted');

test('ignores text that is not an item', () => {
  assert.equal(parseItem('hello'), undefined);
  assert.equal(parseItem(''), undefined);
});

test('reads a six-linked corrupted unique', () => {
  assert.equal(tabula.name, 'Tabula Rasa');
  assert.equal(tabula.baseType, 'Simple Robe');
  assert.equal(tabula.links, 6);
  assert.equal(tabula.corrupted, true);
  assert.equal(tabula.itemLevel, 68);
});

test('counts the biggest link group, not all sockets', () => {
  assert.equal(item('Rarity: Rare', 'Doom Shell', 'Vaal Regalia', '--------', 'Sockets: R-G B-B-B R ').links, 3);
});

test('reads stacks with thousands separators', () => {
  const chaos = item('Item Class: Stackable Currency', 'Rarity: Currency', 'Chaos Orb', '--------', 'Stack Size: 1,234/20');
  assert.equal(chaos.stack, 1234);
  assert.equal(categoriesFor(chaos, cats)[0], 'Currency');
});

test('names Vaal gems and reads the gem level, not the required level', () => {
  assert.equal(vaalGem.name, 'Vaal Grace');
  assert.equal(vaalGem.gemLevel, 20);
  assert.equal(vaalGem.quality, 20);
});

test('matches a gem by level, quality and corruption, nearest variants next', () => {
  const rows = [row('Vaal Grace', 'lvl 1 corrupted'), row('Vaal Grace', 'lvl 20/20q corrupted'),
    row('Vaal Grace', 'lvl 20 corrupted'), row('Grace', 'lvl 20/20q corrupted')];
  const r = matchRows(vaalGem, rows);
  assert.deepEqual(r.exact, [rows[1]]);
  assert.deepEqual(r.other, [rows[2], rows[0]]);
});

test('keeps six-link prices apart from unlinked ones', () => {
  const rows = [row('Tabula Rasa', 'Simple Robe'), row('Tabula Rasa', 'Simple Robe · 6L')];
  assert.deepEqual(matchRows(tabula, rows), { exact: [rows[1]], other: [rows[0]] });
});

test('still matches a unique when its price has no base type', () => {
  const map = item('Item Class: Maps', 'Rarity: Unique', 'Mao Kun', 'Shore Map');
  assert.equal(matchRows(map, [row('Mao Kun', 'T6')]).exact.length, 1);
});

test('does not price rares by name', () => {
  assert.deepEqual(categoriesFor(item('Item Class: Rings', 'Rarity: Rare', 'Doom Coil', 'Two-Stone Ring'), cats), []);
});

test('trade links carry the right filters', () => {
  const unique = query(tradeUrl(tabula, 'Covens'));
  assert.equal(unique.name, 'Tabula Rasa');
  assert.equal(unique.filters.socket_filters.filters.links.min, 6);
  const rare = query(tradeUrl(item('Rarity: Rare', 'Doom Coil', 'Two-Stone Ring', '--------', 'Item Level: 84'), 'Covens'));
  assert.equal(rare.name, undefined);
  assert.equal(rare.type, 'Two-Stone Ring');
  assert.equal(rare.filters.misc_filters.filters.ilvl.min, 84);
  assert.match(tradeUrl(tabula, 'Hardcore Covens'), /search\/Hardcore%20Covens\?/);
});

test('wiki links use the base for rares and drop Foulborn', () => {
  assert.match(wikiUrl(item('Rarity: Rare', 'Doom Coil', 'Two-Stone Ring')), /Two-Stone_Ring$/);
  assert.match(wikiUrl(item('Rarity: Unique', 'Foulborn Headhunter', 'Leather Belt')), /wiki\/Headhunter$/);
});

test('reads an item copied with advanced mod descriptions, as when Alt is held', () => {
  const ring = item('Item Class: Rings', 'Rarity: Rare', 'Doom Coil', 'Two-Stone Ring', '--------', 'Item Level: 84',
    '--------', '{ Prefix Modifier "Hale" (Tier: 8) }', '+12(10-19) to maximum Life');
  assert.equal(ring.baseType, 'Two-Stone Ring');
  assert.equal(ring.itemLevel, 84);
});

test('item hotkeys only accept keys that are safe with Ctrl+C', () => {
  assert.equal(itemKeyCode('F5'), 0x74);
  assert.equal(itemKeyCode('F24'), 0x87);
  assert.equal(itemKeyCode('Alt+D'), 0x44);
  assert.equal(itemKeyCode('Ctrl + 1'), 0x31);
  for (const bad of ['D', 'Ctrl+C', 'Shift+F5', 'Super+D', 'F25', 'Space', '']) {
    assert.equal(itemKeyCode(bad), undefined, bad);
  }
});

// Copied text from real listings. Viscera have no "Rarity:" line.
const viscera = (name: string, slot: string, ...stats: string[]) => item('Item Class: Viscera', name, '--------', slot, '--------',
  'Requirements:', 'Level: 54', '--------', 'Item Level: 83', '--------', ...stats, '--------',
  'Take this to the Wickerman in a town or hideout to attach it.', '--------', 'Note: ~b/o 1 alch');

test('reads items that have no rarity, such as Wickerman parts', () => {
  const hand = viscera('Smuggler\'s Hand', 'Upper Limb', '9% increased Quantity of Gold Dropped by Slain Enemies');
  assert.deepEqual([hand.name, hand.baseType, hand.rarity, hand.itemLevel, hand.viscera?.slot], ['Smuggler\'s Hand', 'Smuggler\'s Hand', 'Normal', 83, 'arm']);
  for (const [label, slot] of [['Head', 'head'], ['Torso', 'body'], ['Lower Limb', 'leg']]) assert.equal(viscera('X', label, 'Y').viscera?.slot, slot);
  assert.deepEqual(categoriesFor(hand, [...cats, { type: 'Viscera', label: '', group: '', source: 'stash' }]), ['Viscera']);
  assert.equal(query(tradeUrl(hand, 'Covens')).filters.type_filters, undefined);
  assert.equal(tabula.viscera, undefined);
  for (const text of ['Viscera\nSmuggler\'s Hand', 'Item Class: Viscera']) assert.equal(parseItem(text), undefined);
});

test('reads items you can\'t use, wherever PoE puts the warning', () => {
  const warning = 'You cannot use this item. Its stats will be ignored';
  const same = item('Item Class: Boots', 'Rarity: Rare', warning, 'Doom Stride', 'Slink Boots', '--------', 'Item Level: 86');
  const divided = item('Item Class: Boots', 'Rarity: Rare', warning, '--------', 'Doom Stride', 'Slink Boots', '--------', 'Item Level: 86');
  const part = item('Item Class: Viscera', warning, '--------', 'Vendigo Claws', '--------', 'Upper Limb', '--------', 'Item Level: 68');
  for (const boots of [same, divided]) assert.deepEqual([boots.name, boots.baseType, boots.itemLevel], ['Doom Stride', 'Slink Boots', 86]);
  assert.deepEqual([part.name, part.viscera?.slot], ['Vendigo Claws', 'arm']);
  assert.equal(item('\u200bItem Class: Boots', 'Rarity: Rare', 'Doom \u200bStride', 'Slink Boots').name, 'Doom Stride');
});

test('prices a Wickerman part by its stat, not just its name', () => {
  const price = (name: string, detail: string, chaos: number): Row => ({ name, detail, chaos });
  const crown = 'Coven Queen\'s Crown';
  const rows = [
    price(crown, '+# to maximum number of Spectres', 67980), price(crown, '#% more Maximum Life', 2582),
    price(crown, '#% more Maximum Lightning Damage', 4819), price('Smuggler\'s Hand', '#% increased Quantity of Gold Dropped by Slain Enemies', 1),
    price('Sirus\' Head', '#% increased Damage', 5), price('Sirus\' Head', '#% reduced Damage taken', 90),
    price('Greater Solar Shield', '#% of Cold Damage from Hits taken as Fire Damage / #% of Lightning Damage from Hits taken as Fire Damage', 12),
  ];
  const find = (part: ReturnType<typeof viscera>) => {
    const { exact, other } = matchRows(part, rows);
    return [exact.map((r) => r.chaos), other.map((r) => r.chaos)];
  };
  assert.deepEqual(find(viscera('Smuggler\'s Hand', 'Upper Limb', '9(8-12)% increased Quantity of Gold Dropped by Slain Enemies')), [[1], []]);
  assert.deepEqual(find(viscera('Sirus\' Head', 'Head', '4% reduced Damage taken (implicit)')), [[90], []]);
  assert.deepEqual(find(viscera('Greater Solar Shield', 'Torso', '12% of Cold Damage from Hits taken as Fire Damage',
    '13% of Lightning Damage from Hits taken as Fire Damage')), [[12], []]);
  // Each of the crown's stats has its own price, and they're never added together.
  assert.deepEqual(find(viscera(crown, 'Head', '6% more Maximum Life', '+1 to maximum number of Spectres')), [[], [67980, 2582]]);
  assert.deepEqual(find(viscera(crown, 'Head', '6% more Maximum Life', 'Something new')), [[], [2582]]);
  assert.deepEqual(find(viscera(crown, 'Head', 'Something new')), [[], []]);
});

test('corpses and Wombgifts check their own price lists first', () => {
  const lists: Category[] = [...cats, ...['Corpse', 'Wombgift'].map((type): Category => ({ type, label: '', group: '', source: 'stash' }))];
  assert.equal(categoriesFor(item('Item Class: Corpses', 'Perfect Forest Tiger', '--------', 'Corpse Level: 84'), lists)[0], 'Corpse');
  assert.equal(categoriesFor(item('Item Class: Wombgifts', 'Rarity: Normal', 'Provisioning Wombgift'), lists)[0], 'Wombgift');
});

test('unique tinctures are priced from the tincture list', () => {
  // They used to fall through to weapons and find nothing, identified or not.
  const lists: Category[] = ['UniqueWeapon', 'UniqueTincture', 'UniqueRelic'].map((type): Category => ({ type, label: '', group: '', source: 'stash' }));
  const tincture = item('Item Class: Tinctures', 'Rarity: Unique', 'Ashbark Tincture', '--------', 'Item Level: 84', '--------', 'Unidentified');
  assert.deepEqual(categoriesFor(tincture, lists), ['UniqueTincture', 'UniqueWeapon', 'UniqueRelic']);
  const rows = [{ name: 'Wildfire Phloem', chaos: 3, detail: 'Ashbark Tincture' }];
  assert.deepEqual(matchRows(tincture, rows).exact.map((r) => r.name), ['Wildfire Phloem']);
});

// Copied text from a real listing
const vulture = item('Item Class: Stackable Currency', 'Rarity: Rare', 'Assaultcrawl', 'Vivid Vulture', '--------',
  'Genus: Vultures', 'Group: Avians', 'Family: The Sands', '--------', 'Item Level: 83', '--------', 'Crimson Flock',
  'Blood Geyser', '--------', 'Right-click to add this to your bestiary.');

test('captured beasts are priced and searched by their kind, not their random name', () => {
  assert.deepEqual([vulture.name, vulture.beast], ['Assaultcrawl', 'Vivid Vulture']);
  const lists: Category[] = [...cats, { type: 'Beast', label: '', group: '', source: 'stash' }];
  assert.deepEqual(categoriesFor(vulture, lists), ['Beast']);
  assert.deepEqual(matchRows(vulture, [row('Vivid Vulture'), row('Vivid Watcher'), row('Assaultcrawl ')]).exact.map((r) => r.name), ['Vivid Vulture']);
  assert.deepEqual(query(tradeUrl(vulture, 'Covens')), { status: { option: 'any' }, type: 'Vivid Vulture' });
  const red = item('Item Class: Stackable Currency', 'Rarity: Unique', 'Black Mórrigan', '--------', 'Right-click to add this to your bestiary.');
  assert.deepEqual(matchRows(red, [row('Black Mórrigan')]).exact.length, 1);
  assert.equal(item('Item Class: Stackable Currency', 'Rarity: Currency', 'Chaos Orb').beast, undefined);
});

test('Vaal Aspects are told apart by name, and an unidentified one shows each it could be', () => {
  const aspect = (...name: string[]) => item('Item Class: Pieces', 'Rarity: Unique', ...name, 'Vaal Aspect', '--------',
    'Item Level: 85', '--------', ...(name.length ? ['They collaborated with each other'] : ['Unidentified']), '--------',
    'This item will transform when correctly arranged with other items.');
  const priced = (name: string, chaos: number, listings: number): Row => ({ name, detail: 'Vaal Aspect', chaos, listings });
  // poe.ninja's unique jewels, December 2026
  const rows = [priced('Cooperation', 1549, 55), priced('Ambition', 516, 47), priced('Curiosity', 66.8, 300), priced('Beauty', 50, 514),
    row('Watcher\'s Eye', 'Prismatic Jewel')];
  const lists: Category[] = ['UniqueWeapon', 'UniqueJewel'].map((type) => ({ type, label: '', group: '', source: 'stash' }));

  const cooperation = aspect('Cooperation');
  assert.equal(categoriesFor(cooperation, lists)[0], 'UniqueJewel');
  assert.deepEqual(matchRows(cooperation, rows), { exact: [rows[0]], other: [] });

  const unknown = aspect();
  assert.equal(unknown.identified, false);
  assert.equal(categoriesFor(unknown, lists)[0], 'UniqueJewel');
  const { exact, other } = matchRows(unknown, rows);
  assert.deepEqual([exact, other.map((r) => r.name)], [[], ['Cooperation', 'Ambition', 'Curiosity', 'Beauty']]);

  // A base with only one unique is priced as that unique.
  const watcher = item('Item Class: Jewels', 'Rarity: Unique', 'Prismatic Jewel', '--------', 'Unidentified');
  assert.deepEqual(matchRows(watcher, rows).exact.map((r) => r.name), ['Watcher\'s Eye']);
  assert.deepEqual(matchRows(item('Item Class: Jewels', 'Rarity: Unique', 'Cobalt Jewel', '--------', 'Unidentified'), rows), { exact: [], other: [] });
});

test('copying presses Alt before Ctrl, so PoE never pins the tooltip', () => {
  const steps = (ctrl: boolean, alt: boolean) => copyKeys({ ctrl, alt }).map(([k, up]) => `${k}${up ? '↑' : '↓'}`).join(' ');
  // Pinning happens when Alt goes down while Ctrl is down.
  const pins = (ctrl: boolean, alt: boolean) => {
    const down = new Set(ctrl ? ['ctrl'] : []);
    for (const [k, up] of copyKeys({ ctrl, alt })) {
      if (k === 'alt' && !up && !alt && down.has('ctrl')) return true;
      if (up) down.delete(k); else down.add(k);
    }
    return false;
  };
  assert.equal(steps(false, false), 'alt↓ ctrl↓ c↓ c↑ ctrl↑ alt↑'); // F-keys
  assert.equal(steps(true, false), 'ctrl↑ alt↓ ctrl↓ c↓ c↑ alt↑'); // Ctrl+D: Ctrl is still held at the end
  assert.equal(steps(false, true), 'ctrl↓ c↓ c↑ ctrl↑'); // Alt+D
  assert.equal(steps(true, true), 'c↓ c↑');
  for (const [ctrl, alt] of [[false, false], [true, false], [false, true], [true, true]]) assert.equal(pins(ctrl, alt), false);
});
