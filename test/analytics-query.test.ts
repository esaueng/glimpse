import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { analyticsApi } from "../src/analytics/api";
import {
  comparisonOf,
  DIMENSIONS,
  firstKeptDay,
  parseQuery,
  previousPeriod,
  queryParams,
  type Breakdown,
  type EventReport,
  type Live,
  type Overview,
  type Report,
  type Totals,
} from "../src/analytics/contract";
import { presetPolicy, type Policy } from "../src/analytics/policy";
import { readApps, readOverview, readReport } from "../src/analytics/query";
import { buildReport, type AppInput, type HourRow, type ValueRow } from "../src/analytics/report";
import { applyMigrations } from "./d1-migrations";

const NOW = new Date("2026-12-22T15:20:00Z"),
  TODAY = "from=2026-12-22&to=2026-12-22",
  THREE = "from=2026-12-20&to=2026-12-22",
  DAY = 86400000,
  dayAfter = (day: string, n: number) => new Date(Date.parse(day) + n * DAY).toISOString().slice(0, 10);
let mf: Miniflare, db: D1Database;

type Kind = "hour" | "page" | "source" | "campaign" | "country" | "client" | "event";
type Counts = { count?: number; visitors?: number; visits?: number; engaged?: number; seconds?: number };
type Row = [kind: Kind, day: string, value: string, counts: Counts];
/** Adds rows, and like counting does, sets the first day of an app that has none. */
const put = (app: string, ...rows: Row[]) =>
  db.batch([
    ...rows.map(([kind, day, value, c]) =>
      db
        .prepare("INSERT INTO counts(app,kind,day,value,count,visitors,visits,engaged,seconds) VALUES(?,?,?,?,?,?,?,?,?)")
        .bind(app, kind, day, value, c.count ?? 0, c.visitors ?? 0, c.visits ?? 0, c.engaged ?? 0, c.seconds ?? 0),
    ),
    db.prepare("UPDATE apps SET first_day=(SELECT MIN(day) FROM counts WHERE app=apps.id) WHERE id=? AND first_day IS NULL").bind(app),
  ]);
const save = (app: string, version: number, starts: string | number, policy: Policy) =>
  db
    .prepare("INSERT INTO policies(app,version,starts,notice,body,created_at) VALUES(?,?,?,0,?,'2026-01-01T00:00:00Z')")
    .bind(app, version, typeof starts === "string" ? Date.parse(starts) / 1000 : starts, JSON.stringify(policy))
    .run();
const having = (fields: Partial<Policy["fields"]>): Policy => ({ ...presetPolicy("visits"), fields: { ...presetPolicy("visits").fields, ...fields } });
async function register(id: string, policy = presetPolicy("visits")) {
  await db
    .prepare("INSERT INTO apps(id,name,site_key,hosts,color,created_at) VALUES(?1,?1,'gl_'||lower(hex(randomblob(8))),'[]','teal','2026-01-01T00:00:00Z')")
    .bind(id)
    .run();
  await save(id, 1, 0, policy);
}

async function get(path: string, now = NOW, init?: RequestInit) {
  const response = await analyticsApi(new Request(`https://glimpse.test/api/analytics/${path}`, init), db, now);
  return { status: response.status, body: (await response.json()) as { error?: string } };
}
async function ok<T>(path: string, now = NOW): Promise<T> {
  const { status, body } = await get(path, now);
  expect(status, JSON.stringify(body)).toBe(200);
  return body as T;
}
const report = (query: string, now = NOW) => ok<Report>(`report?${query}`, now);
const zero: Totals = { visitors: 0, visits: 0, pageviews: 0, events: 0, bounceRate: null, timeInView: null };

