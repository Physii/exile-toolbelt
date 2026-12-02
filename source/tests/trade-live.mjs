// Runs the app's real listings code against GGG's trade API: signed out, with about 6 requests and no windows. It
// stops at the first refusal. Don't run it repeatedly. Run with Electron: npm run trade-live
import { app } from 'electron';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

app.setName('Exile Toolbelt');
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'toolbelt-trade-')));
const load = (name) => import(`file://${path.resolve('dist', name).replaceAll('\\', '/')}`);

async function main() {
  const { currentLeagues, moreListings, searchListings } = await load('test-trade.mjs');
  const { searchBuilder, searchQuery } = await load('test-search.mjs');
  const build = searchBuilder(JSON.parse(fs.readFileSync('static/trade-data.json', 'utf8')));
  const show = (page) => page.listings.slice(0, 4).forEach((l) => console.log('  ', JSON.stringify(l)));

  const leagues = await currentLeagues();
  console.log('ok: leagues:', leagues.join(', '));
  const [league] = leagues;

  // The bow from the first screenshot of the price panel.
  const { presets } = build(['Item Class: Bows', 'Rarity: Unique', 'Widowhail', 'Crude Bow', '--------',
    'Physical Damage: 5-13', 'Critical Strike Chance: 5.00%', 'Attacks per Second: 1.40', '--------', 'Item Level: 84', '--------',
    '{ Unique Modifier }', '208(150-250)% increased bonuses gained from Equipped Quiver'].join('\r\n'));
  const request = { kind: 'items', league, query: searchQuery(presets[0], 'securable') };
  const found = await searchListings(request);
  assert.ok(found.total > 0 && found.listings.length > 0);
  console.log(`ok: ${found.total} Widowhails with a good quiver roll, ${found.listings.length} rows`);
  show(found);
  assert.equal(await searchListings(request), found);
  console.log('ok: the same search again uses the first answer');
  if (found.more) console.log(`ok: More found ${(await moreListings(found.id)).listings.length} more rows`);

  // A captured beast: its first name is random, and the kind of beast comes after it.
  const beast = build(['Item Class: Stackable Currency', 'Rarity: Rare', 'Assaultcrawl', 'Vivid Vulture', '--------',
    'Item Level: 83', '--------', 'Right-click to add this to your bestiary.'].join('\r\n'));
  const beasts = await searchListings({ kind: 'items', league, query: searchQuery(beast.presets[0], 'securable') });
  assert.ok(beasts.total > 0 && beasts.listings.length > 0);
  console.log(`ok: ${beasts.total} Vivid Vultures, ${beasts.listings.length} rows`);

  const { bulk } = build('Item Class: Stackable Currency\nRarity: Currency\nDivine Orb\n--------\nStack Size: 1/20');
  const offers = await searchListings({ kind: 'bulk', league, want: bulk, have: 'chaos', status: 'online' });
  console.log(`ok: ${offers.total} offers for Divine Orbs, ${offers.listings.length} rows`);
  show(offers);
}

setTimeout(() => {
  console.error('This took longer than 60 seconds');
  app.exit(1);
}, 60_000);

// Electron isn't ready until this file has finished loading, so don't await this.
app.whenReady().then(main).then(() => app.exit(0), (err) => {
  console.error(err.message);
  app.exit(1);
});
