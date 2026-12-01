import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import {
  atLeast, between, buildRegex, EXAMPLES, labelOf, MAX_SEARCH, newState, readState, saveState, TARGETS, wouldMatch,
  type RegexData, type RegexOption, type RegexState,
} from '../src/shared/regex.ts';

const data = JSON.parse(fs.readFileSync('static/regex-data.json', 'utf8')) as RegexData;
const build = (target: string, more: Partial<RegexState> = {}) => buildRegex(newState(target, more), data);
const one = (target: string, more: Partial<RegexState> = {}) => {
  const { searches, problems } = build(target, more);
  assert.deepEqual(problems, []);
  assert.equal(searches.length, 1);
  return searches[0];
};
/** Replaces each # with a number, the way normal and advanced descriptions show it. */
const plain = (text: string, n = 37) => text.replaceAll('#', String(n));
const advanced = (text: string, n = 37) => text.replaceAll('#', `${n}(${n - 1}-${n + 3000})`);

test('number ranges match every number from the lowest up, and none below it', () => {
  for (const min of [1, 2, 5, 9, 10, 11, 20, 35, 84, 89, 90, 99, 100, 101, 110, 120, 199, 250, 900, 999, 1000, 1500]) {
    const digits = 4;
    const re = new RegExp(`^(${atLeast(min, digits)})$`);
    for (let n = 1; n < 3000; n++) assert.equal(re.test(String(n)), n >= min, `${n} for ${min}: ${re}`);
  }
  assert.equal(atLeast(84), '8[4-9]|9\\d|\\d{3}');
  assert.equal(atLeast(84, 2), '8[4-9]|9\\d');
  for (const [a, b] of [[1, 17], [14, 16], [16, 17], [9, 11], [17, 17], [1, 9]]) {
    const re = new RegExp(`^(${between(a, b)})$`);
    for (let n = 0; n < 30; n++) assert.equal(re.test(String(n)), n >= a && n <= b, `${n} for ${a}-${b}: ${re}`);
  }
});

for (const [id, pool] of Object.entries(data.pools)) {
  test(`${id}: every option finds itself and nothing else`, () => {
    assert.ok(pool.options.length > 5);
    const linesOf = (o: RegexOption) => [o.key, ...(o.more ?? [])];
    const wrong: string[] = [];
    pool.options.forEach((option, i) => {
      const re = new RegExp(option.match, 'im');
      const others = [...pool.noise, ...pool.options.flatMap((o, j) => (j === i ? [] : linesOf(o)))].join('\n');
      for (const show of [plain, advanced]) {
        if (!re.test(show(option.key))) wrong.push(`${option.match} misses ${show(option.key)}`);
        const hit = show(others).split('\n').find((l) => re.test(l));
        if (hit) wrong.push(`${option.match} (${option.key}) also finds ${hit}`);
      }
      if (option.match.length > 80) wrong.push(`${option.match} is long`);
    });
    assert.deepEqual(wrong.slice(0, 10), []);
  });

  test(`${id}: lowest values are exact and only count that option's number`, () => {
    const target = TARGETS.find((t) => t.pool === id)!;
    const wrong: string[] = [];
    pool.options.forEach((option, i) => {
      if (!option.value) return;
      const min = option.tiers![0][0];
      const search = one(target.id, { picks: { [option.key]: { min } } });
      for (const sign of ['', '+', '-']) {
        for (const show of [plain, advanced]) {
          const key = option.key.replace('#', `${sign}#`);
          if (!wouldMatch(search, show(key, min))) wrong.push(`${search} misses ${show(key, min)}`);
          if (min > 1 && wouldMatch(search, show(key, min - 1))) wrong.push(`${search} finds ${show(key, min - 1)}`);
        }
      }
      const others = [...pool.noise, ...pool.options.flatMap((o, j) => (j === i ? [] : [o.key]))].join('\n');
      for (const show of [plain, advanced]) {
        if (wouldMatch(search, show(others, 2900))) wrong.push(`${search} (${option.key}) finds another option`);
      }
    });
    assert.deepEqual(wrong.slice(0, 10), []);
  });
}

test('every builder has its data, and each option can be picked', () => {
  assert.equal(new Set(TARGETS.map((t) => t.id)).size, TARGETS.length);
  for (const target of TARGETS) {
    if (target.pool) assert.ok(data.pools[target.pool], target.id);
    assert.equal(new Set(target.filters.map((f) => f.id)).size, target.filters.length, target.id);
  }
  assert.match(data.source, /^repoe-fork\/repoe 3\.\d+/);
  const boots = data.pools.boots.options.find((o) => o.key === '#% increased Movement Speed')!;
  assert.deepEqual(boots.tiers!.slice(0, 3), [[35, 35], [30, 30], [25, 25]]);
  assert.deepEqual(boots.tiers!.at(-1), [10, 10]); // none of the eldritch rolls
  assert.equal(data.pools.beasts.options.length, 51);
  assert.ok(data.pools.beasts.options.some((o) => labelOf(o) === 'Black Mórrigan'));
});

