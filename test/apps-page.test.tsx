// @vitest-environment node
// Settings: the list of apps, the notices of the shell and the Privacy page, as static HTML.
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppConfig } from "../src/analytics/contract";
import { presetPolicy } from "../src/analytics/policy";
import { APP_NAMES, BUILTIN_APPS } from "../src/contract";
import { AppsPage } from "../web/analytics/AppsPage";
import { draftOf, unsavedOf } from "../web/analytics/apps/draft";
import type { AnalyticsClient } from "../web/analytics/client";
import { builtinApps } from "../web/shell/nav";
import { NotForApp } from "../web/shell/notices";
import { PrivacyPage } from "../web/shell/PrivacyPage";

const html = (node: ReactElement) => renderToStaticMarkup(node);
const words = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").replace(/ ([.,;:)])/g, "$1");
const app = (over: Partial<AppConfig> = {}): AppConfig => ({
  id: "docs",
  name: "Field Guide",
  siteKey: "gl_00112233445566aa",
  hosts: ["docs.example.com"],
  color: "amber",
  collecting: true,
  builtin: false,
  createdAt: "2026-12-01T00:00:00Z",
  lastSeen: new Date().toISOString(),
  policy: presetPolicy("visits"),
  policyVersion: 1,
  pending: null,
  counted: true,
  refusals: [],
  refusedHost: null,
  link: null,
  ...over,
});
const ago = (days: number) => new Date(Date.now() - days * 86400_000).toISOString();

afterEach(() => vi.unstubAllGlobals());
const page = (apps: AppConfig[], { selected = "all", adding = false, search = "", client = { origin: "https://glimpse.example.com" } as AnalyticsClient } = {}) => {
  vi.stubGlobal("location", { search });
  return html(
    <AppsPage
      client={client}
      apps={apps}
      navigate={() => {}}
      onStatus={() => {}}
      demo={false}
      selected={selected}
      adding={adding}
      setAdding={() => {}}
      onApps={() => {}}
    />,
  );
};
/** The text of each app's line, in the order shown. */
const lines = (out: string) => [...out.matchAll(/<h2>(.*?)<\/h2>/g)].map((m) => words(m[1]!).trim());

