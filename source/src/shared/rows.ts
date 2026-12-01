// Turns poe.ninja's two kinds of price list into rows.
import type { Row } from './types.ts';

const ICON_HOST = 'https://web.poecdn.com';

export function divinePrice(currency: any): number | undefined {
  return (currency.lines ?? []).find((l: any) => l.id === 'divine')?.primaryValue;
}

/** Items traded on the currency exchange. */
export function exchangeRows(data: any, divine?: number): Row[] {
  const items = new Map<string, any>([...(data.core?.items ?? []), ...(data.items ?? [])].map((i: any) => [i.id, i]));
  return (data.lines ?? []).map((l: any) => {
    const item = items.get(l.id) ?? {};
    return {
      name: item.name ?? l.id, icon: item.image ? ICON_HOST + item.image : undefined,
      chaos: l.primaryValue, divine: divine ? l.primaryValue / divine : undefined,
      change: l.sparkline?.totalChange, spark: l.sparkline?.data, volume: l.volumePrimaryValue,
      lowConfidence: (l.volumePrimaryValue ?? 0) < 5 * Math.max(1, l.primaryValue),
    };
  });
}

/** Items listed in players' stashes. */
export function stashRows(data: any, type: string): Row[] {
  return (data.lines ?? []).map((l: any) => {
    const gem = l.gemLevel && `lvl ${l.gemLevel}${l.gemQuality ? `/${l.gemQuality}q` : ''}${l.corrupted ? ' corrupted' : ''}`;
    const detail = [
      l.baseType !== l.name && l.baseType, l.links && `${l.links}L`, gem, l.mapTier && `T${l.mapTier}`,
      type === 'BaseType' && l.levelRequired && !l.gemLevel && `ilvl ${l.levelRequired}`, !l.gemLevel && l.variant,
    ].filter(Boolean).join(' · ');
    return {
      name: l.name, icon: l.icon, chaos: l.chaosValue, divine: l.divineValue,
      change: l.sparkLine?.totalChange, spark: l.sparkLine?.data, listings: l.listingCount,
      detail: detail || undefined, lowConfidence: (l.listingCount ?? 0) < 10 || (l.count ?? 0) < 5,
    };
  });
}
