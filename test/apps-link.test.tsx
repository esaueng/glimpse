// @vitest-environment node
// Settings, Apps: what an app itself says it counts, and the decision about it.
import { readFileSync } from "node:fs";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppConfig, AppLink, AppLinkEvent } from "../src/analytics/contract";
import { presetPolicy } from "../src/analytics/policy";
import { problem, type GlimpseFile } from "../packages/glimpse/src/file";
import { AppsPage } from "../web/analytics/AppsPage";
import { AppEvents, linkNote, named, valuesIn } from "../web/analytics/apps/AppEvents";
import { toApprove } from "../web/analytics/apps/status";
import type { AnalyticsClient } from "../web/analytics/client";
import { demoAnalytics } from "../web/analytics/demo";
import { liveAnalytics } from "../web/analytics/live";
import { bucketLabel, diagnosticLabel, eventLabel, label } from "../web/labels";

const html = (node: ReactElement) => renderToStaticMarkup(node),
  words = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").replace(/ ([.,;:)])/g, "$1");
type Values = AppLinkEvent["values"];
const event = (name: string, values: Values, over: Partial<AppLinkEvent> = {}): AppLinkEvent => ({ event: name, purpose: "usage", says: `Sentence of ${name}`, notice: 1, values, ...over }),
  is = (state: Values[number]["state"], value = "none", count = 0) => ({ value, state, count });
const link = (events: AppLinkEvent[], over: Partial<AppLink> = {}): AppLink => ({
  file: "abc", seen: new Date().toISOString(), unseen: false, warnings: [], changed: [], full: false, name: "Lattice", notice: 2, purposes: { usage: "What you do." }, never: ["Your models"], events, others: [],
  ...over,
});
const app = (link: AppLink | null, over: Partial<AppConfig> = {}): AppConfig => ({
  id: "openlattice3d", name: "OpenLattice3D", siteKey: "gl_00112233445566aa", hosts: ["lattice.example.com"], color: "violet", collecting: true, builtin: true,
  createdAt: "2026-12-01T00:00:00Z", lastSeen: new Date().toISOString(), policy: presetPolicy("visits"), policyVersion: 1, pending: null, counted: true, refusals: [], refusedHost: null, link,
  ...over,
});
const client = { origin: "https://glimpse.example.com" } as AnalyticsClient;
const part = (l: AppLink) => html(<AppEvents client={client} app={app(l)} link={l} onChanged={() => {}} onApps={() => {}} />);
const page = (a: AppConfig, selected = a.id) => {
  vi.stubGlobal("location", { search: "" });
  return html(
    <AppsPage client={client} apps={[a]} navigate={() => {}} onStatus={() => {}} demo={false} selected={selected} adding={false} setAdding={() => {}} onApps={() => {}} />,
  );
};
afterEach(() => vi.unstubAllGlobals());

describe("what waits", () => {
  const waits = [
    event("theme", [is("waiting", "light"), is("waiting", "dark")]),
    event("preview", [is("waiting", "gte_5s"), is("waiting", "lt_1s"), is("waiting", "1s_5s")], { purpose: "performance", ranges: { gte_5s: null, "1s_5s": 5000, lt_1s: 1000 } }),
    event("crash", [is("waiting")], { purpose: "diagnostics" }),
  ];
  it("shows the sentence, the purpose in plain words, and each value or range with its limits", () => {
    const out = words(part(link(waits)));
    expect(out).toContain("Sentence of theme What people use · theme light dark Approve “Sentence of theme” Leave out “Sentence of theme”");
    expect(out).toContain("How long things take · preview lt_1s below 1,000 1s_5s 1,000 to below 5,000 gte_5s 5,000 or more");
    expect(out).toContain("What goes wrong · crash No value, only how often it happens.");
    expect(out).toContain("Approve all");
    expect(out).toContain("Counted now Nothing yet.");
  });
  it("offers to approve all only where there are several", () => {
    expect(words(part(link([waits[0]!])))).not.toContain("Approve all");
  });
  it("asks about the sentence when an event that counts gets new values, and names only those as new", () => {
    const out = words(part(link([event("export", [is("counted", "stl", 40), is("waiting", "obj"), is("left out", "ply")])])));
    expect(out).toContain("This event already counts. This value is new. Does the sentence still cover it?");
    expect(out).toContain("again. obj Approved before: stl");
    // It counts on with what was approved.
    expect(out).toContain("1 value, 1 left out stl 40 Left out: ply Count it too: ply");
    expect(words(part(link(waits)))).not.toContain("Does the sentence still cover");
  });
  it("names exactly the values that wait in a decision", () => {
    const mixed = event("export", [is("counted", "stl"), is("waiting", "obj"), is("left out", "ply")]);
    expect(named([mixed, waits[2]!], "waiting")).toEqual({ export: ["obj"], crash: ["none"] });
    expect(named([mixed], "left out")).toEqual({ export: ["ply"] });
  });
});