const MAP = (...mods: string[]) => ['Item Class: Maps', 'Rarity: Rare', 'Doom Cavern', 'Map (Tier 16)', '--------', 'Map Tier: 16',
  'Atlas Drops: +87% (augmented)', 'Item Rarity: +52% (augmented)', 'Monster Pack Size: +31% (augmented)', 'More Maps: +45% (augmented)',
  'Quality: +20% (augmented)', '--------', 'Item Level: 84', '--------', '{ Prefix Modifier "Punishing" (Tier: 1) }', ...mods].join('\r\n');
const PHYS = 'Rare Monsters have Physical Thorns reflecting # Physical Damage';
const ELE = 'Rare Monsters have Elemental Thorns reflecting # Elemental Damage';

test('map searches avoid 3.30\'s reflect modifiers, and nothing else', () => {
  const search = one('maps', { picks: { [PHYS]: { avoid: true }, [ELE]: { avoid: true } } });
  assert.match(search, /^"![^"]+"$/);
  assert.equal(wouldMatch(search, MAP(plain(PHYS, 800))), false);
  assert.equal(wouldMatch(search, MAP(plain(ELE, 1500))), false);
  assert.equal(wouldMatch(search, MAP('Monsters deal 100(90-110)% extra Physical Damage as Fire')), true);
});

test('map totals and tiers', () => {
  const map = MAP('Monsters are Hexproof');
  for (const [filters, expected] of [
    [{ drops: '87' }, true], [{ drops: '88' }, false], [{ pack: '31' }, true], [{ pack: '32' }, false], [{ 'item-rarity': '52' }, true],
    [{ 'item-rarity': '53' }, false], [{ maps: '45' }, true], [{ maps: '46' }, false], [{ threads: '1' }, false],
    [{ tier: '16' }, true], [{ tier: '17' }, false], [{ tier: '1', 'tier-max': '15' }, false], [{ 'tier-max': '16' }, true],
    [{ 'tier-max': '5' }, false], [{ quality: '20' }, true], [{ quality: '21' }, false], [{ rarity: 'rare' }, true],
    [{ rarity: 'unique' }, false], [{ rarity: 'not-unique' }, true], [{ corrupted: 'no' }, true], [{ corrupted: 'yes' }, false],
    [{ identified: 'yes' }, true], [{ identified: 'no' }, false],
  ] as [Record<string, string>, boolean][]) {
    assert.equal(wouldMatch(one('maps', { filters }), map), expected, JSON.stringify(filters));
  }
  // A modifier's "(Tier: 1)" isn't the map's tier.
  assert.equal(wouldMatch(one('maps', { filters: { tier: '1', 'tier-max': '1' } }), map), false);
  assert.equal(build('maps', { filters: { tier: '16', 'tier-max': '3' } }).problems.length, 1);
});

test('gear can need any or all of several mods, with lowest values', () => {
  const picks = { '#% increased Movement Speed': { min: 30 }, '# to maximum Life': { min: 85 }, '#% to Fire Resistance': {} };
  const boots = (speed: string, life: string, fire = '') => `Rarity: Rare\n${speed} increased Movement Speed\n${life} to maximum Life\n${fire}`;
  const any = one('boots', { picks });
  const all = one('boots', { picks, need: 'all' });
  const great = boots('35(31-35)%', '+99(85-99)', '+40% to Fire Resistance');
  assert.deepEqual([wouldMatch(any, great), wouldMatch(all, great)], [true, true]);
  const slow = boots('25%', '+85(85-99)', '+12% to Fire Resistance');
  assert.deepEqual([wouldMatch(any, slow), wouldMatch(all, slow)], [true, false]);
  // The top of a range doesn't count as the roll, and minions' speed isn't yours.
  const poor = `${boots('25(25-35)%', '+80(80-99)')}\nMinions have 40% increased Movement Speed`;
  assert.equal(wouldMatch(any, poor), false);
});

