// Rebuilds static/trade-data.json: the trade site's stat ids, plus base types, gem variants, bulk trade tags and beasts.
// Source: Awakened PoE Trade by Alexander Drozdov (MIT licence, kept in static/trade-data-LICENSE.txt).
// Usage: npm run update-data [-- <commit or branch>]. Run it after a new league, then run npm test.
import fs from 'node:fs';

const ref = process.argv[2] ?? '3942f3de78eea4e28bd8b8703720a4d78b5e3a5f';
const root = `https://raw.githubusercontent.com/SnosMe/awakened-poe-trade/${ref}`;
async function get(file) {
  const res = await fetch(`${root}/${file}`);
  if (!res.ok) throw new Error(`${file}: error ${res.status}`);
  return res.text();
}
const rows = async (file) => (await get(file)).trim().split('\n').map((l) => JSON.parse(l));

const TYPES = ['explicit', 'implicit', 'fractured', 'crafted', 'enchant'];
function slim(stat) {
  const ids = Object.fromEntries(TYPES.filter((t) => stat.trade.ids[t]).map((t) => [t, stat.trade.ids[t]]));
  return {
    ref: stat.ref, better: stat.better, ids,
    ...(stat.trade.inverted && { inverted: true }),
    matchers: stat.matchers.map((m) => ({
      text: m.string, ...(m.advanced && { advanced: m.advanced }), ...(m.negate && { negate: true }),
      ...(m.value !== undefined && { value: m.value }),
    })),
  };
}

const stats = (await rows('renderer/public/data/en/stats.ndjson')).map((entry) => (entry.resolve
  ? { strat: entry.resolve.strat, test: entry.resolve.test, stats: entry.stats.map(slim) }
  : slim(entry))).filter((e) => (e.stats ?? [e]).some((s) => Object.keys(s.ids).length));

const items = await rows('renderer/public/data/en/items.ndjson');
const bases = {};
const gems = {};
const tags = {};
const beasts = [];
for (const i of items) {
  if (i.namespace === 'ITEM' && i.craftable) bases[i.refName] = i.craftable.category;
  if (i.tradeTag && (i.namespace === 'ITEM' || i.namespace === 'DIVINATION_CARD')) tags[i.refName] = i.tradeTag;
  if (i.namespace === 'CAPTURED_BEAST') beasts.push(i.refName);
  if (i.namespace === 'GEM' && i.tradeDisc && i.gem?.normalVariant) gems[i.refName] = [i.tradeDisc, i.gem.normalVariant];
}

fs.writeFileSync('static/trade-data.json', JSON.stringify({ source: `SnosMe/awakened-poe-trade@${ref}`, stats, bases, gems, tags, beasts }));
fs.writeFileSync('static/trade-data-LICENSE.txt', `static/trade-data.json is adapted from Awakened PoE Trade\nhttps://github.com/SnosMe/awakened-poe-trade\n\n${await get('LICENSE')}`);
console.log(`${stats.length} stats, ${Object.keys(bases).length} bases, ${Object.keys(gems).length} gem variants, ${Object.keys(tags).length} bulk tags, ${beasts.length} beasts`);
