// The sites in the Tools tab. Each keeps its own page open until Toolbelt quits.
export const TOOLS = [
  { id: 'trade', name: 'Trade', url: 'https://www.pathofexile.com/trade' },
  { id: 'wiki', name: 'Wiki', url: 'https://www.poewiki.net/' },
  { id: 'craft', name: 'Craft of Exile', url: 'https://www.craftofexile.com/' },
  { id: 'poedb', name: 'PoEDB', url: 'https://poedb.tw/us/' },
  { id: 'regex', name: 'poe.re', url: 'https://poe.re/' },
  { id: 'builds', name: 'poe.ninja builds', url: 'https://poe.ninja/poe1/builds' },
  { id: 'economy', name: 'poe.ninja prices', url: 'https://poe.ninja/poe1/economy' },
  { id: 'poe', name: 'Path of Exile', url: 'https://www.pathofexile.com/' },
];

/** The id of a tool the user added. */
export const customId = (url: string) => `custom:${url}`;

export const isWebUrl = (url: string) => URL.canParse(url) && /^https?:$/.test(new URL(url).protocol);

/** GGG's own site. */
export const isPoe = (url: string) => URL.canParse(url) && /(^|\.)pathofexile\.com$/.test(new URL(url).hostname);

/** Whether two pages are on the same site. Close enough for links: example.co.uk counts as co.uk. */
export function isSameSite(a: string, b: string): boolean {
  const site = (url: string) => (URL.canParse(url) ? new URL(url).hostname.split('.').slice(-2).join('.') : url);
  return site(a) === site(b);
}
