// @vitest-environment node
// The shell: page map, URL state, app switching and the Apps page, checked as pure logic
// and static HTML so no DOM library is needed.
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppConfig, Filter } from "../src/analytics/contract";
import { nameFromHost, parseHosts } from "../web/analytics/apps/hosts";
import { installSnippet } from "../web/analytics/apps/snippet";
import { appHint, appState } from "../web/analytics/apps/status";
import type { AnalyticsClient } from "../web/analytics/client";
import { Dashboard } from "../web/Dashboard";
import { matchApps } from "../web/shell/AppSwitcher";
import {
  applies,
  builtinApps,
  carriedFilters,
  pageOf,
  pages,
  readPlace,
  viewForApp,
  withBuiltins,
} from "../web/shell/nav";
import { NotForApp, RegistryUnavailable } from "../web/shell/notices";
import { PrivacyPage } from "../web/shell/PrivacyPage";
import { SettingsTabs, TopBar } from "../web/shell/TopBar";

const html = (node: ReactElement) => renderToStaticMarkup(node);
const now = new Date("2026-12-22T12:00:00Z");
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
  lastSeen: "2026-12-22T11:59:00Z",
  ...over,
});
const client = { origin: "https://glimpse.example.com" } as AnalyticsClient;

describe("page map and URL", () => {
  it("opens every page by its id and keeps earlier links working", () => {
    for (const { id } of pages) expect(readPlace(`?view=${id}`, now).view).toBe(id);
    expect(readPlace("?view=overview", now).view).toBe("usage");
    expect(readPlace("?view=diagnostics", now).view).toBe("issues");
    expect(readPlace("?view=cloudflare", now).view).toBe("costs");
    expect(readPlace("?view=nope", now).view).toBe("home");
    expect(readPlace("", now)).toMatchObject({ view: "home", range: { app: "all", preset: "30d" }, notice: "" });
    expect(readPlace("?app=openzcad&channel=stable&view=performance", now).range.app).toBe("openzcad-stable");
  });
  it("keeps the chosen app on the overview", () => {
    expect(readPlace("?app=openfea&range=7d&view=home", now).range).toMatchObject({ app: "openfea", preset: "7d" });
  });
  it("reads filters on analytics pages only", () => {
    expect(readPlace("?view=events&f=country:DE", now).filters).toEqual([{ dim: "country", values: ["DE"] }]);
    expect(readPlace("?view=usage&f=country:DE", now)).toMatchObject({ filters: [], notice: "" });
    expect(readPlace("?view=traffic&f=bad", now).notice).toMatch(/ignored/);
    // One app cannot be filtered by app; that is said rather than applied out of sight.
    expect(readPlace("?view=traffic&app=openfea&f=app:openzcad&f=country:DE", now)).toMatchObject({
      filters: [{ dim: "country", values: ["DE"] }],
      notice: expect.stringMatching(/ignored/),
    });
    expect(readPlace("?view=traffic&f=app:openzcad", now)).toMatchObject({ filters: [{ dim: "app", values: ["openzcad"] }], notice: "" });
  });
  it("reads the event being looked at, which is not a filter", () => {
    expect(readPlace("?view=events&event=Sign%20up&f=country:DE", now)).toMatchObject({ event: "Sign up", filters: [{ dim: "country", values: ["DE"] }] });
    // Links from before this, and a filter carried over from Traffic, open the same event.
    expect(readPlace("?view=events&f=event:Signup", now)).toMatchObject({ event: "Signup", filters: [] });
    expect(readPlace("?view=traffic&f=event:Signup", now)).toMatchObject({ event: null, filters: [{ dim: "event", values: ["Signup"] }] });
    expect(readPlace("?view=traffic&event=Signup", now).event).toBeNull();
    // Beside an event a filter by one is a filter, so the page's own links open as they were left.
    expect(readPlace("?view=events&event=Export&f=event:Signup", now)).toMatchObject({ event: "Export", filters: [{ dim: "event", values: ["Signup"] }] });
    // One event can be looked at; leaving one out, or several, is a filter there too.
    expect(readPlace("?view=events&f=event!:Signup", now)).toMatchObject({ event: null, filters: [{ dim: "event", not: true }] });
    expect(readPlace("?view=events&f=event:Signup&f=event:Export", now)).toMatchObject({ event: null, filters: [{ dim: "event", values: ["Signup", "Export"] }] });
  });
  it("carries filters across analytics pages and drops them elsewhere", () => {
    const filters: Filter[] = [
        { dim: "country", values: ["DE"] },
        { dim: "page", values: ["/"] },
      ],
      from = readPlace("?view=traffic&app=docs", now);
    expect(carriedFilters(filters, from, "events", "docs")).toEqual(filters);
    expect(carriedFilters(filters, from, "traffic", "shop")).toEqual([filters[0]]);
    expect(carriedFilters(filters, from, "home", "all")).toEqual([]);
    expect(carriedFilters(filters, from, "issues", "docs")).toEqual([]);
  });
});

