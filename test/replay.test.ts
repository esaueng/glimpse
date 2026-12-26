// Plays two made-up days through the code that counts, message by message as the tracker sends
// them, and compares every number with what the former code read from its visit records.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { track } from "../src/analytics/collect";
import { accept, presetPolicy, sourceFor, type Message, type Policy } from "../src/analytics/policy";
import { applyMigrations } from "./d1-migrations";
import before from "./fixtures/replay-with-visit-records.json";
import { REPLAY_EVENTS, REPLAY_FROM, REPLAY_HOST, REPLAY_TO, replayLog, type Step } from "./replay";

const KEY = "gl_00112233445566aa",
  SECRET = "a-made-up-secret-of-enough-characters",
  SECONDS = 20,
  policy: Policy = {
    ...presetPolicy("visits"),
    events: Object.fromEntries(REPLAY_EVENTS.map((name) => [name, { who: "all" as const, says: `Uses ${name}` }])),
  };
let mf: Miniflare, db: D1Database;
/** Rows written by each batch, as D1 bills them. */
let written: number[] = [];

/** What the tracker does with a page: no full address, the main domain alone, and the site's own filter. */
function messageOf(step: Step): Message {
  const envelope = { v: 2 as const, site: KEY },
    source = step.referrer && sourceFor(step.referrer, REPLAY_HOST),
    message: Message =
      step.kind === "view"
        ? { ...envelope, kind: "view", page: step.path, ...(source && { source }), ...(step.campaign && { campaign: step.campaign }) }
        : step.kind === "event"
          ? { ...envelope, kind: "event", event: step.event! }
          : { ...envelope, kind: "time", seconds: SECONDS },
    sent = accept(policy, message);
  if (!sent.ok) throw new Error("The tracker would send nothing");
  return sent.message;
}
async function send(step: Step) {
  const request = new Request("https://glimpse.test/t/event", {
    method: "POST",
    headers: { Origin: `https://${REPLAY_HOST}`, "User-Agent": step.ua, "CF-Connecting-IP": step.ip },
    body: JSON.stringify(messageOf(step)),
  });
  Object.defineProperty(request, "cf", { value: { country: step.country } });
  const response = await track(request, { DB: db, VISITOR_SECRET: SECRET } as never, new Date(step.at * 1000));
  expect(response.status).toBe(202);
}
const rows = async <T>(sql: string, ...values: unknown[]) => (await db.prepare(sql).bind(...values).all<T>()).results;

beforeAll(async () => {
  mf = new Miniflare(convertV4MiniflareOptions({ modules: true, script: "export default {}", compatibilityDate: "2026-10-15", d1Databases: ["DB"] }));
  const real = (await mf.getD1Database("DB")) as unknown as D1Database;
  await applyMigrations(real);
  db = {
    prepare: (sql: string) => real.prepare(sql),
    batch: async (statements: D1PreparedStatement[]) => {
      const results = await real.batch(statements);
      written.push(results.reduce((sum, r) => sum + r.meta.rows_written, 0));
      return results;
    },
  } as unknown as D1Database;
  await db.prepare("INSERT INTO apps(id,name,site_key,hosts,color,created_at) VALUES('site','Site',?,?,'blue','2026-12-01T00:00:00Z')").bind(KEY, JSON.stringify([REPLAY_HOST])).run();
  await db.prepare("INSERT INTO policies(app,version,starts,notice,body,created_at) VALUES('site',1,0,0,?,'2026-12-01T00:00:00Z')").bind(JSON.stringify(policy)).run();
}, 30000);
afterAll(() => mf?.dispose());

