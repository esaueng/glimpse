// The demo computes everything from one set of invented visits. These checks hold it to the
// rules of the real API, so what people try in the demo is what they get.
import { describe, expect, it, vi } from "vitest";
import {
  BASIC_DIMENSIONS,
  BREAKDOWN_LIMIT,
  BREAKDOWN_MAX,
  parseQuery,
  previousPeriod,
  queryParams,
  SITE_KEY,
  type Dimension,
  type Filter,
  type Query,
} from "../src/analytics/contract";
import { DAY, isoDay } from "../src/dates";
import { DEMO_DAYS, demoAnalytics } from "../web/analytics/demo";

const now = new Date("2026-12-22T15:20:00Z"),
  day = (ago: number) => isoDay(new Date(now.getTime() - ago * DAY)),
  client = demoAnalytics(now),
  query = (app = "all", days = 30, filters: Filter[] = []): Query => ({ app, from: day(days - 1), to: day(0), filters }),
  total = <K extends string>(rows: { [key in K]: number }[], key: K) => rows.reduce((n, r) => n + r[key], 0);

describe("demo analytics", () => {
  it("covers six apps, 180 days and is the same every time", async () => {
    const apps = await client.apps();
    expect(apps).toHaveLength(6);
    expect(new Set(apps.map((a) => a.color)).size).toBe(6);
    expect(apps.every((a) => SITE_KEY.test(a.siteKey))).toBe(true);
    expect(apps.some((a) => !a.detailed)).toBe(true);
    expect(apps.some((a) => a.lastSeen === null)).toBe(true);
    const report = await client.report(query());
    expect(report.firstDay).toBe(day(DEMO_DAYS - 1));
    expect(DEMO_DAYS).toBeGreaterThanOrEqual(180);
    expect(await demoAnalytics(now).report(query())).toEqual(report);
  });

  it("generates only when a page asks", async () => {
    const random = vi.spyOn(Math, "imul");
    const lazy = demoAnalytics(now);
    await lazy.apps();
    expect(random).not.toHaveBeenCalled();
    await lazy.report(query());
    expect(random).toHaveBeenCalled();
    random.mockRestore();
  });

  it.each([query(), query("openzcad", 7), query("studio", 90, [{ dim: "device", value: "Mobile" }]), query("all", 30, [{ dim: "page", value: "/" }])])(
    "adds up: the daily series gives the totals ($app, $from)",
    async (q) => {
      expect(parseQuery(queryParams(q), [], now)).toEqual(q);
      const r = await client.report(q);
      expect(r.granularity).toBe("day");
      expect(r.series.map((p) => p.at)).toEqual([...new Set(r.series.map((p) => p.at))].sort());
      expect(r.series[0]!.at).toBe(q.from);
      expect(r.series.at(-1)!.at).toBe(q.to);
      for (const key of ["visitors", "visits", "pageviews"] as const) expect(total(r.series, key)).toBe(r.totals[key]);
      expect(r.totals.visits).toBeGreaterThan(0);
      expect(r.totals.visitors).toBeLessThanOrEqual(r.totals.visits);
      // The earlier line has whole days; the earlier total stops at the time it is today.
      expect(r.comparison).toEqual({ ...previousPeriod(q), until: "15:20" });
      if (r.previousSeries) {
        const last = r.previousSeries.at(-1)!.visits;
        expect(total(r.previousSeries, "visits")).toBeGreaterThanOrEqual(r.previous!.visits);
        expect(total(r.previousSeries, "visits") - last).toBeLessThanOrEqual(r.previous!.visits);
      }
    },
  );

  it("counts a single day by hour, up to the current one", async () => {
    const today = await client.report(query("all", 1));
    expect(today.granularity).toBe("hour");
    expect(today.series).toHaveLength(16);
    expect(today.series.at(-1)!.at).toBe("2026-12-22T15");
    expect(total(today.series, "visits")).toBe(today.totals.visits);
    expect(total(today.series, "pageviews")).toBe(today.totals.pageviews);
    // Someone active in two hours counts in both.
    expect(total(today.series, "visitors")).toBeGreaterThanOrEqual(today.totals.visitors);
    const before = await client.report({ ...query(), from: day(1), to: day(1) });
    expect(before.series).toHaveLength(24);
    expect(before.totals).toEqual(today.previous);
    // The day before is over, so its line runs to midnight.
    expect(today.previousSeries).toHaveLength(24);
    expect(today.previousSeries).toEqual(before.series);
  });

  it("overview, report and lists agree", async () => {
    const [all, overview] = await Promise.all([client.report(query()), client.overview(query())]);
    expect(overview.apps).toHaveLength(6);
    for (const key of ["visitors", "visits", "pageviews", "events"] as const)
      expect(overview.apps.reduce((n, a) => n + a.totals[key], 0)).toBe(all.totals[key]);
    for (const row of all.breakdowns.app) {
      const one = await client.report(query(row.value));
      expect(one.totals).toMatchObject({ visitors: row.visitors, visits: row.count, bounceRate: row.bounceRate });
      expect(overview.apps.find((a) => a.id === row.value)!.totals).toEqual(one.totals);
    }
    expect(overview.apps.reduce((n, a) => n + a.live, 0)).toBe(all.live);
    expect((await client.live("all")).visitors).toBe(all.live);
  });

  it.each(BASIC_DIMENSIONS)("a %s row leads to the visits it counted", async (dim) => {
    const all = await client.report(query()),
      { rows, truncated } = await client.breakdown(query(), dim, BREAKDOWN_MAX);
    expect(truncated).toBe(false);
    expect(all.breakdowns[dim]).toEqual(rows.slice(0, BREAKDOWN_LIMIT));
    expect(rows.map((r) => r.visitors)).toEqual(rows.map((r) => r.visitors).sort((a, b) => b - a));
    const row = rows[0]!,
      filtered = await client.report(query("all", 30, [{ dim, value: row.value }]));
    expect(filtered.totals.visitors).toBe(row.visitors);
    expect(filtered.totals.visitors).toBeLessThanOrEqual(all.totals.visitors);
    expect(filtered.breakdowns[dim]).toEqual([row]);
    // A page or event filter counts only that page's views or that event.
    expect(filtered.totals[dim === "page" ? "pageviews" : dim === "event" ? "events" : "visits"]).toBe(row.count);
  });

  it("narrows with every further filter and says when a list is cut", async () => {
    const filters: Filter[] = [
      { dim: "country", value: "US" },
      { dim: "device", value: "Desktop" },
      { dim: "source", value: "Google" },
    ];
    let last = Infinity;
    for (let n = 0; n <= filters.length; n++) {
      const { totals } = await client.report(query("all", 30, filters.slice(0, n)));
      expect(totals.visits).toBeLessThan(last);
      expect(totals.visits).toBeGreaterThan(0);
      last = totals.visits;
    }
    expect((await client.report(query("all", 30, [{ dim: "country", value: "AQ" }]))).totals).toMatchObject({ visits: 0, bounceRate: null });
    expect(await client.breakdown(query(), "page", 3)).toMatchObject({ truncated: true, rows: { length: 3 } });
  });

  it("compares only with an earlier period it holds in full", async () => {
    expect((await client.report(query("all", 30))).previous).not.toBeNull();
    // Opted-in visits lose their details after 90 days but still count.
    expect((await client.report(query("openzcad", 90))).previous).not.toBeNull();
    // What needs those details has nothing complete before the past 90 days.
    const german: Filter[] = [{ dim: "language", value: "de-DE" }];
    expect((await client.report(query("openzcad", 90, german))).previous).toBeNull();
    expect((await client.report(query("openzcad", 30, german))).previous).not.toBeNull();
    expect((await client.report(query("field-guide", 90))).previous).not.toBeNull();
    expect((await client.report(query("unit-converter"))).firstDay).toBeNull();
    expect((await client.report(query("unit-converter"))).previous).toBeNull();
    // On the overview too, and all apps together still compare over the longest range.
    const { apps } = await client.overview(query("all", 90));
    expect(apps.filter((a) => a.previous === null).map((a) => a.id)).toEqual(["unit-converter"]);
    expect((await client.report(query("all", 90))).previous!.visits).toBe(apps.reduce((n, a) => n + (a.previous?.visits ?? 0), 0));
  });

  it("compares by the day an app was added, not by its oldest visit", async () => {
    const mine = demoAnalytics(now),
      { from } = (await mine.report(query("openzcad"))).comparison!;
    const compared = async (createdAt: string) => {
      // The pages cannot change this day; here it stands for an app with another history.
      await mine.updateApp("openzcad", { createdAt } as never);
      const { apps } = await mine.overview(query());
      return [(await mine.report(query("openzcad"))).previous, apps.find((a) => a.id === "openzcad")!.previous].map((p) => p !== null);
    };
    expect(await compared(`${from}T12:00:00.000Z`)).toEqual([true, true]);
    expect(await compared(new Date(Date.parse(from) + DAY).toISOString())).toEqual([false, false]);
  });

  it("describes opted-in visitors only", async () => {
    const [report, a] = await Promise.all([client.report(query("openzcad")), client.audience(query("openzcad"))]);
    expect(a.visits).toBe(report.detailedVisits);
    expect(a.allVisits).toBe(report.totals.visits);
    expect(a.visits).toBeLessThan(a.allVisits);
    expect(a.frequency.reduce((n, f) => n + f.people, 0)).toBe(a.people);
    expect(a.retention.reduce((n, c) => n + c.size, 0)).toBe(a.people - a.returning);
    for (const c of a.retention) {
      expect(c.weeks[0]).toBe(c.size);
      expect(Math.max(...c.weeks)).toBe(c.size);
    }
    expect(total(a.breakdowns.screen, "count")).toBe(a.visits);
    expect(a.journeys).toHaveLength(20);
    expect(a.journeys.map((j) => j.started)).toEqual(a.journeys.map((j) => j.started).sort().reverse());
    expect(a.journeys.every((j) => /^Visitor [0-9a-f]{4}$/.test(j.person))).toBe(true);
    expect(a.properties.length).toBeGreaterThan(0);
    for (const p of a.properties) expect(p.total).toBeGreaterThanOrEqual(total(p.values, "count"));
    expect(a.returningKnown).toBe(true);
    // Nothing before the longest range is kept, so new and returning people look the same.
    expect((await client.audience(query("openzcad", 90))).returningKnown).toBe(false);
    const guide = await client.audience(query("field-guide"));
    expect(guide).toMatchObject({ visits: 0, people: 0, journeys: [], retention: [] });
    // Under an event filter, properties are that event's alone.
    const event = a.properties[0]!.event,
      only = await client.audience(query("openzcad", 30, [{ dim: "event", value: event }]));
    expect(only.properties).toEqual(a.properties.filter((p) => p.event === event));
    // Nothing detailed is attached to basic visits.
    for (const dim of ["language", "screen", "version", "region"] as Dimension[])
      expect((await client.breakdown(query("field-guide"), dim, 10)).rows).toEqual([]);
  });

  it("keeps registry changes in memory", async () => {
    const mine = demoAnalytics(now),
      made = await mine.createApp({ name: "Recipe Box", hosts: ["recipes.example.com"] });
    expect(made).toMatchObject({ id: "recipe-box", collecting: true, lastSeen: null, builtin: false });
    expect(made.siteKey).toMatch(SITE_KEY);
    expect((await mine.createApp({ name: "Recipe Box", hosts: [] })).id).toBe("recipe-box-2");
    expect((await mine.updateApp("recipe-box", { name: "Recipes" })).name).toBe("Recipes");
    expect((await mine.rotateKey("recipe-box")).siteKey).not.toBe(made.siteKey);
    await mine.deleteApp("recipe-box");
    expect((await mine.apps()).some((a) => a.id === "recipe-box")).toBe(false);
    expect(await client.apps()).toHaveLength(6);
  });

  it("stops when the page has moved on", async () => {
    const gone = AbortSignal.abort();
    await expect(client.report(query(), gone)).rejects.toThrow();
  });
});