describe("choosing an app", () => {
  const builtin = builtinApps[0]!;
  it("stays on a page that applies, otherwise opens traffic, and leaves settings", () => {
    expect(viewForApp("events", app())).toBe("events");
    expect(viewForApp("issues", app())).toBe("traffic");
    expect(viewForApp("usage", app())).toBe("traffic");
    expect(viewForApp("usage", builtin)).toBe("usage");
    expect(viewForApp("home", app())).toBe("home");
    expect(viewForApp("costs", app())).toBe("costs");
    expect(viewForApp("traffic", undefined)).toBe("traffic");
    expect(viewForApp("apps", undefined)).toBe("home");
  });
  it("knows which pages have data for an app", () => {
    for (const view of ["usage", "storage", "performance"] as const) {
      expect(applies(pageOf(view), app())).toBe(false);
      expect(applies(pageOf(view), builtin)).toBe(true);
      expect(applies(pageOf(view), undefined)).toBe(true);
    }
  });
  it("finds apps by name, id or hostname", () => {
    const list = [app(), app({ id: "shop", name: "Shop", hosts: ["store.example.net"] })];
    expect(matchApps(list, " GUIDE ").map((a) => a.id)).toEqual(["docs"]);
    expect(matchApps(list, "store.").map((a) => a.id)).toEqual(["shop"]);
    expect(matchApps(list, "")).toHaveLength(2);
  });
});

describe("built-in apps", () => {
  it("lists OpenZCAD Beta and Stable as two apps", () => {
    expect(builtinApps.map((a) => a.name)).toEqual(["OpenZCAD Beta", "OpenZCAD Stable", "OpenFEA", "OpenLattice3D"]);
    expect(new Set(builtinApps.map((a) => a.color)).size).toBe(4);
  });
  it("fills in what the registry does not have yet, and changes nothing once it does", () => {
    const [beta, stable, ...others] = builtinApps,
      before = [{ ...beta!, name: "OpenZCAD", hosts: ["cad.example.com"] }, ...others, app()],
      listed = withBuiltins(before);
    expect(listed.map((a) => a.name)).toEqual(["Field Guide", "OpenFEA", "OpenLattice3D", "OpenZCAD Beta", "OpenZCAD Stable"]);
    expect(listed.find((a) => a.id === "openzcad")!.hosts).toEqual(["cad.example.com"]);
    // A name the owner chose stays.
    expect(withBuiltins([{ ...beta!, name: "My CAD" }, ...others]).map((a) => a.name)).toContain("My CAD");
    const complete = [{ ...beta!, name: "OpenZCAD" }, stable!, ...others];
    expect(withBuiltins(complete)).toBe(complete);
  });
});

describe("TopBar", () => {
  const bar = (selected: string, view: (typeof pages)[number]["id"] = "traffic") =>
    html(<TopBar view={view} app={selected} apps={[...builtinApps, app()]} onView={() => {}} onApp={() => {}} />);
  it("shows every page as a tab, marks the current one and keeps settings apart", () => {
    const out = bar("all");
    for (const { title, group } of pages)
      (group === "settings" ? expect(out).not : expect(out)).toContain(`>${title}</button>`);
    expect(out).toContain('aria-current="page">Traffic</button>');
    expect(out).toContain('aria-label="Settings"');
    expect(out).toContain('aria-haspopup="listbox"');
    expect(out).toContain("All apps");
    expect(html(<SettingsTabs view="sources" onView={() => {}} />)).toMatch(/>Apps<.*aria-current="page">Connections<.*>Privacy</);
  });
  it("leaves out pages the selected app has no data for, except the one being shown", () => {
    const out = bar("docs");
    expect(out).toContain("Field Guide");
    for (const title of ["Usage", "Storage", "Performance", "Issues"]) expect(out).not.toContain(`>${title}</button>`);
    expect(bar("docs", "usage")).toContain(">Usage</button>");
    expect(bar("openzcad-stable")).toContain(">Usage</button>");
  });
  it("marks the gear, not a tab, on a settings page", () => {
    const out = bar("all", "apps");
    expect(out.match(/aria-current/g)).toHaveLength(1);
    expect(out).toMatch(/aria-label="Settings"[^>]*aria-current="page"/);
  });
});

describe("Dashboard", () => {
  afterEach(() => vi.unstubAllGlobals());
  const open = (search: string) => {
    vi.stubGlobal("location", { search });
    vi.stubGlobal("document", { title: "Glimpse" });
    const never = () => new Promise<never>(() => {});
    return html(<Dashboard loadStats={never} analytics={{ ...client, apps: never }} />);
  };
  it("has no channel switch and offers to add an app only in Settings", () => {
    for (const { id } of pages) {
      const out = open(`?view=${id}&app=openzcad`);
      expect(out).not.toMatch(/channel/i);
      if (id !== "apps") expect(out).not.toContain("Add app");
    }
  });
  it("offers filters on the web analytics pages", () => {
    for (const { id, group } of pages)
      (group === "web" ? expect(open(`?view=${id}`)) : expect(open(`?view=${id}`)).not).toContain('aria-label="Filters"');
  });
  it("offers a timeframe only on pages that use one", () => {
    for (const view of ["home", "traffic", "events", "audience", "usage"])
      expect(open(`?view=${view}`)).toContain("Timeframe: ");
    for (const view of ["apps", "privacy", "costs", "sources"])
      expect(open(`?view=${view}`)).not.toContain("Timeframe: ");
  });
  it("names the page and calls Sources Connections", () => {
    expect(open("?view=sources")).toMatch(/<h1[^>]*>Connections<\/h1>/);
    expect(open("")).toMatch(/<h1[^>]*>Overview, All apps<\/h1>/);
    expect(open("?app=openzcad&channel=stable&view=usage")).toMatch(/<h1[^>]*>Usage, OpenZCAD Stable<\/h1>/);
  });
});

