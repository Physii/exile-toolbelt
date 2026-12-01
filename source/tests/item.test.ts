import test from 'node:test';
import assert from 'node:assert/strict';
import { categoriesFor, matchRows, parseItem, tradeUrl, wikiUrl } from '../src/shared/item.ts';
import { itemKeyCode } from '../src/shared/hotkey.ts';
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