describe("two days of visits", () => {
  const log = replayLog(),
    days = [REPLAY_FROM, REPLAY_TO] as const;
  type Count = { value: string; count: number; visitors: number; visits: number };
  const counts = (day: string, kind: string) => rows<Count>("SELECT value, count, visitors, visits FROM counts WHERE app='site' AND day=? AND kind=? ORDER BY value", day, kind);
  /** Sums by the part of the value that `name` picks. */
  const by = (list: Count[], name: (value: string) => string, number: (row: Count) => number) => {
    const sums: Record<string, number> = {};
    for (const row of list) sums[name(row.value)] = (sums[name(row.value)] ?? 0) + number(row);
    return Object.fromEntries(Object.entries(sums).filter(([, sum]) => sum));
  };
  const visits = (row: Count) => row.visits,
    visitors = (row: Count) => row.visitors,
    sum = (record: Record<string, number>) => Object.values(record).reduce((a, b) => a + b, 0);
  /** The first or second number of the former [visits, visitors] pairs. */
  const pick = (pairs: Record<string, number[]>, i: 0 | 1) => Object.fromEntries(Object.entries(pairs).map(([value, pair]) => [value, pair[i]!]));

  beforeAll(async () => {
    for (const step of log) await send(step);
  }, 120000);

  it.each(days)("counts the same as the visit records did on %s", async (day) => {
    const old = before[day],
      hours = await counts(day, "hour");
    const [total] = await rows<Record<string, number>>(
      "SELECT SUM(visitors) AS visitors, SUM(visits) AS visits, SUM(count) AS pageviews, SUM(visits)-SUM(engaged) AS bounced, SUM(seconds) AS seconds FROM counts WHERE day=? AND kind='hour'",
      day,
    );
    const events = await counts(day, "event");
    expect({ ...total, events: sum(by(events, String, (r) => r.count)) }).toEqual({
      ...old.totals,
      // New: time in view. Every report falls into a visit.
      seconds: SECONDS * log.filter((s) => s.kind === "time" && new Date(s.at * 1000).toISOString().startsWith(day)).length,
    });
    const perHour = (number: (row: Count) => number) =>
      Array.from({ length: 24 }, (_, h) => {
        const row = hours.find((r) => r.value === String(h).padStart(2, "0"));
        return row ? number(row) : 0;
      });
    expect(perHour((r) => r.count)).toEqual(old.views);
    expect(perHour(visits)).toEqual(old.started);

    const pages = await counts(day, "page");
    expect(by(pages, String, (r) => r.count)).toEqual(old.breakdowns.page);
    expect(by(pages, String, visits)).toEqual(old.breakdowns.entry);
    expect(by(events, String, (r) => r.count)).toEqual(old.breakdowns.event);
    const country = await counts(day, "country"),
      client = await counts(day, "client"),
      campaign = await counts(day, "campaign"),
      source = await counts(day, "source"),
      part = (i: number) => (value: string) => value.split("/")[i]!;
    for (const i of [0, 1] as const) {
      const number = i ? visitors : visits;
      // A visitor has one country and one browser, so these are equal for visitors too.
      expect(by(country, String, number)).toEqual(pick(old.breakdowns.country, i));
      expect(by(client, part(0), number)).toEqual(pick(old.breakdowns.browser, i));
      expect(by(client, part(1), number)).toEqual(pick(old.breakdowns.os, i));
      expect(by(client, part(2), number)).toEqual(pick(old.breakdowns.device, i));
    }
    expect(by(campaign, String, visits)).toEqual(pick(old.breakdowns.campaign, 0));
    expect(by(source, part(0), visits)).toEqual(pick(old.breakdowns.channel, 0));
    // The browser sends the main domain alone, so a subdomain is no longer named.
    const { "forum.example.org": forum, ...others } = pick(old.breakdowns.source, 0);
    expect(by(source, part(1), visits)).toEqual({ ...others, "example.org": forum });
  });

  it.each(days)("counts a visitor once on %s, in the source of the first visit", async (day) => {
    // The records counted a visitor for every source they came from, so the sum was higher than the
    // number of visitors. Now nothing says that two visits belong to one visitor, except on the
    // first page of the first visit. The numbers below are worked out from the log alone.
    const seen = new Set<string>(),
      last = new Map<string, number>(),
      expected: Record<string, number> = {},
      campaigns: Record<string, number> = {};
    for (const step of log.filter((s) => new Date(s.at * 1000).toISOString().startsWith(day))) {
      const who = `${step.ip} ${step.ua}`;
      if (step.kind === "view" && !seen.has(who)) {
        seen.add(who);
        const name = step.campaign ? "newsletter" : step.referrer && { "https://www.google.com/": "Google", "https://news.ycombinator.com/": "Hacker News", "https://github.com/": "GitHub", "https://forum.example.org/": "example.org" }[step.referrer];
        expected[name || "Direct"] = (expected[name || "Direct"] ?? 0) + 1;
        if (step.campaign) campaigns[step.campaign.name] = (campaigns[step.campaign.name] ?? 0) + 1;
      }
      last.set(who, step.at);
    }
    const old = before[day],
      source = by(await counts(day, "source"), (value) => value.slice(value.indexOf("/") + 1), visitors);
    expect(source).toEqual(expected);
    expect(sum(source)).toBe(old.totals.visitors);
    expect(sum(pick(old.breakdowns.source, 1))).toBeGreaterThanOrEqual(sum(source));
    expect(by(await counts(day, "campaign"), String, visitors)).toEqual(campaigns);
  });

  it("keeps nothing but totals: one marker per visitor of the last day, and no record per visit", async () => {
    expect(await rows("SELECT day, COUNT(*) AS n FROM seen GROUP BY day")).toEqual([{ day: REPLAY_TO, n: before[REPLAY_TO].totals.visitors }]);
    expect(await rows("SELECT day FROM visitor_salts")).toEqual([{ day: REPLAY_TO }]);
    expect(await rows("SELECT (SELECT COUNT(*) FROM visits)+(SELECT COUNT(*) FROM events) AS n")).toEqual([{ n: 0 }]);
    expect(await rows("SELECT first_day FROM apps WHERE id='site'")).toEqual([{ first_day: REPLAY_FROM }]);
  });
});