beforeAll(async () => {
  mf = new Miniflare(
    convertV4MiniflareOptions({ modules: true, script: "export default {}", compatibilityDate: "2026-10-15", d1Databases: ["DB"] }),
  );
  db = (await mf.getD1Database("DB")) as unknown as D1Database;
  await applyMigrations(db);
  for (const app of ["shop", "tiny"]) await register(app);
  await register("pages", presetPolicy("pages"));
  await put(
    "shop",
    ["hour", "2026-12-13", "10", { count: 4, visitors: 2, visits: 2, engaged: 1, seconds: 100 }],
    ["hour", "2026-12-15", "14", { count: 3, visitors: 2, visits: 3, engaged: 0, seconds: 50 }],
    // From 15:00 on, the day before counts nothing at 15:20.
    ["hour", "2026-12-15", "15", { count: 9, visitors: 9, visits: 9, engaged: 9, seconds: 900 }],
    ["event", "2026-12-15", "signup/email", { count: 2 }],
    ["event", "2026-12-14", "download", { count: 5 }],
    ["hour", "2026-12-20", "12", { count: 1, visitors: 1, visits: 1 }],
    ["hour", "2026-12-21", "23", { count: 6, visitors: 3, visits: 3, engaged: 2, seconds: 90 }],
    ["hour", "2026-12-22", "09", { count: 5, visitors: 3, visits: 4, engaged: 2, seconds: 300 }],
    ["hour", "2026-12-22", "14", { count: 8, visitors: 1, visits: 2, engaged: 2, seconds: 410 }],
    // A visit that went on into this hour: seconds, but nobody new.
    ["hour", "2026-12-22", "15", { count: 1, seconds: 60 }],
    ["page", "2026-12-20", "/", { count: 1, visits: 1 }],
    ["page", "2026-12-21", "/", { count: 3, visits: 2 }],
    ["page", "2026-12-21", "/docs/a", { count: 3, visits: 1 }],
    ["page", "2026-12-22", "/", { count: 5, visits: 5 }],
    ["page", "2026-12-22", "/pricing", { count: 8 }],
    ["page", "2026-12-22", "Other", { count: 1, visits: 1 }],
    ["source", "2026-12-20", "Direct/Direct", { visits: 1, visitors: 1 }],
    ["source", "2026-12-21", "Organic search/Google", { visits: 2, visitors: 2 }],
    ["source", "2026-12-21", "Referral/example.org/a", { visits: 1, visitors: 1 }],
    ["source", "2026-12-22", "Organic search/Google", { visits: 2, visitors: 1 }],
    ["source", "2026-12-22", "Organic search/Bing", { visits: 1, visitors: 1 }],
    ["source", "2026-12-22", "Direct/Direct", { visits: 1, visitors: 1 }],
    ["source", "2026-12-22", "Other", { visits: 2, visitors: 1 }],
    ["campaign", "2026-12-21", "winter", { visits: 1, visitors: 1 }],
    ["country", "2026-12-20", "DE", { visits: 1, visitors: 1 }],
    ["country", "2026-12-21", "FR", { visits: 3, visitors: 3 }],
    ["country", "2026-12-22", "DE", { visits: 2, visitors: 1 }],
    ["country", "2026-12-22", "AT", { visits: 3, visitors: 3 }],
    ["client", "2026-12-20", "Chrome/Windows/Desktop", { visits: 1, visitors: 1 }],
    ["client", "2026-12-21", "Safari/iOS/Mobile", { visits: 3, visitors: 3 }],
    ["client", "2026-12-22", "Chrome/macOS/Desktop", { visits: 5, visitors: 3 }],
    ["client", "2026-12-22", "Other", { visits: 1, visitors: 1 }],
    ["event", "2026-12-21", "signup/email", { count: 1 }],
    ["event", "2026-12-22", "signup/email", { count: 1 }],
    ["event", "2026-12-22", "signup/github", { count: 3 }],
    ["event", "2026-12-22", "signup-start", { count: 7 }],
    ["event", "2026-12-22", "download", { count: 2 }],
  );
  await put(
    "tiny",
    ["hour", "2026-12-01", "08", { count: 1, visitors: 1, visits: 1 }],
    ["hour", "2026-12-21", "08", { count: 90, visitors: 1, visits: 4, engaged: 4, seconds: 40 }],
    ["page", "2026-12-21", "/secret", { count: 90, visits: 4 }],
    ["source", "2026-12-21", "Referral/tiny.example", { visits: 4, visitors: 1 }],
    ["event", "2026-12-21", "signup/fax", { count: 1 }],
  );
  await put(
    "pages",
    ["hour", "2026-12-01", "08", { count: 1 }],
    ["hour", "2026-12-21", "08", { count: 7 }],
    ["page", "2026-12-21", "/", { count: 7 }],
    ["source", "2026-12-21", "Organic search/Google", { count: 6 }],
  );
}, 30000);
afterAll(() => mf?.dispose());

