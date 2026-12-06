import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { canPaste, cleanBar, MAX_GROUPS, MAX_SEARCHES, starterBar } from '../src/shared/quick-bar.ts';
import { EXAMPLES, MAX_SEARCH, type RegexData } from '../src/shared/regex.ts';

const data = JSON.parse(fs.readFileSync('static/regex-data.json', 'utf8')) as RegexData;

test('the quick bar starts with the example searches, grouped by folder', () => {
  const bar = starterBar(data);
  assert.deepEqual(bar.map((g) => g.name), ['Maps', 'Vendors', 'Gear']);
  assert.deepEqual(bar.flatMap((g) => g.searches.map((s) => s.name)), EXAMPLES.map(([file]) => file.split('/')[1]));
  for (const s of bar.flatMap((g) => g.searches)) assert.ok(canPaste(s.text), s.name);
  assert.match(bar[1].searches[0].text, /sockets/);
});

test('saved groups are cleaned: one line of text each, and nothing extra', () => {
  const bar = cleanBar([{ name: 'Maps\r\n', extra: 1, searches: [{ name: 'Safe', text: 'a\nb', html: '<b>' }, { text: 7 }, null] }, {}]);
  assert.deepEqual(bar, [
    { name: 'Maps ', searches: [{ name: 'Safe', text: 'a b' }, { name: '', text: '7' }, { name: '', text: '' }] },
    { name: '', searches: [] },
  ]);
  assert.equal(cleanBar([{ name: 'x'.repeat(100), searches: [] }])[0].name.length, 40);
  assert.throws(() => cleanBar('nope'), /list of groups/);
  assert.throws(() => cleanBar(Array(MAX_GROUPS + 1).fill({ name: 'g', searches: [] })), /up to 20 groups/);
  assert.throws(() => cleanBar([{ name: 'g', searches: Array(MAX_SEARCHES + 1).fill({ name: 's', text: 't' }) }]), /up to 40 searches/);
});

test('a search can be pasted when it fits in PoE\'s search box', () => {
  assert.ok(canPaste('"rarity: rare"'));
  assert.ok(canPaste('x'.repeat(MAX_SEARCH)));
  assert.ok(!canPaste('x'.repeat(MAX_SEARCH + 1)));
  assert.ok(!canPaste('  '));
});