describe("one visitor", () => {
  const at = (time: string) => Date.parse(time) / 1000,
    base = { ip: "203.0.113.7", ua: "Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0", country: "CH", path: "/" },
    view = (time: string, more: Partial<Step> = {}) => send({ ...base, kind: "view", at: at(time), ...more }),
    act = (kind: "event" | "time", time: string) => send({ ...base, kind, at: at(time), event: "signup" }),
    total = async () =>
      (await rows<Record<string, number>>("SELECT day, SUM(visitors) AS visitors, SUM(visits) AS visits, SUM(count) AS views, SUM(engaged) AS engaged FROM counts WHERE kind='hour' GROUP BY day ORDER BY day")).map((r) => Object.values(r));
  beforeEach(async () => {
    for (const table of ["counts", "seen"]) await db.prepare(`DELETE FROM ${table}`).run();
  });

  it("is one visitor with one visit when three first pages arrive at once", async () => {
    await Promise.all(["/", "/pricing", "/about"].map((path) => view("2026-12-22T10:00:00Z", { path })));
    expect(await total()).toEqual([["2026-12-22", 1, 1, 3, 1]]);
    expect(await rows("SELECT SUM(visits) AS entries FROM counts WHERE kind='page'")).toEqual([{ entries: 1 }]);
    for (const kind of ["source", "country", "client"]) expect(await rows("SELECT SUM(visits) AS n, SUM(visitors) AS who FROM counts WHERE kind=?", kind)).toEqual([{ n: 1, who: 1 }]);
  });

  // Five-minute slots make the end of a visit fall between 30 and 35 minutes.
  it.each(["2026-12-22T10:00:00Z", "2026-12-22T10:02:30Z", "2026-12-22T10:04:59Z"])("pauses for 29 minutes and begins again after 36, from %s", async (start) => {
    const later = (minutes: number) => new Date(Date.parse(start) + minutes * 60000).toISOString();
    await view(start);
    await view(later(29));
    expect(await total()).toEqual([["2026-12-22", 1, 1, 2, 1]]);
    await view(later(29 + 36));
    expect(await total()).toEqual([["2026-12-22", 1, 2, 3, 1]]);
  });

  it("goes on with a visit through time in view and events, but only a page begins one", async () => {
    await act("time", "2026-12-22T09:00:00Z");
    await act("event", "2026-12-22T09:01:00Z");
    expect(await rows("SELECT kind, value, count FROM counts")).toEqual([{ kind: "event", value: "signup", count: 1 }]);
    await view("2026-12-22T10:00:00Z");
    for (const minute of ["20", "40"]) await act("time", `2026-12-22T10:${minute}:00Z`);
    await act("event", "2026-12-22T11:00:00Z");
    await act("event", "2026-12-22T11:01:00Z");
    // Read for an hour, then one event: engaged, once, in the hour of the event.
    expect(await rows("SELECT value, count, visits, engaged, seconds FROM counts WHERE kind='hour' ORDER BY value")).toEqual([
      { value: "10", count: 1, visits: 1, engaged: 0, seconds: 2 * SECONDS },
      { value: "11", count: 0, visits: 0, engaged: 1, seconds: 0 },
    ]);
    await view("2026-12-22T11:20:00Z");
    expect(await total()).toEqual([["2026-12-22", 1, 1, 2, 1]]);
  });

  it("does not take an event long after a visit for a part of it", async () => {
    await view("2026-12-22T10:00:00Z");
    await view("2026-12-22T10:01:00Z");
    // The marker still says "went further". It must not count again.
    await act("event", "2026-12-22T12:00:00Z");
    await act("time", "2026-12-22T12:01:00Z");
    expect(await total()).toEqual([["2026-12-22", 1, 1, 2, 1]]);
    expect(await rows("SELECT SUM(seconds) AS n FROM counts")).toEqual([{ n: 0 }]);
  });

  it("begins again at midnight UTC", async () => {
    await view("2026-12-22T23:58:00Z");
    await view("2026-12-22T23:59:59Z");
    await act("time", "2026-12-23T00:00:10Z");
    await view("2026-12-23T00:01:00Z");
    expect(await total()).toEqual([["2026-12-22", 1, 1, 2, 1], ["2026-12-23", 1, 1, 1, 0]]);
    expect(await rows("SELECT day FROM seen")).toEqual([{ day: "2026-12-23" }]);
  });

  it("writes few rows", async () => {
    const cost = async (run: () => Promise<void>) => {
      written = [];
      await run();
      return written.reduce((a, b) => a + b, 0);
    };
    // The day's salt.
    await view("2026-12-24T09:00:00Z", { ip: "203.0.113.8" });
    const costs = {
      first: await cost(() => view("2026-12-24T10:00:00Z", { campaign: { source: "newsletter", medium: "email", name: "winter-launch" } })),
      second: await cost(() => view("2026-12-24T10:06:00Z")),
      later: await cost(() => view("2026-12-24T10:12:00Z")),
      sameSlot: await cost(() => view("2026-12-24T10:13:00Z")),
      event: await cost(() => act("event", "2026-12-24T10:14:00Z")),
      time: await cost(() => act("time", "2026-12-24T10:16:00Z")),
    };
    // Marker, hour, page, source, campaign, country and client; later the marker, the hour and the page.
    expect(costs).toEqual({ first: 7, second: 3, later: 3, sameSlot: 2, event: 1, time: 2 });
  });
});