describe("report", () => {
  it("adds up totals, series and comparison for a range of days", async () => {
    const r = await report(`app=shop&${THREE}`);
    expect(r.query).toEqual({ app: "shop", from: "2026-12-20", to: "2026-12-22" });
    expect(r).toMatchObject({ granularity: "day", basis: "visits", tooSmall: [], live: 0, firstDay: "2026-12-13", receivedAt: NOW.toISOString() });
    // Ten visits, of which six went further; 860 seconds in all.
    expect(r.totals).toEqual({ visitors: 8, visits: 10, pageviews: 21, events: 14, bounceRate: 0.4, timeInView: 86 });
    expect(r.series).toEqual([
      { at: "2026-12-20", visitors: 1, visits: 1, pageviews: 1 },
      { at: "2026-12-21", visitors: 3, visits: 3, pageviews: 6 },
      { at: "2026-12-22", visitors: 4, visits: 6, pageviews: 14 },
    ]);
    expect(r.comparison).toEqual({ from: "2026-12-13", to: "2026-12-15", until: "15:00" });
    // The last earlier day up to 15:00, except its events, which have no hour.
    expect(r.previous).toEqual({ visitors: 4, visits: 5, pageviews: 7, events: 7, bounceRate: 0.8, timeInView: 30 });
    expect(r.previousSeries!.map((p) => [p.at, p.visits])).toEqual([["2026-12-13", 2], ["2026-12-14", 0], ["2026-12-15", 12]]);
  });
  it("splits the stored values into every dimension", async () => {
    const { breakdowns } = await report(`app=shop&${THREE}`);
    expect(Object.keys(breakdowns)).toEqual([...DIMENSIONS]);
    expect(breakdowns).toEqual({
      app: [{ value: "shop", count: 10, visitors: 8 }],
      page: [{ value: "/", count: 9 }, { value: "/pricing", count: 8 }, { value: "/docs/a", count: 3 }, { value: "Other", count: 1 }],
      entry: [{ value: "/", count: 8 }, { value: "/docs/a", count: 1 }, { value: "Other", count: 1 }],
      source: [
        { value: "Google", count: 4, visitors: 3 },
        { value: "Direct", count: 2, visitors: 2 },
        { value: "Other", count: 2, visitors: 1 },
        { value: "Bing", count: 1, visitors: 1 },
        { value: "example.org/a", count: 1, visitors: 1 },
      ],
      channel: [
        { value: "Organic search", count: 5, visitors: 4 },
        { value: "Direct", count: 2, visitors: 2 },
        { value: "Other", count: 2, visitors: 1 },
        { value: "Referral", count: 1, visitors: 1 },
      ],
      campaign: [{ value: "winter", count: 1, visitors: 1 }],
      country: [{ value: "AT", count: 3, visitors: 3 }, { value: "FR", count: 3, visitors: 3 }, { value: "DE", count: 3, visitors: 2 }],
      browser: [{ value: "Chrome", count: 6, visitors: 4 }, { value: "Safari", count: 3, visitors: 3 }, { value: "Other", count: 1, visitors: 1 }],
      os: [{ value: "macOS", count: 5, visitors: 3 }, { value: "iOS", count: 3, visitors: 3 }, { value: "Other", count: 1, visitors: 1 }, { value: "Windows", count: 1, visitors: 1 }],
      device: [{ value: "Desktop", count: 6, visitors: 4 }, { value: "Mobile", count: 3, visitors: 3 }, { value: "Other", count: 1, visitors: 1 }],
      // Values belong to their event; the page of the event lists them.
      event: [{ value: "signup-start", count: 7 }, { value: "signup", count: 5 }, { value: "download", count: 2 }],
    });
  });
  it("uses hours for one day, with all 24 of the day before", async () => {
    const r = await report(`app=shop&${TODAY}`);
    expect(r.granularity).toBe("hour");
    expect(r.series).toHaveLength(16);
    expect(r.series.filter((p) => p.pageviews)).toEqual([
      { at: "2026-12-22T09", visitors: 3, visits: 4, pageviews: 5 },
      { at: "2026-12-22T14", visitors: 1, visits: 2, pageviews: 8 },
      { at: "2026-12-22T15", visitors: 0, visits: 0, pageviews: 1 },
    ]);
    // Today alone is compared with the whole day before.
    expect(r.comparison).toEqual({ from: "2026-12-21", to: "2026-12-21", until: null });
    expect(r.previous).toMatchObject({ visits: 3, pageviews: 6, events: 1 });
    expect(r.previousSeries).toHaveLength(24);
    expect(r.previousSeries!.at(-1)).toEqual({ at: "2026-12-21T23", visitors: 3, visits: 3, pageviews: 6 });
    expect((await report("app=shop&from=2026-12-21&to=2026-12-21")).series).toHaveLength(24);
  });
  it("lists at most nine rows", async () => {
    await register("long");
    await put("long", ["hour", "2026-12-21", "10", { count: 90, visitors: 9, visits: 9 }], ...Array.from({ length: 12 }, (_, i): Row => ["page", "2026-12-21", `/${String(i).padStart(2, "0")}`, { count: i + 1 }]));
    const { breakdowns } = await report("app=long&from=2026-12-21&to=2026-12-21");
    expect(breakdowns.page!.map((p) => p.count)).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4]);
    const all = (limit: string) => ok<Breakdown>(`breakdown?app=long&from=2026-12-21&to=2026-12-21&dim=page${limit}`);
    expect(await all("")).toMatchObject({ dim: "page", basis: "visits", truncated: false, rows: { length: 12 } });
    expect(await all("&limit=11")).toMatchObject({ truncated: true, rows: { length: 11 } });
  });
  it("counts pageviews where visits are not counted", async () => {
    const r = await report("app=pages&from=2026-12-21&to=2026-12-21");
    expect(r).toMatchObject({ basis: "pageviews", live: null, totals: { ...zero, pageviews: 7 } });
    expect(r.breakdowns).toMatchObject({ page: [{ value: "/", count: 7 }], source: [{ value: "Google", count: 6, visitors: 0 }], channel: [{ value: "Organic search", count: 6 }], entry: [], country: [] });
  });
  it("gives the same rows for a breakdown as in the report", async () => {
    for (const app of ["shop", "tiny", "pages", "all"]) {
      const r = await report(`app=${app}&${THREE}`);
      for (const dim of DIMENSIONS) {
        const b = await ok<Breakdown>(`breakdown?app=${app}&${THREE}&dim=${dim}&limit=9`);
        expect([app, dim, b.rows, b.basis]).toEqual([app, dim, r.breakdowns[dim], r.basis]);
      }
    }
  });
});

