// @vitest-environment node
// The analytics pages as static HTML, and the wording and number formats they use.
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { comparisonOf, type AppConfig, type Overview, type Query, type Report, type Totals } from "../src/analytics/contract";
import { DAY, isoDay } from "../src/dates";
import { AudienceReport, heat, Retention } from "../web/analytics/AudiencePage";
import { demoAnalytics } from "../web/analytics/demo";
import { EventDetail, EventList, eventMetrics } from "../web/analytics/EventsPage";
import { change, comparedWith, countryName, duration, languageName, oneDecimal, pointLabel, pointTitle, rangeLabel, share, toggleFilter, valueLabel } from "../web/analytics/format";
import { liveAnalytics } from "../web/analytics/live";
import { arrange, combine, combinePrevious, combineSeries, OverviewContent } from "../web/analytics/OverviewPage";
import { EmptyState, LoadError, measured, Metrics, mixesApps, RankRows, searchRows, SetUp, Toolbar } from "../web/analytics/parts";
import { isPartial, TrafficPage, trafficMetrics, TrafficReport, unfinishedDay } from "../web/analytics/TrafficPage";
import { axisLabels, scale, TrendChart } from "../web/analytics/TrendChart";
import type { Loaded } from "../web/data";
import { demoStats } from "../web/demo-data";

const now = new Date("2026-12-22T15:20:00Z"),
  day = (ago: number) => isoDay(new Date(now.getTime() - ago * DAY)),
  client = demoAnalytics(now),
  apps = await client.apps(),
  range = { from: day(29), to: day(0) },
  query = (app = "all", filters: Query["filters"] = []): Query => ({ app, ...range, filters }),
  html = (node: ReactElement) => renderToStaticMarkup(node),
  text = (node: ReactElement) => html(node).replace(/<[^>]+>/g, " ").replace(/\s+/g, " "),
  nothing = () => {},
  page = { client, apps, setFilters: nothing, navigate: nothing, openDay: nothing, filters: [] as Query["filters"] },
  events = { event: null, setEvent: nothing, refreshApps: nothing };

describe("formats", () => {
  it("writes durations", () => {
    expect([null, 0, 42.4, 59.6, 185, 3600, 5000].map(duration)).toEqual(["—", "0s", "42s", "1m 00s", "3m 05s", "1h 00m", "1h 23m"]);
  });
  it("writes shares without false precision", () => {
    expect([share(0, 10), share(1, 3), share(1, 30), share(1, 9000), share(5, 0), share(3, 3)]).toEqual(["0%", "33%", "3.3%", "<0.1%", "—", "100%"]);
  });
  it("describes a change and whether it is good", () => {
    expect(change(112, 100)).toEqual({ direction: "up", text: "12%", good: true });
    expect(change(80, 100)).toEqual({ direction: "down", text: "20%", good: false });
    expect(change(1004, 1000)).toEqual({ direction: "same", text: "About the same", good: null });
    // Rates move in points, and a falling bounce rate is the good direction.
    expect(change(0.4, 0.43, { points: true, better: "down" })).toEqual({ direction: "down", text: "3 pts", good: true });
    expect(change(0.44, 0.43, { points: true, better: "down" })).toMatchObject({ text: "1 pt", good: false });
    // Nothing to compare with, or a rise from zero, has no percentage.
    expect([change(5, null), change(5, undefined), change(5, 0), change(null, 5)]).toEqual([null, null, null, null]);
  });
  it("names countries, languages, regions and screens, and leaves unknown codes readable", () => {
    expect(countryName("DE")).toBe("Germany");
    expect(countryName("T1")).toBe("Tor network");
    expect(countryName("XX")).toBe("Unknown");
    expect(countryName("not a code")).toBe("not a code");
    expect(languageName("de")).toBe("German");
    expect(languageName("not a tag")).toBe("not a tag");
    expect(valueLabel("region", "US-CA")).toBe("United States · CA");
    expect(valueLabel("region", "Bavaria")).toBe("Bavaria");
    expect(valueLabel("screen", "xl")).toBe("1440 px and wider");
    expect(valueLabel("app", "studio", apps)).toBe("Studio Website");
    expect(valueLabel("page", "/pricing")).toBe("/pricing");
  });
  it("labels days and hours in UTC", () => {
    expect(pointLabel("2026-12-22")).toBe("Dec 22");
    expect(pointLabel("2026-12-22T09")).toBe("09:00");
    expect(pointTitle("2026-12-22")).toBe("Tue, Dec 22");
    expect(pointTitle("2026-12-22T23")).toBe("Dec 22, 23:00–24:00");
    expect(rangeLabel({ from: "2026-12-22", to: "2026-12-22" })).toBe("Dec 22");
  });
  it("makes a row a switch: add, replace, remove", () => {
    const de = { dim: "country", value: "DE" } as const,
      fr = { dim: "country", value: "FR" } as const,
      mobile = { dim: "device", value: "Mobile" } as const;
    expect(toggleFilter([mobile], de)).toEqual([mobile, de]);
    expect(toggleFilter([mobile, de], fr)).toEqual([mobile, fr]);
    expect(toggleFilter([mobile, de], de)).toEqual([mobile]);
  });
  it("finds rows by the name shown and by the stored value", () => {
    const rows = ["DE", "US"].map((value) => ({ value, visitors: 1, count: 1 }));
    expect(searchRows(rows, "country", "germ").map((r) => r.value)).toEqual(["DE"]);
    expect(searchRows(rows, "country", "us").map((r) => r.value)).toEqual(["US"]);
    expect(searchRows(rows, "country", " ")).toHaveLength(2);
  });
});

