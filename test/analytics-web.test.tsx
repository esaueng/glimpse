// @vitest-environment node
// The analytics pages as static HTML, and the wording and number formats they use.
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { comparisonOf, MAX_FILTER_VALUES, MAX_FILTERS, DIMENSIONS, type Filter, type Query, type Report } from "../src/analytics/contract";
import { DAY, isoDay } from "../src/dates";
import { AudienceReport, heat, Retention } from "../web/analytics/AudiencePage";
import { demoAnalytics } from "../web/analytics/demo";
import { detailMetrics, EventDetail, EventList, eventMetrics, EventsPage } from "../web/analytics/EventsPage";
import { change, comparedWith, countryName, duration, languageName, oneDecimal, pointLabel, pointTitle, rangeLabel, share, toggleFilter, valueLabel, withValues, isFull } from "../web/analytics/format";
import { liveAnalytics } from "../web/analytics/live";
import { choices, DetailTable, EmptyState, everyRow, LoadError, measured, Metrics, mixesApps, RankCard, RankRows, searchRows, SetUp } from "../web/analytics/parts";
import { isPartial, TrafficPage, trafficMetrics, TrafficReport, unfinishedDay } from "../web/analytics/TrafficPage";
import { axisLabels, scale, TrendChart } from "../web/analytics/TrendChart";
import type { Sort } from "../web/table";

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
  events = { event: null, setEvent: nothing, refreshApps: nothing },
  compare = { on: true, set: nothing },
  is = (dim: Filter["dim"], ...values: string[]): Filter => ({ dim, values }),
  isNot = (dim: Filter["dim"], ...values: string[]): Filter => ({ dim, values, not: true });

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
  it("makes a row a switch: add, join, remove", () => {
    const de = is("country", "DE"),
      mobile = is("device", "Mobile");
    expect(toggleFilter([mobile], "country", "DE")).toEqual([mobile, de]);
    // A second country joins the first and keeps its place.
    expect(toggleFilter([de, mobile], "country", "FR")).toEqual([is("country", "DE", "FR"), mobile]);
    expect(toggleFilter([is("country", "DE", "FR"), mobile], "country", "DE")).toEqual([is("country", "FR"), mobile]);
    expect(toggleFilter([mobile, de], "country", "DE")).toEqual([mobile]);
    // Pressing a row asks to see it, also where others were left out.
    expect(toggleFilter([mobile, isNot("country", "DE", "FR")], "country", "JP")).toEqual([mobile, is("country", "JP")]);
  });
  it("sets the values of one field, and drops a filter without any", () => {
    const mobile = is("device", "Mobile");
    expect(withValues([mobile], "country", ["DE"], true)).toEqual([mobile, isNot("country", "DE")]);
    expect(withValues([isNot("country", "DE"), mobile], "country", ["DE"])).toEqual([is("country", "DE"), mobile]);
    expect(withValues([mobile, is("country", "DE")], "country", [])).toEqual([mobile]);
    expect(withValues([mobile], "country", [])).toEqual([mobile]);
  });
  it("knows when one more value would be too many for a query", () => {
    const many = is("country", ...Array.from({ length: MAX_FILTER_VALUES - 1 }, (_, i) => `c${i}`));
    expect(isFull([many], "country")).toBe(false);
    expect(isFull([many, is("device", "Mobile")], "country")).toBe(true);
    const fields = DIMENSIONS.slice(0, MAX_FILTERS).map((dim) => is(dim, "x"));
    expect(isFull(fields, DIMENSIONS[0])).toBe(false);
    expect(isFull(fields, DIMENSIONS[MAX_FILTERS]!)).toBe(true);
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
    expect(comparedWith(comparisonOf(range, now))).toBe("Compared with Oct 19 – Nov 17, up to 15:20 UTC.");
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

describe("Traffic", async () => {
  const report = await client.report(query());
  const render = (r: Report, app = "all", filters: Query["filters"] = []) => (
    <TrafficReport report={r} metric="visitors" setMetric={nothing} compare={compare} {...page} app={app} filters={filters} />
  );
  it("shows the totals, one chart and the ranked lists", () => {
    const out = html(render(report)),
      words = text(render(report));
    for (const n of [report.totals.visitors, report.totals.visits, report.totals.pageviews]) expect(out).toContain(n.toLocaleString());
    for (const title of ["Apps", "Sources", "Pages", "Countries", "Devices", "Events"]) expect(out).toContain(`<h2>${title}</h2>`);
    expect(words).toContain("Studio Website");
    expect(words).toContain("Compared with Oct 19 – Nov 17, up to 15:20 UTC. Someone who comes on two days or to two apps counts twice.");
    expect(out.match(/role="slider"/g)).toHaveLength(1);
    expect(out).not.toMatch(/NaN|undefined|Infinity/);
  });
  it("says only what applies to the range and app", async () => {
    const one = await client.report(query("studio")),
      today = await client.report({ ...query("studio"), from: day(0) });
    expect(text(render(one, "studio"))).toContain("Someone who comes on two days counts twice.");
    expect(text(render(today, "studio"))).not.toMatch(/Compared with|counts twice/);
  });
  it("drops the app list for one app and marks the active row", async () => {
    const filters = [is("country", "DE")],
      out = html(render(await client.report(query("openzcad", filters)), "openzcad", filters));
    expect(out).not.toContain("<h2>Apps</h2>");
    expect(out).toMatch(/aria-pressed="true"[^>]*Germany/);
  });
  it("explains an empty selection and shows no invented rates", async () => {
    const filters = [is("country", "AQ")],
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
    vi.stubGlobal("location", new URL("https://glimpse.example.com/?view=traffic"));
    const out = html(<TrafficPage {...page} {...events} app="all" {...range} revision={0} onStatus={nothing} demo />);
    expect(out).toContain("Loading traffic");
    expect(out).toContain("Basic · all visitors");
    vi.unstubAllGlobals();
  });
});

describe("Events", async () => {
  const filters = [is("event", "Export")],
    [report, list, chosen, audience] = await Promise.all([
      client.report(query("openzcad")),
      client.breakdown(query("openzcad"), "event", 500),
      client.report(query("openzcad", filters)),
      client.audience(query("openzcad", filters)),
    ]);
  const table = (sort: Sort, more: Partial<Parameters<typeof EventList>[0]> = {}) =>
      html(<EventList list={list} total={report.totals.visitors} chosen="Export" onPick={nothing} sort={sort} onSort={nothing} {...more} />),
    names = (out: string) => [...out.matchAll(/an-row-label">([^<]+)</g)].map((m) => m[1]);
  it("lists every event with its conversion rate", () => {
    const out = table({ key: "visitors", dir: "desc" });
    for (const r of list.rows) {
      expect(names(out)).toContain(r.value);
      expect(out).toContain(`>${r.visitors.toLocaleString()}</td><td class="numeric an-narrow-off">${r.count.toLocaleString()}</td><td class="numeric muted">${share(r.visitors, report.totals.visitors)}</td>`);
    }
    expect(out.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(out).toMatch(/aria-pressed="true" title="Export"/);
    expect(text(<EventList list={{ ...list, truncated: true }} total={1} chosen={null} onPick={nothing} sort={{ key: "name", dir: "asc" }} onSort={nothing} />)).toContain(
      `All events ${list.rows.length}+`,
    );
  });
  it("sorts by any of its columns and says which", () => {
    const order = (key: string, dir: Sort["dir"]) => names(table({ key, dir })),
      by = (of: (r: (typeof list.rows)[number]) => number) => [...list.rows].sort((a, b) => of(b) - of(a)).map((r) => r.value);
    expect(order("name", "asc")).toEqual(list.rows.map((r) => r.value).sort());
    expect(order("visitors", "desc")).toEqual(by((r) => r.visitors));
    expect(order("visitors", "asc")).toEqual(by((r) => -r.visitors));
    expect(order("count", "desc")).toEqual(by((r) => r.count));
    expect(order("conversion", "desc")).toEqual(by((r) => r.visitors));
    const out = table({ key: "count", dir: "asc" });
    expect(out.match(/<th /g)).toHaveLength(4);
    expect(out.match(/aria-sort/g)).toHaveLength(1);
    expect(out).toMatch(/aria-sort="ascending"[^>]*><button[^>]*>Total/);
  });
  it("sums up all events, and the chosen one with its own changes", () => {
    expect(eventMetrics(report).map((m) => m.label)).toEqual(["Events", "Events per visit"]);
    const [visitors, total, conversion] = detailMetrics(chosen, report),
      row = list.rows.find((r) => r.value === "Export")!;
    // The same numbers as in its row, now with the period before.
    expect([visitors!.value, total!.value]).toEqual([row.visitors.toLocaleString(), row.count.toLocaleString()]);
    expect(conversion!.value).toBe(share(row.visitors, report.totals.visitors));
    expect(visitors!.before).toBe(chosen.previous!.visitors.toLocaleString());
    expect(conversion!.before).toBe(share(chosen.previous!.visitors, report.previous!.visitors));
    expect(detailMetrics(chosen, report, "Dec 21")[0]).toMatchObject({ note: `${chosen.previous!.visitors} on Dec 21` });
    expect(detailMetrics({ ...chosen, previous: null }, { ...report, previous: null }).every((m) => !m.change)).toBe(true);
  });
  it("shows an event's trend and properties, and explains what is missing", () => {
    const detail = (more: Partial<Parameters<typeof EventDetail>[0]>) =>
      text(<EventDetail name="Export" report={chosen} all={report} audience={audience} collectsDetail openApps={nothing} {...more} />);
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
    // A filter that leaves events out cannot hold for the chosen event's own numbers.
    expect(detail({})).not.toContain("This also counts");
    expect(detail({ leftOut: ["Signup"] })).toContain("This also counts visits with Signup, which the filter leaves out of the list.");
    // Shares are of every value, and the ones not listed are named.
    const many = detail({ audience: { ...audience, properties: [{ event: "Export", key: "size", total: 40, values: [{ value: "a", count: 10 }] }] } });
    expect(many).toContain("25%");
    expect(many).toMatch(/Other values\s*30\s*75%/);
  });
  it("renders the page before its data has arrived", () => {
    vi.stubGlobal("location", new URL("https://glimpse.example.com/?view=events&sort=nope.asc"));
    expect(html(<EventsPage {...page} {...events} app="all" {...range} revision={0} onStatus={nothing} demo />)).toContain("Loading events");
    vi.unstubAllGlobals();
  });
});

describe("Audience", async () => {
  const data = await client.audience(query("openzcad"));
  it("shows opted-in people, their retention and visits", () => {
    const words = text(<AudienceReport data={data} {...page} app="openzcad" />);
    for (const heading of ["How often people visit", "Weekly retention", "Languages", "Regions", "Screens", "Recent visits"]) expect(words).toContain(heading);
    expect(words).toContain(data.journeys[0]!.person);
    expect(words).toContain(`Returning ${share(data.returning, data.people)} ${data.returning} came before this range`);
    expect(words).not.toMatch(/NaN|undefined/);
  });
  it("gives no share of all visits where the filter leaves only opted-in ones", async () => {
    const filters = [is("language", "de-DE")],
      german = await client.audience(query("openzcad", filters));
    expect(text(<AudienceReport data={data} {...page} app="openzcad" />)).toContain("Share of all visits");
    expect(text(<AudienceReport data={german} {...page} filters={filters} app="openzcad" />)).not.toContain("Share of all visits");
  });
  it("does not tell new people from returning ones where nothing earlier is kept", async () => {
    const long = await client.audience({ ...query("openzcad"), from: day(89) });
    expect(text(<AudienceReport data={long} {...page} app="openzcad" />)).toContain("Returning — Choose a shorter range");
  });
  it("lists recent visits newest first, with a heading to sort by each part", () => {
    const out = html(<AudienceReport data={data} {...page} app="openzcad" />),
      head = out.slice(out.indexOf("an-journeys-head"), out.indexOf('<ul class="an-journeys"'));
    expect([...head.matchAll(/<button[^>]*>([^<]+)/g)].map((m) => m[1])).toEqual(["First page", "Length", "Source", "Started"]);
    expect(head).toContain("sorted descending");
    const times = [...out.matchAll(/<time[^>]*dateTime="([^"]+)"/gi)].map((m) => m[1]);
    expect(times).toEqual(data.journeys.slice(0, 10).map((j) => j.started));
    expect(out).toContain("Show 10 more");
    expect(html(<AudienceReport data={data} {...page} app="all" />)).toContain("App and first page");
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
  it("gives each row its numbers in words, and switches", () => {
    const rows = [{ value: "DE", visitors: 12, count: 14 }, { value: "FR", visitors: 6, count: 6 }],
      list = (filters: Filter[]) => html(<RankRows rows={rows} dim="country" total={24} apps={apps} filters={filters} onFilter={nothing} />);
    expect(list([])).toMatch(/aria-label="Germany: 12 visitors, 50% of visitors. Filter by this"/);
    expect(list([is("country", "DE", "FR")]).match(/aria-pressed="true"/g)).toHaveLength(2);
    // Left out is not chosen.
    expect(list([isNot("country", "DE")])).not.toContain('aria-pressed="true"');
    // What no query can hold any more cannot be pressed, only given back.
    const full = list([is("country", "DE", ...Array.from({ length: MAX_FILTER_VALUES - 1 }, (_, i) => `c${i}`))]);
    expect(full.match(/ disabled=""/g)).toHaveLength(1);
  });
  it("makes the next value of a filtered card obvious", () => {
    const rows = Array.from({ length: 9 }, (_, i) => ({ value: `C${i}`, visitors: 9 - i, count: 9 })),
      card = (filters: Filter[], shown = rows) =>
        text(<RankCard title="Countries" tabs={[{ dim: "country", label: "Country" }]} rows={() => shown} total={45} query={query("all", filters)} client={client} filters={filters} setFilters={nothing} apps={apps} />);
    expect(card([])).toContain("View all : countries");
    expect(card([])).not.toContain("another");
    expect(card([is("device", "Mobile")], rows.slice(0, 3))).toContain("Details : countries");
    const filtered = card([is("country", "C0")], rows.slice(0, 1));
    expect(filtered).toContain("Add another country");
    expect(filtered).not.toMatch(/Details|View all/);
    expect(card([isNot("country", "C0")])).toContain("Leave out another country");
    // Also when what is chosen has nothing in this range.
    expect(card([is("country", "AQ")], [])).toMatch(/Nothing in this selection\. Add another country/);
  });
  it("keeps the code of a region apart from the name that may be cut", () => {
    const out = html(<RankRows rows={[{ value: "CH-ZH", visitors: 2, count: 2 }]} dim="region" total={2} apps={apps} filters={[]} onFilter={nothing} />);
    expect(out).toMatch(/an-row-label">Switzerland<\/span><span class="an-row-code">[^<]*ZH/);
  });
  it("marks the rows of a dialog as chosen or left out, in words and not only by colour", () => {
    const rows = [{ value: "DE", visitors: 12, count: 14 }, { value: "FR", visitors: 6, count: 6 }],
      table = (filters: Filter[]) => html(<DetailTable dim="country" rows={rows} total={24} apps={apps} filters={filters} onPick={nothing} />);
    expect(table([])).not.toMatch(/aria-pressed="true"|Left out/);
    expect(table([is("country", "DE")])).toMatch(/<tr class="is-chosen"><td><button[^>]*aria-pressed="true"[^>]*><svg class="tick on".*?Germany/);
    expect(table([isNot("country", "DE")])).toMatch(/<tr class="is-left-out"><td><button[^>]*aria-pressed="true"[^>]*><svg class="tick on not".*?Germany.*?Left out/);
    expect(table([isNot("country", "DE")]).match(/Left out/g)).toHaveLength(1);
  });
  it("lists every row with the list's own filter left out, and shares of everyone", async () => {
    const filters = [is("device", "Desktop"), is("country", "DE")],
      base = query("openzcad", filters),
      other = query("openzcad", [is("device", "Desktop")]),
      [filtered, open, opened] = await Promise.all([client.report(base), client.report(other), client.breakdown(other, "country", 500)]);
    const every = await everyRow(client, base, "country", { total: filtered.totals.visitors, measure: "visitors" });
    expect(every.data).toEqual(opened);
    expect(every.data.rows.length).toBeGreaterThan(1);
    expect(every.total).toBe(open.totals.visitors);
    expect(every.total).toBeGreaterThan(filtered.totals.visitors);
    expect((await everyRow(client, base, "country", { total: 0, measure: "visits" })).total).toBe(open.detailedVisits);
    // Without a filter of its own, the card's total holds and nothing more is asked for.
    const report = vi.spyOn(client, "report");
    expect((await everyRow(client, other, "country", { total: 7, measure: "visitors" })).total).toBe(7);
    expect(report).not.toHaveBeenCalled();
    report.mockRestore();
  });
  it("keeps values in use in the list, so that they can be switched off", () => {
    const rows = [{ value: "DE", visitors: 12, count: 14, bounceRate: 0.5 }];
    expect(choices({ dim: "country", rows, truncated: false }, ["DE", "AQ"])).toEqual([{ value: "AQ", visitors: 0, count: 0, bounceRate: null }, ...rows]);
    // In a list that was cut, a missing value is unknown rather than zero.
    expect(choices({ dim: "country", rows, truncated: true }, ["AQ"])).toEqual(rows);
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
    await liveAnalytics.breakdown(query("studio", [is("page", "/a b", "/c"), isNot("country", "DE")]), "page", 200);
    const url = new URL(String(called()[0]), "https://glimpse.example.com");
    expect(url.pathname).toBe("/api/analytics/breakdown");
    expect(url.searchParams.getAll("f")).toEqual(["page:/a b", "page:/c", "country!:DE"]);
    url.searchParams.delete("f");
    expect(Object.fromEntries(url.searchParams)).toEqual({ app: "studio", ...range, dim: "page", limit: "200" });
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
