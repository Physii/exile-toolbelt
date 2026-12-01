// Keeps requests within the limits GGG sends with each answer. A limit such as 5:10:60 allows 5 requests in
// 10 seconds, and going over it blocks this connection for 60 seconds. Awakened or a browser share the same limits, so
// this also counts requests that only GGG knows about.
interface Rule { name: string; max: number; seconds: number; hits: number[] }

export class RateLimit {
  private rules: Rule[] = [{ name: 'start', max: 1, seconds: 5, hits: [] }];
  private blockedUntil = 0;

  /** How long to wait before the next request, in milliseconds. */
  wait(now = Date.now()): number {
    let until = this.blockedUntil;
    for (const rule of this.rules) {
      const length = (rule.seconds + 1) * 1000; // a second longer, in case an answer is slow
      rule.hits = rule.hits.filter((t) => t + length > now);
      const allowed = rule.max > 2 ? rule.max - 1 : rule.max; // always leave one spare
      if (rule.hits.length >= allowed) until = Math.max(until, rule.hits[rule.hits.length - allowed] + length);
    }
    return Math.max(0, until - now);
  }

  sent(now = Date.now()) {
    for (const rule of this.rules) rule.hits.push(now);
  }

  pause(seconds: number, now = Date.now()) {
    this.blockedUntil = Math.max(this.blockedUntil, now + seconds * 1000);
  }

  /** Reads the limits from an answer. */
  update(status: number, headers: Headers, now = Date.now()) {
    const rules: Rule[] = [];
    for (const name of (headers.get('x-rate-limit-rules') ?? '').split(',').map((n) => n.trim().toLowerCase()).filter(Boolean)) {
      const used = (headers.get(`x-rate-limit-${name}-state`) ?? '').split(',').map((s) => s.split(':').map(Number));
      for (const [i, text] of (headers.get(`x-rate-limit-${name}`) ?? '').split(',').entries()) {
        const [max, seconds] = text.split(':').map(Number);
        if (!(max > 0 && seconds > 0)) continue;
        const hits = this.rules.find((r) => r.name === name && r.max === max && r.seconds === seconds)?.hits ?? [];
        const [count = 0, , blocked = 0] = used[i] ?? [];
        while (hits.length < count) hits.push(now);
        rules.push({ name, max, seconds, hits });
        if (blocked > 0) this.pause(blocked, now);
      }
    }
    if (rules.length) this.rules = rules;
    if (status === 429) this.pause(Number(headers.get('retry-after')) || 60, now);
  }
}
