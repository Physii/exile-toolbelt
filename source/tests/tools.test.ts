import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isPoe, isSameSite, isWebUrl, TOOLS } from '../src/shared/tools.ts';

test('only GGG\'s own site uses GGG\'s session', () => {
  for (const url of ['https://www.pathofexile.com/trade', 'https://pathofexile.com/', 'https://br.pathofexile.com/x']) assert.ok(isPoe(url), url);
  for (const url of ['https://notpathofexile.com/', 'https://pathofexile.com.example.net/', 'https://x.test/?pathofexile.com', 'nope']) {
    assert.ok(!isPoe(url), url);
  }
  assert.deepEqual(TOOLS.filter((t) => isPoe(t.url)).map((t) => t.id), ['trade', 'poe']);
});

test('links stay in a tool only on the same site', () => {
  assert.ok(isSameSite('https://www.craftofexile.com/', 'https://craftofexile.com/en'));
  assert.ok(!isSameSite('https://www.poewiki.net/wiki/Chaos_Orb', 'https://poedb.tw/us/Chaos_Orb'));
});

test('tools are unique web addresses', () => {
  assert.equal(new Set(TOOLS.map((t) => t.id)).size, TOOLS.length);
  assert.ok(TOOLS.every((t) => isWebUrl(t.url)));
  assert.ok(!isWebUrl('file:///C:/secrets.txt'));
});
