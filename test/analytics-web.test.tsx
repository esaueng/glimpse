// @vitest-environment node
// The analytics pages as static HTML, and the wording and number formats they use.
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BREAKDOWN_LIMIT, comparisonOf, DIMENSIONS, OTHER, type AppConfig, type EventReport, type Query, type Report } from "../src/analytics/contract";
import { presetPolicy, type Policy, type Who } from "../src/analytics/policy";
import { DAY, isoDay } from "../src/dates";
import { demoAnalytics } from "../web/analytics/demo";
import { EventDetail, EventList, eventMetrics, EventsPage, NoEvents, rulesOf, runsToday, silentEvents, visitsOf } from "../web/analytics/EventsPage";
import { change, comparedWith, countLabel, countryName, duration, nameList, oneDecimal, perHundred, pointLabel, pointTitle, rangeLabel, share, valueLabel } from "../web/analytics/format";
import { liveAnalytics } from "../web/analytics/live";
import {
  allInVisits,
  countsOf,
  coverage,
  DetailTable,
  EmptyState,
  leftOut,
  LiveNow,
  LoadError,
  measured,
  Metrics,
  mixesApps,
  RankCard,
  RankRows,
  searchRows,
  SetUp,
  wholeOf,
} from "../web/analytics/parts";
import { isPartial, measuresFor, TrafficPage, trafficMetrics, TrafficReport, unfinishedDay } from "../web/analytics/TrafficPage";
import { axisLabels, scale, TrendChart } from "../web/analytics/TrendChart";
import type { Sort } from "../web/table";

const now = new Date("2026-12-22T15:20:00Z"),
  day = (ago: number) => isoDay(new Date(now.getTime() - ago * DAY)),
  client = demoAnalytics(now),
  apps = await client.apps(),
  range = { from: day(29), to: day(0) },
  query = (app = "all"): Query => ({ app, ...range }),
  html = (node: ReactElement) => renderToStaticMarkup(node),
  words = (out: string) => out.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " "),
  text = (node: ReactElement) => words(html(node)),
  nothing = () => {},
  page = { client, apps, navigate: nothing, openDay: nothing },
  compare = { on: true, set: nothing },
  one = (id: string) => apps.find((a) => a.id === id)!,
  /** An app like Studio with other settings. */
  with_ = (over: Partial<AppConfig>): AppConfig => ({ ...one("studio"), ...over }),
  visitor = (who: Who, page: Who = who): Policy => ({ ...presetPolicy("none"), fields: { ...presetPolicy("none").fields, visitor: who, page } });
afterEach(() => vi.unstubAllGlobals());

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
  it("names countries and apps, and leaves unknown codes readable", () => {
    expect(countryName("DE")).toBe("Germany");
    expect(countryName("T1")).toBe("Tor network");
    expect(countryName("XX")).toBe("Unknown");
    expect(countryName("not a code")).toBe("not a code");
    expect(valueLabel("country", OTHER)).toBe(OTHER);
    expect(valueLabel("app", "studio", apps)).toBe("Studio Website");
    expect(valueLabel("page", "/pricing")).toBe("/pricing");
  });
  it("names what a list counts, by what the report is based on", () => {
    expect((["source", "country", "page", "entry", "event"] as const).map((d) => countLabel(d, "visits"))).toEqual(["Visits", "Visits", "Pageviews", "Visits", "Total"]);
    expect((["source", "country", "page", "event"] as const).map((d) => countLabel(d, "pageviews"))).toEqual(["Arrivals", "Pageviews", "Pageviews", "Total"]);
  });
  it("labels days and hours in UTC", () => {
    expect(pointLabel("2026-12-22")).toBe("Dec 22");
    expect(pointLabel("2026-12-22T09")).toBe("09:00");
    expect(pointTitle("2026-12-22")).toBe("Tue, Dec 22");
    expect(pointTitle("2026-12-22T23")).toBe("Dec 22, 23:00–24:00");
    expect(rangeLabel({ from: "2026-12-22", to: "2026-12-22" })).toBe("Dec 22");
  });
  it("joins names, and counts per 100 visits only where there are visits", () => {
    expect([[], ["A"], ["A", "B"], ["A", "B", "C"]].map(nameList)).toEqual(["", "A", "A and B", "A, B and C"]);
    expect([perHundred(3, 12), perHundred(3, 0)]).toEqual([25, null]);
  });
  it("finds rows by the name shown and by the stored value", () => {
    const rows = ["DE", "US"].map((value) => ({ value, visitors: 1, count: 1 }));
    expect(searchRows(rows, "country", "germ").map((r) => r.value)).toEqual(["DE"]);
    expect(searchRows(rows, "country", "us").map((r) => r.value)).toEqual(["US"]);
    expect(searchRows(rows, "country", " ")).toHaveLength(2);
  });
});

