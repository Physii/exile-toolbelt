// Downloads poe.ninja's documented economy lists (https://poe.ninja/docs/api). poe.ninja says desktop apps should use
// their own backend, but this app goes direct. To keep requests low, this:
// - keeps each list until poe.ninja's own copy expires, then only downloads it again if it changed
// - downloads one list at a time
// - stops for at least 5 minutes if poe.ninja refuses a request
import { CONTACT } from './config.ts';

const API = 'https://poe.ninja/poe1/api/economy';
const MINUTE = 60 * 1000;

/** `time` is when poe.ninja made the data, and `until` is when to check it again. */
export interface Entry { data: any; time: number; until: number; retryAt: number; etag?: string }

const cache = new Map<string, Entry>();
const pending = new Map<string, Promise<Entry>>();
let queue: Promise<unknown> = Promise.resolve();
let pausedUntil = 0;

class NinjaError extends Error {}

async function download(path: string, old?: Entry): Promise<Entry> {
  if (Date.now() < pausedUntil) {
    throw new NinjaError(`poe.ninja refused a request, so prices are paused. Try again in ${Math.ceil((pausedUntil - Date.now()) / MINUTE)} minutes.`);
  }
  const res = await fetch(API + path, {
    headers: {
      'User-Agent': `ExileToolbelt/1.0${CONTACT && ` (contact: ${CONTACT})`}`, Accept: 'application/json',
      ...(old?.etag && { 'If-None-Match': old.etag }),
    },
    signal: AbortSignal.timeout(20_000),
  });
  const now = Date.now();
  if (res.status === 429 || res.status === 403) {
    pausedUntil = now + Math.max(5 * MINUTE, (Number(res.headers.get('Retry-After')) || 0) * 1000);
    throw new NinjaError('poe.ninja refused a request, so prices are paused for a few minutes.');
  }
  const unchanged = res.status === 304 && old;
  if (!res.ok && !unchanged) throw new NinjaError(`poe.ninja answered with error ${res.status}. Try again in a minute.`);

  const maxAge = Number(/max-age=(\d+)/.exec(res.headers.get('Cache-Control') ?? '')?.[1] ?? 15 * 60);
  const age = Number(res.headers.get('Age')) || 0;
  return {
    data: unchanged ? old.data : await res.json(),
    etag: res.headers.get('ETag') ?? (unchanged ? old.etag : undefined),
    time: now - age * 1000,
    until: now + Math.min(60 * MINUTE, Math.max(5 * MINUTE, (maxAge - age) * 1000)),
    retryAt: 0,
  };
}

/** A list, from memory when it's still current. If poe.ninja can't be reached, this returns the last copy. */
export function loadList(path: string): Promise<Entry> {
  const old = cache.get(path);
  if (old && Date.now() < Math.max(old.until, old.retryAt)) return Promise.resolve(old);
  const running = pending.get(path);
  if (running) return running;
  const job = queue.then(() => download(path, old)).then((entry) => {
    cache.set(path, entry);
    return entry;
  }, (err) => {
    if (old) {
      old.retryAt = Math.max(Date.now() + MINUTE, pausedUntil);
      return old;
    }
    throw err instanceof NinjaError ? err : new Error('Can\'t reach poe.ninja. Check your internet connection, then try again.');
  }).finally(() => pending.delete(path));
  pending.set(path, job);
  queue = job.catch(() => undefined);
  return job;
}

/** Forgets everything. Only for tests. */
export function resetLists() {
  cache.clear();
  pausedUntil = 0;
}