describe("small groups", () => {
  it("shows totals but no breakdown below five visits, however many pages they saw", async () => {
    const r = await report(`app=tiny&${THREE}`);
    expect(r).toMatchObject({ totals: { visits: 4, pageviews: 90, events: 1 }, basis: "visits", tooSmall: ["tiny"] });
    const { app, ...others } = r.breakdowns;
    expect(app).toEqual([{ value: "tiny", count: 4, visitors: 1 }]);
    expect(Object.values(others).every((rows) => rows === null)).toBe(true);
    expect(await ok<Breakdown>(`breakdown?app=tiny&${THREE}&dim=page`)).toMatchObject({ rows: null, truncated: false });
    expect(await ok<EventReport>(`event?app=tiny&${THREE}&name=signup`)).toMatchObject({ count: null, previous: null, series: [], values: null });
  });
  it("leaves a small app out when all are shown, so that subtracting the others finds nothing", async () => {
    const r = await report(THREE);
    expect(r.tooSmall).toEqual(["tiny"]);
    expect(r.totals).toMatchObject({ visits: 10 + 4 + 9, pageviews: 21 + 90 + 7 + 90 });
    expect(r.breakdowns.app!.map((a) => [a.value, a.count])).toEqual([["shop", 10], ["long", 9], ["tiny", 4], ["pages", 0]]);
    expect(JSON.stringify(r.breakdowns)).not.toMatch(/secret|tiny\.example/);
    // Pages of the app without visits are listed; its sources are pageviews and do not mix with visits.
    expect(r.breakdowns.page!.find((p) => p.value === "/")!.count).toBe(9 + 7);
    expect(r.breakdowns.source!.find((s) => s.value === "Google")!.count).toBe(4);
    expect((await ok<EventReport>(`event?${THREE}&name=signup`)).values).toEqual([{ value: "github", count: 3 }, { value: "email", count: 2 }]);
  });
  it("counts an empty range as too small without naming anyone", async () => {
    const r = await report("app=shop&from=2026-12-16&to=2026-12-18");
    expect(r).toMatchObject({ totals: zero, tooSmall: [], basis: "pageviews", breakdowns: { app: [], page: null } });
    expect(r.series).toHaveLength(3);
  });
  it("measures an app that counts nothing but events by those", async () => {
    await register("events", having({ page: "off", source: "off", campaign: "off", country: "off", client: "off", time: "off", visitor: "off" }));
    await put("events", ["event", "2026-12-19", "signup/email", { count: 2 }], ["event", "2026-12-20", "signup/email", { count: 3 }]);
    const r = await report("app=events&from=2026-12-19&to=2026-12-20");
    expect(r).toMatchObject({ totals: { ...zero, events: 5 }, tooSmall: [], live: null, firstDay: "2026-12-19", breakdowns: { event: [{ value: "signup", count: 5 }], page: [] } });
    expect((await ok<Breakdown>("breakdown?app=events&from=2026-12-19&to=2026-12-20&dim=event")).rows).toEqual([{ value: "signup", count: 5 }]);
    expect((await ok<Breakdown>("breakdown?app=events&from=2026-12-19&to=2026-12-20&dim=page")).rows).toEqual([]);
    expect((await report("app=events&from=2026-12-20&to=2026-12-20")).breakdowns.event).toBeNull();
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
      ["2026-09-24", "2026-12-22", "2026-06-25 2026-09-22"],
    ] as const) {
      const p = previousPeriod({ from, to });
      expect(`${p.from} ${p.to}`, `${from} ${to}`).toBe(before);
    }
  });
  it("cuts the last earlier day at the full hour nearest to now", async () => {
    const at = (time: string) => comparisonOf({ from: "2026-12-21", to: "2026-12-22" }, new Date(`2026-12-22T${time}:00Z`)).until;
    expect(["00:10", "00:30", "07:29", "07:30", "23:45"].map(at)).toEqual(["00:00", "01:00", "07:00", "08:00", "24:00"]);
    expect(comparisonOf({ from: "2026-12-20", to: "2026-12-21" }, NOW).until).toBeNull();
    const visits = async (time: string) => (await report("app=shop&from=2026-12-20&to=2026-12-22", new Date(`2026-12-22T${time}:00Z`))).previous!.visits;
    expect(await visits("00:10")).toBe(2);
    expect(await visits("15:29")).toBe(5);
    expect(await visits("15:30")).toBe(14);
    // A finished range counts whole days.
    expect((await report("app=shop&from=2026-12-20&to=2026-12-22", new Date("2026-12-23T00:10:00Z"))).previous!.visits).toBe(14);
  });
  it("gives none when the earlier period began before the first count", async () => {
    // The first count was on the 13th and this period would start on the 12th.
    const early = await report("app=shop&from=2026-12-19&to=2026-12-21");
    expect([early.previous, early.previousSeries]).toEqual([null, null]);
    expect(early.comparison).toEqual({ from: "2026-12-12", to: "2026-12-14", until: null });
    expect((await ok<EventReport>("event?app=shop&from=2026-12-19&to=2026-12-21&name=download")).previous).toBeNull();
    const empty = await report(`app=openfea&${TODAY}`);
    expect(empty).toMatchObject({ totals: zero, firstDay: null, previous: null, previousSeries: null, live: null });
  });
  it("does not count a new app's visits as growth when all apps are shown", async () => {
    // A day with no counts of the apps above.
    const RANGE = "from=2026-11-10&to=2026-11-11",
      late = new Date("2026-11-11T23:50:00Z"),
      visit = (day: string): Row => ["hour", day, "10", { count: 1, visitors: 1, visits: 1 }];
    for (const app of ["old", "ended", "fresh"]) await register(app);
    await put("old", visit("2026-11-01"), visit("2026-11-04"), visit("2026-11-11"));
    // First counted inside the earlier period and silent since: left out of it.
    await put("ended", visit("2026-11-04"));
    expect((await report(RANGE, late)).previous).toMatchObject({ visits: 1 });
    expect((await report(RANGE, late)).previousSeries!.map((p) => p.visits)).toEqual([0, 1]);
    await put("fresh", visit("2026-11-11"));
    expect(await report(RANGE, late)).toMatchObject({ previous: null, previousSeries: null, totals: { visits: 2 } });
    // On the overview each app is judged alone.
    const { apps } = await ok<Overview>(`overview?${RANGE}`, late);
    expect(["old", "ended", "fresh"].map((id) => apps.find((a) => a.id === id)!.previous?.visits ?? null)).toEqual([1, null, null]);
  });
  it("compares an app that was silent in the earlier period with zero", async () => {
    await register("back");
    await put("back", ["hour", "2026-05-01", "10", { count: 1 }], ["hour", "2026-12-21", "10", { count: 1, visitors: 1, visits: 1 }]);
    // Deleting the old row does not move the first day.
    await db.prepare("DELETE FROM counts WHERE app='back' AND day='2026-05-01'").run();
    const r = await report("app=back&from=2026-12-20&to=2026-12-21");
    expect(r).toMatchObject({ previous: zero, firstDay: "2026-12-21" });
    expect(r.previousSeries!.map((p) => p.visits)).toEqual([0, 0]);
  });
});

