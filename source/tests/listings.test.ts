import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bulkListings, itemListings, tradeLeagues } from '../src/shared/listings.ts';
import { RateLimit } from '../src/shared/rate-limit.ts';

const headers = (limit: string, state: string, more = {}) => new Headers({
  'x-rate-limit-rules': 'Ip', 'x-rate-limit-ip': limit, 'x-rate-limit-ip-state': state, ...more,
});

test('requests stay one below GGG\'s limit', () => {
  const limit = new RateLimit();
  let now = 1_000_000;
  limit.sent(now);
  assert.ok(limit.wait(now) > 5000); // until GGG has sent its limits
  limit.update(200, headers('5:10:60,15:60:300', '1:10:0,1:60:0'), now);
  for (let i = 0; i < 3; i++) {
    assert.equal(limit.wait(now), 0);
    limit.sent(now);
    limit.update(200, headers('5:10:60,15:60:300', `${i + 2}:10:0,${i + 2}:60:0`), now);
  }
  assert.equal(limit.wait(now), 11_000);
  now += 11_000;
  assert.equal(limit.wait(now), 0);
});

test('requests made by other apps count too', () => {
  const limit = new RateLimit();
  limit.sent(0);
  limit.update(200, headers('5:10:60,30:300:1800', '2:10:0,29:300:0'), 0);
  assert.equal(limit.wait(0), 301_000);
});

test('waits as long as GGG says', () => {
  const limit = new RateLimit();
  limit.update(429, headers('5:10:60', '6:10:60', { 'retry-after': '90' }), 0);
  assert.equal(limit.wait(0), 90_000);
  const active = new RateLimit();
  active.update(200, headers('5:10:60', '1:10:45'), 0);
  assert.equal(active.wait(0), 45_000);
  const unclear = new RateLimit();
  unclear.update(429, new Headers(), 0);
  assert.equal(unclear.wait(0), 60_000);
});

const listed = '2026-12-01T20:25:46Z';
const bow = (name: string, amount: number, more = {}) => ({
  listing: { indexed: listed, price: { type: '~b/o', amount, currency: 'chaos' }, account: { name }, ...more },
  item: { ilvl: 83, properties: [{ name: 'Bow', values: [] }] },
});

test('item answers become rows, without seller names', () => {
  const rows = itemListings([bow('a', 2, { fee: 2740 }), bow('a', 2, { fee: 2740 }), bow('b', 2, { fee: 10 }), null,
    bow('c', 3, { account: { name: 'c', online: { status: 'afk' } } }), bow('d', 4, { price: null })]);
  assert.deepEqual(rows.map((r) => [r.price, r.count, r.seller, r.detail]), [
    ['2 chaos', 2, 'Instant', '83'], ['2 chaos', 1, 'Instant', '83'], ['3 chaos', 1, 'AFK', '83'], ['No price', 1, 'Offline', '83']]);
  assert.ok(!JSON.stringify(rows).includes('account'));
});

test('gems show their level and quality', () => {
  const [gem] = itemListings([{
    listing: { indexed: listed, price: { amount: 1.5, currency: 'divine' }, account: { name: 'a', online: {} } },
    item: { ilvl: 0, corrupted: true, properties: [{ type: 5, values: [['21 (Max)', 0]] }, { type: 6, values: [['+20%', 1]] }] },
  }]);
  assert.deepEqual(gem, { price: '1.5 div', detail: '21, 20%', corrupted: true, listed, seller: 'Online', count: 1 });
});

test('bulk offers are sorted by the price of each one', () => {
  const offer = (pay: number, get: number, currency = 'chaos') => ({
    listing: {
      indexed: listed, account: { name: `${pay}/${get}`, online: {} },
      offers: [{ exchange: { currency, amount: pay }, item: { amount: get, stock: 1200 } }],
    },
  });
  const rows = bulkListings({ a: offer(1, 4), b: offer(1, 5), c: offer(1, 100, 'divine'), d: offer(1, 1), e: { listing: { offers: [] } } }, 'chaos');
  assert.deepEqual(rows.map((r) => [r.price, r.note, r.detail]), [
    ['0.2 chaos each', '1 chaos for 5', '1,200'], ['0.25 chaos each', '1 chaos for 4', '1,200'], ['1 chaos each', undefined, '1,200']]);
});

test('the current challenge league comes first, without solo leagues', () => {
  const league = (id: string, ...rules: string[]) => ({ id, rules: rules.map((r) => ({ id: r })) });
  assert.deepEqual(tradeLeagues([
    league('Standard'), league('Hardcore', 'Hardcore'), league('SSF Standard', 'NoParties'), league('Ruthless', 'HardMode'),
    league('Covens'), league('Hardcore Covens', 'Hardcore'), league('SSF Covens', 'NoParties'),
  ]), ['Covens', 'Standard', 'Hardcore', 'Ruthless', 'Hardcore Covens']);
  assert.deepEqual(tradeLeagues([league('Standard'), league('Hardcore', 'Hardcore')]), ['Standard', 'Hardcore']);
  assert.deepEqual(tradeLeagues([]), []);
});
