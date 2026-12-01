// Turns answers from GGG's trade API into rows for the price panel, and picks the current league.
import type { Listing } from './types.ts';

const CURRENCY: Record<string, string> = { divine: 'div' };
const number = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: n >= 10 ? 1 : 3 });
const money = (amount: number, currency: string) => `${number(amount)} ${CURRENCY[currency] ?? currency}`;

const property = (item: any, type: number): string | undefined =>
  item.properties?.find((p: any) => p.type === type)?.values?.[0]?.[0];

function sellerOf(listing: any): Listing['seller'] {
  if (listing.fee != null) return 'Instant'; // sold through a merchant tab, so the seller needn't be online
  if (!listing.account?.online) return 'Offline';
  return listing.account.online.status === 'afk' ? 'AFK' : 'Online';
}

/** Joins one seller's identical listings. Seller names are only used for this, and never leave this file. */
function joinSame(rows: { row: Listing; account: string }[]): Listing[] {
  const seen = new Map<string, Listing>();
  for (const { row, account } of rows) {
    const key = JSON.stringify([account, row.price, row.detail, row.corrupted, row.seller]);
    const same = seen.get(key);
    if (same) same.count++;
    else seen.set(key, row);
  }
  return [...seen.values()];
}

export function itemListings(result: any[]): Listing[] {
  return joinSame(result.filter((r) => r?.listing && r.item).map(({ listing, item }) => {
    const level = property(item, 5);
    const quality = property(item, 6);
    return {
      account: listing.account?.name ?? '',
      row: {
        price: listing.price ? money(listing.price.amount, listing.price.currency) : 'No price',
        detail: level ? `${level.replace(/ \(Max\)$/, '')}${quality ? `, ${quality.replace('+', '')}` : ''}` : String(property(item, 78) ?? item.ilvl ?? ''),
        corrupted: !!item.corrupted, listed: listing.indexed, seller: sellerOf(listing), count: 1,
      },
    };
  }));
}

/** Offers for a bulk item, cheapest for each one first. */
export function bulkListings(result: Record<string, any>, have: string): Listing[] {
  const offers = Object.values(result).flatMap(({ listing }: any) => {
    const offer = listing?.offers?.length === 1 ? listing.offers[0] : undefined;
    const ok = offer && offer.exchange.currency === have && offer.item.amount > 0;
    return ok ? [{ listing, offer, each: offer.exchange.amount / offer.item.amount }] : [];
  }).sort((a, b) => a.each - b.each);
  return joinSame(offers.map(({ listing, offer, each }) => ({
    account: listing.account?.name ?? '',
    row: {
      price: `${money(each, have)} each`,
      note: offer.item.amount === 1 ? undefined : `${money(offer.exchange.amount, have)} for ${number(offer.item.amount)}`,
      detail: number(offer.item.stock), corrupted: false, listed: listing.indexed, seller: sellerOf(listing), count: 1,
    },
  })));
}

/** PC trade leagues with the current challenge league first. Solo leagues can't trade. */
export function tradeLeagues(leagues: { id: string; event?: boolean; rules?: { id: string }[] }[]): string[] {
  const has = (l: (typeof leagues)[number], rule: string) => !!l.rules?.some((r) => r.id === rule);
  const tradable = leagues.filter((l) => !has(l, 'NoParties'));
  const main = tradable.filter((l) => l.id !== 'Hardcore' && (!has(l, 'HardMode') || l.event));
  const current = main[1] ?? main[0]; // the first one is Standard
  return current ? [current.id, ...tradable.filter((l) => l !== current).map((l) => l.id)] : [];
}