describe("retention", () => {
  const FIRST = "2024-11-22";
  beforeAll(async () => {
    await register("ancient");
    await put(
      "ancient",
      ...[dayAfter(FIRST, -91), dayAfter(FIRST, -1), FIRST, dayAfter(FIRST, 1), dayAfter(FIRST, 7)].flatMap((day): Row[] => [
        ["hour", day, "10", { count: 6, visitors: 6, visits: 6 }],
        ["page", day, `/${day}`, { count: 6, visits: 6 }],
        ["event", day, "signup", { count: 1 }],
      ]),
    );
  });
  it("hides expired days before the nightly job has deleted them", async () => {
    expect(firstKeptDay(NOW)).toBe(FIRST);
    const r = await report(`app=ancient&from=${dayAfter(FIRST, -2)}&to=${FIRST}`);
    expect(r).toMatchObject({ totals: { visits: 6, events: 1 }, firstDay: FIRST });
    expect(r.breakdowns.page).toEqual([{ value: `/${FIRST}`, count: 6 }]);
    expect(r.series.map((p) => p.visits)).toEqual([0, 0, 6]);
    const gone = `app=ancient&from=${dayAfter(FIRST, -9)}&to=${dayAfter(FIRST, -1)}`;
    expect(await report(gone)).toMatchObject({ totals: zero, breakdowns: { page: null } });
    expect((await ok<Breakdown>(`breakdown?${gone}&dim=page`)).rows).toBeNull();
    expect((await ok<EventReport>(`event?${gone}&name=signup`)).count).toBe(0);
  });
  it("compares only with a period that is kept whole", async () => {
    const previous = async (day: string) => (await report(`app=ancient&from=${day}&to=${day}`)).previous?.visits ?? null;
    expect(await previous(dayAfter(FIRST, 1))).toBe(6);
    expect(await previous(FIRST)).toBeNull();
    const event = (day: string) => ok<EventReport>(`event?app=ancient&from=${day}&to=${day}&name=signup`);
    expect([(await event(dayAfter(FIRST, 1))).previous, (await event(FIRST)).previous]).toEqual([1, null]);
    const { apps } = await ok<Overview>(`overview?from=${FIRST}&to=${FIRST}`);
    expect(apps.find((a) => a.id === "ancient")).toMatchObject({ totals: { visits: 6 }, previous: null });
  });
});