describe("notices", () => {
  it("says why a page is empty and where to go", () => {
    const out = html(<NotForApp page="Usage" app={app()} onAll={() => {}} onTraffic={() => {}} />);
    expect(out).toContain("Field Guide has no usage data");
    expect(out).toContain("Field Guide traffic");
    expect(out).toContain("Usage for all apps");
  });
  it("shows the server's own message, which names the migration", () => {
    const out = html(
      <RegistryUnavailable error="Database migration pending: 0008_web_analytics.sql." retry={() => {}} />,
    );
    expect(out).toContain("0008_web_analytics.sql");
    expect(out).toContain('role="alert"');
    expect(out).toContain("do not depend on it");
  });
});

describe("app status", () => {
  const at = now.getTime();
  it("tells receiving, waiting, paused and unconfigured apps apart", () => {
    expect(appState(app(), at)).toBe("live");
    expect(appState(app({ lastSeen: "2026-12-22T09:00:00Z" }), at)).toBe("receiving");
    expect(appState(app({ lastSeen: "2026-12-10T09:00:00Z" }), at)).toBe("quiet");
    expect(appState(app({ lastSeen: null }), at)).toBe("waiting");
    expect(appState(app({ collecting: false }), at)).toBe("paused");
    expect(appState(app({ hosts: [], lastSeen: null }), at)).toBe("unset");
    expect(appHint(app(), at)).toBe("Live");
    expect(appHint(app({ lastSeen: "2026-12-22T09:00:00Z" }), at)).toBe("3 h ago");
    expect(appHint(app({ lastSeen: null }), at)).toBe("Waiting");
  });
});

describe("adding an app", () => {
  it("accepts pasted addresses and adds the www twin of a bare domain", () => {
    expect(parseHosts("https://www.My-Shop.com/pricing?x=1", true)).toEqual({
      hosts: ["www.my-shop.com", "my-shop.com"],
      invalid: [],
    });
    expect(parseHosts("example.com:8080/", true).hosts).toEqual(["example.com", "www.example.com"]);
    expect(parseHosts("app.example.com", true).hosts).toEqual(["app.example.com"]);
    expect(parseHosts("*.example.com, localhost", true).hosts).toEqual(["*.example.com", "localhost"]);
  });
  it("keeps exactly what is listed when editing, and reports what it cannot use", () => {
    expect(parseHosts("example.com\nexample.com\nnot a_host!")).toEqual({
      hosts: ["example.com"],
      invalid: expect.arrayContaining(["not"]),
    });
    expect(parseHosts("")).toEqual({ hosts: [], invalid: [] });
  });
  it("suggests a name from the address", () => {
    expect(nameFromHost("www.my-shop.com")).toBe("My shop");
    expect(nameFromHost("docs.example.com")).toBe("Docs");
  });
  it("installs with the script path and attribute the tracker reads", async () => {
    const { readFile } = await import("node:fs/promises"),
      script = await readFile(new URL("../public/t/script.js", import.meta.url), "utf8"),
      snippet = installSnippet("https://glimpse.example.com", app());
    expect(snippet).toBe(
      '<script defer src="https://glimpse.example.com/t/script.js" data-site="gl_0123456789abcdef"></script>',
    );
    expect(script).toContain("script[data-site]");
    for (const call of ["optIn", "optOut"]) expect(script).toContain(`glimpse.${call} =`);
  });
});

describe("Privacy page", () => {
  const text = html(<PrivacyPage />)
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
  it("keeps every commitment", () => {
    for (const fact of [
      "180 days",
      "90 days",
      "IP addresses and user-agent strings",
      "Global Privacy Control and Do Not Track stop both levels",
      "expires after 30 days",
      "visitor IDs, session IDs or individual histories",
      "never uploaded or added to service statistics",
      "90 UTC days",
      "do not track people across apps",
      "up to 400 days",
      "does not collect customer identities or model data",
      "not automatically exempt from consent rules",
      "does not certify legal compliance",
    ])
      expect(text).toContain(fact);
    // Short IDs in paths are stored, so the page must not promise otherwise.
    expect(text).toContain("Short IDs and names are not recognised");
    expect(text).not.toContain("IDs and email addresses in paths");
  });
  it("limits the no-visitor-ID statement to the metrics it is true for", () => {
    expect(text.indexOf("visitor IDs")).toBeGreaterThan(text.indexOf("Product and health metrics"));
  });
});