describe("comparison", () => {
  it("names the earlier dates and the time they are counted to", () => {
    expect(comparedWith(comparisonOf(range, now))).toMatch(/^Changes are from Oct 19 – Nov 17, counting Nov 17 up to \d\d:\d\d UTC\.$/);
    expect(comparedWith({ from: "2026-12-01", to: "2026-12-07", until: null })).toBe("Changes are from Dec 1 – Dec 7.");
  });
});

describe("TrendChart", () => {
  const points = (values: (number | null)[]) => values.map((value, i) => ({ at: `2026-12-${String(i + 1).padStart(2, "0")}`, value }));
  it("picks round gridlines that cover the data", () => {
    for (const high of [0, 1, 3, 11, 47, 99, 541, 1204, 88_000]) {
      const { top, ticks } = scale([high], true);
      expect(top).toBeGreaterThanOrEqual(high);
      expect(ticks.length).toBeLessThanOrEqual(6);
      expect(ticks.every(Number.isInteger)).toBe(true);
    }
    expect(scale([2.6], false).top).toBeCloseTo(3);
  });
  it("labels the first and the newest day, and even hours", () => {
    expect(axisLabels(30)).toEqual([0, 4, 9, 14, 19, 24, 29]);
    expect(axisLabels(1)).toEqual([0]);
    expect(axisLabels(24, true)).toEqual([0, 4, 8, 12, 16, 20]);
  });
  it("can be read with the keyboard and as a table", () => {
    const out = html(<TrendChart label="Visitors" current={points([3, 0, 9])} previous={points([1, 2, 3])} names={{ current: "Now", previous: "Before" }} partial />);
    expect(out).toContain('role="slider"');
    expect(out).toContain('tabindex="0"');
    expect(out).toMatch(/aria-valuetext="[^"]*Dec 3, so far: 9; previous period/);
    expect(out).toContain("an-line partial");
    expect(out).toContain("<th class=\"numeric\">Previous period</th>");
    expect(out.match(/<tr>/g)).toHaveLength(4);
  });
  it("offers to open a day only where days can be opened", () => {
    const chart = (onPick?: (day: string) => void) => html(<TrendChart label="Visitors" current={points([3, 4])} names={{ current: "Now" }} onPick={onPick} />);
    expect(chart(nothing)).toContain("can-pick");
    expect(chart(nothing)).toMatch(/<button[^>]*><span class="sr-only">Open <\/span>2026-12-01/);
    expect(chart()).not.toContain("can-pick");
    // One day is as far as it goes.
    const hours = [4, 6].map((value, i) => ({ at: `2026-12-22T0${i}`, value }));
    expect(html(<TrendChart label="Visitors" current={hours} names={{ current: "Today" }} onPick={nothing} />)).not.toContain("can-pick");
  });
  it("says so when there is nothing to draw", () => {
    const out = html(<TrendChart label="Visitors" current={points([0, 0])} names={{ current: "Now" }} empty="No visits in this range." />);
    expect(out).toContain("No visits in this range.");
    expect(out).not.toContain('role="slider"');
    expect(out).not.toContain("NaN");
  });
  it("keeps a running day at its full width", () => {
    const hours = [4, 6].map((value, i) => ({ at: `2026-12-22T0${i}`, value }));
    expect(html(<TrendChart label="Visitors" current={hours} names={{ current: "Today" }} partial />)).toContain('aria-valuemax="23"');
  });
  it("survives missing values and a single point", () => {
    for (const values of [[null, 2.1, null], [5]])
      expect(html(<TrendChart label="Depth" whole={false} current={points(values)} names={{ current: "Now" }} partial />)).not.toMatch(/NaN|Infinity/);
  });
});

