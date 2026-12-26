// The demo adds invented visits up into the rows the database would hold and gives them to the code
// that makes the real reports. These checks hold it to the rules of the server, so what people try
// in the demo is what they get.
import { describe, expect, it, vi } from "vitest";
import {
  BREAKDOWN_LIMIT,
  BREAKDOWN_MAX,
  comparisonOf,
  DIMENSIONS,
  parseQuery,
  previousPeriod,
  SITE_KEY,
  SMALL_GROUP,
  type AppConfig,
  type Query,
} from "../src/analytics/contract";
import { EVENT_NAME, EVENT_VALUE, presetPolicy, PRESETS, problem, type Policy } from "../src/analytics/policy";
import { DAY, isoDay } from "../src/dates";
import { DEMO_DAYS, demoAnalytics } from "../web/analytics/demo";

const now = new Date("2026-12-22T15:20:00Z"),
  day = (ago: number) => isoDay(new Date(now.getTime() - ago * DAY)),
  client = demoAnalytics(now),
  apps = await client.apps(),
  query = (app = "all", days = 30): Query => ({ app, from: day(days - 1), to: day(0) }),
  total = <K extends string>(rows: { [key in K]: number }[], key: K) => rows.reduce((n, r) => n + r[key], 0),
  one = (id: string, list = apps) => list.find((a) => a.id === id)!;

