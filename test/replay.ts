// Two made-up days of visits for test/replay.test.ts. The same numbers come out on every run.
export type Step = {
  /** Unix seconds. */
  at: number;
  kind: "view" | "event" | "time";
  ip: string;
  ua: string;
  country: string;
  path: string;
  /** Only on the first view of a visit, as browsers send it. */
  referrer?: string;
  campaign?: { source: string; medium: string; name: string };
  event?: string;
};
export const REPLAY_FROM = "2026-12-20",
  REPLAY_TO = "2026-12-21",
  REPLAY_HOST = "example.com",
  REPLAY_EVENTS = ["signup", "download"];

const AGENTS = [
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Safari/605.1.15",
  "Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0",
  "Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1",
];
const PAGES = ["/", "/pricing", "/docs/start", "/docs/api", "/blog/launch", "/about", "/orders/123456", "/changelog", "/caf%C3%A9", "/download"],
  COUNTRIES = ["CH", "DE", "US", "FR", "GB", "IN", "JP"],
  REFERRERS = [undefined, "https://www.google.com/", "https://news.ycombinator.com/", "https://github.com/", "https://forum.example.org/", undefined, "https://example.com/"];

export function replayLog(visitors = 150): Step[] {
  let seed = 7;
  const random = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff,
    pick = <T>(list: readonly T[]) => list[Math.floor(random() ** 2 * list.length)]!,
    from = Date.parse(`${REPLAY_FROM}T00:00:00Z`) / 1000,
    end = from + 2 * 86400,
    steps: Step[] = [];
  for (let i = 0; i < visitors; i++) {
    // Pairs share an address, as in an office, and sometimes the browser too: those are one visitor.
    const who = { ip: `10.0.${i >> 6}.${(i & 63) >> 1}`, ua: pick(AGENTS), country: COUNTRIES[(i >> 1) % COUNTRIES.length]! },
      start = from + Math.floor(random() * 86000);
    // Every tenth comes back three hours later and every seventh on the next day.
    for (const later of [0, ...(i % 10 ? [] : [10800]), ...(i % 7 ? [] : [86400])]) {
      const referrer = pick(REFERRERS),
        campaign = random() < 0.15 ? { source: "newsletter", medium: "email", name: "winter-launch" } : undefined,
        pages = 1 + Math.floor(random() * 5);
      let at = start + later;
      for (let n = 0; n < pages; n++) {
        const path = pick(PAGES);
        steps.push({ at, kind: "view", path, ...(n ? {} : { referrer, campaign }), ...who });
        at += 20 + Math.floor(random() * 100);
        if (random() < 0.12) steps.push({ at, kind: "event", path, event: pick(REPLAY_EVENTS), ...who });
        at += 1;
        steps.push({ at, kind: "time", path, ...who });
        at += 1;
      }
    }
  }
  return steps.filter((s) => s.at < end).sort((a, b) => a.at - b.at);
}