describe("time in view", () => {
  const hour = (day: string, visits: number, seconds: number): Row => ["hour", day, "10", { count: visits, visitors: visits, visits, seconds }];
  const mean = async (app: string, from: string, to = from) => (await report(`app=${app}&from=${from}&to=${to}`)).totals.timeInView;
  it("is a mean only over days on which time and visits come from the same visitors", async () => {
    await register("timed", having({ time: "off" }));
    // Time is counted from the 11th on; during the 13th that changes to everyone with visits only after a yes.
    await save("timed", 2, "2026-12-11T00:00:00Z", presetPolicy("visits"));
    await save("timed", 3, "2026-12-13T09:00:00Z", having({ visitor: "ask" }));
    // Planned, then replaced before its time came: never applied.
    await save("timed", 4, "2026-12-15T00:00:00Z", having({ time: "off", visitor: "off" }));
    await save("timed", 5, "2026-12-14T00:00:00Z", presetPolicy("ask"));
    await put("timed", hour("2026-12-10", 30, 0), hour("2026-12-11", 10, 200), hour("2026-12-12", 10, 400), hour("2026-12-13", 1, 9000), hour("2026-12-15", 2, 20));
    expect(await mean("timed", "2026-12-10")).toBeNull();
    expect(await mean("timed", "2026-12-10", "2026-12-12")).toBe(30);
    expect(await mean("timed", "2026-12-13")).toBeNull();
    expect(await mean("timed", "2026-12-11", "2026-12-13")).toBe(30);
    expect(await mean("timed", "2026-12-15")).toBe(10);
  });
  it("is unknown when nothing was measured", async () => {
    expect(await mean("shop", "2026-12-20")).toBeNull();
  });
});

describe("event", () => {
  it("counts one event with its values by day", async () => {
    const e = await ok<EventReport>(`event?app=shop&${THREE}&name=signup`);
    expect(e).toEqual({
      query: { app: "shop", from: "2026-12-20", to: "2026-12-22" },
      name: "signup",
      granularity: "day",
      count: 5,
      previous: 2,
      comparison: { from: "2026-12-13", to: "2026-12-15", until: null },
      series: [{ at: "2026-12-20", count: 0 }, { at: "2026-12-21", count: 1 }, { at: "2026-12-22", count: 4 }],
      previousSeries: [{ at: "2026-12-13", count: 0 }, { at: "2026-12-14", count: 0 }, { at: "2026-12-15", count: 2 }],
      values: [{ value: "github", count: 3 }, { value: "email", count: 2 }],
      receivedAt: NOW.toISOString(),
    });
  });
  it("tells an event without values from one that was never counted here", async () => {
    expect(await ok<EventReport>(`event?app=shop&${THREE}&name=download`)).toMatchObject({ count: 2, previous: 5, values: [] });
    expect(await ok<EventReport>(`event?app=shop&${THREE}&name=signup-start`)).toMatchObject({ count: 7, values: [] });
    expect(await ok<EventReport>(`event?app=shop&${THREE}&name=sign`)).toMatchObject({ count: 0, previous: 0, values: [] });
  });
  it("shows nothing of an event that only a small app sent, and does not add a small app's to the others'", async () => {
    await put("tiny", ["event", "2026-12-21", "fax/sent", { count: 1 }]);
    expect(await ok<EventReport>(`event?${THREE}&name=fax`)).toMatchObject({ count: null, series: [], values: null });
    const before = await ok<EventReport>(`event?${THREE}&name=signup`),
      list = await ok<Breakdown>(`breakdown?${THREE}&dim=event`);
    expect(before.count).toBe(list.rows!.find((r) => r.value === "signup")!.count);
  });
});

describe("overview", () => {
  it("lists every registered app with the numbers of its own report", async () => {
    const o = await ok<Overview>(`overview?${THREE}`);
    expect(o).toMatchObject({ from: "2026-12-20", to: "2026-12-22", granularity: "day", comparison: { until: "15:00" } });
    expect(o.apps.map((a) => a.id)).toEqual((await readApps(db, NOW)).map((a) => a.id));
    for (const range of [THREE, TODAY]) {
      const { apps } = await ok<Overview>(`overview?${range}`);
      for (const app of apps) {
        const { totals, previous, series, live } = await report(`app=${app.id}&${range}`);
        expect(app).toEqual({ id: app.id, totals, previous, series, live });
      }
    }
  });
});