describe("Traffic", async () => {
  const report = await client.report(query());
  const render = (r: Report, app = "all", filters: Query["filters"] = []) => (
    <TrafficReport report={r} metric="visitors" setMetric={nothing} {...page} app={app} filters={filters} />
  );
  it("shows the totals, one chart and the ranked lists", () => {
    const out = html(render(report)),
      words = text(render(report));
    for (const n of [report.totals.visitors, report.totals.visits, report.totals.pageviews]) expect(out).toContain(n.toLocaleString());
    for (const title of ["Apps", "Sources", "Pages", "Countries", "Devices", "Events"]) expect(out).toContain(`<h2>${title}</h2>`);
    expect(words).toContain("Studio Website");
    expect(words).toContain("counted once per day");
    expect(out.match(/role="slider"/g)).toHaveLength(1);
    expect(out).not.toMatch(/NaN|undefined|Infinity/);
  });
  it("drops the app list for one app and marks the active row", async () => {
    const filters: Query["filters"] = [{ dim: "country", value: "DE" }],
      out = html(render(await client.report(query("openzcad", filters)), "openzcad", filters));
    expect(out).not.toContain("<h2>Apps</h2>");
    expect(out).toMatch(/aria-pressed="true"[^>]*Germany/);
  });
  it("explains an empty selection and shows no invented rates", async () => {
    const filters: Query["filters"] = [{ dim: "country", value: "AQ" }],
      out = html(render(await client.report(query("all", filters)), "all", filters));
    expect(out).toContain("No visits match these filters.");
    expect(out).toContain("—");
    expect(out).not.toMatch(/NaN|>\d+%/);
  });
  it("does not compare a running day with a whole one", async () => {
    const one = await client.report({ ...query(), from: day(0) }),
      name = unfinishedDay(one.query, now);
    expect(name).toBe("Dec 21");
    expect(unfinishedDay({ from: day(1), to: day(1) }, now)).toBeUndefined();
    expect(unfinishedDay(range, now)).toBeUndefined();
    const metrics = trafficMetrics(one, name);
    expect(metrics.every((m) => !m.change)).toBe(true);
    expect(metrics[0]!.note).toBe(`${one.previous!.visitors} on Dec 21`);
    expect(trafficMetrics(report)[0]!.change).toMatchObject({ direction: "up" });
    expect(trafficMetrics({ ...report, previous: null }).every((m) => !m.change)).toBe(true);
  });
  it("knows whether the last point is still being counted", () => {
    expect(isPartial(report.series, now)).toBe(true);
    expect(isPartial(report.series.slice(0, -1), now)).toBe(false);
    expect(isPartial([], now)).toBe(false);
  });
  it("renders the page before its data has arrived", () => {
    const out = html(<TrafficPage {...page} {...events} app="all" {...range} revision={0} onStatus={nothing} demo />);
    expect(out).toContain("Loading traffic");
    expect(out).toContain("Basic · all visitors");
  });
});