describe("comparison", () => {
  it("names the earlier dates and the hour they are counted to", () => {
    expect(comparedWith(comparisonOf(range, now))).toBe("Compared with Oct 19 – Nov 17, up to 15:00 UTC.");
    expect(comparedWith({ from: "2026-12-01", to: "2026-12-07", until: null })).toBe("Compared with Dec 1 – Dec 7.");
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
  it("lets the key switch the earlier period on and off", () => {
    const chart = (on: boolean, current = [3, 0, 9]) =>
      html(<TrendChart label="Visitors" current={points(current)} previous={points([1, 40, 3])} compare={{ on, set: nothing }} names={{ current: "Now", previous: "Before" }} />);
    expect(chart(true)).toMatch(/<button[^>]*aria-pressed="true"[^>]*>.*?Compare with <\/span>Before<\/button>/);
    expect(chart(true)).toContain("an-line previous");
    // Off, neither the line, the scale, the readout nor the table has it. The key stays.
    const off = chart(false);
    expect(off).toMatch(/<button[^>]*aria-pressed="false"[^>]*>.*?Before<\/button>/);
    expect(off).not.toContain("an-line previous");
    expect(off).not.toMatch(/previous period/i);
    expect(off).toContain('top:0%">10<');
    expect(chart(true)).toContain('top:0%">40<');
    // Also where the earlier period is all there is to see.
    expect(chart(false, [0, 0, 0])).toContain('aria-pressed="false"');
    // Without a switch the key only names the line.
    expect(html(<TrendChart label="Visitors" current={points([1])} previous={points([2])} names={{ current: "Now", previous: "Before" }} />)).not.toContain("aria-pressed");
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

describe("what the figures cover", () => {
  const visits = { basis: "visits", totals: { pageviews: 9 } } as Report,
    pageviews = { basis: "pageviews", totals: { pageviews: 9 } } as Report,
    empty = { basis: "pageviews", totals: { pageviews: 0 } } as Report;
  it("gives nothing per visit where pages or events are counted without one", () => {
    expect([visitor("all"), visitor("ask"), visitor("ask", "all"), visitor("off", "all")].map(allInVisits)).toEqual([true, true, false, false]);
    expect(allInVisits({ ...visitor("ask"), events: { signup: { who: "all", says: "x" } } })).toBe(false);
    const of = (policy: Policy) => countsOf(visits, [with_({ policy })], "studio");
    expect(of(visitor("all"))).toEqual({ visits: true, perVisit: true });
    expect(of(visitor("ask", "all"))).toEqual({ visits: true, perVisit: false });
    // Among all apps, one is enough to mix the two; an app that never counted anything is not.
    expect(countsOf(visits, apps, "all").perVisit).toBe(false);
    expect(countsOf(visits, [one("openzcad"), with_({ id: "new", policy: visitor("off", "all"), lastSeen: null })], "all").perVisit).toBe(true);
  });
  it("knows pageviews alone from a range in which nothing happened", () => {
    expect(countsOf(pageviews, apps, "field-guide")).toEqual({ visits: false, perVisit: false });
    expect(countsOf(empty, apps, "studio").visits).toBe(true);
    expect(countsOf(empty, apps, "field-guide").visits).toBe(false);
  });
  it("charts the chosen measure only where it means something", () => {
    expect(measuresFor({ visits: true, perVisit: true }, "depth").metric).toBe("depth");
    expect(measuresFor({ visits: true, perVisit: false }, "depth")).toEqual({ metric: "visitors", known: ["visitors", "visits", "pageviews"] });
    expect(measuresFor({ visits: false, perVisit: false }, "visitors")).toEqual({ metric: "pageviews", known: ["pageviews"] });
  });
  it("says in words what is missing, and nothing where all is counted", () => {
    const say = (app: string, list = apps, report = visits) => coverage(countsOf(report, list, app), list, app);
    expect(say("studio")).toBe("");
    expect(say("openzcad-stable")).toBe("Visitors and visits are counted only with a yes.");
    expect(say("field-guide", apps, pageviews)).toBe("Visitors and visits are not counted here.");
    expect(say("field-guide")).toBe(
      "Visitors and visits are no longer counted here. The lists of sources, countries and devices cover only the days when they were; choose a later range for the rest.",
    );
    expect(say("all")).toBe("Field Guide counts pageviews but no visits. OpenZCAD Stable counts visits only with a yes.");
  });
});

describe("Traffic", async () => {
  const report = await client.report(query()),
    render = (r: Report, app = "all", list = apps) => (
      <TrafficReport report={r} metric="visitors" setMetric={nothing} compare={compare} {...page} apps={list} app={app} />
    ),
    counts = { visits: true, perVisit: true },
    labels = (r: Report, app: string) => trafficMetrics(r, countsOf(r, apps, app)).map((m) => m.label);
  it("shows the totals, one chart and the ranked lists", () => {
    const out = html(render(report)),
      seen = words(out);
    for (const n of [report.totals.visitors, report.totals.visits, report.totals.pageviews]) expect(out).toContain(n.toLocaleString());
    for (const title of ["Apps", "Sources", "Pages", "Countries", "Devices", "Events"]) expect(out).toContain(`<h2>${title}</h2>`);
    expect(seen).toContain("Studio Website");
    expect(seen).toContain("Compared with Oct 19 – Nov 17, up to 15:00 UTC. Someone who comes on two days or to two apps counts twice.");
    expect(out.match(/role="slider"/g)).toHaveLength(1);
    expect(out).not.toMatch(/NaN|undefined|Infinity/);
  });
  it("has every figure where every page belongs to a visit", async () => {
    expect(labels(await client.report(query("studio")), "studio")).toEqual(["Visitors", "Visits", "Pageviews", "Views per visit", "Bounce rate", "Time in view"]);
    expect(labels(report, "all")).not.toContain("Views per visit");
    // Time that is not counted has no tile, rather than an empty one.
    expect(trafficMetrics({ ...report, totals: { ...report.totals, timeInView: null } }, counts).map((m) => m.id)).not.toContain("time");
  });
  it("lists are read, not pressed: no row is a button and nothing is filtered", () => {
    const out = html(render(report));
    expect(out.match(/<li class="an-row">/g)!.length).toBeGreaterThan(20);
    expect(out).not.toMatch(/<button[^>]*class="[^"]*an-row/);
    expect(out).not.toMatch(/filter/i);
  });
  it("leaves out visits and visitors, not showing 0, where only pageviews are counted", async () => {
    const guide = await client.report(query("field-guide")),
      out = html(render(guide, "field-guide")),
      seen = words(out);
    expect(labels(guide, "field-guide")).toEqual(["Pageviews"]);
    expect(out).not.toMatch(/>(Visitors|Visits|Bounce rate|Time in view|Entry)</);
    // A source is counted on arrival alone, so it is no share of the pageviews.
    expect(out).toMatch(/an-row-head"[^>]*><span>Source<\/span><span>Arrivals<\/span><\/div>/);
    expect(seen).toContain("Direct arrivals and further pages are not listed.");
    expect(out).toMatch(/an-row-head"[^>]*><span>Page<\/span><span>Pageviews<\/span><span>Share</);
    expect(text(render(await client.report(query("studio")), "studio"))).not.toContain("Arrivals from another site");
    expect(seen).toContain("Visitors and visits are not counted here.");
    expect(seen).toContain("Not counted: countries and devices. Change what is counted");
    expect(seen).not.toContain("counts twice");
    for (const title of ["Countries", "Devices"]) expect(out).not.toContain(`<h2>${title}</h2>`);
    // Alone, the one measure is always the charted one, so it is no button.
    expect(out).not.toContain('class="an-metric" aria-pressed');
  });
  it("keeps a list that still has rows after it was switched off", async () => {
    const studio = await client.report(query("studio")),
      list = apps.map((a) => (a.id === "studio" ? { ...a, policy: { ...a.policy, fields: { ...a.policy.fields, country: "off" as const } } } : a));
    expect(html(render(studio, "studio", list))).toContain("<h2>Countries</h2>");
    expect(html(render({ ...studio, breakdowns: { ...studio.breakdowns, country: [] } }, "studio", list))).not.toContain("<h2>Countries</h2>");
  });
  it("shows totals and one sentence instead of the lists for under five visits", () => {
    const breakdowns = Object.fromEntries(DIMENSIONS.map((d) => [d, d === "app" ? [] : null])) as unknown as Report["breakdowns"],
      few = { ...report, query: query("studio"), breakdowns, tooSmall: ["studio"], totals: { ...report.totals, visitors: 3, visits: 4, pageviews: 7 } },
      out = html(render(few, "studio"));
    expect(words(out)).toContain("Fewer than 5 visits in this range, so only totals are shown");
    expect(words(out)).not.toContain("not in the lists");
    expect(out).not.toContain("an-cards");
    expect(out).toContain('role="slider"');
    // Nothing at all is not "too few".
    expect(text(render({ ...few, basis: "pageviews", totals: { ...few.totals, visitors: 0, visits: 0, pageviews: 0, events: 0 } }, "studio"))).not.toContain("Fewer than");
  });
  it("names the apps that the lists of all apps leave out", () => {
    expect(text(render({ ...report, tooSmall: ["studio"] }))).toContain("Studio Website is not in the lists: fewer than 5 visits or pageviews in this range.");
    expect(leftOut(apps, ["studio", "openfea"])).toBe("Studio Website and OpenFEA are not in the lists: fewer than 5 visits or pageviews each in this range.");
    expect(leftOut(apps, [])).toBe("");
  });
  it("says only what applies to the range and app", async () => {
    const today = await client.report({ ...query("studio"), from: day(0) });
    expect(text(render(await client.report(query("studio")), "studio"))).toContain("Someone who comes on two days counts twice.");
    const seen = text(render(today, "studio"));
    expect(seen).toContain("Each visitor counts once, in the hour of their first page.");
    expect(seen).not.toMatch(/Compared with|counts twice/);
  });
  it("drops the app list for one app", async () => {
    expect(html(render(await client.report(query("openzcad")), "openzcad"))).not.toContain("<h2>Apps</h2>");
  });
  it("does not compare a running day with a whole one", async () => {
    const single = await client.report({ ...query(), from: day(0) }),
      name = unfinishedDay(single.query, now);
    expect(name).toBe("Dec 21");
    expect(unfinishedDay({ from: day(1), to: day(1) }, now)).toBeUndefined();
    expect(unfinishedDay(range, now)).toBeUndefined();
    const metrics = trafficMetrics(single, counts, name);
    expect(metrics.every((m) => !m.change)).toBe(true);
    expect(metrics[0]!.note).toBe(`${single.previous!.visitors} on Dec 21`);
    expect(trafficMetrics(report, counts)[0]!.change).toMatchObject({ direction: "up" });
    expect(trafficMetrics({ ...report, previous: null }, counts).every((m) => !m.change)).toBe(true);
  });
  it("knows whether the last point is still being counted", () => {
    expect(isPartial(report.series, now)).toBe(true);
    expect(isPartial(report.series.slice(0, -1), now)).toBe(false);
    expect(isPartial([], now)).toBe(false);
  });
  it("renders the page before its data has arrived", () => {
    vi.stubGlobal("location", new URL("https://glimpse.example.com/?view=traffic"));
    const out = html(<TrafficPage {...page} event={null} setEvent={nothing} refreshApps={nothing} app="all" {...range} revision={0} onStatus={nothing} demo />);
    expect(out).toContain("Loading traffic");
  });
});

describe("Events", async () => {
  const [report, list, event] = await Promise.all([client.report(query("openzcad")), client.breakdown(query("openzcad"), "event", 500), client.event(query("openzcad"), "export")]),
    rows = list.rows!,
    visits = visitsOf(report);
  const table = (sort: Sort, more: Partial<Parameters<typeof EventList>[0]> = {}) =>
      html(<EventList rows={rows} visits={visits.now} chosen="export" onPick={nothing} sort={sort} onSort={nothing} {...more} />),
    names = (out: string) => [...out.matchAll(/an-row-label">([^<]+)</g)].map((m) => m[1]);
  it("lists every event with how often, and how often per 100 visits", () => {
    const out = table({ key: "count", dir: "desc" });
    expect(names(out)).toEqual(rows.map((r) => r.value));
    for (const r of rows)
      expect(out).toContain(`>${r.count.toLocaleString()}</td><td class="numeric muted">${oneDecimal((r.count / report.totals.visits) * 100)}</td>`);
    expect(out).toContain("Per 100 visits");
    expect(out.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(out).toMatch(/aria-pressed="true" title="export"/);
    // Without visits there is nothing to divide by, so no column of dashes.
    expect(table({ key: "count", dir: "desc" }, { visits: null })).not.toContain("Per 100 visits");
    expect(words(table({ key: "count", dir: "desc" }, { truncated: true }))).toContain(`All events ${rows.length}+`);
  });
  it("does not offer to look at what was merged as rare", () => {
    const out = table({ key: "count", dir: "desc" }, { rows: [...rows, { value: OTHER, count: 3 }] });
    expect(names(out)).toContain(OTHER);
    expect(out).not.toContain(`title="${OTHER}"`);
  });
  it("sorts by name and by how often, and says which", () => {
    const order = (key: string, dir: Sort["dir"]) => names(table({ key, dir }));
    expect(order("name", "asc")).toEqual(rows.map((r) => r.value).sort());
    expect(order("count", "asc")).toEqual([...rows].sort((a, b) => a.count - b.count).map((r) => r.value));
    const out = table({ key: "count", dir: "asc" });
    expect(out.match(/aria-sort/g)).toHaveLength(1);
    expect(out).toMatch(/aria-sort="ascending"[^>]*><button[^>]*>Total/);
  });
  it("compares whole days with whole days, because events have no hour", () => {
    // The report's own earlier visits stop at this hour; the earlier events cannot.
    expect(visits).toEqual({ now: report.totals.visits, before: report.previousSeries!.reduce((n, p) => n + p.visits, 0) });
    expect(visits.before).toBeGreaterThan(report.previous!.visits);
    const [count, per] = eventMetrics("Total", event.count!, event.previous, visits);
    expect(count).toMatchObject({ value: event.count!.toLocaleString(), before: event.previous!.toLocaleString() });
    expect(per).toMatchObject({ value: oneDecimal(perHundred(event.count!, visits.now)), before: oneDecimal(perHundred(event.previous!, visits.before!)) });
    expect(eventMetrics("Total", 5, 4, null)).toHaveLength(1);
    expect(eventMetrics("Total", 5, 4, visits, "Dec 21")[0]).toMatchObject({ note: "4 on Dec 21" });
    expect(eventMetrics("Total", 5, null, { now: 10, before: null }).every((m) => !m.change)).toBe(true);
  });
  it("does not compare how often while today is running, but still how often per visit", () => {
    expect([runsToday(range, now), runsToday({ from: day(0), to: day(0) }, now), runsToday({ from: day(8), to: day(1) }, now)]).toEqual([true, false, false]);
    const [count, per] = eventMetrics("Events", 438, 520, { now: 100, before: 130 }, undefined, true);
    expect(count).toEqual({ id: "count", label: "Events", value: "438", note: "520 in the period before" });
    expect(per!.change).toMatchObject({ direction: "up" });
    expect(eventMetrics("Events", 438, null, null, undefined, true)).toEqual([{ id: "count", label: "Events", value: "438", note: undefined }]);
    // The headline and the chosen event both read it from their range.
    const detail = (to: number) => text(<EventDetail name="export" event={{ ...event, query: { ...event.query, to: day(to) } }} visits={null} rules={[]} />);
    expect(detail(0)).toContain(`${event.previous!.toLocaleString()} in the period before`);
    expect(detail(1)).not.toContain("in the period before");
  });
  it("shows an event's trend, what it stands for and its listed values", () => {
    const detail = (more: Partial<EventReport> | null = {}) =>
        html(<EventDetail name="export" event={more && { ...event, ...more }} visits={visits} rules={rulesOf([one("openzcad")], "export")} compare={compare} />),
      out = detail();
    expect(out).toContain('role="slider"');
    expect(words(out)).toContain("A model is exported, and in which format");
    for (const v of event.values!) expect(out).toContain(`an-row-label">${v.value}</span>`);
    expect(words(detail(null))).toContain("Loading");
    expect(detail({ values: [] })).not.toContain("<h3>Values</h3>");
    expect(words(detail({ count: null, previous: null, series: [], values: null }))).toContain("so this event is not shown on its own");
    // One day would be a chart of one point.
    const today = detail({ query: { ...query("openzcad"), from: day(0) } });
    expect(today).not.toContain('role="slider"');
    expect(today).toContain("Events are counted by the day, not by the hour.");
  });
  it("gives each wording of an event once", () => {
    expect(rulesOf([one("openzcad"), one("openzcad-stable")], "export")).toHaveLength(1);
    expect(rulesOf([one("openzcad"), one("openzcad-stable")], "signup").map((r) => r.says)).toEqual(["An account is created, and how", "An account is created"]);
    expect(rulesOf(apps, "toString")).toEqual([]);
  });
  it("names events that did not happen, but not those of an app too small to tell", () => {
    const scope = [one("studio"), one("field-guide")];
    expect(silentEvents(scope, ["contact"], [])).toEqual(["newsletter", "copy-snippet", "feedback"]);
    expect(silentEvents(scope, ["contact"], ["field-guide"])).toEqual(["newsletter"]);
  });
  it("explains how an event begins, and later what the code has to send", () => {
    const none = text(<NoEvents scope={[one("unit-converter")]} app="unit-converter" navigate={nothing} />);
    expect(none).toContain("An event is first added under Apps");
    expect(none).toContain("glimpse.count('signup')");
    const added = text(<NoEvents scope={[one("studio")]} app="studio" navigate={nothing} />);
    expect(added).toContain("Your apps may send contact and newsletter.");
    expect(added).toContain("glimpse.count('contact', 'new-project')");
  });
  it("renders the page before its data has arrived", () => {
    vi.stubGlobal("location", new URL("https://glimpse.example.com/?view=events&sort=nope.asc"));
    expect(html(<EventsPage {...page} event={null} setEvent={nothing} refreshApps={nothing} app="all" {...range} revision={0} onStatus={nothing} demo />)).toContain("Loading events");
  });
});

describe("shared parts", async () => {
  const report = await client.report(query("openzcad"));
  it("marks the measure that is charted, and offers a choice only where there is one", () => {
    const items = [{ id: "a", label: "Visits", value: "1", charted: true }, { id: "b", label: "Bounce rate", value: "2" }],
      out = html(<Metrics items={[...items, { id: "c", label: "Pageviews", value: "3", charted: true }]} selected="a" onSelect={nothing} />);
    expect(out.match(/<button/g)).toHaveLength(2);
    expect(out.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(html(<Metrics items={items} selected="a" onSelect={nothing} />)).not.toContain("<button");
  });
  it("gives each row its numbers in words", () => {
    const out = html(<RankRows rows={[{ value: "DE", count: 12 }, { value: "FR", count: 6 }]} dim="country" total={24} heading="Country" unit="Visits" />);
    expect(words(out)).toContain("Germany : 12 visits, 50%");
    expect(out).not.toContain("<button");
  });
  it("takes each share from the whole that the list is part of", () => {
    const { totals } = report,
      of = (basis: Report["basis"]) => (["page", "entry", "country", "event"] as const).map((d) => wholeOf(d, { totals, basis }));
    expect(of("visits")).toEqual([totals.pageviews, totals.visits, totals.visits, totals.events]);
    expect(of("pageviews")[2]).toBe(totals.pageviews);
    for (const dim of ["source", "channel", "campaign"] as const) {
      expect(wholeOf(dim, { totals, basis: "visits" })).toBe(totals.visits);
      expect(wholeOf(dim, { totals, basis: "pageviews" })).toBeNull();
    }
  });
  it("offers the whole list only where there is more, and explains Other", () => {
    const rows = Array.from({ length: BREAKDOWN_LIMIT }, (_, i) => ({ value: `C${i}`, visitors: 9 - i, count: 9 - i })),
      card = (country: Report["breakdowns"]["country"]) =>
        text(<RankCard title="Countries" tabs={[{ dim: "country", label: "Country" }]} report={{ ...report, breakdowns: { ...report.breakdowns, country } }} client={client} apps={apps} />);
    expect(card(rows)).toContain("View all : countries");
    expect(card(rows)).not.toContain("adds up");
    expect(card(rows.slice(0, 3))).not.toContain("View all");
    expect(card([{ value: OTHER, count: 4, visitors: 4 }])).toContain("Other adds up what stayed under 5 in a whole month.");
    expect(card([])).toContain("None in this range.");
    // Nobody knows who came directly when no row says so.
    const sources = text(<RankCard title="Sources" tabs={[{ dim: "source", label: "Source" }]} report={{ ...report, breakdowns: { ...report.breakdowns, source: [] } }} client={client} apps={apps} />);
    expect(sources).toContain("No referring sites were counted in this range.");
    expect(sources).not.toContain("directly");
    // An app that counts no visits is not one with zero visits.
    expect(card([...rows.slice(0, 2), { value: "ZZ", count: 0, visitors: 0 }]).match(/ visits,/g)).toHaveLength(2);
  });
  it("shows visitors in the whole list only where visits are counted", () => {
    const rows = [{ value: "DE", visitors: 12, count: 14 }, { value: "FR", visitors: 6, count: 6 }],
      table = (basis: Report["basis"]) => html(<DetailTable dim="country" rows={rows} total={24} basis={basis} apps={apps} />);
    expect(table("visits")).toContain("Visitors");
    expect(table("visits")).toMatch(/<th scope="row">.*?Germany/);
    expect(table("visits").match(/<button/g)).toHaveLength(3);
    expect(table("pageviews")).not.toContain("Visitors");
  });
  it("shows how many are here now, and nothing where nobody is counted", () => {
    const shown = (visitors: number | null, count: number | null = null) => text(<LiveNow live={{ visitors, receivedAt: "" }} count={count} />).trim();
    expect(shown(12)).toBe("12 visitors in the last few minutes");
    expect(shown(1)).toBe("1 visitor in the last few minutes");
    expect(shown(0)).toBe("0 visitors in the last few minutes");
    expect(shown(null, 3)).toBe("");
    // Until the first answer the report's number stands in.
    expect(text(<LiveNow live={null} count={3} />)).toContain("3 visitors");
    expect(html(<LiveNow live={null} count={null} />)).toBe("");
    // A number to read: nothing opens from it.
    expect(html(<LiveNow live={null} count={3} />)).not.toContain("<button");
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
    const setUp = (over: Partial<AppConfig>) => text(<SetUp apps={[with_({ lastSeen: null, ...over })]} app="studio" navigate={nothing} />);
    expect(setUp({})).toContain("Waiting for the first visit");
    expect(setUp({})).toContain("Get the install snippet");
    const builtIn = with_({ id: "openfea", lastSeen: null, builtin: true, policy: presetPolicy("visits") });
    const setupApp = (app: string, list = [builtIn]) => text(<SetUp apps={list} app={app} navigate={nothing} />);
    expect(setupApp("openfea")).toContain("Storage → Count visits");
    expect(setupApp("all")).toContain("Count visits");
    expect(setupApp("all")).not.toContain("script tag");
    expect(setupApp("openfea", [{ ...builtIn, policy: presetPolicy("ask") }])).toContain("blocks even opted-in views");
    expect(setUp({ hosts: [] })).toContain("Add a hostname to Studio Website");
    expect(setUp({ collecting: false })).toContain("Collection is off");
    expect(setUp({ policy: presetPolicy("none") })).toContain("Studio Website counts nothing yet");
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
    await liveAnalytics.breakdown(query("studio"), "page", 200);
    const url = new URL(String(called()[0]), "https://glimpse.example.com");
    expect(url.pathname).toBe("/api/analytics/breakdown");
    expect(Object.fromEntries(url.searchParams)).toEqual({ app: "studio", ...range, dim: "page", limit: "200" });
    answer({});
    await liveAnalytics.event(query("studio"), "contact");
    const event = new URL(String(called()[0]), "https://glimpse.example.com");
    expect([event.pathname, Object.fromEntries(event.searchParams)]).toEqual(["/api/analytics/event", { app: "studio", ...range, name: "contact" }]);
  });
  it("sends changes of an app as actions", async () => {
    answer({});
    await liveAnalytics.rotateKey("studio");
    expect(called()[0]).toBe("/api/apps/studio");
    expect(called()[1]).toMatchObject({ method: "POST", body: '{"action":"rotate-key"}' });
    answer({});
    const change = { policy: presetPolicy("pages"), version: 3, erase: ["country" as const] };
    await liveAnalytics.savePolicy("studio", change);
    expect(JSON.parse(String(called()[1]!.body))).toEqual({ action: "policy", ...change });
  });
  it("explains a lost session and a server error", async () => {
    answer("sign in", {}, "text/html");
    await expect(liveAnalytics.live("all")).rejects.toThrow("Protected analytics API unavailable.");
    answer({}, { status: 401 });
    await expect(liveAnalytics.apps()).rejects.toThrow("Sign in through Cloudflare Access.");
    vi.unstubAllGlobals();
  });
});
