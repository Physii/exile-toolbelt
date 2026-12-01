// Finds short pieces of text that are on the items you want and nothing else. Used when building the data
// (tools/update-regex-data.mjs) and again in the app, where several picks may be able to share one piece.

/** Text on an item, in lower case. Each line is wrapped in ^ and $, and # stands for any number. */
export const asLine = (text: string) => `^${text.toLowerCase()}$`;

export interface Rules {
  /** The fewest letters a piece can have. */
  shortest: number;
  /**
   * For items whose full text isn't known: a piece this short must start or end a line, where it's far less likely
   * to turn up by accident.
   */
  anchorBelow: number;
}

/** Only plain characters, so nothing needs escaping. ^ and $ mark the start and end of a line, as they do in PoE. */
const isPlain = (piece: string) => /^\^?[a-z0-9'%,. -]+\$?$/.test(piece) && !/^\^?[ .]|[ .]\$?$/.test(piece) && !piece.includes('.');

/** Every piece of a line that could be used, shortest first. */
export function pieces(line: string, rules: Rules, longest = 40): string[] {
  const found = new Set<string>();
  for (const part of line.split('#')) {
    for (let start = 0; start < part.length; start++) {
      for (let end = start + rules.shortest; end <= Math.min(part.length, start + longest); end++) {
        const piece = part.slice(start, end);
        const letters = piece.replace(/[\^$]/g, '').length;
        const anchored = letters !== piece.length;
        const isWhole = piece === line;
        if (!isWhole && (letters < rules.shortest || (!anchored && letters < rules.anchorBelow))) continue;
        if (!isPlain(piece)) continue;
        found.add(piece);
      }
    }
  }
  // When the full text is known, an anchor is only a last resort: PoE can add a note to the end of a line.
  const cost = (p: string) => p.length + (rules.anchorBelow ? 0 : (p[0] === '^' ? 6 : 0) + (p.endsWith('$') ? 20 : 0));
  return [...found].sort((a, b) => cost(a) - cost(b) || a.localeCompare(b));
}

/**
 * Patterns for a line whose own words are all inside longer lines, such as "#% increased Movement Speed" and "Minions
 * have #% increased Movement Speed". Any word with a number in it becomes \S+, which also fits "35(31-35)%". Shortest
 * first. These are regular expressions, so check them against whole lines.
 */
export function patterns(line: string): string[] {
  const words = line.split(' ');
  const found: string[] = [];
  for (let start = 0; start < words.length; start++) {
    for (let end = start + 1; end <= words.length; end++) {
      const part = words.slice(start, end);
      if (!part.some((w) => /[a-z]{2}/.test(w)) || /#/.test(part.at(-1)!) && !part.at(-1)!.endsWith('$')) continue;
      if (start > 0 && part[0].includes('#')) continue; // \S+ at the start adds nothing
      const text = part.map((w) => {
        if (w.includes('#')) return `${w[0] === '^' ? '^' : ''}\\S+${w.endsWith('$') ? '$' : ''}`;
        return w;
      }).join(' ');
      if (/^\^?[a-z0-9'%, \\S+-]+\$?$/.test(text)) found.push(text);
    }
  }
  return found.sort((a, b) => a.length + (a.endsWith('$') ? 20 : 0) - b.length - (b.endsWith('$') ? 20 : 0));
}

/**
 * The cheapest set of pieces that covers every wanted line without touching anything in `avoid` (joined by newlines).
 * `missed` has the lines that can't be told apart this way.
 */
export function cover(wanted: string[], avoid: string, rules: Rules): { pieces: string[]; missed: string[] } {
  const reach = new Map<string, Set<number>>();
  const rejected = new Set<string>();
  wanted.forEach((line) => {
    let unshared = 0;
    for (const piece of pieces(line, rules, 16)) {
      if (reach.has(piece) || rejected.has(piece)) continue;
      if (avoid.includes(piece)) {
        rejected.add(piece);
        continue;
      }
      const on = new Set(wanted.flatMap((other, j) => (other.includes(piece) ? [j] : [])));
      reach.set(piece, on);
      // Longer pieces reach fewer lines, so a few that only reach this one are enough.
      if (on.size === 1 && ++unshared > 3) break;
    }
  });
  const left = new Set(wanted.keys());
  const chosen: string[] = [];
  while (left.size) {
    let best = '';
    let bestCost = Infinity;
    for (const [piece, on] of reach) {
      let count = 0;
      for (const i of on) if (left.has(i)) count++;
      const cost = count ? (piece.length + 1) / count : Infinity;
      if (cost < bestCost) [best, bestCost] = [piece, cost];
    }
    if (!best) break;
    chosen.push(best);
    for (const i of reach.get(best)!) left.delete(i);
  }
  // Later choices can make earlier ones unnecessary.
  for (const piece of [...chosen]) {
    const others = chosen.filter((p) => p !== piece);
    const covered = new Set(others.flatMap((p) => [...reach.get(p)!]));
    if ([...reach.get(piece)!].every((i) => covered.has(i))) chosen.splice(chosen.indexOf(piece), 1);
  }
  return { pieces: chosen, missed: [...left].map((i) => wanted[i]) };
}