describe("Overview", async () => {
  const stats = (level: "basic" | "optional") => demoStats({ app: "all", level, ...range }, now),
    health: Loaded = { basic: stats("basic"), optional: stats("optional") },
    overview = await client.overview(range),
    base = { metric: "visitors" as const, setMetric: nothing, navigate: nothing, inbox: null, ...range },
    off = (o: Overview): Overview => ({
      ...o,
      apps: o.apps.map((a) => ({ ...a, live: 0, previous: null, totals: zero, series: a.series.map((p) => ({ ...p, visitors: 0, visits: 0, pageviews: 0 })) })),
    }),
    never: AppConfig[] = apps.map((a) => ({ ...a, hosts: [], lastSeen: null }));
  const zero: Totals = { visitors: 0, visits: 0, pageviews: 0, events: 0, bounceRate: null, duration: null };

  it("combines apps, weighting rates by visits", () => {
    const a = { ...zero, visitors: 1, visits: 1, bounceRate: 1, duration: 10 },
      b = { ...zero, visitors: 2, visits: 3, bounceRate: 0, duration: 50 };
    expect(combine([a, b, null, zero])).toMatchObject({ visitors: 3, visits: 4, bounceRate: 0.25, duration: 40 });
    expect(combine([null])).toBeNull();
    const all = combineSeries(overview.apps);
    expect(all.reduce((n, p) => n + p.visitors, 0)).toBe(combine(overview.apps.map((x) => x.totals))!.visitors);
  });
  it("compares only when every app with visits has an earlier period", () => {
    expect(combinePrevious(overview.apps)!.visitors).toBe(overview.apps.reduce((n, a) => n + (a.previous?.visitors ?? 0), 0));
    expect(combinePrevious(overview.apps.map((a, i) => (i ? a : { ...a, previous: null })))).toBeNull();
  });
  it("orders apps by visitors and keeps the rest apart", () => {
    const { web, service, waiting } = arrange(apps, overview, health);
    expect(web.map((r) => r.web!.totals.visitors)).toEqual(web.map((r) => r.web!.totals.visitors).sort((a, b) => b - a));
    expect(waiting.map((r) => r.app.id)).toEqual(["unit-converter"]);
    expect(service).toEqual([]);
    expect(web.find((r) => r.app.id === "openzcad")!.health).not.toBeNull();
    expect(web.find((r) => r.app.id === "studio")!.health).toBeNull();
  });
  it("shows visits, health and what is left to set up", () => {
    const words = text(<OverviewContent {...base} overview={overview} apps={apps} health={health} />);
    for (const a of apps) expect(words).toContain(a.name);
    expect(words).toContain("Needs attention");
    expect(words).toContain("Healthy");
    expect(words).not.toMatch(/NaN|undefined/);
  });
  it("works without health data", () => {
    const words = text(<OverviewContent {...base} overview={overview} apps={apps} health={null} />);
    expect(words).toContain("OpenZCAD");
    expect(words).not.toContain("Healthy");
  });
  it("shows the built-in apps' health when no web visit was ever counted", () => {
    const words = text(<OverviewContent {...base} overview={off(overview)} apps={never} health={health} />);
    expect(words).toContain("Start counting visitors");
    expect(words).toContain("API requests");
    expect(words).toContain("OpenLattice3D");
    expect(words).not.toMatch(/NaN|undefined/);
  });
  it("starts from nothing, and copes with one app and with many", () => {
    const empty = { ...overview, apps: [] };
    expect(text(<OverviewContent {...base} overview={empty} apps={[]} health={null} />)).toContain("Add your first app");
    const one = overview.apps.filter((a) => a.id === "studio");
    expect(text(<OverviewContent {...base} overview={{ ...overview, apps: one }} apps={apps.filter((a) => a.id === "studio")} />)).toContain("Studio Website");
    const many = Array.from({ length: 20 }, (_, i) => ({ app: { ...apps[0]!, id: `app-${i}`, name: `App number ${i}` }, web: { ...overview.apps[0]!, id: `app-${i}` } })),
      words = text(<OverviewContent {...base} overview={{ ...overview, apps: many.map((m) => m.web) }} apps={many.map((m) => m.app)} />);
    for (const m of many) expect(words).toContain(m.app.name);
  });
});