describe("live", () => {
  const slot = (time: string) => (Number(time.slice(0, 2)) * 60 + Number(time.slice(3))) / 5;
  let made = 0;
  const seen = (app: string, time: string, day = "2026-12-22") =>
    db.prepare("INSERT INTO seen(day,app,visitor,slot) VALUES(?,?,?,?)").bind(day, app, String(++made).padStart(32, "0"), slot(time)).run();
  it("counts visitors of this and the last five minutes, for at most half a minute from memory", async () => {
    const now = new Date("2026-12-22T15:32:00Z"),
      later = (seconds: number) => new Date(now.getTime() + seconds * 1000);
    await seen("shop", "15:30");
    await seen("shop", "15:25");
    await seen("shop", "15:20");
    await seen("shop", "15:30", "2026-12-21");
    await seen("tiny", "15:30");
    expect(await ok<Live>("live?app=shop", now)).toEqual({ visitors: 2, receivedAt: now.toISOString() });
    await seen("shop", "15:30");
    expect((await ok<Live>("live?app=shop", later(29))).visitors).toBe(2);
    expect((await ok<Live>("live?app=shop", later(30))).visitors).toBe(3);
    // The answer for all apps also serves each of them.
    expect((await ok<Live>("live", later(60))).visitors).toBe(4);
    await seen("tiny", "15:30");
    expect((await ok<Live>("live?app=tiny", later(80))).visitors).toBe(1);
    expect((await report(`app=shop&${THREE}`, later(80))).live).toBe(3);
    // Three minutes past midnight nobody of the day before is left.
    expect((await ok<Live>("live?app=shop", new Date("2026-12-23T00:03:00Z"))).visitors).toBe(0);
  });
  it("is unknown where visitors are not counted, not zero", async () => {
    expect((await ok<Live>("live?app=pages")).visitors).toBeNull();
    const { apps } = await ok<Overview>(`overview?${TODAY}`, new Date("2026-12-22T18:00:00Z"));
    expect(apps.find((a) => a.id === "pages")!.live).toBeNull();
    expect(apps.find((a) => a.id === "shop")!.live).toBe(0);
    // A later version that already applies decides.
    await register("turned", presetPolicy("visits"));
    await save("turned", 2, "2026-12-22T15:00:00Z", presetPolicy("pages"));
    await save("turned", 3, "2026-12-23T00:00:00Z", presetPolicy("visits"));
    expect((await ok<Live>("live?app=turned")).visitors).toBeNull();
    expect((await ok<Live>("live?app=turned", new Date("2026-12-23T00:00:10Z"))).visitors).toBe(0);
  });
});

describe("what a report reads", () => {
  type Meta = { rows_read: number };
  /** The database, adding up what its batches read. */
  function measured() {
    const seen = { statements: 0, batches: 0, rows: 0 };
    const batch = async (statements: D1PreparedStatement[]) => {
      const results = await db.batch(statements);
      seen.batches++;
      seen.statements += statements.length;
      seen.rows += results.reduce((n, r) => n + (r.meta as unknown as Meta).rows_read, 0);
      return results;
    };
    return { seen, db: { prepare: (sql: string) => db.prepare(sql), batch } as unknown as D1Database };
  }
  beforeAll(async () => {
    // A busy site: 70 days with every hour, 40 pages and 10 rows of each other kind.
    await register("busy");
    const add = (kind: string, values: number, value: string) =>
      db
        .prepare(
          `WITH RECURSIVE d(n) AS (SELECT 0 UNION ALL SELECT n+1 FROM d WHERE n<69), v(i) AS (SELECT 0 UNION ALL SELECT i+1 FROM v WHERE i<?2-1)
            INSERT INTO counts(app,kind,day,value,count,visits) SELECT 'busy',?1,date('2026-12-22','-'||n||' days'),${value},1,1 FROM d,v`,
        )
        .bind(kind, values)
        .run();
    await add("hour", 24, "printf('%02d',i)");
    await add("page", 40, "'/'||i");
    for (const kind of ["source", "campaign", "client"]) await add(kind, 10, "'a/b/'||i");
    await add("country", 10, "'A'||char(65+i)");
    await add("event", 10, "'signup/'||i");
    await db.prepare("UPDATE apps SET first_day='2026-10-14' WHERE id='busy'").run();
  });
  const MONTH = { app: "busy", from: "2026-11-23", to: "2026-12-22" };
  it("reads the range and its comparison once, in one batch", async () => {
    const m = measured(),
      r = await readReport(m.db, MONTH, NOW);
    expect(r!.totals.visits).toBe(30 * 24);
    expect(r!.previous!.visits).toBe(29 * 24 + 15);
    expect(m.seen).toMatchObject({ batches: 1, statements: 6 });
    // 30 days of everything and 30 earlier days of hours and events. Grouping reads each row again.
    const stored = 30 * (24 + 40 + 5 * 10) + 30 * (24 + 10);
    expect(m.seen.rows).toBeGreaterThanOrEqual(stored);
    expect(m.seen.rows).toBeLessThan(stored * 2 + 300);
  });
  it("reads no pages for the overview", async () => {
    const m = measured();
    await readOverview(m.db, MONTH, NOW);
    expect(m.seen).toMatchObject({ batches: 1 });
    // Hours and events of two months, read and grouped, and a little for the other apps.
    expect(m.seen.rows).toBeLessThan(2 * 30 * (24 + 10) * 2 + 500);
  });
});

describe("apps for agents", () => {
  it("says what each collects and when it last counted a page", async () => {
    await register("mixed", { ...having({ country: "off" }), events: { signup: { who: "ask", says: "you sign up", values: ["email"] }, download: { who: "all", says: "you download" } } });
    await put("mixed", ["hour", "2026-12-20", "07", { count: 2 }], ["hour", "2026-12-20", "09", { count: 1 }], ["hour", "2026-12-21", "01", { seconds: 30 }]);
    const apps = await readApps(db, NOW),
      of = (id: string) => apps.find((a) => a.id === id)!;
    expect(of("mixed")).toEqual({
      id: "mixed",
      name: "mixed",
      hosts: [],
      collecting: true,
      lastSeen: "2026-12-20T09:00:00Z",
      collects: {
        preset: "custom",
        fields: { page: "all", source: "all", campaign: "all", country: "off", client: "all", time: "all", visitor: "all" },
        events: [{ name: "signup", who: "ask", values: ["email"] }, { name: "download", who: "all" }],
      },
    });
    expect([of("shop").collects.preset, of("pages").collects.preset, of("openfea").collects.preset, of("openfea").lastSeen]).toEqual(["visits", "pages", "none", null]);
    // Not the change that is still to come.
    expect(of("turned").collects.preset).toBe("pages");
  });
});

