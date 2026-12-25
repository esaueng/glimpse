import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { analyticsApi } from "../src/analytics/api";
import {
  comparisonOf,
  DETAILED_DIMENSIONS,
  MAX_FILTER_VALUE,
  MAX_FILTER_VALUES,
  MAX_FILTERS,
  parseQuery,
  previousPeriod,
  queryParams,
  type Audience,
  type Breakdown,
  type Dimension,
  type Filter,
  type Live,
  type Overview,
  type Report,
} from "../src/analytics/contract";
import { applyMigrations } from "./d1-migrations";

const NOW = new Date("2026-12-22T15:30:00Z"),
  P1 = "11111111-1111-4111-8111-111111111111",
  P2 = "22222222-2222-4222-8222-222222222222",
  P3 = "33333333-3333-4333-8333-333333333333";
let mf: Miniflare, db: D1Database;

type Step = [offset: number, name: string, path?: string, props?: Record<string, string | number | boolean>];
type Visit = {
  app?: string;
  at: string;
  visitor: string;
  seconds?: number;
  steps: Step[];
  source?: string;
  channel?: string;
  referrer?: string;
  campaign?: string;
  country?: string | null;
  browser?: string;
  device?: string;
  person?: string;
  language?: string;
  version?: string;
};
let made = 0;
function rows(v: Visit): D1PreparedStatement[] {
  const id = `visit-${++made}`,
    app = v.app ?? "shop",
    started = Date.parse(`${v.at}Z`) / 1000,
    day = v.at.slice(0, 10),
    pages = v.steps.filter((s) => s[1] === "pageview"),
    detailed = v.person ? 1 : 0;
  return [
    db
      .prepare(
        `INSERT INTO visits(id,app,day,started,last,visitor,pageviews,events,entry,exit,channel,source,referrer,campaign,country,browser,os,device,
          detailed,person,language,version) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'macOS',?,?,?,?,?)`,
      )
      .bind(
        id, app, day, started, started + (v.seconds ?? 0), v.visitor, pages.length, v.steps.length - pages.length,
        pages[0]?.[2] ?? null, pages.at(-1)?.[2] ?? null, v.channel ?? "Direct", v.source ?? "Direct", v.referrer ?? null, v.campaign ?? null,
        v.country === undefined ? "DE" : v.country, v.browser ?? "Chrome", v.device ?? "desktop",
        detailed, v.person ?? null, v.language ?? null, v.version ?? null,
      ),
    ...v.steps.map(([offset, name, path, props]) =>
      db
        .prepare("INSERT INTO events(app,day,hour,visit,visitor,name,path,detailed,at,props,person) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
        .bind(
          app, day, new Date((started + offset) * 1000).getUTCHours(), id, v.visitor, name, path ?? null,
          detailed, detailed ? started + offset : null, props ? JSON.stringify(props) : null, v.person ?? null,
        ),
    ),
  ];
}
// Like the tracker, a visit sets the first day of an app that has none.
const seed = (...visits: Visit[]) =>
  db.batch([...visits.flatMap(rows), db.prepare("UPDATE apps SET first_day=(SELECT MIN(day) FROM visits WHERE app=apps.id) WHERE first_day IS NULL")]);
const register = (id: string) =>
  db
    .prepare("INSERT INTO apps(id,name,site_key,hosts,color,created_at) VALUES(?1,?1,'gl_'||lower(hex(randomblob(8))),'[]','teal','2026-01-01T00:00:00Z')")
    .bind(id)
    .run();

async function get(path: string, init?: RequestInit) {
  const response = await analyticsApi(new Request(`https://glimpse.test/api/analytics/${path}`, init), db, NOW),
    text = await response.text();
  // No response may ever carry an opted-in ID.
  expect(text).not.toMatch(/[1-3]{8}-[1-3]{4}-4[1-3]{3}-8[1-3]{3}-[1-3]{12}/);
  return { status: response.status, body: JSON.parse(text) };
}
async function ok<T>(path: string): Promise<T> {
  const { status, body } = await get(path);
  expect(status, JSON.stringify(body)).toBe(200);
  return body as T;
}
const f = (...filters: string[]) => filters.map((x) => `&f=${encodeURIComponent(x)}`).join("");
const report = (query: string) => ok<Report>(`report?${query}`);
const TODAY = "from=2026-12-22&to=2026-12-22",
  THREE = "from=2026-12-20&to=2026-12-22";

beforeAll(async () => {
  mf = new Miniflare(
    convertV4MiniflareOptions({ modules: true, script: "export default {}", compatibilityDate: "2026-10-15", d1Databases: ["DB"] }),
  );
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  await applyMigrations(db);
  for (const app of ["shop", "mixed", "basic", "people", "odd"]) await register(app);
  await seed(
    { at: "2026-12-22T09:05:00", visitor: "a", seconds: 300, source: "Google", channel: "Search", referrer: "google.com", campaign: "winter",
      steps: [[0, "pageview", "/"], [200, "pageview", "/pricing"], [300, "Signup", "/pricing"]] },
    { at: "2026-12-22T09:50:00", visitor: "b", country: "US", browser: "Safari", device: "mobile", steps: [[0, "pageview", "/"]] },
    // The same visitor again; this visit runs on into the next hour.
    { at: "2026-12-22T14:10:00", visitor: "a", seconds: 4000, source: "Google", channel: "Search",
      steps: [[0, "pageview", "/pricing"], [3600, "pageview", "/pricing"], [3900, "Download", "/pricing"], [3950, "Download", "/pricing"]] },
    { at: "2026-12-21T23:00:00", visitor: "c", seconds: 60, source: "GitHub", channel: "Referral", country: "FR", person: P1, language: "fr", version: "2.0",
      steps: [[0, "pageview", "/"], [60, "pageview", "/docs"]] },
    { at: "2026-12-20T12:00:00", visitor: "d", source: "GitHub", channel: "Referral", country: null, steps: [[0, "pageview", "/"]] },
    { at: "2026-12-15T12:00:00", visitor: "e", seconds: 10, steps: [[0, "pageview", "/blog"], [10, "Signup", "/blog"]] },
    { at: "2026-12-13T12:00:00", visitor: "g", country: "US", steps: [[0, "pageview", "/"]] },
    // An app that was never registered, or was deleted.
    { app: "ghost", at: "2026-12-22T15:29:00", visitor: "x", steps: [[0, "pageview", "/ghost"]] },
    // Rows the nightly job has not reached yet: details expire after 90 days, visits after 180.
    { app: "mixed", at: "2026-06-25T12:00:00", visitor: "m0", steps: [[0, "pageview", "/expired"]] },
    { app: "mixed", at: "2026-09-23T12:00:00", visitor: "m1", person: P2, language: "fr", steps: [[0, "pageview", "/reduced", { plan: "pro" }]] },
    { app: "mixed", at: "2026-06-26T12:00:00", visitor: "m2", steps: [[0, "pageview", "/kept"]] },
    { app: "mixed", at: "2026-09-24T12:00:00", visitor: "m3", person: P2, steps: [[0, "pageview", "/kept"]] },
    { app: "basic", at: "2026-06-26T12:00:00", visitor: "k1", steps: [[0, "pageview", "/"]] },
    { app: "basic", at: "2026-10-01T12:00:00", visitor: "k2", steps: [[0, "pageview", "/"]] },
    { app: "basic", at: "2026-10-01T13:00:00", visitor: "k3", steps: [[0, "pageview", "/"]] },
  );
}, 30000);
afterAll(() => mf?.dispose());

describe("report", () => {
  it("counts totals, series and comparison for a range of days", async () => {
    const r = await report(`app=shop&${THREE}`);
    expect(r.query).toEqual({ app: "shop", from: "2026-12-20", to: "2026-12-22", filters: [] });
    expect(r.granularity).toBe("day");
    // Five visits: 300 + 0 + 4000 + 60 + 0 seconds; b and d saw one page and did nothing.
    expect(r.totals).toEqual({ visitors: 4, visits: 5, pageviews: 8, events: 3, bounceRate: 0.4, duration: 872 });
    expect(r.series).toEqual([
      { at: "2026-12-20", visitors: 1, visits: 1, pageviews: 1 },
      { at: "2026-12-21", visitors: 1, visits: 1, pageviews: 2 },
      { at: "2026-12-22", visitors: 2, visits: 3, pageviews: 5 },
    ]);
    expect(r.previous).toEqual({ visitors: 2, visits: 2, pageviews: 2, events: 1, bounceRate: 0.5, duration: 5 });
    expect(r.previousSeries!.map((p) => [p.at, p.visitors])).toEqual([
      ["2026-12-13", 1],
      ["2026-12-14", 0],
      ["2026-12-15", 1],
    ]);
    expect(r).toMatchObject({ detailedVisits: 1, comparison: { from: "2026-12-13", to: "2026-12-15", until: "15:30" }, firstDay: "2026-12-13", receivedAt: NOW.toISOString(), live: 0 });
  });
  it("ranks every basic dimension and leaves out missing values", async () => {
    const { breakdowns } = await report(`app=shop&${THREE}`);
    expect(Object.keys(breakdowns)).toHaveLength(14);
    expect(breakdowns.source).toEqual([
      { value: "GitHub", visitors: 2, count: 2, bounceRate: 0.5 },
      { value: "Google", visitors: 1, count: 2, bounceRate: 0 },
      { value: "Direct", visitors: 1, count: 1, bounceRate: 1 },
    ]);
    expect(breakdowns.page).toEqual([
      { value: "/", visitors: 4, count: 4 },
      { value: "/pricing", visitors: 1, count: 3 },
      { value: "/docs", visitors: 1, count: 1 },
    ]);
    expect(breakdowns.event).toEqual([
      { value: "Download", visitors: 1, count: 2 },
      { value: "Signup", visitors: 1, count: 1 },
    ]);
    // d has no country. Equal visitors: more visits first, then by name.
    expect(breakdowns.country.map((r) => r.value)).toEqual(["DE", "FR", "US"]);
    expect(breakdowns.exit.map((r) => [r.value, r.count])).toEqual([["/", 2], ["/pricing", 2], ["/docs", 1]]);
    expect(breakdowns.app).toEqual([{ value: "shop", visitors: 4, count: 5, bounceRate: 0.4 }]);
    expect(breakdowns.campaign).toEqual([{ value: "winter", visitors: 1, count: 1, bounceRate: 0 }]);
    expect(breakdowns.medium).toEqual([]);
  });
  it("uses hours for one day, with all 24 of the day before", async () => {
    const r = await report(`app=shop&${TODAY}`);
    expect(r.granularity).toBe("hour");
    expect(r.series).toHaveLength(16);
    expect(r.series.filter((p) => p.visitors)).toEqual([
      { at: "2026-12-22T09", visitors: 2, visits: 2, pageviews: 3 },
      { at: "2026-12-22T14", visitors: 1, visits: 1, pageviews: 1 },
      { at: "2026-12-22T15", visitors: 1, visits: 0, pageviews: 1 },
    ]);
    expect(r.totals.visitors).toBe(2);
    expect(r.previousSeries).toHaveLength(24);
    expect(r.previousSeries!.at(-1)).toEqual({ at: "2026-12-21T23", visitors: 1, visits: 1, pageviews: 2 });
    // c came at 23:00, later in the day than now, but belongs to the whole earlier day.
    expect(r.previous!.visitors).toBe(1);
    expect(r.comparison).toEqual({ from: "2026-12-21", to: "2026-12-21", until: null });
    const past = await report("app=shop&from=2026-12-21&to=2026-12-21");
    expect(past.series).toHaveLength(24);
    expect(past.series[23]).toEqual({ at: "2026-12-21T23", visitors: 1, visits: 1, pageviews: 2 });
  });
  it("filters visits by page and counts only that page", async () => {
    const r = await report(`app=shop&${THREE}${f("page:/pricing")}`);
    expect(r.totals).toEqual({ visitors: 1, visits: 2, pageviews: 3, events: 3, bounceRate: 0, duration: 2150 });
    expect(r.series.map((p) => p.pageviews)).toEqual([0, 0, 3]);
    expect(r.breakdowns.page).toEqual([{ value: "/pricing", visitors: 1, count: 3 }]);
    expect(r.breakdowns.entry.map((e) => e.value)).toEqual(["/", "/pricing"]);
    // Nobody saw it in the period before, which is a real zero.
    expect(r.previous).toEqual({ visitors: 0, visits: 0, pageviews: 0, events: 0, bounceRate: null, duration: null });
    const hourly = await report(`app=shop&${TODAY}${f("page:/pricing")}`);
    expect(hourly.series.filter((p) => p.pageviews).map((p) => [p.at.slice(-2), p.pageviews])).toEqual([["09", 1], ["14", 1], ["15", 1]]);
  });
  it("filters visits by event and counts only that event", async () => {
    const r = await report(`app=shop&${THREE}${f("event:Signup")}`);
    expect(r.totals).toMatchObject({ visitors: 1, visits: 1, pageviews: 2, events: 1 });
    expect(r.breakdowns.event).toEqual([{ value: "Signup", visitors: 1, count: 1 }]);
    expect(r.breakdowns.page.map((p) => p.value)).toEqual(["/", "/pricing"]);
    expect(r.previous!.events).toBe(1);
    // Pageviews are not custom events.
    expect((await report(`app=shop&${THREE}${f("event:pageview")}`)).totals.visits).toBe(0);
  });
  it("combines filters", async () => {
    const both = await report(`app=shop&${THREE}${f("page:/pricing", "event:Download", "country:DE", "source:Google")}`);
    expect(both.totals).toEqual({ visitors: 1, visits: 1, pageviews: 2, events: 2, bounceRate: 0, duration: 4000 });
    expect((await report(`app=shop&${THREE}${f("page:/pricing", "country:US")}`)).totals.visits).toBe(0);
    expect((await report(`app=shop&${THREE}${f("language:fr", "version:2.0")}`)).totals).toMatchObject({ visits: 1, pageviews: 2 });
    expect((await report(`app=shop&${THREE}${f("device:mobile", "browser:Safari", "os:macOS", "channel:Direct", "entry:/", "exit:/")}`)).totals.visits).toBe(1);
  });
  it("covers registered apps only when the scope is all", async () => {
    const r = await report(TODAY);
    expect(r.query.app).toBe("all");
    expect(r.totals).toMatchObject({ visitors: 2, visits: 3 });
    expect(r.breakdowns.page.map((p) => p.value)).toEqual(["/", "/pricing"]);
    expect(r.live).toBe(0);
    expect(r.firstDay).toBe("2026-06-26");
    expect((await report(`${THREE}${f("app:ghost")}`)).totals.visits).toBe(0);
    expect((await report(`${THREE}${f("app:shop")}`)).totals.visits).toBe(5);
  });
  it("gives no comparison when the earlier period is incomplete", async () => {
    // Starts on the 11th; the first data is from the 13th.
    const early = await report("app=shop&from=2026-12-18&to=2026-12-20");
    expect(early.previous).toBeNull();
    expect(early.previousSeries).toBeNull();
    const NINETY = "from=2026-09-24&to=2026-12-22";
    const basic = await report(`app=basic&${NINETY}`);
    expect([basic.totals.visitors, basic.previous!.visitors]).toEqual([2, 1]);
    // Before retention.
    expect((await report("app=basic&from=2026-09-20&to=2026-12-18")).previous).toBeNull();
    // Opted-in visits past 90 days stay as basic ones, so the earlier period is complete.
    const mixed = await report(`app=mixed&${NINETY}`);
    expect(mixed.detailedVisits).toBe(1);
    expect(mixed.previous).toMatchObject({ visitors: 2, visits: 2 });
    // Filtering by an erased detail would find nothing there, so there is nothing to compare.
    for (const filter of ["language:de", "screen:lg", "version:1", "region:DE-BE"]) {
      const erased = await report(`app=mixed&${NINETY}${f(filter)}`);
      expect([erased.previous, erased.previousSeries]).toEqual([null, null]);
    }
    const empty = await report(`app=openfea&${TODAY}`);
    expect(empty).toMatchObject({ firstDay: null, previous: null, previousSeries: null, totals: { visits: 0, bounceRate: null, duration: null } });
    expect(empty.series).toHaveLength(16);
  });
  it("hides expired rows before they are deleted", async () => {
    const pages = async (from: string, to: string) => (await report(`app=mixed&from=${from}&to=${to}`)).breakdowns.page.map((p) => p.value);
    expect(await pages("2026-06-20", "2026-06-25")).toEqual([]);
    expect(await pages("2026-06-26", "2026-06-26")).toEqual(["/kept"]);
    expect(await pages("2026-09-23", "2026-09-23")).toEqual(["/reduced"]);
    expect(await pages("2026-09-24", "2026-09-24")).toEqual(["/kept"]);
    expect((await report("app=mixed&from=2026-06-20&to=2026-06-30")).firstDay).toBe("2026-06-26");
  });
});

describe("comparison", () => {
  it("picks matching weekdays, or the same days of the month before", () => {
    for (const [from, to, before] of [
      ["2026-12-22", "2026-12-22", "2026-12-21 2026-12-21"],
      ["2026-12-21", "2026-12-22", "2026-12-14 2026-12-15"],
      ["2026-12-16", "2026-12-22", "2026-12-09 2026-12-15"],
      ["2026-12-01", "2026-12-05", "2026-11-24 2026-11-28"],
      ["2026-12-09", "2026-12-22", "2026-11-25 2026-12-08"],
      ["2026-12-13", "2026-12-22", "2026-11-29 2026-12-08"],
      ["2026-11-23", "2026-12-22", "2026-10-19 2026-11-17"],
      ["2026-12-01", "2026-12-22", "2026-11-01 2026-11-22"],
      ["2026-11-01", "2026-11-30", "2026-10-01 2026-10-30"],
      ["2027-01-01", "2027-01-20", "2026-12-01 2026-12-20"],
      // No 31 November, no 29 February 2026.
      ["2026-12-01", "2026-12-31", "2026-10-27 2026-11-26"],
      ["2026-03-01", "2026-03-29", "2026-01-25 2026-02-22"],
      ["2026-09-25", "2026-12-22", "2026-06-26 2026-09-22"],
      // Exactly 90 days back: the 91st would be past retention.
      ["2026-09-24", "2026-12-22", "2026-06-26 2026-09-23"],
    ] as const) {
      const p = previousPeriod({ from, to });
      expect(`${p.from} ${p.to}`, `${from} ${to}`).toBe(before);
    }
    expect(comparisonOf({ from: "2026-12-21", to: "2026-12-22" }, NOW).until).toBe("15:30");
    expect(comparisonOf({ from: "2026-12-20", to: "2026-12-21" }, NOW).until).toBeNull();
  });
  it("counts the last earlier day only up to the time it is now", async () => {
    await register("morning");
    const visit = (at: string, visitor: string, seconds = 0): Visit => ({ app: "morning", at, visitor, seconds, steps: [[0, "pageview", "/"], [seconds, "Click", "/"]] });
    await seed(
      visit("2026-12-14T20:00:00", "a"),
      visit("2026-12-15T15:00:00", "b", 3600),
      visit("2026-12-15T15:31:00", "c"),
      visit("2026-12-15T20:00:00", "b2"),
      visit("2026-12-21T20:00:00", "d"),
      visit("2026-12-22T15:00:00", "e"),
    );
    const running = await report("app=morning&from=2026-12-21&to=2026-12-22");
    // b was active until 16:00, of which half had passed by 15:30.
    expect(running.previous).toMatchObject({ visitors: 2, visits: 2, pageviews: 2, events: 2, duration: (30 * 60 + 59) / 2 });
    expect(running.previousSeries!.map((p) => p.visits)).toEqual([1, 3]);
    const overview = await ok<Overview>("overview?from=2026-12-21&to=2026-12-22");
    expect(overview.apps.find((a) => a.id === "morning")!.previous).toEqual(running.previous);
    expect(overview.comparison).toEqual(running.comparison);
    // A finished range counts whole days.
    const done = await report("app=morning&from=2026-12-20&to=2026-12-21");
    expect(done.previous).toBeNull();
    expect((await report("app=morning&from=2026-12-22&to=2026-12-22")).previous!.visits).toBe(1);
  });
  it("does not count a new app's visits as growth when all apps are shown", async () => {
    // Filters keep the other apps of this file out.
    await register("old");
    await register("new");
    await register("ended");
    const visit = (app: string, at: string): Visit => ({ app, at, visitor: `${app}${at}`, source: "Rule", steps: [[0, "pageview", "/"]] });
    await seed(visit("old", "2026-12-01T10:00:00"), visit("old", "2026-12-14T10:00:00"), visit("old", "2026-12-21T10:00:00"), visit("ended", "2026-12-14T10:00:00"));
    const all = () => report(`from=2026-12-20&to=2026-12-21${f("source:Rule")}`);
    // "ended" started inside the earlier period, so that period is not complete for it.
    expect((await all()).previous!.visits).toBe(1);
    expect((await all()).previousSeries!.map((p) => p.visits)).toEqual([0, 1]);
    await seed(visit("new", "2026-12-21T10:00:00"));
    expect(await all()).toMatchObject({ previous: null, previousSeries: null, totals: { visits: 2 } });
  });
});

describe("erased details", () => {
  it("are gone from every answer, even before the nightly job", async () => {
    const day = "app=mixed&from=2026-09-23&to=2026-09-24";
    expect(await report(day)).toMatchObject({ totals: { visits: 2 }, detailedVisits: 1 });
    expect(await report("app=mixed&from=2026-09-23&to=2026-09-23")).toMatchObject({ totals: { visits: 1 }, detailedVisits: 0 });
    expect((await report(`${day}${f("language:fr")}`)).totals.visits).toBe(0);
    expect((await ok<Breakdown>(`breakdown?${day}&dim=language`)).rows).toEqual([]);
    const a = await ok<Audience>(`audience?${day}`);
    expect(a).toMatchObject({ visits: 1, allVisits: 2, people: 1, properties: [] });
    expect(a.journeys.map((j) => j.started)).toEqual(["2026-09-24T12:00:00.000Z"]);
  });
});

describe("hostile and unusual values", () => {
  const values = ["' OR '1'='1", "x'); DROP TABLE visits;--", "100%", "_", "a:b?c=d", 'say "hi"', "\u{1F600} ü", "?1"];
  beforeAll(() => seed(...values.map((path, i) => ({ app: "odd", at: "2026-12-22T10:00:00", visitor: `o${i}`, source: path, steps: [[0, "pageview", path], [1, path, path]] as Step[] }))));
  it("matches each value exactly and never as a pattern or as SQL", async () => {
    for (const value of values)
      for (const dim of ["page", "event", "source"]) {
        const r = await report(`app=odd&${TODAY}${f(`${dim}:${value}`)}`);
        expect([dim, value, r.totals.visits]).toEqual([dim, value, 1]);
        expect(r.breakdowns.page).toEqual([{ value, visitors: 1, count: 1 }]);
      }
    for (const none of ["%", "\0", "/*", "\\"]) expect((await report(`app=odd&${TODAY}${f(`page:${none}`)}`)).totals.visits).toBe(0);
    expect((await report(`app=odd&${TODAY}`)).totals.visits).toBe(values.length);
  });
  it("accepts the most filters allowed", async () => {
    const r = await report(`app=odd&${TODAY}${f("page:_", "event:_", "source:_", "country:DE", "browser:Chrome", "os:macOS", "device:desktop", "channel:Direct")}`);
    expect(r.totals.visits).toBe(1);
  });
});

describe("breakdown", () => {
  it("limits rows and says when there are more", async () => {
    const page = (extra: string) => ok<Breakdown>(`breakdown?app=shop&${THREE}&dim=page${extra}`);
    expect(await page("&limit=2")).toMatchObject({ dim: "page", truncated: true, rows: [{ value: "/" }, { value: "/pricing" }] });
    expect(await page("&limit=3")).toMatchObject({ truncated: false, rows: { length: 3 } });
    expect((await page("")).rows).toHaveLength(3);
    expect((await page(`&limit=500${f("page:/docs")}`)).rows).toEqual([{ value: "/docs", visitors: 1, count: 1 }]);
  });
  it("reads visit, event and opted-in dimensions", async () => {
    const rows = async (dim: string) => (await ok<Breakdown>(`breakdown?app=shop&${THREE}&dim=${dim}`)).rows;
    expect(await rows("language")).toEqual([{ value: "fr", visitors: 1, count: 1, bounceRate: 0 }]);
    expect(await rows("event")).toHaveLength(2);
    expect(await rows("browser")).toEqual([
      { value: "Chrome", visitors: 3, count: 4, bounceRate: 0.25 },
      { value: "Safari", visitors: 1, count: 1, bounceRate: 1 },
    ]);
  });
});

describe("overview", () => {
  it("lists every registered app with its own totals and comparison", async () => {
    const o = await ok<Overview>(`overview?${THREE}`);
    expect(o).toMatchObject({ from: "2026-12-20", to: "2026-12-22", granularity: "day" });
    expect(o.apps.map((a) => a.id)).toEqual(["basic", "ended", "mixed", "morning", "new", "odd", "old", "openfea", "openlattice3d", "openzcad", "openzcad-stable", "people", "shop"]);
    const shop = o.apps.find((a) => a.id === "shop")!,
      single = await report(`app=shop&${THREE}`);
    expect(shop).toEqual({ id: "shop", totals: single.totals, previous: single.previous, series: single.series, live: 0 });
    expect(shop.previous).not.toBeNull();
    expect(o.apps.find((a) => a.id === "openfea")).toMatchObject({ previous: null, totals: { visitors: 0 }, series: { length: 3 } });
    const today = await ok<Overview>(`overview?${TODAY}`);
    expect(today.apps.find((a) => a.id === "shop")!.series).toEqual((await report(`app=shop&${TODAY}`)).series);
  });
});

describe("history", () => {
  const NINETY = "from=2026-09-24&to=2026-12-22",
    OLDEST = "2026-06-26",
    visit = (app: string, day: string): Visit => ({ app, at: `${day}T12:00:00`, visitor: `${app}${day}`, source: "Daily", steps: [[0, "pageview", "/"]] });
  beforeAll(async () => {
    for (const app of ["steady", "quiet", "back"]) await register(app);
    const days = Array.from({ length: 180 }, (_, n) => new Date(Date.parse(OLDEST) + n * 86400000).toISOString().slice(0, 10));
    expect(days.at(-1)).toBe("2026-12-22");
    await seed(...days.flatMap((day) => [visit("steady", day), visit("quiet", day)]));
    // Known since May, silent until yesterday: retention has removed the early visit.
    await seed(visit("back", "2026-05-01"));
    await seed(visit("back", "2026-12-21"));
    for (const [app, day] of [["quiet", OLDEST], ["back", "2026-05-01"]])
      for (const table of ["events", "visits"]) await db.prepare(`DELETE FROM ${table} WHERE app=? AND day=?`).bind(app, day).run();
  });
  it("keeps the 90-day comparison when the oldest kept day has no visits", async () => {
    const r = await report(`app=quiet&${NINETY}`);
    expect(r.comparison!.from).toBe(OLDEST);
    expect([r.totals.visits, r.previous?.visits]).toEqual([90, 89]);
    expect(r.previousSeries!.slice(0, 2).map((p) => p.visits)).toEqual([0, 1]);
    // The first day shown is still the first one kept.
    expect(r.firstDay).toBe("2026-06-27");
  });
  it("keeps it for all apps together", async () => {
    const r = await report(`${NINETY}${f("source:Daily")}`);
    expect([r.totals.visits, r.previous?.visits]).toEqual([181, 179]);
  });
  it("keeps it on the overview", async () => {
    const { apps } = await ok<Overview>(`overview?${NINETY}`);
    expect(["steady", "quiet", "back"].map((id) => apps.find((a) => a.id === id)!.previous?.visits)).toEqual([90, 89, 0]);
  });
  it("compares an app that was silent in the earlier period with zero", async () => {
    const zero = { visitors: 0, visits: 0, pageviews: 0, events: 0, bounceRate: null, duration: null };
    const r = await report("app=back&from=2026-12-20&to=2026-12-21");
    expect(r).toMatchObject({ totals: { visits: 1 }, previous: zero, firstDay: "2026-12-21" });
    expect(r.previousSeries!.map((p) => p.visits)).toEqual([0, 0]);
    const { apps } = await ok<Overview>("overview?from=2026-12-20&to=2026-12-21");
    expect(apps.find((a) => a.id === "back")!.previous).toEqual(zero);
  });
});

describe("filters with several values or none of them", () => {
  // Every kind of missing value: v3 and v7 have no country, v6 has no language and v7 saw no page.
  const visits: (Visit & { id: string })[] = [
    { id: "v1", at: "2026-12-22T08:00:00", visitor: "f1", seconds: 60, source: "Google", channel: "Search", steps: [[0, "pageview", "/"], [30, "pageview", "/pricing"], [60, "Signup", "/pricing"]] },
    { id: "v2", at: "2026-12-22T09:00:00", visitor: "f2", country: "FR", steps: [[0, "pageview", "/"]] },
    { id: "v3", at: "2026-12-22T09:00:00", visitor: "f3", country: null, device: "mobile", steps: [[0, "pageview", "/pricing"], [1, "pageview", "/pricing"]] },
    { id: "v4", at: "2026-12-21T09:00:00", visitor: "f4", country: "US", source: "GitHub", steps: [[0, "pageview", "/docs"], [5, "Download", "/docs"]] },
    { id: "v5", at: "2026-12-21T09:00:00", visitor: "f5", person: P1, language: "fr", version: "1.0", steps: [[0, "pageview", "/"], [2, "Signup", "/", { plan: "pro" }]] },
    { id: "v6", at: "2026-12-20T09:00:00", visitor: "f6", country: "AT", person: P2, version: "2.0", steps: [[0, "pageview", "/"], [2, "Export", "/", { format: "step" }]] },
    { id: "v7", at: "2026-12-20T10:00:00", visitor: "f7", country: null, source: "Google", channel: "Search", steps: [[0, "Ping"]] },
    { id: "v8", at: "2026-12-20T11:00:00", visitor: "f8", country: "FR", person: P3, language: "de", version: "1.0", steps: [[0, "pageview", "/"], [9, "pageview", "/docs"]] },
  ];
  beforeAll(async () => {
    await register("filter");
    await seed(...visits.map((v) => ({ ...v, app: "filter" })), { app: "filter", at: "2026-12-13T09:00:00", visitor: "f9", country: "FR", steps: [[0, "pageview", "/"]] });
  });
  const SCOPE = `app=filter&${THREE}`,
    counted = async (...filters: string[]) => {
      const { totals } = await report(`${SCOPE}${f(...filters)}`);
      return [totals.visits, totals.pageviews, totals.events];
    };

  it("selects visits with any of the values", async () => {
    const r = await report(`${SCOPE}${f("country:DE", "country:FR")}`);
    expect(r.query.filters).toEqual([{ dim: "country", values: ["DE", "FR"] }]);
    expect(r.totals.visits).toBe(4);
    expect(r.breakdowns.country.map((c) => c.value).sort()).toEqual(["DE", "FR"]);
    // Different dimensions must all match, in whatever order they are given.
    expect(await counted("country:DE", "source:GitHub", "country:US", "source:Google")).toEqual([2, 3, 2]);
    expect(await counted("country:DE", "country:XX")).toEqual(await counted("country:DE"));
    expect(await counted("country:XX", "country:YY")).toEqual([0, 0, 0]);
  });
  it("keeps visits whose value is unknown when a basic value is left out", async () => {
    const r = await report(`${SCOPE}${f("country!:DE")}`);
    expect(r.query.filters).toEqual([{ dim: "country", values: ["DE"], not: true }]);
    // v2, v4, v6 and v8, and the two without a country.
    expect(r.totals.visits).toBe(6);
    expect((await report(`${SCOPE}${f("country!:DE", "country!:FR")}`)).totals.visits).toBe(4);
    // v7 has no first page, so it did not start on "/".
    expect((await report(`${SCOPE}${f("entry!:/")}`)).totals.visits).toBe(3);
  });
  it("drops them when an opted-in value is left out, because they did not opt in", async () => {
    expect((await report(`${SCOPE}${f("language!:fr")}`)).totals.visits).toBe(1);
    expect((await report(`${SCOPE}${f("version!:1.0")}`)).totals.visits).toBe(1);
    expect((await report(`${SCOPE}${f("version:1.0", "version:2.0")}`)).totals.visits).toBe(3);
    expect((await report(`${SCOPE}${f("language!:xx")}`)).totals.visits).toBe(2);
  });
  it("counts only the chosen pages or events, or every one of the visits without them", async () => {
    expect(await counted("page:/pricing", "page:/docs")).toEqual([4, 5, 2]);
    expect(await counted("page!:/")).toEqual([3, 3, 2]);
    expect(await counted("page!:/", "page!:/docs")).toEqual([2, 2, 1]);
    expect(await counted("event:Signup", "event:Download")).toEqual([3, 4, 3]);
    // Visits without any event stay.
    expect(await counted("event!:Signup")).toEqual([6, 7, 3]);
    // A pageview is no event, so leaving it out leaves nothing out.
    expect(await counted("event!:pageview")).toEqual(await counted());
    expect(await counted("page:/", "event!:Signup")).toEqual([3, 3, 1]);
    const { breakdowns } = await report(`${SCOPE}${f("page!:/", "event!:Ping")}`);
    expect(breakdowns.page).toEqual([{ value: "/pricing", visitors: 1, count: 2 }, { value: "/docs", visitors: 1, count: 1 }]);
    expect(breakdowns.event).toEqual([{ value: "Download", visitors: 1, count: 1 }]);
    const hourly = await report(`app=filter&${TODAY}${f("page!:/")}`);
    expect(hourly.series.filter((p) => p.visits)).toEqual([{ at: "2026-12-22T09", visitors: 1, visits: 1, pageviews: 2 }]);
  });
  it("filters the comparison and the other reads the same way", async () => {
    expect((await report(`${SCOPE}${f("country!:DE")}`)).previous).toMatchObject({ visits: 1 });
    expect((await report(`${SCOPE}${f("country!:DE", "country!:FR")}`)).previous).toMatchObject({ visits: 0 });
    const rows = async (dim: string, ...filters: string[]) => (await ok<Breakdown>(`breakdown?${SCOPE}&dim=${dim}${f(...filters)}`)).rows.map((r) => [r.value, r.count]);
    expect(await rows("page", "page:/docs", "page:/pricing")).toEqual([["/pricing", 3], ["/docs", 2]]);
    expect(await rows("country", "country!:FR")).toEqual([["DE", 2], ["AT", 1], ["US", 1]]);
    const audience = (...filters: string[]) => ok<Audience>(`audience?${SCOPE}${f(...filters)}`);
    expect(await audience("event!:Signup")).toMatchObject({ visits: 2, allVisits: 6, people: 2, properties: [{ event: "Export" }] });
    expect(await audience("event:Signup", "event:Export")).toMatchObject({ visits: 2, allVisits: 3, properties: [{ event: "Export" }, { event: "Signup" }] });
    expect((await audience("language!:fr")).breakdowns.language.map((l) => l.value)).toEqual(["de"]);
  });
  it("agrees with a plain reading of the rules for any mix of filters", async () => {
    const valueOf = (v: Visit, dim: Dimension): (string | undefined)[] => {
      const pages = v.steps.filter((s) => s[1] === "pageview").map((s) => s[2]);
      switch (dim) {
        case "page": return pages;
        case "event": return v.steps.map((s) => s[1]).filter((n) => n !== "pageview");
        case "entry": return [pages[0]];
        case "exit": return [pages.at(-1)];
        case "country": return [v.country === undefined ? "DE" : (v.country ?? undefined)];
        case "source": return [v.source ?? "Direct"];
        case "device": return [v.device ?? "desktop"];
        case "language": return [v.language];
        default: return [v.version];
      }
    };
    const choices: Partial<Record<Dimension, string[]>> = {
      page: ["/", "/pricing", "/docs"], event: ["Signup", "Download", "Export", "Ping"], entry: ["/", "/docs"], exit: ["/", "/pricing"],
      country: ["DE", "FR", "US", "AT"], source: ["Google", "Direct"], device: ["mobile", "desktop"], language: ["fr", "de"], version: ["1.0", "2.0"],
    };
    const keeps = (v: Visit, { dim, values, not }: Filter) => {
      const has = valueOf(v, dim),
        any = has.some((x) => x !== undefined && values.includes(x));
      return not ? !any && !((DETAILED_DIMENSIONS as readonly Dimension[]).includes(dim) && has[0] === undefined) : any;
    };
    let state = 7;
    const random = (n: number) => (state = (state * 48271) % 2147483647) % n;
    for (let round = 0; round < 60; round++) {
      const dims = (Object.keys(choices) as Dimension[]).filter(() => random(3) === 0),
        filters = dims.map((dim): Filter => ({
          dim,
          values: choices[dim]!.filter((_, i) => i === round % choices[dim]!.length || random(3) === 0),
          ...(random(2) ? { not: true as const } : {}),
        })),
        only = (dim: Dimension) => filters.find((x) => x.dim === dim && !x.not)?.values,
        chosen = visits.filter((v) => filters.every((x) => keeps(v, x))),
        count = (dim: "page" | "event") => chosen.flatMap((v) => valueOf(v, dim)).filter((x) => !only(dim) || only(dim)!.includes(x!)).length;
      const { totals, query } = await report(queryParams({ app: "filter", from: "2026-12-20", to: "2026-12-22", filters }).toString());
      expect(query.filters).toEqual(filters);
      expect([totals.visits, totals.pageviews, totals.events], JSON.stringify(filters)).toEqual([chosen.length, count("page"), count("event")]);
    }
  }, 20000);
  it("reads back what it writes, whatever is in a value", () => {
    const query = {
      app: "all",
      from: "2026-12-20",
      to: "2026-12-22",
      filters: [
        { dim: "page", values: ["/a:b", "!", "!:x", "a!:b", "/ä?&=#+ %"], not: true },
        { dim: "source", values: ["!", ":", " "] },
      ] satisfies Filter[],
    };
    expect(parseQuery(new URLSearchParams(queryParams(query).toString()), [], NOW)).toEqual(query);
  });

  // D1 refuses a statement with more than 100 parameters, and so does the database of these tests.
  it("stays within D1's limit of 100 parameters at its largest", async () => {
    await expect(db.prepare(`SELECT 1 WHERE 1 IN (${"?,".repeat(100)}?)`).bind(...Array(101).fill(0)).all()).rejects.toThrow("too many SQL variables");
    let most = 0;
    const counting = {
      prepare(sql: string) {
        const statement = db.prepare(sql);
        return { bind: (...values: unknown[]) => ((most = Math.max(most, values.length)), statement.bind(...values)) };
      },
      batch: (statements: D1PreparedStatement[]) => db.batch(statements),
    } as unknown as D1Database;
    const text = (dim: string, i: number) => `${dim}-${i}-`.padEnd(MAX_FILTER_VALUE, "x");
    for (const dims of [
      ["page", "event", "app", "source", "country", "entry", "referrer", "campaign"],
      ["page", "event", "language", "region", "version", "screen", "medium", "exit"],
    ])
      for (const not of ["", "!"]) {
        expect(dims).toHaveLength(MAX_FILTERS);
        // Mostly pages and events: those are written into the most places.
        const filters = Array.from({ length: MAX_FILTER_VALUES }, (_, i) => dims[i < dims.length ? i : i % 2]!).map((dim, i) => `${dim}${not}:${text(dim, i)}`);
        for (const range of ["from=2026-12-22&to=2026-12-22", "from=2026-12-01&to=2026-12-22", "from=2026-09-24&to=2026-12-22"])
          for (const app of ["all", "filter"])
            for (const path of ["report?", "audience?", "breakdown?dim=page&limit=500&", "breakdown?dim=region&"]) {
              const url = `https://glimpse.test/api/analytics/${path}app=${app}&${range}${f(...filters)}`,
                response = await analyticsApi(new Request(url), counting, NOW);
              expect(response.status, `${path} ${app} ${range} ${not}`).toBe(200);
            }
      }
    expect(most).toBeGreaterThan(MAX_FILTER_VALUES);
    // The values once each, and a handful of dates, times and limits.
    expect(most).toBeLessThan(MAX_FILTER_VALUES + 10);
  }, 20000);
});

describe("live", () => {
  it("counts visitors active in the last five minutes by their current page", async () => {
    await seed(
      { app: "basic", at: "2026-12-22T15:20:00", seconds: 300, visitor: "l1", source: "Google", steps: [[0, "pageview", "/"], [60, "pageview", "/now"]] },
      { app: "basic", at: "2026-12-22T15:29:00", visitor: "l2", country: null, steps: [[0, "pageview", "/now"]] },
      { app: "basic", at: "2026-12-22T15:20:00", seconds: 299, visitor: "l3", steps: [[0, "pageview", "/gone"]] },
    );
    const live = await ok<Live>("live?app=basic");
    expect(live).toEqual({
      visitors: 2,
      pages: [{ value: "/now", visitors: 2 }],
      sources: [{ value: "Direct", visitors: 1 }, { value: "Google", visitors: 1 }],
      countries: [{ value: "DE", visitors: 1 }],
      receivedAt: NOW.toISOString(),
    });
    // ghost was active a minute ago but is not registered.
    expect((await ok<Live>("live")).visitors).toBe(2);
    expect((await ok<Live>("live?app=shop")).pages).toEqual([]);
    expect((await report(`app=basic&from=2026-12-01&to=2026-12-02${f("country:FR")}`)).live).toBe(2);
    expect((await ok<Overview>(`overview?${TODAY}`)).apps.find((a) => a.id === "basic")!.live).toBe(2);
  });
});

describe("audience", () => {
  // 1 and 8 December 2026 are Tuesdays: cohorts start on Monday 30 November and 7 December.
  beforeAll(async () => {
    const person = (visitor: string, person: string, at: string, steps: Step[], more: Partial<Visit> = {}): Visit => ({
      app: "people", at, visitor, person, language: "de", version: "1.0", steps, seconds: 120, ...more,
    });
    await seed(
      person("p1", P1, "2026-11-10T10:00:00", [[0, "pageview", "/"]]),
      person("p2", P1, "2026-12-08T10:00:00", [[0, "pageview", "/"], [5, "Export", "/", { format: "step", ok: true, size: 3 }]]),
      person("p3", P2, "2026-12-01T10:00:00", [[0, "pageview", "/"], [5, "Export", "/", { format: "stl", ok: false }]], { language: "en" }),
      person("p4", P2, "2026-12-15T10:00:00", [[0, "pageview", "/"], [5, "Export", "/", { format: "step" }]]),
      person("p5", P2, "2026-12-16T10:00:00", [[0, "pageview", "/"]]),
      person("p6", P3, "2026-12-08T11:00:00", Array.from({ length: 35 }, (_, i): Step => [i, i % 2 ? "Tick" : "pageview", `/${i}`])),
      { app: "people", at: "2026-12-08T12:00:00", visitor: "p7", steps: [[0, "pageview", "/"]] },
    );
  });
  const RANGE = "app=people&from=2026-12-01&to=2026-12-20";
  it("summarises opted-in visitors", async () => {
    const a = await ok<Audience>(`audience?${RANGE}`);
    expect(a).toMatchObject({ visits: 5, allVisits: 6, people: 3, returning: 1, returningKnown: true });
    expect(a.frequency).toEqual([
      { label: "1", people: 2 },
      { label: "2–3", people: 1 },
      { label: "4–9", people: 0 },
      { label: "10+", people: 0 },
    ]);
    expect(a.retention).toEqual([
      { week: "2026-11-30", size: 1, weeks: [1, 0, 1] },
      { week: "2026-12-07", size: 1, weeks: [1, 0] },
    ]);
    expect(a.breakdowns.language).toEqual([
      { value: "de", visitors: 4, count: 4, bounceRate: 0.25 },
      { value: "en", visitors: 1, count: 1, bounceRate: 0 },
    ]);
    expect(a.breakdowns.region).toEqual([]);
    expect(a.properties).toEqual([
      { event: "Export", key: "format", total: 3, values: [{ value: "step", count: 2 }, { value: "stl", count: 1 }] },
      { event: "Export", key: "ok", total: 2, values: [{ value: "false", count: 1 }, { value: "true", count: 1 }] },
      { event: "Export", key: "size", total: 1, values: [{ value: "3", count: 1 }] },
    ]);
  });
  it("shows journeys under a stable label instead of the ID", async () => {
    const { journeys } = await ok<Audience>(`audience?${RANGE}`);
    expect(journeys.map((j) => j.started)).toEqual([
      "2026-12-16T10:00:00.000Z", "2026-12-15T10:00:00.000Z", "2026-12-08T11:00:00.000Z", "2026-12-08T10:00:00.000Z", "2026-12-01T10:00:00.000Z",
    ]);
    expect(journeys.every((j) => /^Visitor [0-9a-f]{4}$/.test(j.person))).toBe(true);
    expect(journeys[0]!.person).toBe(journeys[1]!.person);
    expect(new Set(journeys.map((j) => j.person)).size).toBe(3);
    expect(journeys[2]!.steps).toHaveLength(30);
    expect(journeys[3]).toMatchObject({ app: "people", duration: 120, source: "Direct", country: "DE", device: "desktop", browser: "Chrome", version: "1.0" });
    expect(journeys[3]!.steps).toEqual([
      { at: "2026-12-08T10:00:00.000Z", name: "pageview", path: "/", props: null },
      { at: "2026-12-08T10:00:05.000Z", name: "Export", path: "/", props: { format: "step", ok: true, size: 3 } },
    ]);
  });
  it("applies filters", async () => {
    const a = await ok<Audience>(`audience?${RANGE}${f("event:Tick")}`);
    expect(a).toMatchObject({ visits: 1, allVisits: 1, people: 1, properties: [] });
    const export_ = await ok<Audience>(`audience?${RANGE}${f("event:Export", "language:de")}`);
    expect(export_).toMatchObject({ visits: 2, people: 2, returning: 1 });
    // First seen in an English visit the filter leaves out: still that week's cohort, size included.
    expect(export_.retention).toEqual([{ week: "2026-11-30", size: 1, weeks: [1, 0, 1] }]);
  });
  it("does not show steps recorded before opting in", async () => {
    await db.batch(rows({ app: "people", at: "2026-12-21T10:00:00", visitor: "p8", person: P3, steps: [[60, "pageview", "/after"]] }));
    await db
      .prepare("INSERT INTO events(app,day,hour,visit,visitor,name,path) VALUES('people','2026-12-21',10,?,'p8','pageview','/before')")
      .bind(`visit-${made}`)
      .run();
    const a = await ok<Audience>("audience?app=people&from=2026-12-21&to=2026-12-21");
    expect(a.journeys[0]!.steps.map((s) => s.path)).toEqual(["/after"]);
  });
  it("caps journeys, property pairs, values and cohorts", async () => {
    await register("busy");
    const uuid = (i: number) => `33333333-3333-4333-8333-${i.toString(3).padStart(12, "0").replace(/./g, (d) => String(+d + 1))}`;
    await seed(
      ...Array.from({ length: 28 }, (_, i): Visit => ({
        app: "busy", at: new Date(Date.parse("2026-09-24T10:00:00Z") + i * 3 * 86400000).toISOString().slice(0, 19), visitor: `z${i}`, person: uuid(i),
        steps: [[0, `Event ${String(i % 14).padStart(2, "0")}`, "/", { n: i, same: 1 }], ...Array.from({ length: i % 14 ? 0 : 7 }, (_, n): Step => [n, "Many", "/", { v: `v${n}` }])],
      })),
    );
    const a = await ok<Audience>("audience?app=busy&from=2026-09-24&to=2026-12-22");
    expect(a.visits).toBe(28);
    expect(a.journeys).toHaveLength(20);
    expect(a.properties).toHaveLength(12);
    expect(a.properties[0]).toEqual({ event: "Many", key: "v", total: 14, values: ["v0", "v1", "v2", "v3", "v4"].map((value) => ({ value, count: 2 })) });
    expect(a.retention).toHaveLength(12);
    // Details start on 24 September, so nobody can be called new, least of all in the week of the 21st.
    expect(a.returningKnown).toBe(false);
    expect(a.retention[0]!.week).toBe("2026-09-28");
    expect(a.retention.at(-1)).toMatchObject({ week: "2026-12-14", weeks: { length: 2 } });
  });
});

describe("requests", () => {
  it("explains invalid input", async () => {
    for (const query of [
      "report?from=2026-09-01&to=2026-12-22",
      "report?from=2026-08-01&to=2026-12-01",
      "report?from=2026-12-22&to=2026-12-23",
      "report?from=2026-12-22&to=2026-12-01",
      "report?from=2026-02-30&to=2026-03-01",
      "report?app=Shop",
      "report?app=shop&app=basic",
      "report?app=shop&debug=1",
      "report?f=colour:red",
      "report?f=country",
      "report?f=country:",
      "report?f=country!:",
      "report?f=!:DE",
      "report?f=!country:DE",
      "report?f=country!!:DE",
      "report?f=:DE",
      // One dimension is either included or left out, and a value is given once.
      "report?f=country:DE&f=country!:FR",
      "report?f=country:DE&f=country:DE",
      `report?f=page:${"x".repeat(MAX_FILTER_VALUE + 1)}`,
      `report?${Array.from({ length: MAX_FILTER_VALUES + 1 }, (_, i) => `f=page:/${i}`).join("&")}`,
      "report?f=app:a&f=channel:a&f=source:a&f=referrer:a&f=medium:a&f=campaign:a&f=page:a&f=entry:a&f=exit!:a",
      // How the release of OpenZCAD used to be asked for. Ignoring it would answer with Beta's numbers.
      "report?app=openzcad&channel=stable",
      "report?dim=page",
      "breakdown?app=shop",
      "breakdown?dim=person",
      "breakdown?dim=page&limit=0",
      "breakdown?dim=page&limit=501",
      "breakdown?dim=page&limit=1e2",
      "overview?app=shop",
      "overview?f=country:DE",
      "overview?f=country!:DE",
      "live?from=2026-12-22",
      "live?app=%27",
    ]) {
      const { status, body } = await get(query);
      expect([query, status]).toEqual([query, 400]);
      expect(body.error).toMatch(/^\S.{15,}\.$/);
    }
  });
  it("answers 404 for unknown apps and paths and 405 for writes", async () => {
    for (const path of ["report?app=ghost", "breakdown?app=ghost&dim=page", "live?app=ghost", "audience?app=ghost"])
      expect(await get(path)).toEqual({ status: 404, body: { error: "Unknown app" } });
    for (const path of ["", "nope", "report/", "report/x"]) expect((await get(path)).status).toBe(404);
    for (const method of ["POST", "PUT", "DELETE"]) expect((await get("report", { method })).status).toBe(405);
  });
  it("defaults to all apps and the last 30 days", async () => {
    expect((await report("")).query).toEqual({ app: "all", from: "2026-11-23", to: "2026-12-22", filters: [] });
  });
});
