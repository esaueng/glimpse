// @vitest-environment node
// Overview as static HTML: every app side by side, one app on its own, and what each leaves out.
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DIMENSIONS, type AppConfig, type Overview, type Report, type Totals } from "../src/analytics/contract";
import { presetPolicy } from "../src/analytics/policy";
import { DAY, isoDay } from "../src/dates";
import { demoAnalytics } from "../web/analytics/demo";
import { AllApps, arrange, combine, combinePrevious, combineSeries, OneApp, OverviewPage } from "../web/analytics/OverviewPage";
import type { Loaded } from "../web/data";
import { demoStats } from "../web/demo-data";
import type { IssueList } from "../web/issues-api";
import { demoIssues } from "../web/issues-demo";

const now = new Date("2026-12-22T15:20:00Z"),
  day = (ago: number) => isoDay(new Date(now.getTime() - ago * DAY)),
  range = { from: day(29), to: day(0) },
  client = demoAnalytics(now),
  apps = await client.apps(),
  overview = await client.overview(range),
  issues = await demoIssues().list({ status: "active", app: "all", category: "" }),
  stats = (level: "basic" | "optional", app = "all") => demoStats({ app, level, ...range }, now),
  health: Loaded = { basic: stats("basic"), optional: stats("optional") },
  zero: Totals = { visitors: 0, visits: 0, pageviews: 0, events: 0, bounceRate: null, timeInView: null };
const html = (node: ReactElement) => renderToStaticMarkup(node),
  words = (out: string) => out.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " "),
  text = (node: ReactElement) => words(html(node)),
  nothing = () => {},
  read = (list: IssueList | null = null) => ({ list, pending: false, failed: false }),
  noIssues = read({ issues: [], counts: { open: 0, acknowledged: 0, resolved: 0, ignored: 0 } }),
  base = { navigate: nothing, inbox: read() };
/** Built-in apps with nothing that needs attention: every signal needs errors, timings or reports. */
const quiet: Loaded = {
  basic: { ...health.basic, rows: health.basic.rows.filter((r) => r.event === "api_request") },
  optional: { ...health.optional, rows: [] },
};
/** The same apps as if these had never had a visit. */
const without = (ids: string[], hosts: string[] = []) => ({
  apps: apps.map((a): AppConfig => (ids.includes(a.id) ? { ...a, hosts, lastSeen: null } : a)),
  overview: {
    ...overview,
    apps: overview.apps.map((a) =>
      ids.includes(a.id)
        ? { ...a, live: 0, previous: null, totals: zero, series: a.series.map((p) => ({ ...p, visitors: 0, visits: 0, pageviews: 0 })) }
        : a,
    ),
  } satisfies Overview,
});
const everyone = apps.map((a) => a.id);
/** Cells of the app table by app name, and its column headings. */
function table(out: string) {
  const [head = "", body = ""] = out.slice(out.indexOf('aria-label="Apps"')).split("</thead>");
  return {
    columns: [...head.matchAll(/<th[^>]*>(.*?)<\/th>/g)].map((m) => words(m[1]!).trim()),
    sorted: /<th[^>]*aria-sort="(\w+)"[^>]*>(.*?)<\/th>/.exec(head)?.slice(1).map((s) => words(s).trim()),
    rows: [...body.split("</tbody>")[0]!.matchAll(/<tr>(.*?)<\/tr>/g)].map((r) =>
      [...r[1]!.matchAll(/<t[hd][^>]*>(.*?)<\/t[hd]>/g)].map((c) => words(c[1]!).trim()),
    ),
  };
}
const open = (search: string) => vi.stubGlobal("location", { search });
beforeEach(() => open(""));
afterAll(() => vi.unstubAllGlobals());