test('sockets and links', () => {
  const item = (sockets: string) => `Item Class: Body Armours\nRarity: Rare\nDoom Shelter\nVaal Regalia\nSockets: ${sockets} \nItem Level: 85`;
  const check = (filters: Record<string, string>, yes: string[], no: string[]) => {
    const search = one('body', { filters });
    for (const s of yes) assert.ok(wouldMatch(search, item(s)), `${search} should find ${s}`);
    for (const s of no) assert.ok(!wouldMatch(search, item(s)), `${search} shouldn't find ${s}`);
  };
  check({ links: '3' }, ['R-G-B', 'R G-B-B'], ['R-G B-B', 'R G B']);
  check({ links: '6' }, ['R-G-B-R-R-W'], ['R-G-B-R-R W', 'R-G-B-R-R']);
  check({ sockets: '6' }, ['R-G-B-R-R W', 'R G B R R R'], ['R-G-B-R-R']);
  check({ colours: 'RRB' }, ['R-B-R', 'G B-R-R', 'g-r-r-b'], ['R-B R', 'R-B-B', 'R-G-R-B']);
  assert.deepEqual(build('body', { filters: { colours: 'RXB' } }).problems, ['"Linked colours" doesn\'t work with RXB.']);
});

test('several names share text without finding any others', () => {
  for (const id of ['beasts', 'essences', 'tattoos', 'cards', 'gems', 'currency']) {
    const { options } = data.pools[id];
    for (const start of [0, 3]) {
      const wanted = options.filter((_, i) => i % 5 === start).slice(0, 40);
      const { searches, problems } = build(id, { picks: Object.fromEntries(wanted.map((o) => [o.key, {}])) });
      assert.deepEqual(problems, []);
      const separate = wanted.map((o) => o.match).join('|').length;
      assert.ok(searches.join('').length <= separate + searches.length * 2 + 2, id);
      for (const s of searches) assert.ok(s.length <= MAX_SEARCH, `${id}: ${s.length}`);
      for (const option of options) {
        const text = [plain(option.key), ...(option.more ?? []).map((l) => plain(l))].join('\n');
        const found = searches.some((s) => wouldMatch(s, text));
        assert.equal(found, wanted.includes(option), `${id}: ${option.key}`);
      }
    }
  }
});

test('avoiding many map modifiers fits in one search and leaves every other map alone', () => {
  const { options } = data.pools.maps;
  const avoided = options.filter((o) => /Thorns|cannot Regenerate|Leeched|less Recovery|maximum Resistances|Cursed with|less Cooldown|Non-Curse/.test(o.key));
  assert.ok(avoided.length >= 10, String(avoided.length));
  const search = one('maps', { picks: Object.fromEntries(avoided.map((o) => [o.key, { avoid: true }])) });
  assert.ok(search.length <= MAX_SEARCH, `${search.length}`);
  for (const option of options) {
    for (const show of [plain, advanced]) assert.equal(wouldMatch(search, MAP(show(option.key))), !avoided.includes(option), option.key);
  }
});

test('long searches are split only when any wanted pick will do', () => {
  const picks = Object.fromEntries(data.pools.idols.options.slice(0, 60).map((o) => [o.key, {}]));
  const any = build('idols', { picks, filters: { corrupted: 'no' } });
  assert.ok(any.searches.length > 1);
  assert.deepEqual(any.problems, []);
  assert.ok(any.searches.every((s) => s.length <= MAX_SEARCH && s.endsWith('" !corrupted')));
  const all = build('idols', { picks, need: 'all' });
  assert.equal(all.searches.length, 1);
  assert.match(all.problems[0], /characters too long/);
  assert.match(build('custom', { extra: 'x'.repeat(260) }).problems[0], /10 characters too long/);
});

test('saved searches can be read back, and bad ones are refused', () => {
  const state = newState('maps', { need: 'all', picks: { [PHYS]: { avoid: true }, x: { min: 5 } }, filters: { tier: '16' }, extra: '"a"' });
  assert.deepEqual(readState(saveState(state)), state);
  for (const bad of ['', '{', '[]', 'null', '{"target":"nope"}']) assert.equal(readState(bad), undefined, bad);
  assert.deepEqual(readState('{"target":"maps","picks":{"a":{"min":-2,"avoid":"yes"},"b":null},"filters":{"tier":5},"extra":7}'),
    newState('maps', { picks: { a: {}, b: {} } }));
  assert.match(build('maps', { picks: { 'An old modifier': {} } }).problems[0], /aren't in the game data any more, .*An old modifier/);
  assert.deepEqual(buildRegex(newState('custom', { extra: ' "six link" ' })), { searches: ['"six link"'], problems: [] });
});

test('the examples work', () => {
  for (const [file, state] of EXAMPLES) {
    const { searches, problems } = buildRegex(state, data);
    assert.deepEqual([searches.length, problems], [1, []], file);
  }
});
