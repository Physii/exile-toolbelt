// Live listings from the web API behind GGG's trade site, as Awakened PoE Trade does. GGG doesn't document this API for
// apps, so it can change or stop at any time, and GGG's rules don't officially allow it. To go easy on it:
// - Listings are only requested when the user presses Search or More. Nothing runs on a timer.
// - Requests stay within the limits GGG sends. If it or Cloudflare refuses one, this waits and never works around it.
// - The session is separate and signed out, so no Path of Exile login is ever sent. It keeps Toolbelt's real name.
import { session } from 'electron';
import { bulkListings, itemListings, tradeLeagues } from '../shared/listings.ts';
import { RateLimit } from '../shared/rate-limit.ts';
import type { Listing, ListingsPage, ListingsRequest } from '../shared/types.ts';

const SITE = 'https://www.pathofexile.com';
const PER_REQUEST = 10; // the most GGG sends at once
const PER_PAGE = 20;
const KEEP = 60 * 1000;
const MAX_WAIT = 5000;

type Kind = 'search' | 'fetch' | 'exchange' | 'leagues';
const limits: Record<Kind, RateLimit> = {
  search: new RateLimit(), fetch: new RateLimit(), exchange: new RateLimit(), leagues: new RateLimit(),
};
const queues: Partial<Record<Kind, Promise<unknown>>> = {};

async function send(kind: Kind, path: string, body?: unknown): Promise<any> {
  const limit = limits[kind];
  const wait = limit.wait();
  if (wait > MAX_WAIT) {
    const seconds = Math.ceil(wait / 1000);
    throw new Error(`Pausing to stay within GGG's limits. Try again in ${seconds > 90 ? `${Math.ceil(seconds / 60)} minutes` : `${seconds} seconds`}.`);
  }
  if (wait) await new Promise((done) => { setTimeout(done, wait); });
  limit.sent();

  let res: Response;
  try {
    res = await session.fromPartition('trade-api').fetch(SITE + path, {
      method: body ? 'POST' : 'GET',
      headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new Error('Can\'t reach the trade site. Check your internet connection, then try again.');
  }
  limit.update(res.status, res.headers);
  if (res.status === 429) throw new Error(`GGG asked Toolbelt to slow down. Try again in ${Math.ceil(limit.wait() / 1000)} seconds.`);
  const isJson = !!res.headers.get('content-type')?.includes('json');
  const data: any = isJson ? await res.json().catch(() => undefined) : undefined;
  if (res.headers.has('cf-mitigated')) {
    for (const other of Object.values(limits)) other.pause(60);
    throw new Error('Cloudflare wants to check your connection first. Use Open in Tools for this search, or try again later.');
  }
  if (!res.ok || !data || data.error) {
    if (!res.ok && res.status !== 400) limit.pause(60); // too many refused requests get a connection blocked
    throw new Error(data?.error?.message ? `GGG couldn't run this search: ${data.error.message}`
      : `The trade site answered with error ${res.status}. Use Open in Tools for this search, or try again in a minute.`);
  }
  return data;
}

/** One request of each kind at a time, so they can't slip past the limits together. */
function ask(kind: Kind, path: string, body?: unknown): Promise<any> {
  const job = (queues[kind] ?? Promise.resolve()).catch(() => undefined).then(() => send(kind, path, body));
  queues[kind] = job;
  return job;
}

/** The last search, so More can continue it. */
let last: { id: string; total: number; ids: string[]; next: number } | undefined;
const recent = new Map<string, { at: number; page: ListingsPage; last: typeof last }>();

async function nextPage(search: NonNullable<typeof last>): Promise<ListingsPage> {
  const found: any[] = [];
  const end = search.next + PER_PAGE;
  while (search.next < Math.min(end, search.ids.length)) {
    const ids = search.ids.slice(search.next, search.next + PER_REQUEST);
    try {
      found.push(...(await ask('fetch', `/api/trade/fetch/${ids.map(encodeURIComponent).join(',')}?query=${encodeURIComponent(search.id)}`)).result);
    } catch (err) {
      if (!found.length) throw err;
      break; // show what's here. More picks up from the same place.
    }
    search.next += ids.length;
  }
  return { id: search.id, total: search.total, listings: itemListings(found), more: search.next < search.ids.length };
}

export async function searchListings(request: ListingsRequest): Promise<ListingsPage> {
  const key = JSON.stringify(request);
  const old = recent.get(key);
  if (old && Date.now() - old.at < KEEP) {
    last = old.last && { ...old.last };
    return old.page;
  }
  const league = encodeURIComponent(request.league);
  let page: ListingsPage;
  if (request.kind === 'bulk') {
    const data = await ask('exchange', `/api/trade/exchange/${league}`, {
      engine: 'new',
      query: { status: { option: request.status }, have: [request.have], want: [request.want] },
      sort: { have: 'asc' },
    });
    const listings: Listing[] = bulkListings(data.result ?? {}, request.have).slice(0, PER_PAGE * 2);
    last = undefined;
    page = { id: data.id, total: data.total ?? listings.length, listings, more: false };
  } else {
    const data = await ask('search', `/api/trade/search/${league}`, { query: request.query, sort: { price: 'asc' } });
    const search = { id: data.id, total: data.total ?? 0, ids: data.result ?? [], next: 0 };
    page = await nextPage(search);
    last = search;
  }
  for (const [k, entry] of recent) if (Date.now() - entry.at >= KEEP) recent.delete(k);
  recent.set(key, { at: Date.now(), page, last: last && { ...last } });
  return page;
}

export async function moreListings(id: string): Promise<ListingsPage> {
  if (last?.id !== id) throw new Error('These listings are out of date. Press Search again.');
  return nextPage(last);
}

let leagues: { at: number; job: Promise<string[]> } | undefined;

/** GGG's own list, with the current challenge league first. Asked for at most once an hour, or once a minute if it fails. */
export function currentLeagues(): Promise<string[]> {
  if (!leagues || Date.now() - leagues.at > 60 * KEEP) {
    const entry = {
      at: Date.now(),
      job: ask('leagues', '/api/leagues?type=main&realm=pc').then((list) => {
        const names = tradeLeagues(list);
        if (!names.length) throw new Error('GGG\'s league list was empty.');
        return names;
      }),
    };
    entry.job.catch(() => { entry.at = Date.now() - 59 * KEEP; });
    leagues = entry;
  }
  return leagues.job;
}