describe("combining apps", () => {
  it("adds up apps, weighting rates by visits", () => {
    const a = { ...zero, visitors: 1, visits: 1, bounceRate: 1, timeInView: 10 },
      b = { ...zero, visitors: 2, visits: 3, bounceRate: 0, timeInView: 50 };
    expect(combine([a, b, null, zero])).toMatchObject({ visitors: 3, visits: 4, bounceRate: 0.25, timeInView: 40 });
    // An app that counts visits but no time says nothing about the time of the others.
    expect(combine([a, { ...b, timeInView: null }])).toMatchObject({ bounceRate: 0.25, timeInView: 10 });
    expect(combine([null])).toBeNull();
    const all = combineSeries(overview.apps);
    expect(all.reduce((n, p) => n + p.visitors, 0)).toBe(combine(overview.apps.map((x) => x.totals))!.visitors);
  });
  it("compares only when every app that counted something has an earlier period", () => {
    expect(combinePrevious(overview.apps)!.visitors).toBe(overview.apps.reduce((n, a) => n + (a.previous?.visitors ?? 0), 0));
    expect(combinePrevious(overview.apps.map((a, i) => (i ? a : { ...a, previous: null })))).toBeNull();
  });
  it("tells apps with visits from those with requests only and those still to set up", () => {
    const ids = (rows: { app: AppConfig }[]) => rows.map((r) => r.app.id).sort(),
      part = without(["openfea"]),
      { web, service, waiting, unset } = arrange(part.apps, part.overview, health);
    expect(ids(web)).toEqual(["field-guide", "openlattice3d", "openzcad", "openzcad-stable", "studio"]);
    expect(ids(service)).toEqual(["openfea"]);
    expect(service[0]).toMatchObject({ web: null, health: { app: "openfea" } });
    expect(waiting.map((a) => a.id)).toEqual(["unit-converter"]);
    expect(unset).toEqual([]);
    expect(web.find((r) => r.app.id === "openzcad")!.health).not.toBeNull();
    expect(web.find((r) => r.app.id === "studio")!.health).toBeNull();
    // A built-in app is not "to set up" while its health is still loading.
    expect(ids(arrange(part.apps, part.overview, null).service)).toEqual(["openfea"]);
    // Without an answer about visits, only an app that never had one is known to wait.
    expect(arrange(apps, null, health).waiting.map((a) => a.id)).toEqual(["unit-converter"]);
  });
  it("does not say that an app which is paused, or waits for its first visit, is not set up", () => {
    const with_ = (change: Partial<AppConfig>) => {
      const { waiting, unset } = arrange(apps.map((a) => (a.id === "unit-converter" ? { ...a, ...change } : a)), overview, health);
      return [waiting.length, unset.length];
    };
    expect(with_({})).toEqual([1, 0]);
    expect(with_({ hosts: [] })).toEqual([0, 1]);
    expect(with_({ collecting: false })).toEqual([0, 0]);
    // Nor is one that was told to count nothing.
    expect(with_({ policy: presetPolicy("none") })).toEqual([0, 0]);
    // A built-in app without a website has its service data; with one, its first visit is awaited too.
    const cad = (hosts: string[], policy = presetPolicy("visits")) =>
      arrange(apps.map((a) => (a.id === "openzcad-stable" ? { ...a, hosts, policy, lastSeen: null } : a)), null, health).waiting.map((a) => a.id);
    expect(cad([])).toEqual(["unit-converter"]);
    expect(cad(["cad.example"])).toEqual(["openzcad-stable", "unit-converter"]);
    expect(cad(["cad.example"], presetPolicy("ask"))).toEqual(["unit-converter"]);
  });
  it("counts a healthy app with an open critical issue as degraded", () => {
    const status = (critical: string[]) => arrange(apps, overview, quiet, new Set(critical)).web.find((r) => r.app.id === "openfea")!.health!.status;
    expect(status([])).toBe("healthy");
    expect(status(["openfea"])).toBe("degraded");
  });
});