describe("Apps page", () => {
  it("shows an app on one line: name, hostname, what it collects and its last visit", () => {
    const list = [
      app({ id: "a", name: "A", pending: { policy: presetPolicy("visits"), starts: "2099-01-01T00:00:00Z" }, hosts: ["a.example.com", "www.a.example.com"] }),
      app({ id: "b", name: "B", lastSeen: null }),
      app({ id: "c", name: "C", hosts: [], lastSeen: null }),
      app({ id: "d", name: "D", collecting: false, lastSeen: ago(3) }),
      app({ id: "e", name: "E", lastSeen: ago(12), policy: presetPolicy("none") }),
    ];
    expect(lines(page([...list, ...builtinApps])).slice(0, 5)).toEqual([
      "A a.example.com and 1 more Sends: Visits Planned Last counted: This hour",
      "B docs.example.com Sends: Visits Last counted: Waiting for first visit",
      "C No hostname yet Sends: Nothing yet Last counted: —",
      "D docs.example.com Sends: Paused Last counted: 3 d ago",
      "E docs.example.com Sends: Nothing Last counted: 12 d ago",
    ]);
    expect(page(list)).not.toContain("app-detail");
  });
  it("marks an app whose choices are not saved while its form is closed", () => {
    const client = { origin: "https://glimpse.example.com" } as AnalyticsClient,
      a = app({ id: "a", name: "A" });
    unsavedOf(client).set("a", { base: a, draft: draftOf(presetPolicy("none")) });
    expect(lines(page([a, app({ id: "b", name: "B" })], { client })).map((l) => l.includes("Not saved"))).toEqual([true, false]);
    // Open, the form says it.
    expect(lines(page([a], { client, selected: "a" }))[0]).not.toContain("Not saved");
  });
  it("sorts by its headings, with apps that have no value last both ways", () => {
    const list = [
        app({ id: "a", name: "A", hosts: [], lastSeen: null }),
        app({ id: "b", name: "B", hosts: ["z.example.com"], lastSeen: ago(9), policy: presetPolicy("pages") }),
        app({ id: "c", name: "C", hosts: ["y.example.com"], lastSeen: ago(1), policy: presetPolicy("ask") }),
      ],
      order = (sort: string) => lines(page(list, { search: `?sort=${sort}` })).map((l) => l[0]).join("");
    expect(order("")).toBe("ABC");
    expect(order("name.desc")).toBe("CBA");
    expect(order("host.asc")).toBe("CBA");
    expect(order("level.desc")).toBe("CBA");
    expect(order("seen.desc")).toBe("CBA");
    expect(order("seen.asc")).toBe("BCA");
    expect(page(list, { search: "?sort=seen.desc" })).toMatch(/Last counted<span class="sr-only">, sorted descending/);
  });
  it("opens the selected app with its settings, and its code first until a visit arrives", () => {
    const out = page([app()], { selected: "docs" });
    expect(out).toContain('aria-expanded="true"');
    expect(out).toContain("src=&quot;https://glimpse.example.com/t/gl_00112233445566aa.js&quot;");
    expect(out).toContain('role="switch"');
    expect(out).toContain("Delete app");
    expect(out).toContain('<details class="app-part"><summary><h3>Install');
    expect(out.indexOf("What this site sends")).toBeLessThan(out.indexOf("<h3>Install"));
    const waiting = page([app({ lastSeen: null })], { selected: "docs" });
    expect(waiting).toContain('<details class="app-part" open=""><summary><h3>Install');
    expect(waiting.indexOf("<h3>Install")).toBeLessThan(waiting.indexOf("What this site sends"));
  });
  it("says an app is paused, however recent its last visit is", () => {
    const shown = (over: Partial<AppConfig>) => page([app(over)], { selected: "docs" });
    expect(shown({})).toContain("Receiving.");
    expect(shown({ collecting: false })).not.toContain("Receiving.");
    expect(shown({ collecting: false })).toContain("Paused, so nothing is counted.");
    expect(shown({ lastSeen: ago(300) })).toContain("No recent visits.");
    // It would wait for ever for a page that its own settings hold back.
    const none = shown({ policy: presetPolicy("none"), lastSeen: null });
    expect(none).toContain("This site is set to count no pages.");
    expect(none).not.toContain("Waiting");
  });
  it("adds an app from the header, not from a panel of its own", () => {
    const out = page([app()]);
    expect(out.match(/Add app/g)).toHaveLength(1);
    expect(out).toContain('<button type="button" class="primary">Add app</button>');
    expect(page([app()], { adding: true })).toContain("Website address");
  });
  it("lets a new app start with Visits, Ask first or Pages only, and claims no legal verdict", () => {
    const out = page([], { adding: true }),
      cards = [...out.matchAll(/<input type="radio"[^>]*value="(\w+)"[^>]*>/g)];
    expect(cards.map((m) => m[1])).toEqual(["visits", "ask", "pages"]);
    expect(cards.map((m) => / checked=""/.test(m[0]))).toEqual([true, false, false]);
    expect(out).toContain("For visitors in the EU, UK or Switzerland, Ask first is the careful choice.");
    expect(words(out)).not.toMatch(/GDPR|complian|lawful|legal/i);
  });
  it("gives the code, what a content policy needs, the privacy text and the public page", () => {
    const out = page([app()], { selected: "docs" });
    expect(out).toContain("script-src https://glimpse.example.com; connect-src https://glimpse.example.com;");
    expect(out).toContain('href="https://glimpse.example.com/t/gl_00112233445566aa" target="_blank"');
    expect(out).toContain("We count how Field Guide is used");
    expect(out).toContain("#glimpse");
    // Only a site that asks can have a banner of its own.
    expect(out).not.toContain("glimpse.allow()");
    const asks = page([app({ policy: presetPolicy("ask") })], { selected: "docs" });
    for (const part of ["data-ask=&quot;manual&quot;", "glimpse.allow()", "glimpse.refuse()"]) expect(asks).toContain(part);
    // Without an answer choice() is "ask", not empty: a banner that waits for nothing never appears.
    expect(asks).toContain('Show your banner only when <code>glimpse.choice()</code> returns <code>&quot;ask&quot;</code>.');
  });
  it("gives the privacy text for a planned change as well, so it can be published in time", () => {
    const out = page([app({ policy: presetPolicy("pages"), pending: { policy: presetPolicy("visits"), starts: "2026-12-27T00:00:00.000Z" } })], { selected: "docs" });
    expect(out).toContain("What to say from 27 December, 00:00 UTC:");
    expect(out.match(/We count how Field Guide is used/g)).toHaveLength(2);
    expect(words(out)).toContain("Changes on 27 December, 00:00 UTC. Until then the site sends what it did before.");
    expect(out).toContain("Go back to what applies today");
  });
  it("names an unknown hostname while that is news, and offers to add it", () => {
    const shown = (over: Partial<AppConfig>) => page([app(over)], { selected: "docs" }),
      refusedHost = { host: "beta.example.com", at: ago(1) };
    expect(shown({ refusedHost })).toContain("Messages arrive from beta.example.com.");
    expect(shown({ refusedHost })).toContain(">Add beta.example.com</button>");
    // The registry keeps the day alone.
    expect(shown({ refusedHost: { ...refusedHost, at: ago(6).slice(0, 10) } })).toContain("Messages arrive from beta.example.com.");
    expect(shown({ refusedHost: { ...refusedHost, at: ago(9).slice(0, 10) } })).not.toContain("beta.example.com");
    expect(shown({ refusedHost, hosts: ["*.example.com"] })).not.toContain("Messages arrive");
    expect(shown({ refusedHost, hosts: Array.from({ length: 20 }, (_, i) => `s${i}.example.com`) })).toContain("The list is full");
  });
  it("says why messages were not counted, and keeps those that were out of the sum", () => {
    const out = words(
      page([app({ refusals: [{ reason: "event", count: 1200 }, { reason: "visitor", count: 40 }, { reason: "limit", count: 1 }] })], { selected: "docs" }),
    );
    expect(out).toContain("Not counted 1,201 messages in the last 7 days");
    expect(out).toContain("1,200 Named an event that is not declared");
    expect(out).toContain("40 Pages counted without their visitor");
    expect(words(page([app()], { selected: "docs" }))).toContain("Nothing was refused in the last 7 days.");
  });
  it("says that the first hostname is published, and that an unknown one is noted", () => {
    const out = words(page([app()], { selected: "docs" }));
    expect(out).toContain("The first one is shown on the public page, with a link to the visitor’s switch.");
    expect(out).toContain("the last hostname that is not on your list");
  });
  it("has a place for messages that outlives the form or row they are about", () => {
    expect(page([])).toMatch(/class="apps-message" role="status"/);
  });
  it("offers no snippet before there is a hostname", () => {
    const out = page(builtinApps, { selected: "openzcad" });
    expect(out).toContain("Start with one website");
    expect(out).not.toContain("code to paste");
    expect(out).not.toContain("&lt;script");
    expect(page([...builtinApps, app()])).not.toContain("Start with one website");
  });
  it("shows built-in consent directions instead of a second tracker", () => {
    const out = page([app({ id: "openfea", builtin: true })], { selected: "openfea" });
    expect(out).toContain("Storage → Count visits");
    expect(out).not.toMatch(/The code for your site|link to the visitor’s switch/);
    expect(out).not.toContain("#glimpse");
    expect(out).not.toContain("&lt;script");
  });
  it("never offers to delete a built-in app", () => {
    for (const id of BUILTIN_APPS) {
      const out = page(builtinApps, { selected: id });
      expect(out).toContain("Replace site key");
      expect(out).not.toContain("Delete app");
      // Made by hand before migration 0010, which marks it as built in.
      expect(page(builtinApps.map((a) => ({ ...a, builtin: false })), { selected: id })).not.toContain("Delete app");
    }
  });
  it("says in one line what a missing OpenZCAD Stable needs", () => {
    const before = builtinApps.filter((a) => a.id !== "openzcad-stable").map((a) => (a.id === "openzcad" ? { ...a, name: "OpenZCAD" } : a)),
      out = page(before, { selected: "openzcad-stable" });
    expect(words(out)).toContain(
      "OpenZCAD Stable can collect website visits once the migration 0010_openzcad_stable_app.sql is applied. Its service data already works.",
    );
    // Only what is in the registry can be opened, under the name the app switcher uses.
    expect(lines(out).map((l) => l.split(" No hostname")[0])).toEqual(["OpenFEA", "OpenLattice3D", "OpenZCAD Beta"]);
    expect(out).not.toContain('aria-expanded="true"');
    expect(page(builtinApps)).not.toContain("0010_openzcad_stable_app.sql");
  });
});

