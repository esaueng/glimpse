// @vitest-environment node
// Settings: the list of apps, the notices of the shell and the Privacy page, as static HTML.
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppConfig } from "../src/analytics/contract";
import { APP_NAMES, BUILTIN_APPS } from "../src/contract";
import { AppsPage } from "../web/analytics/AppsPage";
import type { AnalyticsClient } from "../web/analytics/client";
import { builtinApps } from "../web/shell/nav";
import { NotForApp } from "../web/shell/notices";
import { PrivacyPage } from "../web/shell/PrivacyPage";

const html = (node: ReactElement) => renderToStaticMarkup(node);
const words = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").replace(/ ([.,;:)])/g, "$1");
const app = (over: Partial<AppConfig> = {}): AppConfig => ({
  id: "docs",
  name: "Field Guide",
  siteKey: `gl_${"01234567"}89abcdef`,
  hosts: ["docs.example.com"],
  color: "amber",
  collecting: true,
  detailed: false,
  builtin: false,
  createdAt: "2026-12-01T00:00:00Z",
  lastSeen: new Date().toISOString(),
  ...over,
});
const ago = (days: number) => new Date(Date.now() - days * 86400_000).toISOString();

afterEach(() => vi.unstubAllGlobals());
const page = (apps: AppConfig[], { selected = "all", adding = false, search = "" } = {}) => {
  vi.stubGlobal("location", { search });
  return html(
    <AppsPage
      client={{ origin: "https://glimpse.example.com" } as AnalyticsClient}
      apps={apps}
      app="all"
      from="2026-12-01"
      to="2026-12-22"
      filters={[]}
      setFilters={() => {}}
      event={null}
      setEvent={() => {}}
      openDay={() => {}}
      refreshApps={() => {}}
      navigate={() => {}}
      revision={0}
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
      app({ id: "a", name: "A", detailed: true, hosts: ["a.example.com", "www.a.example.com"] }),
      app({ id: "b", name: "B", lastSeen: null }),
      app({ id: "c", name: "C", hosts: [], lastSeen: null }),
      app({ id: "d", name: "D", collecting: false, lastSeen: ago(3) }),
      app({ id: "e", name: "E", lastSeen: ago(12) }),
    ];
    expect(lines(page([...list, ...builtinApps])).slice(0, 5)).toEqual([
      "A a.example.com and 1 more Collects: Basic Detailed Last visit: Just now",
      "B docs.example.com Collects: Basic Last visit: Waiting for first visit",
      "C No hostname yet Collects: Nothing yet Last visit: —",
      "D docs.example.com Collects: Paused Last visit: 3 d ago",
      "E docs.example.com Collects: Basic Last visit: 12 d ago",
    ]);
    expect(page(list)).not.toContain("app-detail");
  });
  it("sorts by its headings, with apps that have no value last both ways", () => {
    const list = [
        app({ id: "a", name: "A", hosts: [], lastSeen: null }),
        app({ id: "b", name: "B", hosts: ["z.example.com"], lastSeen: ago(9) }),
        app({ id: "c", name: "C", hosts: ["y.example.com"], lastSeen: ago(1), detailed: true }),
      ],
      order = (sort: string) => lines(page(list, { search: `?sort=${sort}` })).map((l) => l[0]).join("");
    expect(order("")).toBe("ABC");
    expect(order("name.desc")).toBe("CBA");
    expect(order("host.asc")).toBe("CBA");
    expect(order("level.desc")).toBe("CBA");
    expect(order("seen.desc")).toBe("CBA");
    expect(order("seen.asc")).toBe("BCA");
    expect(page(list, { search: "?sort=seen.desc" })).toMatch(/Last visit<span class="sr-only">, sorted descending/);
  });
  it("opens the selected app with its settings, and its code first until a visit arrives", () => {
    const out = page([app()], { selected: "docs" });
    expect(out).toContain('aria-expanded="true"');
    expect(out).toContain("data-site=&quot;gl_0123456789abcdef&quot;");
    expect(out).toContain('role="switch"');
    expect(out).toContain("Delete app");
    expect(out).toContain('<details class="more"><summary>Install code');
    expect(page([app({ lastSeen: null })], { selected: "docs" })).toContain('<details class="more" open=""><summary>Install code');
  });
  it("says an app is paused, however recent its last visit is", () => {
    const shown = (over: Partial<AppConfig>) => page([app(over)], { selected: "docs" });
    expect(shown({})).toContain("Receiving visits.");
    expect(shown({ collecting: false })).not.toContain("Receiving visits.");
    expect(shown({ collecting: false })).toContain("Paused, so new visits are not stored.");
    expect(shown({ lastSeen: ago(300) })).toContain("No recent visits.");
  });
  it("adds an app from the header, not from a panel of its own", () => {
    const out = page([app()]);
    expect(out.match(/Add app/g)).toHaveLength(1);
    expect(out).toContain('<button type="button" class="primary">Add app</button>');
    expect(page([app()], { adding: true })).toContain("Website address");
  });
  it("has a place for messages that outlives the form or row they are about", () => {
    expect(page([])).toMatch(/class="apps-message" role="status"/);
  });
  it("offers no snippet before there is a hostname", () => {
    const out = page(builtinApps, { selected: "openzcad" });
    expect(out).toContain("Start with one website");
    expect(out).not.toContain("data-site");
    expect(page([...builtinApps, app()])).not.toContain("Start with one website");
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
  });
  it("does not claim that Issues holds daily totals only", () => {
    expect(text).toContain("the diagnostics on Issues use daily totals");
    expect(text).toContain("up to 15 stack frames");
    expect(text).toContain("Closed issues are deleted 90 days after they were last seen");
  });
  it("names every kind of range that is accepted after opt-in", () => {
    expect(text).toContain("ranges of size, part count and lattice cells");
  });
});