describe("what is decided", () => {
  it("groups what counts by purpose, with its number and values", () => {
    const out = part(link([event("size", [is("counted", "big", 5), is("counted", "small", 1200)]), event("crash", [is("counted", "none", 3)], { purpose: "diagnostics" })]));
    expect([...out.matchAll(/<h5>(.*?)<\/h5>/g)].map((m) => m[1])).toEqual(["What people use", "What goes wrong"]);
    expect(words(out)).toContain("Sentence of size size 2 values big 5 small 1,200 1,205 in the last 30 days Stop counting “Sentence of size”");
    expect(words(out)).toContain("crash 3 in the last 30 days");
    expect(words(out)).not.toMatch(/Waiting for|Left out:|older versions of the app/);
  });
  it("offers a way back for what is left out, and says what stays of it", () => {
    const out = words(part(link([event("theme", [is("left out", "light", 7), is("left out", "dark")])])));
    expect(out).toContain("Left out: 1 event Sentence of theme What people use · theme light dark 7 counted in the last 30 days.");
    expect(out).toContain("Count it “Sentence of theme”");
    expect(out).toContain("Counted now Nothing yet.");
  });
  it("lists what only older versions send, with a way to stop it", () => {
    expect(words(part(link([], { others: ["tutorial"] })))).toMatch(/Only from older versions of the app .* tutorial Stop counting “tutorial”/);
  });
  it("shows what people are told", () => {
    const out = words(part(link([])));
    for (const text of ["Notice 2. This list last arrived: this hour.", "What people use What you do.", "Never sent Your models"]) expect(out).toContain(text);
    expect(out).not.toContain("How long things take");
  });
  it("warns when the app says something else without asking again, in the words of the checker", () => {
    const warnings = ['"size" has another sentence.'];
    expect(words(part(link([], { warnings })))).toContain('without asking people again. Those who said yes read the earlier text. Correct this in the app’s glimpse.json: &quot;size&quot; has another sentence.');
    expect(words(part(link([])))).not.toContain("without asking people again");
  });
  it("asks to look through a list that says something else, also while something waits", () => {
    const events = [event("a", [is("counted")]), event("b", [is("waiting")])],
      out = words(part(link(events, { changed: ["a"], unseen: true })));
    expect(out).toContain("These say something else now, and people are asked again: Sentence of a a Looks right");
    expect(out).not.toContain("Nothing in it waits");
    expect(part(link(events, { warnings: ["x"] }))).toContain("Looks right");
  });
  it("says that an event which waits has an earlier form that counts", () => {
    const list = [event("a", [is("waiting")])];
    expect(words(part(link(list, { others: ["a"] })))).toContain("An earlier form of this event was approved, and still counts from older versions of the app.");
    expect(words(part(link(list)))).not.toContain("earlier form");
  });
  it("says that the daily limit is reached", () => {
    expect(words(part(link([], { full: true })))).toContain("reached today’s limit of 20,000 counts.");
    expect(words(part(link([])))).not.toContain("today’s limit");
  });
  it("asks to look through a new version only when nothing waits", () => {
    expect(part(link([event("a", [is("counted")])], { unseen: true }))).toContain("Looks right");
    expect(part(link([event("a", [is("waiting")])], { unseen: true }))).not.toContain("Looks right");
    expect(part(link([event("a", [is("counted")])]))).not.toContain("Looks right");
  });
});

describe("the Apps page", () => {
  const waiting = link([event("a", [is("waiting")]), event("b", [is("waiting", "x"), is("waiting", "y")])]),
    decided = link([event("a", [is("counted")])]),
    opened = (out: string) => [...out.matchAll(/<details class="app-part" open=""><summary><h3>(.*?)<\/h3>/g)].map((m) => m[1]);
  it("counts events, not values, on the row of the app", () => {
    expect(page(app(waiting), "all")).toContain('<span class="badge">2 to approve</span>');
    expect(page(app(decided), "all")).not.toContain("to approve");
    // Also for an app without a website.
    expect(page(app(waiting, { hosts: [] }), "all")).toContain("2 to approve");
    expect(toApprove(app(null))).toBe("");
  });
  it("opens the part first when something needs a person, and otherwise only names it", () => {
    expect(opened(page(app(waiting)))).toEqual(["From the app itself"]);
    expect(opened(page(app({ ...decided, unseen: true })))).toEqual(["From the app itself"]);
    expect(opened(page(app(decided)))).toEqual([]);
    expect(page(app(decided))).toContain("<h3>From the app itself</h3><span class=\"muted small\">1 event counted</span>");
    expect(page(app(null))).not.toContain("From the app itself");
  });
  it("says only what is true about the data that arrives separately", () => {
    expect(words(page(app(null)))).toContain("Product and health data from OpenLattice3D arrives separately");
    const out = words(page(app(decided)));
    expect(out).not.toContain("Product and health data");
    expect(out).toContain("What the server of OpenLattice3D counts, such as requests and errors, arrives separately");
  });
  it("says in one line how the list stands", () => {
    expect([waiting, { ...decided, unseen: true }, decided, link([event("a", [is("left out")])])].map(linkNote)).toEqual([
      "2 to approve", "A new version of the list", "1 event counted", "Nothing is counted",
    ]);
  });
});