describe("Events", async () => {
  const filters: Query["filters"] = [{ dim: "event", value: "Export" }],
    [report, list, chosen, audience] = await Promise.all([
      client.report(query("openzcad")),
      client.breakdown(query("openzcad"), "event", 500),
      client.report(query("openzcad", filters)),
      client.audience(query("openzcad", filters)),
    ]);
  it("lists every event with its conversion rate", () => {
    const out = html(<EventList list={list} total={report.totals.visitors} chosen="Export" onPick={nothing} />);
    for (const r of list.rows) expect(out).toContain(`${r.value}: ${r.visitors.toLocaleString()} visitor`);
    expect(out.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(eventMetrics(report, list.rows.length, true).at(-1)!.value).toBe(`${list.rows.length}+`);
  });
  it("shows an event's trend and properties, and explains what is missing", () => {
    const detail = (more: Partial<Parameters<typeof EventDetail>[0]>) =>
      text(<EventDetail name="Export" report={chosen} total={report.totals.visitors} audience={audience} collectsDetail openApps={nothing} {...more} />);
    expect(detail({})).toContain("format");
    expect(detail({})).toContain("Detailed · opted-in");
    expect(detail({ audience: null, collectsDetail: false })).toContain("Properties need detailed collection, which is off.");
    expect(detail({ audience: { ...audience, properties: [] } })).toContain("None from opted-in visits.");
    // Collected before detailed collection was switched off: still stored, so still shown.
    const kept = detail({ collectsDetail: false, storesDetail: true });
    expect(kept).toContain("format");
    expect(kept).toContain("Detailed collection is off, so nothing new is added.");
    expect(kept).not.toContain("Properties need detailed collection");
    expect(detail({ audience: null, collectsDetail: false, storesDetail: true })).not.toContain("which is off");
    expect(detail({ report: null, audience: null })).toContain("Loading");
    // Shares are of every value, and the ones not listed are named.
    const many = detail({ audience: { ...audience, properties: [{ event: "Export", key: "size", total: 40, values: [{ value: "a", count: 10 }] }] } });
    expect(many).toContain("25%");
    expect(many).toMatch(/Other values\s*30\s*75%/);
  });
});

describe("Audience", async () => {
  const data = await client.audience(query("openzcad"));
  it("shows opted-in people, their retention and visits", () => {
    const words = text(<AudienceReport data={data} {...page} app="openzcad" />);
    for (const heading of ["How often people visit", "Weekly retention", "Languages", "Regions", "Screens", "Recent visits"]) expect(words).toContain(heading);
    expect(words).toContain(data.journeys[0]!.person);
    expect(words).not.toMatch(/NaN|undefined/);
  });
  it("prints a percentage in every retention cell and leaves the future blank", () => {
    const out = html(
      <Retention
        from="2026-12-01"
        to="2026-12-31"
        now={new Date("2027-01-05T10:00:00Z")}
        cohorts={[{ week: "2026-12-07", size: 40, weeks: [40, 10, 0] }, { week: "2026-12-14", size: 8, weeks: [8, 2] }]}
      />,
    );
    expect([...out.matchAll(/>(\d+%)</g)].map((m) => m[1])).toEqual(["25%", "0%", "25%"]);
    expect(out.match(/class="none"/g)).toHaveLength(1);
    expect(out).not.toContain("so-far");
    expect(heat(10, 40, 0.25)).toBe(1);
    expect(heat(0, 0, 0)).toBe(0);
  });
  it("marks weeks that the range covers only in part", () => {
    // Tuesday: the week of 21 December has begun, but not ended.
    const cohorts = [
        { week: "2026-12-07", size: 40, weeks: [40, 10, 1] },
        { week: "2026-12-14", size: 8, weeks: [8, 1] },
        { week: "2026-12-21", size: 3, weeks: [3] },
      ],
      out = html(<Retention from="2026-11-23" to="2026-12-22" now={now} cohorts={cohorts} />);
    expect(out.match(/cell so-far/g)).toHaveLength(2);
    expect(out).toContain("1 person of 40, so far");
    expect(out).toMatch(/Dec 21<span class="muted">, so far/);
    expect(out).not.toMatch(/Dec 14<span/);
    expect(out).toContain("Outlined figures cover only part of a week.");
    const past = text(<Retention from="2026-11-23" to="2026-12-16" now={now} cohorts={[{ week: "2026-12-07", size: 4, weeks: [4, 1] }]} />);
    expect(past).toContain("part of the week");
    expect(past).not.toContain("so far");
  });
  it("explains why there is no retention to show", () => {
    const none = (from: string) => text(<Retention cohorts={[]} from={from} to="2026-12-22" now={now} />);
    expect(none("2026-12-21")).toContain("needs at least two calendar weeks");
    expect(none("2026-12-20")).toContain("Nobody came for the first time early enough");
    expect(none("2026-11-23")).toContain("Nobody came for the first time early enough");
  });
});

describe("shared parts", () => {
  it("marks the measure that is charted", () => {
    const out = html(<Metrics items={[{ id: "a", label: "Visits", value: "1", charted: true }, { id: "b", label: "Bounce rate", value: "2" }]} selected="a" onSelect={nothing} />);
    expect(out.match(/<button/g)).toHaveLength(1);
    expect(out).toContain('aria-pressed="true"');
  });
  it("gives each row its numbers in words and each chip a way out", () => {
    const rows = [{ value: "DE", visitors: 12, count: 14 }],
      out = html(<RankRows rows={rows} dim="country" total={24} apps={apps} filters={[]} onFilter={nothing} />);
    expect(out).toMatch(/aria-label="Germany: 12 visitors, 50%/);
    const bar = html(<Toolbar filters={[{ dim: "country", value: "DE" }]} setFilters={nothing} apps={apps} level="basic">x</Toolbar>);
    expect(bar).toMatch(/Remove filter/i);
    expect(bar).toContain("Germany");
    expect(bar).toContain("is-filtered");
  });
  it("keeps the count and one way out of all filters with the filters", () => {
    const bar = (filters: Query["filters"]) =>
      text(<Toolbar filters={filters} setFilters={nothing} apps={apps} level="basic" result="12 visitors">x</Toolbar>);
    expect(bar([])).not.toContain("12 visitors");
    expect(bar([{ dim: "country", value: "DE" }, { dim: "device", value: "Mobile" }])).toMatch(/12 visitors .*Clear all/);
  });
  it("keeps the code of a region apart from the name that may be cut", () => {
    const out = html(<RankRows rows={[{ value: "CH-ZH", visitors: 2, count: 2 }]} dim="region" total={2} apps={apps} filters={[]} onFilter={nothing} />);
    expect(out).toMatch(/an-row-label">Switzerland<\/span><span class="an-row-code">[^<]*ZH/);
  });
  it("reports no change between two figures that read the same", () => {
    expect(measured(2.52, 2.49, oneDecimal).change).toMatchObject({ direction: "same" });
    expect(measured(2.6, 2.4, oneDecimal).change).toMatchObject({ direction: "up" });
  });
  it("knows when a list may join pages of several apps", () => {
    expect(mixesApps(apps, "all")).toBe(true);
    expect(mixesApps(apps, "studio")).toBe(false);
    expect(mixesApps(apps.slice(0, 1), "all")).toBe(false);
  });
  it("says what to do when nothing has arrived or loading failed", () => {
    expect(text(<SetUp apps={apps} app="unit-converter" navigate={nothing} />)).toContain("Waiting for the first visit");
    expect(text(<EmptyState title="Nothing yet">Body</EmptyState>)).toContain("Nothing yet");
    expect(html(<LoadError error="" stale retry={nothing} />)).toBe("");
    expect(text(<LoadError error="Offline." stale retry={nothing} />)).toContain("Offline. Showing the last numbers that loaded.");
    expect(text(<LoadError error="Offline." stale={false} retry={nothing} />)).toContain("Try again");
  });
});

describe("live client", () => {
  const answer = (body: unknown, init: ResponseInit = {}, type = "application/json") =>
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { headers: { "Content-Type": type }, ...init })));
  const called = () => vi.mocked(fetch).mock.calls[0]!;
  it("asks for exactly what the page selected", async () => {
    answer({ dim: "page", rows: [], truncated: false });
    await liveAnalytics.breakdown(query("studio", [{ dim: "page", value: "/a b" }]), "page", 200);
    const url = new URL(String(called()[0]), "https://glimpse.example.com");
    expect(url.pathname).toBe("/api/analytics/breakdown");
    expect(Object.fromEntries(url.searchParams)).toEqual({ app: "studio", ...range, f: "page:/a b", dim: "page", limit: "200" });
    answer(null, { status: 200 });
    await liveAnalytics.rotateKey("studio");
    expect(called()[0]).toBe("/api/apps/studio");
    expect(called()[1]).toMatchObject({ method: "POST", body: '{"action":"rotate-key"}' });
    vi.unstubAllGlobals();
  });
  it("explains a lost session and a server error", async () => {
    answer("sign in", {}, "text/html");
    await expect(liveAnalytics.live("all")).rejects.toThrow("Protected analytics API unavailable.");
    answer({}, { status: 401 });
    await expect(liveAnalytics.apps()).rejects.toThrow("Sign in through Cloudflare Access.");
    vi.unstubAllGlobals();
  });
});