describe("all apps", () => {
  const page = (more: Partial<Parameters<typeof AllApps>[0]> = {}) => html(<AllApps {...base} overview={overview} apps={apps} health={health} {...more} />);

  it("shows the combined numbers, one chart and every app in one table", () => {
    const out = page(),
      { columns, sorted, rows } = table(out);
    expect(out).toContain(combine(overview.apps.map((a) => a.totals))!.visitors.toLocaleString());
    expect(out.match(/role="slider"/g)).toHaveLength(1);
    expect(columns).toEqual(["App", "Visitors", "Change", "Trend", "Pageviews", "Now", "API requests", "Health"]);
    expect(sorted).toEqual(["descending", "Visitors"]);
    expect(rows).toHaveLength(6);
    // The app that counts no visitors comes last.
    expect(rows.at(-1)!.slice(0, 2)).toEqual(["Field Guide", "—"]);
    const visitors = rows.slice(0, -1).map((r) => Number(r[1]!.replace(/\D/g, "")));
    expect(visitors).toEqual([...visitors].sort((a, b) => b - a));
    // Each name is a button of its own, and only Trend cannot be sorted by.
    expect(out.match(/<th scope="row">.*?<button type="button" title="Open [^"]+">/g)).toHaveLength(6);
    expect(out.match(/class="sortable/g)).toHaveLength(7);
    expect(out).not.toMatch(/NaN|undefined|Infinity/);
  });
  it("sorts by the column in the URL, apps without the figure last", () => {
    const names = (search: string) => {
      open(search);
      return table(page({ inbox: read(issues) })).rows.map((r) => r[0]);
    };
    const byName = names("?sort=app.asc");
    expect(byName).toEqual([...byName].sort((a, b) => a!.localeCompare(b!)));
    // Worst first: the critical issue makes OpenFEA degraded; other apps have no health at all.
    expect(names("?sort=health.desc")[0]).toBe("OpenFEA");
    expect(names("?sort=health.desc").slice(-2).sort()).toEqual(["Field Guide", "Studio Website"]);
    expect(names("?sort=health.asc").slice(-2).sort()).toEqual(["Field Guide", "Studio Website"]);
    expect(names("?sort=nothing.asc")).toEqual(names(""));
  });
  it("keeps apps without web visits in the same table, with their requests and health", () => {
    const { rows } = table(page(without(["openfea", "openlattice3d"]))),
      fea = rows.find((r) => r[0] === "OpenFEA")!;
    expect(rows.slice(-3).map((r) => r[0]).sort()).toEqual(["Field Guide", "OpenFEA", "OpenLattice3D"]);
    expect([fea[1], fea[2], fea[4], fea[5]]).toEqual(["—", "—", "—", "—"]);
    expect(fea[3]).toBe("requests");
    expect(fea[6]).toMatch(/^[\d,]+$/);
    expect(fea[7]).toBe("Healthy");
    expect(page(without(["openfea"]))).not.toContain("No website connected");
  });
  it("shows pageviews of an app without visits, and says that it has no visitors", () => {
    const guide = table(page()).rows.find((r) => r[0] === "Field Guide")!,
      views = overview.apps.find((a) => a.id === "field-guide")!.totals.pageviews.toLocaleString();
    // Not 0 visitors and not 0 now: nobody counted them.
    expect(guide).toEqual(["Field Guide", "—", "—", "pageviews", views, "—", "—", "—"]);
    expect(words(page())).toContain("Field Guide counts pageviews but no visits. OpenZCAD Stable counts visits only with a yes.");
    const alone = apps.filter((a) => a.id === "field-guide"),
      out = page({ overview: { ...overview, apps: overview.apps.filter((a) => a.id === "field-guide") }, apps: alone, health: null });
    expect(table(out).columns).toEqual(["App", "Change", "Trend", "Pageviews"]);
    expect(out).not.toMatch(/>Visit(or)?s</);
  });
  it("has no filters", () => {
    expect(page()).not.toMatch(/filter/i);
  });
  it("leaves out columns that no app has", () => {
    expect(table(page({ health: null })).columns).toEqual(["App", "Visitors", "Change", "Trend", "Pageviews", "Now"]);
    // Nothing earlier to compare with: no column of dashes.
    const fresh = { ...overview, apps: overview.apps.map((a) => ({ ...a, previous: null })) };
    expect(table(page({ overview: fresh })).columns).not.toContain("Change");
    expect(page({ overview: fresh })).not.toContain("Compared with");
  });
  it("does not compare a day that is still running", async () => {
    const today = page({ overview: await client.overview({ from: day(0), to: day(0) }) });
    expect(table(today).columns).not.toContain("Change");
    expect(words(today)).toContain("on Dec 21");
  });
  it("shows requests alone when no app counts visits", () => {
    const out = page(without(everyone)),
      { columns, sorted, rows } = table(out);
    expect(columns).toEqual(["App", "API requests", "Trend", "Server errors", "Over 1 s", "Health"]);
    expect(sorted).toEqual(["descending", "API requests"]);
    expect(rows).toHaveLength(4);
    expect(words(out)).toContain("All users of 4 apps");
    expect(words(out)).toContain("No app counts web visitors yet.");
    expect(words(out)).not.toContain("paste one script tag");
    expect(out).not.toContain("not set up yet");
    expect(out).not.toMatch(/NaN|undefined/);
  });
  it("keeps what is left to set up to one line, and never offers to add an app", () => {
    expect(text(<AllApps {...base} overview={overview} apps={apps} health={health} />)).toContain("Waiting for the first visit to Unit Converter. Open settings");
    const two = page(without(["unit-converter", "studio"]));
    expect(words(two)).toContain("2 apps are not set up yet. Open settings");
    expect(table(two).rows.flat()).not.toContain("Studio Website");
    expect(two).not.toMatch(/Add (an )?app/);
    expect(page()).not.toMatch(/Add (an )?app/);
  });
  it("offers to add an app when there is none at all", () => {
    const out = page({ overview: { ...overview, apps: [] }, apps: [], health: null });
    expect(out).toContain("Add your first app");
    expect(out).toContain(">Add app</button>");
    expect(out).not.toContain("<table");
  });
  it("copes with one app and with many", () => {
    const one = apps.filter((a) => a.id === "studio");
    expect(table(page({ overview: { ...overview, apps: overview.apps.filter((a) => a.id === "studio") }, apps: one, health: null })).rows).toHaveLength(1);
    const many = Array.from({ length: 20 }, (_, i) => ({ app: { ...apps[0]!, id: `app-${i}`, name: `App number ${i}` }, web: { ...overview.apps[0]!, id: `app-${i}` } }));
    expect(table(page({ overview: { ...overview, apps: many.map((m) => m.web) }, apps: many.map((m) => m.app), health: null })).rows).toHaveLength(20);
  });
  it("still shows health when visits could not be loaded, without claims about them", () => {
    const out = page({ overview: null });
    expect(table(out).columns).toContain("Health");
    expect(words(out)).not.toContain("No app counts web visitors yet");
    expect(words(out)).toContain("Waiting for the first visit to Unit Converter.");
  });
  it("says whom the numbers cover", () => {
    expect(words(page())).toContain("API requests and health count every user of a built-in app, not only web visitors.");
    expect(words(page({ health: null }))).not.toContain("API requests");
  });
});

describe("needs attention", () => {
  const all = (more: Partial<Parameters<typeof AllApps>[0]>) => html(<AllApps {...base} overview={overview} apps={apps} health={health} {...more} />);
  it("stands beside the numbers, before the table, worst first and at most three rows", () => {
    const out = all({ inbox: read(issues) }),
      part = out.slice(out.indexOf("Needs attention"), out.indexOf("<table", out.indexOf("Needs attention")));
    expect(out.indexOf("Needs attention")).toBeLessThan(out.indexOf('aria-label="Apps"'));
    expect(words(part)).toMatch(/^Needs attention .*TypeError.* Critical/);
    expect(part.match(/<li>/g)).toHaveLength(3);
    expect(part).toMatch(/aria-expanded="false">Show \d+ more/);
  });
  it("is one quiet line when there is nothing, naming only what was looked at", () => {
    const calm = (more: Partial<Parameters<typeof AllApps>[0]>) => {
      const out = all({ health: quiet, ...more });
      expect(out).not.toContain("<h2>Needs attention</h2>");
      return words(out);
    };
    expect(calm({ inbox: noIssues })).toContain("Nothing needs attention. Checked: error rates and response times, open issues.");
    expect(calm({})).toContain("Checked: error rates and response times.");
    expect(calm({ inbox: { list: null, pending: false, failed: true } })).toContain("Checked: error rates and response times. Open issues could not be loaded.");
    expect(calm({ health: null })).not.toContain("Nothing needs attention");
  });
  it("says so while issues are on their way or could not be read", () => {
    expect(words(all({ health: quiet, inbox: { list: null, pending: true, failed: false } }))).toContain("Needs attention Checking open issues…");
    expect(words(all({ inbox: { list: null, pending: false, failed: true } }))).toContain("Open issues could not be loaded.");
  });
});

describe("one app", async () => {
  const report = (app: string): Promise<Report> => client.report({ app, ...range }),
    [cad, docs, units] = await Promise.all(["openzcad", "field-guide", "unit-converter"].map(report)),
    config = (id: string, over: Partial<AppConfig> = {}) => ({ ...apps.find((a) => a.id === id)!, ...over }),
    never = { ...cad!, totals: zero, previous: null, previousSeries: null, firstDay: null },
    page = (id: string, { app = config(id), ...more }: Partial<Parameters<typeof OneApp>[0]> = {}) =>
      html(<OneApp {...base} report={null} app={app} apps={apps.map((a) => (a.id === id ? app : a))} {...more} />);

  it("shows its own numbers, sources, pages and health", () => {
    const out = page("openzcad", { report: cad, health }),
      seen = words(out);
    for (const n of [cad!.totals.visitors, cad!.totals.pageviews]) expect(out).toContain(n.toLocaleString());
    for (const title of ["Top sources", "Top pages", "Health", "Needs attention"]) expect(out).toContain(`<h2>${title}</h2>`);
    // Five of each, to read; the rest is a press away.
    expect(out.match(/<li class="an-row">/g)).toHaveLength(10);
    expect(out.match(/>Open Traffic</g)).toHaveLength(2);
    for (const r of cad!.breakdowns.source!.slice(0, 5)) expect(seen).toContain(`${r.value} : ${r.count.toLocaleString()} visits, `);
    expect(seen).toContain("From all users’ API requests.");
    // Nothing of another app, and no table to compare with.
    expect(out).not.toContain('aria-label="Apps"');
    expect(seen).not.toMatch(/OpenFEA|OpenLattice3D|Studio Website|not set up/);
    expect(out).not.toMatch(/NaN|undefined|Infinity/);
  });
  it("shows only what an app of your own has", () => {
    const out = page("field-guide", { report: docs, health: null });
    expect(out).toContain("Top sources");
    // It has no API requests and no issues, so neither is mentioned.
    expect(words(out)).not.toMatch(/Health|API requests|attention/);
    // Nor visitors, which it does not count.
    expect(out).not.toMatch(/>(Visitors|Visits|Views per visit)</);
    expect(words(out)).toContain("Visitors and visits are not counted here.");
  });
  it("shows totals and one sentence for under five visits", () => {
    const breakdowns = Object.fromEntries(DIMENSIONS.map((d) => [d, d === "app" ? [] : null])) as unknown as Report["breakdowns"],
      few = { ...cad!, breakdowns, tooSmall: ["openzcad"], totals: { ...cad!.totals, visitors: 2, visits: 3, pageviews: 6 } },
      out = page("openzcad", { report: few, health });
    expect(words(out)).toContain("Fewer than 5 visits in this range");
    expect(out).not.toContain("Top sources");
  });
  it("shows starts when a browser app has activity but no web or API traffic", () => {
    const starts: Loaded = { basic: { ...health.basic, rows: [
      { app: "openfea", day: day(1), event: "workspace_session", count: 39, level: "basic", bucket: "none" }
    ] }, optional: { ...health.optional, rows: [] } };
    const out = words(page("openfea", { report: never, health: starts }));
    expect(out).toContain("App active");
    expect(out).toMatch(/App starts 39/);
    expect(out).not.toContain("No OpenFEA");
  });
  it("defaults to starts on OpenLattice3D even with historical 404 counts and permits switching", () => {
    const data: Loaded = { basic: { ...health.basic, rows: [
      { app: "openlattice3d", day: day(1), event: "workspace_session", count: 12, level: "basic", bucket: "none" },
      { app: "openlattice3d", day: day(1), event: "api_request", count: 15, level: "basic", bucket: "none" },
    ] }, optional: { ...health.optional, rows: [] } };
    const view = () => page("openlattice3d", { report: never, health: data });
    expect(view()).toContain('aria-pressed="true" title="Chart app starts"');
    open("?metric=requests");
    expect(view()).toContain('aria-pressed="true" title="Chart api requests"');
  });
  it("shows requests, health and how to connect a website when it has no visits", () => {
    const out = page("openzcad", { report: never, health, app: config("openzcad", { hosts: [], lastSeen: null }) }),
      seen = words(out);
    expect(seen).toMatch(/Health .* API requests [\d,]+ All users .*Server errors .*Over 1 s/);
    expect(seen).toContain("No website is connected.");
    expect(seen).not.toContain("script tag");
    expect(out.match(/>Add hostname<\/button>/g)).toHaveLength(1);
    expect(out).not.toContain("Top sources");
    // The next step follows from what is already done.
    expect(words(page("openzcad", { report: never, health }))).toContain("Waiting for the first web visit from beta.cad.example.com.");
    expect(words(page("openzcad", { report: never, health }))).toContain("Privacy &amp; data → Count visits");
    expect(words(page("openzcad", { report: never, health, app: config("openzcad", { collecting: false }) }))).toContain("Web visits of OpenZCAD Beta are not counted.");
  });
  it("explains the set-up of an app that has nothing yet", () => {
    expect(words(page("unit-converter", { report: units }))).toContain("Waiting for the first visit");
    const silent: Loaded = { basic: { ...health.basic, rows: [] }, optional: { ...health.optional, rows: [] } },
      out = words(page("openzcad", { report: never, health: silent, app: config("openzcad", { hosts: [], lastSeen: null }) }));
    expect(out).toContain("Add a hostname to OpenZCAD Beta");
    expect(out).toContain("No OpenZCAD Beta API requests received");
    // A built-in app may have requests that are still loading: not yet "nothing".
    expect(words(page("openzcad", { report: never, health: null, app: config("openzcad", { hosts: [], lastSeen: null }) }))).not.toContain("Add a hostname to");
  });
  it("keeps health when its visits could not be loaded", () => {
    const seen = words(page("openzcad", { report: null, health }));
    expect(seen).toContain("API requests");
    expect(seen).not.toContain("No website is connected");
  });
  it("says that nothing needs attention beside its health", () => {
    expect(words(page("openzcad", { report: cad, health: quiet, inbox: noIssues }))).toContain("Nothing needs attention.");
  });
});

describe("the page", () => {
  it("says that it is loading, for all apps and for one", () => {
    for (const app of ["all", "openzcad", "studio"])
      expect(
        html(
          <OverviewPage
            {...{ client, apps, app, ...range, revision: 0, event: null, demo: true }}
            {...{ setEvent: nothing, openDay: nothing, refreshApps: nothing, navigate: nothing, onStatus: nothing }}
          />,
        ),
      ).toContain("Loading overview");
  });
});
