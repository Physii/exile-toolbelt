// Average prices from poe.ninja.
import { CATEGORIES } from '../shared/categories.ts';
import { categoriesFor, matchRows, parseItem, tradeUrl, wikiUrl } from '../shared/item.ts';
import { loadList } from '../shared/ninja.ts';
import { divinePrice, exchangeRows, stashRows } from '../shared/rows.ts';
import type { Catalog, Category, CheckResult, Prices } from '../shared/types.ts';
import { currentLeagues } from './trade-api.ts';

export async function catalog(): Promise<Catalog> {
  // GGG's list is a backup, so live listings work even when poe.ninja doesn't.
  const leagues = await loadList('/leagues')
    .then(({ data }) => data.map((l: { id: string }) => l.id) as string[], () => currentLeagues());
  return { leagues, categories: CATEGORIES };
}

export async function resolveLeague(chosen: string): Promise<string> {
  return chosen || (await catalog()).leagues[0] || 'Standard';
}

export async function prices(league: string, type: string): Promise<Prices> {
  const category = CATEGORIES.find((c) => c.type === type);
  if (!category) throw new Error('There is no such price list.');
  const list = (name: string, source: Category['source']) => loadList(
    `/${source === 'exchange' ? 'exchange/current/overview' : 'stash/current/item/overview'}?${new URLSearchParams({ league, type: name })}`);
  const [currency, entry] = await Promise.all([list('Currency', 'exchange'), list(type, category.source)]);
  const divineInChaos = divinePrice(currency.data);
  return {
    rows: category.source === 'exchange' ? exchangeRows(entry.data, divineInChaos) : stashRows(entry.data, type),
    divineInChaos, fetchedAt: entry.time, stale: entry.retryAt > Date.now(),
  };
}

export async function checkItem(text: string, chosenLeague: string): Promise<CheckResult> {
  const item = parseItem(text);
  if (!item) {
    return { exact: [], other: [], message: 'This isn\'t an item.' };
  }
  const result: CheckResult = {
    item, exact: [], other: [], wikiUrl: wikiUrl(item), league: chosenLeague || undefined,
    tradeUrl: tradeUrl(item, chosenLeague || 'Standard'),
  };
  try {
    const league = await resolveLeague(chosenLeague);
    result.league = league;
    result.tradeUrl = tradeUrl(item, league);
    const types = categoriesFor(item, CATEGORIES);
    if (!types.length) {
      result.message = item.identified
        ? 'This item\'s price depends on its mods. Search for it on the trade site.'
        : 'Identify this item to price it, or look up its base on the trade site.';
      return result;
    }
    let failed = 0;
    for (const type of types) {
      try {
        const p = await prices(league, type);
        result.divineInChaos ??= p.divineInChaos;
        const match = matchRows(item, p.rows);
        if (item.viscera && match.other.length) {
          result.message = 'A part with several stats can be worth more or less than these, so search live listings too.';
        }
        if (!item.identified && match.other.length) {
          result.message = `It's unidentified, so it could be any of these ${match.other.length}. Identify it with a Scroll of Wisdom, then press the price check hotkey again. Unidentified ones for sale are a mix of them all.`;
        }
        if (match.exact.length || match.other.length) return Object.assign(result, match);
      } catch {
        failed++;
      }
    }
    result.message = failed
      ? `No price found, but ${failed} of ${types.length} price lists didn't load. Try again in a moment.`
      : !item.identified ? 'Identify this item to price it, or look up its base on the trade site.'
        : `No price listed for this item in ${league}.`;
  } catch (err) {
    result.message = (err as Error).message;
    // If the current league is unknown, so don't link to the wrong one.
    if (!result.league) result.tradeUrl = 'https://www.pathofexile.com/trade';
  }
  return result;
}