describe("notices", () => {
  it("says why a page is empty, names every built-in app and offers two ways out", () => {
    const out = html(<NotForApp page="Usage" app={app()} onAll={() => {}} onTraffic={() => {}} />);
    expect(out).toContain("Field Guide has no usage data");
    for (const id of BUILTIN_APPS) expect(out).toContain(APP_NAMES[id]);
    expect(out).toContain(">Field Guide traffic</button>");
    expect(out).toContain(">Usage for all apps</button>");
    expect(out.match(/<button/g)).toHaveLength(2);
  });
});

describe("Privacy page", () => {
  const text = words(html(<PrivacyPage />));
  it("treats OpenZCAD Beta and Stable as two apps", () => {
    expect(text).not.toMatch(/channel/i);
    expect(text).toContain("OpenZCAD Beta and Stable are separate apps");
    for (const id of BUILTIN_APPS) expect(text).toContain(APP_NAMES[id]);
    expect(text).toContain("Built-in apps can be paused, not deleted");
    expect(text).toContain("only when the visitor enables Count visits");
    expect(text).toContain("On sites with the Glimpse script");
  });
  it("says what is true of web analytics since records gave way to totals", () => {
    for (const fact of [
      "no record of a visit",
      "25 months",
      "fewer than 5 times",
      "deleted in the first hour after midnight UTC",
      "Global Privacy Control and Do Not Track stop counting altogether",
      "Short IDs and names are not recognised",
      "up to 30 days",
      "For 30 days: why messages were refused, as a number per day, and the last hostname that used an app’s key without being on its list.",
      "utm_source, utm_medium, utm_campaign, ref and source",
      "does not certify legal compliance",
    ])
      expect(text).toContain(fact);
    for (const past of ["180 days", "optOut", "random ID", "both levels", "Detailed", "journeys"]) expect(text).not.toContain(past);
  });
  it("does not claim that Issues holds daily totals only", () => {
    expect(text).toContain("the diagnostics on Issues use daily totals");
    expect(text).toContain("up to 15 stack frames");
    expect(text).toContain("Closed issues are deleted 90 days after they were last seen");
  });
  it("says that new events of an app wait for a person", () => {
    expect(text).toContain("waits in Apps until a person approves it, and nothing about it is stored before");
  });
  it("names every kind of range that is accepted after opt-in", () => {
    expect(text).toContain("ranges of size, part count and lattice cells");
  });
});