it("posts a decision as the action 'events', and keeps the status of a refusal", async () => {
  const fetch = vi.fn(async () => Response.json({ error: "Reload the page." }, { status: 409 }));
  vi.stubGlobal("fetch", fetch);
  await expect(liveAnalytics.decideEvents("openlattice3d", { file: "abc", allow: { a: ["x"] } })).rejects.toMatchObject({ status: 409, message: "Reload the page." });
  const [path, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
  expect(path).toBe("/api/apps/openlattice3d");
  expect(JSON.parse(String(init.body))).toEqual({ action: "events", file: "abc", allow: { a: ["x"] } });
});

describe("the demo", () => {
  const now = new Date("2026-12-26T12:34:00Z"),
    start = async () => {
      const demo = demoAnalytics(now),
        find = async () => (await demo.apps()).find((a) => a.link)!;
      return { demo, app: await find(), find };
    },
    of = (link: AppLink | null, name: string) => link!.events.find((e) => e.event === name)!;
  it("has a list that Glimpse would accept, with something waiting and no warning", async () => {
    const { app } = await start(),
      l = app.link!,
      file = {
        app: app.id, name: l.name, notice: l.notice, purposes: l.purposes, never: l.never,
        events: Object.fromEntries(
          l.events.map(({ event, purpose, says, notice, values, ranges, unit }) => [event, { purpose, says, notice, ...(ranges ? { ranges, unit } : values[0]!.value !== "none" && { values: values.map((v) => v.value) }) }]),
        ),
      } as GlimpseFile;
    expect(problem(file)).toBeNull();
    expect(toApprove(app)).toBe("3 to approve");
    expect(l.warnings).toEqual([]);
    // Nothing is stored before it is approved, and what counts has numbers.
    for (const e of l.events) {
      for (const v of valuesIn(e, "waiting")) expect(v.count).toBe(0);
      for (const v of valuesIn(e, "counted")) expect(v.count, `${e.event}/${v.value}`).toBeGreaterThan(0);
    }
  });
  it("applies a decision to what it names, and to nothing else", async () => {
    const { demo, app, find } = await start(),
      { file } = app.link!,
      before = of(app.link, "workspace_opened");
    const next = await demo.decideEvents(app.id, { file, allow: named([of(app.link, "template_opened")], "waiting"), leave: { feature_category: ["repair"] } });
    expect(toApprove(next)).toBe("1 to approve");
    expect(valuesIn(of(next.link, "template_opened"), "counted")).toHaveLength(4);
    expect(valuesIn(of(next.link, "feature_category"), "left out").map((v) => v.value)).toEqual(["repair"]);
    expect(valuesIn(of(next.link, "feature_category"), "counted")).toHaveLength(4);
    expect(of(next.link, "workspace_opened")).toEqual(before);
    expect((await find()).link).toEqual(next.link);
    expect(next.link!.unseen).toBe(false);
  });
  it("stops an event, deletes its totals only when asked, and refuses an old list", async () => {
    const { demo, app } = await start(),
      { file, others } = app.link!;
    const next = await demo.decideEvents(app.id, { file, stop: ["workspace_opened", "export_failed", ...others], erase: ["export_failed"] });
    expect(of(next.link, "workspace_opened").values[0]).toEqual({ ...of(app.link, "workspace_opened").values[0], state: "left out" });
    expect(of(next.link, "export_failed").values).toEqual([{ value: "none", state: "left out", count: 0 }]);
    expect(next.link!.others).toEqual([]);
    await expect(demo.decideEvents(app.id, { file: "older", stop: ["export_failed"] })).rejects.toMatchObject({ status: 409 });
  });
});

describe("names of events and values that Glimpse does not know", () => {
  it("reads well for any name that an app may use", () => {
    expect(["template_opened", "colour-theme", "Start"].map(eventLabel)).toEqual(["Template opened", "Colour theme", "Start"]);
    expect(["lt_5s", "5s_10s", "gte_10s", "gear-housing", "direct_edit"].map((v) => bucketLabel("preview", v))).toEqual(["<5s", "5s–10s", "≥10s", "gear-housing", "direct edit"]);
    expect([diagnosticLabel("error_mesh"), diagnosticLabel("error_disk_full")]).toEqual(["Mesh", "Disk full"]);
  });
  it("is text also for a name that every object has", () => {
    for (const name of ["constructor", "toString", "valueOf"]) {
      for (const text of [eventLabel(name), bucketLabel("preview", name), bucketLabel("lattice_cells", name), bucketLabel("cloud_status", name), label({}, name), diagnosticLabel(name)]) {
        expect(typeof text).toBe("string");
        expect(text).not.toMatch(/function|native/);
      }
    }
    for (const name of ["error_", "a___", "a."]) expect(eventLabel(name)).not.toBe("");
  });
  it("shows the events of the list of OpenLattice3D under readable names", () => {
    const { events } = JSON.parse(readFileSync(new URL("./fixtures/openlattice3d.glimpse.json", import.meta.url), "utf8")) as GlimpseFile;
    for (const name of Object.keys(events)) expect(eventLabel(name)).toMatch(/^[A-Z][^_]*$/);
  });
});