describe("rows from elsewhere", () => {
  const app = (id: string): AppInput => ({ id, since: "2026-12-01", firstDay: "2026-12-01", live: 1, rules: [{ starts: 0, visitor: "all", time: "all" }] });
  const hour = (id: string, day: string, hour: number | null, visits: number): HourRow => ({ app: id, day, hour, count: visits, visitors: visits, visits, engaged: 0, seconds: 0 });
  const page = (id: string, count: number): ValueRow => ({ app: id, kind: "page", value: `/${id}`, count, visits: count, visitors: 0 });
  const input = {
    now: NOW,
    apps: [app("a"), app("b")],
    current: { hours: [hour("a", "2026-12-22", null, 6), hour("b", "2026-12-22", 3, 7), hour("ghost", "2026-12-22", 3, 50)], values: [page("a", 6), page("b", 7), page("ghost", 50)] },
    previous: { hours: [hour("a", "2026-12-15", 14, 1), hour("a", "2026-12-15", 15, 2), hour("ghost", "2026-12-15", 1, 50)], values: [] },
  };
  it("never shows an app that is not registered or not asked for", () => {
    const all = buildReport({ ...input, query: { app: "all", from: "2026-12-21", to: "2026-12-22" } });
    expect(all).toMatchObject({ totals: { visits: 13 }, previous: { visits: 1 }, live: 2 });
    expect(all.breakdowns.page!.map((p) => p.value)).toEqual(["/b", "/a"]);
    const one = buildReport({ ...input, query: { app: "a", from: "2026-12-21", to: "2026-12-22" } });
    expect(one).toMatchObject({ totals: { visits: 6 }, live: 1, breakdowns: { page: [{ value: "/a", count: 6 }], app: [{ value: "a" }] } });
  });
});

describe("requests", () => {
  it("explains invalid input", async () => {
    for (const query of [
      "report?from=2026-09-01&to=2026-12-22",
      "report?from=2026-12-22&to=2026-12-23",
      "report?from=2026-12-22&to=2026-12-01",
      "report?from=2026-02-30&to=2026-03-01",
      "report?app=Shop",
      "report?app=shop&app=tiny",
      "report?app=shop&debug=1",
      // How the release of OpenZCAD used to be asked for. Ignoring it would answer with Beta's numbers.
      "report?app=openzcad&channel=stable",
      "report?dim=page",
      "breakdown?app=shop",
      "breakdown?dim=person",
      "breakdown?dim=exit",
      "breakdown?dim=page&limit=0",
      "breakdown?dim=page&limit=501",
      "breakdown?dim=page&limit=1e2",
      "event?app=shop",
      "event?name=Signup",
      "event?name=signup/email",
      "event?name=a&name=b",
      "overview?app=shop",
      "live?from=2026-12-22",
      "live?app=%27",
    ]) {
      const { status, body } = await get(query);
      expect([query, status]).toEqual([query, 400]);
      expect(body.error).toMatch(/^\S.{15,}\.$/);
    }
    expect((await get("report?app=shop&debug=1")).body.error).toContain("app, from, to, each once");
    expect((await get("breakdown?dim=page&debug=1")).body.error).toContain("app, from, to, dim, limit, each once");
  });
  it("refuses filters instead of ignoring them", async () => {
    for (const name of ["report?", "breakdown?dim=page&", "event?name=signup&", "overview?"]) {
      const { status, body } = await get(`${name}f=country:DE`);
      expect([name, status, body.error]).toEqual([name, 400, expect.stringContaining("Filters are not available")]);
    }
  });
  it("answers 404 for unknown apps and paths and 405 for writes", async () => {
    for (const path of ["report?app=ghost", "breakdown?app=ghost&dim=page", "event?app=ghost&name=signup", "live?app=ghost"])
      expect(await get(path)).toEqual({ status: 404, body: { error: "Unknown app" } });
    for (const path of ["", "nope", "report/", "report/x", "toString", "audience", "audience?app=shop"]) expect((await get(path)).status).toBe(404);
    for (const method of ["POST", "PUT", "DELETE"]) expect((await get("report", NOW, { method })).status).toBe(405);
  });
  it("defaults to all apps and the last 30 days", async () => {
    const { query } = await report("");
    expect(query).toEqual({ app: "all", from: "2026-11-23", to: "2026-12-22" });
    expect(parseQuery(new URLSearchParams(queryParams(query).toString()), [], NOW)).toEqual(query);
  });
});