describe("demo apps", () => {
  it("covers seven apps, the longest comparison and is the same every time", async () => {
    expect(apps).toHaveLength(7);
    expect(new Set(apps.map((a) => a.color)).size).toBe(7);
    expect(apps.every((a) => SITE_KEY.test(a.siteKey))).toBe(true);
    const report = await client.report(query());
    expect(report.firstDay).toBe(day(DEMO_DAYS - 1));
    expect(comparisonOf(query("all", 90), now).from >= report.firstDay!).toBe(true);
    expect(await demoAnalytics(now).report(query())).toEqual(report);
    expect(await client.setup()).toEqual({ visitorSecret: true });
  });
  it("shows every state an app can be in, with settings the server would accept", () => {
    for (const a of apps) {
      expect(problem(a.policy), a.id).toBeNull();
      if (a.pending) expect(problem(a.pending.policy), a.id).toBeNull();
      for (const [name, { says, values = [] }] of Object.entries(a.policy.events)) {
        expect(name).toMatch(EVENT_NAME);
        expect(says).not.toBe("");
        for (const value of values) expect(value).toMatch(EVENT_VALUE);
      }
    }
    const visitor = (who: string) => apps.filter((a) => a.policy.fields.visitor === who).length;
    expect([visitor("all") > 0, visitor("ask"), visitor("off")]).toEqual([true, 1, 1]);
    expect(one("field-guide").policy.fields).toEqual(presetPolicy("pages").fields);
    expect(one("openzcad").policy.events.export!.values).toContain("step");
    expect(one("openfea").pending).toMatchObject({ starts: "2026-12-23T00:00:00.000Z" });
    expect(one("openlattice3d").refusedHost).not.toBeNull();
    expect(one("openlattice3d").hosts).not.toContain(one("openlattice3d").refusedHost!.host);
    expect(one("openlattice3d").refusals.length).toBeGreaterThan(0);
    expect(apps.filter((a) => a.lastSeen === null).map((a) => a.id)).toEqual(["unit-converter"]);
    // The last page is known to the hour, like the totals.
    expect(one("studio").lastSeen).toBe("2026-12-22T15:00:00Z");
  });
  it("has OpenZCAD Beta and Stable as two apps with visits of their own", async () => {
    const pair = apps.filter((a) => a.id.startsWith("openzcad"));
    expect(pair.map((a) => [a.id, a.name, a.builtin])).toEqual([
      ["openzcad", "OpenZCAD Beta", true],
      ["openzcad-stable", "OpenZCAD Stable", true],
    ]);
    const [beta, stable] = await Promise.all(pair.map((a) => client.report(query(a.id))));
    expect(stable!.totals.visits).toBeGreaterThan(0);
    expect(stable!.totals).not.toEqual(beta!.totals);
    expect(stable!.breakdowns.app).toMatchObject([{ value: "openzcad-stable", count: stable!.totals.visits }]);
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
});

describe("demo numbers", () => {
  it.each([query(), query("openzcad", 7), query("studio", 90)])("adds up: the daily series gives the totals ($app, $from)", async (q) => {
    expect(parseQuery(new URLSearchParams({ ...q }), [], now)).toEqual(q);
    const r = await client.report(q);
    expect(r.granularity).toBe("day");
    expect(r.series[0]!.at).toBe(q.from);
    expect(r.series.at(-1)!.at).toBe(q.to);
    for (const key of ["visitors", "visits", "pageviews"] as const) expect(total(r.series, key)).toBe(r.totals[key]);
    expect(r.totals.visits).toBeGreaterThan(0);
    expect(r.totals.visitors).toBeLessThanOrEqual(r.totals.visits);
    expect(r.totals.visits).toBeLessThanOrEqual(r.totals.pageviews);
    expect(r.totals.bounceRate).toBeGreaterThan(0.1);
    expect(r.totals.bounceRate).toBeLessThan(0.8);
    // The earlier line has whole days; the earlier total stops at the hour it is today.
    expect(r.comparison).toEqual(comparisonOf(q, now));
    expect(r.comparison).toMatchObject(previousPeriod(q));
    expect(total(r.previousSeries!, "visits")).toBeGreaterThanOrEqual(r.previous!.visits);
    expect(total(r.previousSeries!.slice(0, -1), "visits")).toBeLessThanOrEqual(r.previous!.visits);
  });
  it("counts a single day by hour, up to the current one", async () => {
    const today = await client.report(query("all", 1));
    expect(today.granularity).toBe("hour");
    expect(today.series).toHaveLength(16);
    expect(today.series.at(-1)!.at).toBe("2026-12-22T15");
    // Also visitors: each counts once, in the hour of their first page.
    for (const key of ["visitors", "visits", "pageviews"] as const) expect(total(today.series, key)).toBe(today.totals[key]);
    const before = await client.report({ app: "all", from: day(1), to: day(1) });
    expect(before.series).toHaveLength(24);
    expect(before.totals).toEqual(today.previous);
    expect(today.previousSeries).toEqual(before.series);
  });
  it("overview, report, lists and the live number agree", async () => {
    const [all, overview] = await Promise.all([client.report(query()), client.overview(query())]);
    expect(overview.apps.map((a) => a.id)).toEqual(apps.map((a) => a.id));
    for (const key of ["visitors", "visits", "pageviews", "events"] as const)
      expect(overview.apps.reduce((n, a) => n + a.totals[key], 0)).toBe(all.totals[key]);
    for (const a of overview.apps) expect((await client.report(query(a.id))).totals).toEqual(a.totals);
    expect(overview.apps.reduce((n, a) => n + (a.live ?? 0), 0)).toBe(all.live);
    expect((await client.live("all")).visitors).toBe(all.live);
    expect(all.live).toBeGreaterThan(0);
  });
  it.each(DIMENSIONS)("the %s list has the same rows short and long, most first", async (dim) => {
    const [report, list] = await Promise.all([client.report(query()), client.breakdown(query(), dim, BREAKDOWN_MAX)]),
      rows = list.rows!;
    expect(list).toMatchObject({ dim, basis: "visits", truncated: false });
    expect(rows.length).toBeGreaterThan(0);
    expect(report.breakdowns[dim]).toEqual(rows.slice(0, BREAKDOWN_LIMIT));
    expect(rows.map((r) => r.count)).toEqual(rows.map((r) => r.count).sort((a, b) => b - a));
    if (rows.length > 1) expect(await client.breakdown(query(), dim, 1)).toMatchObject({ truncated: true, rows: { length: 1 } });
  });
  it("gives lists that add up to what they are shares of", async () => {
    const { totals, breakdowns: b } = await client.report(query("studio")),
      sum = async (dim: "page" | "entry" | "source" | "country" | "device" | "event") => total((await client.breakdown(query("studio"), dim, BREAKDOWN_MAX)).rows!, "count");
    for (const dim of ["entry", "source", "country", "device"] as const) expect(await sum(dim), dim).toBe(totals.visits);
    expect(await sum("page")).toBe(totals.pageviews);
    expect(await sum("event")).toBe(totals.events);
    // Most visits have no campaign.
    expect(total(b.campaign!, "count")).toBeLessThan(totals.visits);
  });
  it("shows an event by day and with its listed values only", async () => {
    const { rows } = await client.breakdown(query("openzcad"), "event", BREAKDOWN_MAX),
      event = await client.event(query("openzcad"), "export");
    expect(event.count).toBe(rows!.find((r) => r.value === "export")!.count);
    expect(total(event.series, "count")).toBe(event.count);
    expect(event.previous).toBe(total(event.previousSeries!, "count"));
    expect(event.values!.map((v) => v.value).sort()).toEqual([...one("openzcad").policy.events.export!.values!].sort());
    expect(total(event.values!, "count")).toBe(event.count);
    expect((await client.event(query("openzcad"), "share-link")).values).toEqual([]);
  });
});

describe("what each app may send decides what there is", () => {
  it("has pageviews but no visits, visitors, time or countries where only pages are counted", async () => {
    const r = await client.report(query("field-guide"));
    expect(r).toMatchObject({ basis: "pageviews", live: null, totals: { visits: 0, visitors: 0, bounceRate: null, timeInView: null } });
    expect(r.totals.pageviews).toBeGreaterThan(0);
    expect(r.breakdowns.page!.length).toBeGreaterThan(0);
    for (const dim of ["entry", "country", "browser", "campaign"] as const) expect(r.breakdowns[dim], dim).toEqual([]);
    // Without visits nobody can say who came directly.
    expect(r.breakdowns.source!.map((s) => s.value)).not.toContain("Direct");
    expect((await client.live("field-guide")).visitors).toBeNull();
  });
  it("leaves out a value that is switched off", async () => {
    // OpenFEA counts campaigns from tomorrow on.
    expect(one("openfea").policy.fields.campaign).toBe("off");
    expect(one("openfea").pending!.policy.fields.campaign).toBe("all");
    expect((await client.report(query("openfea"))).breakdowns.campaign).toEqual([]);
  });
  it("has totals but no lists under five visits", async () => {
    // Shortly after midnight few have come.
    const early = demoAnalytics(new Date("2026-12-22T00:20:00Z")),
      { apps: list } = await early.overview({ from: day(0), to: day(0) }),
      few = list.filter((a) => a.totals.visits > 0 && a.totals.visits < SMALL_GROUP);
    expect(few.length).toBeGreaterThan(0);
    for (const { id, totals } of few) {
      const r = await early.report({ app: id, from: day(0), to: day(0) });
      expect(r.totals.visits).toBe(totals.visits);
      expect(r.tooSmall).toEqual([id]);
      for (const dim of DIMENSIONS) if (dim !== "app") expect(r.breakdowns[dim], dim).toBeNull();
    }
  });
  it("compares every app it knew for the whole earlier period", async () => {
    const { apps: list } = await client.overview(query("all", 90));
    expect(list.filter((a) => a.previous === null).map((a) => a.id)).toEqual(["unit-converter"]);
    expect((await client.report(query("unit-converter"))).firstDay).toBeNull();
    expect((await client.report(query("all", 90))).previous!.visits).toBe(list.reduce((n, a) => n + (a.previous?.visits ?? 0), 0));
  });
});

describe("changing demo apps", () => {
  const withFields = (a: AppConfig, fields: Partial<Policy["fields"]>): Policy => ({ ...a.policy, fields: { ...a.policy.fields, ...fields } });
  it("keeps registry changes in memory", async () => {
    const mine = demoAnalytics(now),
      made = await mine.createApp({ name: "Recipe Box", hosts: ["recipes.example.com"], preset: "pages" });
    expect(made).toMatchObject({ id: "recipe-box", collecting: true, lastSeen: null, builtin: false, counted: false, policy: presetPolicy("pages") });
    expect(made.siteKey).toMatch(SITE_KEY);
    for (const preset of PRESETS) expect((await mine.createApp({ name: "Recipe Box", hosts: [], preset })).policy).toEqual(presetPolicy(preset));
    expect((await mine.apps()).map((a) => a.id)).toEqual(expect.arrayContaining(["recipe-box-2", "recipe-box-3"]));
    expect((await mine.updateApp("recipe-box", { name: "Recipes" })).name).toBe("Recipes");
    expect((await mine.rotateKey("recipe-box")).siteKey).not.toBe(made.siteKey);
    await mine.deleteApp("recipe-box");
    expect((await mine.apps()).some((a) => a.id === "recipe-box")).toBe(false);
    await expect(mine.deleteApp("openzcad")).rejects.toThrow("cannot be deleted");
    expect(await client.apps()).toHaveLength(7);
  });
  it("applies less at once and more from tomorrow, as the server does", async () => {
    const mine = demoAnalytics(now),
      a = one("studio"),
      less = await mine.savePolicy("studio", { policy: withFields(a, { country: "off" }), version: a.policyVersion });
    expect(less).toMatchObject({ pending: null, policyVersion: a.policyVersion + 1, policy: { fields: { country: "off" } } });
    const more = await mine.savePolicy("studio", { policy: withFields(less, { country: "all", client: "off" }), version: less.policyVersion });
    expect(more.policy.fields).toMatchObject({ country: "off", client: "off" });
    expect(more.pending).toMatchObject({ starts: "2026-12-23T00:00:00.000Z", policy: { fields: { country: "all", client: "off" } } });
    // Saving what applies now withdraws what was planned.
    const back = await mine.savePolicy("studio", { policy: more.policy, version: more.policyVersion });
    expect(back.pending).toBeNull();
    expect((await mine.apps()).find((x) => x.id === "studio")).toEqual(back);
  });
  it("saves only tomorrow's version where nothing changes today, and nothing where nothing changes", async () => {
    const mine = demoAnalytics(now),
      a = one("openfea"),
      again = await mine.savePolicy("openfea", { policy: a.pending!.policy, version: a.policyVersion });
    expect(again).toMatchObject({ policyVersion: a.policyVersion + 1, policy: { fields: { campaign: "off" } }, pending: { policy: { fields: { campaign: "all" } } } });
    const same = one("studio");
    await expect(mine.savePolicy("studio", { policy: same.policy, version: same.policyVersion })).rejects.toThrow("Nothing to change.");
  });
  it("deletes totals with the change or later, as the server does", async () => {
    const mine = demoAnalytics(now),
      a = one("studio"),
      q = query("studio"),
      before = await mine.report(q),
      { contact: _, ...left } = a.policy.events,
      policy = { ...withFields(a, { country: "off", visitor: "off", time: "off" }), events: left };
    let saved = await mine.savePolicy("studio", { policy, version: a.policyVersion, erase: ["country", "event:contact"] });
    const some = await mine.report(q);
    expect(some.breakdowns.country).toEqual([]);
    expect(some.breakdowns.event!.map((r) => r.value)).toEqual(["newsletter"]);
    expect(some.totals.visits).toBe(before.totals.visits);
    expect(some.totals.timeInView).toBeGreaterThan(0);
    // Switched off then, deleted now, with nothing else changed.
    saved = await mine.savePolicy("studio", { policy: saved.policy, version: saved.policyVersion, erase: ["visitor", "time"] });
    const rest = await mine.report(q);
    expect(rest).toMatchObject({ basis: "pageviews", totals: { visitors: 0, visits: 0, timeInView: null, pageviews: before.totals.pageviews } });
    // These lists held visits and nothing else.
    for (const dim of ["source", "campaign", "browser", "entry"] as const) expect(rest.breakdowns[dim], dim).toEqual([]);
    expect(rest.breakdowns.page!.length).toBeGreaterThan(0);
    await expect(mine.savePolicy("studio", { policy: saved.policy, version: saved.policyVersion, erase: ["page"] })).rejects.toThrow("Turn page off before you delete its totals.");
    // Other apps keep theirs.
    expect((await mine.report(query("openfea"))).totals).toEqual((await client.report(query("openfea"))).totals);
  });
  it("forgets a refused hostname once it is on the list", async () => {
    const mine = demoAnalytics(now),
      { hosts, refusedHost } = one("openlattice3d");
    expect((await mine.updateApp("openlattice3d", { hosts })).refusedHost).toEqual(refusedHost);
    expect((await mine.updateApp("openlattice3d", { hosts: [...hosts, refusedHost!.host] })).refusedHost).toBeNull();
  });
  it("applies everything at once where nothing was ever counted", async () => {
    const mine = demoAnalytics(now),
      made = await mine.createApp({ name: "Fresh", hosts: ["fresh.example.com"], preset: "none" }),
      saved = await mine.savePolicy("fresh", { policy: presetPolicy("visits"), version: made.policyVersion });
    expect(saved.pending).toBeNull();
    expect(saved.policy.fields).toEqual(presetPolicy("visits").fields);
  });
  it("refuses what the server refuses", async () => {
    const mine = demoAnalytics(now),
      a = one("studio"),
      bad: Policy = { ...a.policy, events: { "Not a name": { who: "all", says: "x" } } };
    await expect(mine.savePolicy("studio", { policy: bad, version: a.policyVersion })).rejects.toThrow(problem(bad)!);
    await expect(mine.savePolicy("studio", { policy: a.policy, version: a.policyVersion - 1 })).rejects.toThrow("Someone else changed");
    await expect(mine.savePolicy("nope", { policy: a.policy, version: 1 })).rejects.toThrow("App not found.");
  });
  it("stops when the page has moved on", async () => {
    await expect(client.report(query(), AbortSignal.abort())).rejects.toThrow();
  });
});
