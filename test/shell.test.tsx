// @vitest-environment node
// The shell: page map, URL state, app switching and the Apps page, checked as pure logic
// and static HTML so no DOM library is needed.
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppConfig, Filter } from "../src/analytics/contract";
import { AppsPage } from "../web/analytics/AppsPage";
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
} from "../web/shell/nav";
import { NotForApp, RegistryUnavailable } from "../web/shell/notices";
import { PrivacyPage } from "../web/shell/PrivacyPage";
import { Sidebar } from "../web/shell/Sidebar";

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
    expect(readPlace("?app=openzcad&channel=stable&view=performance", now).range).toMatchObject({
      app: "openzcad",
      channel: "stable",
    });
  });
  it("covers all apps on the overview, even from an older link to one app", () => {
    expect(readPlace("?app=openfea&range=7d&view=home", now).range).toMatchObject({ app: "all", preset: "7d" });
  });
  it("reads filters on analytics pages only", () => {
    expect(readPlace("?view=events&f=country:DE", now).filters).toEqual([{ dim: "country", value: "DE" }]);
    expect(readPlace("?view=usage&f=country:DE", now)).toMatchObject({ filters: [], notice: "" });
    expect(readPlace("?view=traffic&f=bad", now).notice).toMatch(/ignored/);
  });
  it("reads the event being looked at, which is not a filter", () => {
    expect(readPlace("?view=events&event=Sign%20up&f=country:DE", now)).toMatchObject({ event: "Sign up", filters: [{ dim: "country", value: "DE" }] });
    // Links from before this, and a filter carried over from Traffic, open the same event.
    expect(readPlace("?view=events&f=event:Signup", now)).toMatchObject({ event: "Signup", filters: [] });
    expect(readPlace("?view=traffic&f=event:Signup", now)).toMatchObject({ event: null, filters: [{ dim: "event", value: "Signup" }] });
    expect(readPlace("?view=traffic&event=Signup", now).event).toBeNull();
  });
  it("carries filters across analytics pages and drops them elsewhere", () => {
    const filters: Filter[] = [
        { dim: "country", value: "DE" },
        { dim: "page", value: "/" },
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
  it("stays on a page that applies and otherwise opens the app's traffic", () => {
    expect(viewForApp("events", app())).toBe("events");
    expect(viewForApp("issues", app())).toBe("issues");
    expect(viewForApp("usage", app())).toBe("traffic");
    expect(viewForApp("usage", builtin)).toBe("usage");
    expect(viewForApp("home", app())).toBe("traffic");
    expect(viewForApp("costs", app())).toBe("traffic");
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

describe("Sidebar", () => {
  const sidebar = (selected: string, view: (typeof pages)[number]["id"] = "traffic") =>
    html(
      <Sidebar
        view={view}
        app={selected}
        apps={[...builtinApps, app()]}
        demo={false}
        onView={() => {}}
        onApp={() => {}}
      />,
    );
  it("groups the pages and marks the current one", () => {
    const out = sidebar("all");
    for (const { title } of pages) expect(out).toContain(`</svg>${title}</button>`);
    expect(out).toMatch(/aria-current="page"[^>]*><svg[^>]*><path[^>]*><\/path><\/svg>Traffic/);
    expect(out).toContain('aria-haspopup="listbox"');
    expect(out).toContain("All apps");
  });
  it("leaves out pages the selected app has no data for, except the one being shown", () => {
    const out = sidebar("docs");
    expect(out).toContain("Field Guide");
    for (const title of ["Usage", "Storage", "Performance", ">Product<"]) expect(out).not.toContain(title);
    expect(sidebar("docs", "usage")).toContain("</svg>Usage</button>");
    expect(sidebar("openfea")).toContain("</svg>Usage</button>");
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
  it("shows the OpenZCAD channel only where its own data is in scope", () => {
    expect(open("?view=performance")).toContain('aria-label="OpenZCAD channel"');
    expect(open("?view=performance&app=openzcad")).toContain('aria-label="OpenZCAD channel"');
    expect(open("?view=performance&app=openfea")).not.toContain("OpenZCAD channel");
    expect(open("?view=traffic&app=openzcad")).not.toContain("OpenZCAD channel");
    // On the overview it belongs to the health part, not to the page.
    expect(open("?view=home")).not.toContain("OpenZCAD channel");
    expect(open("?view=costs")).not.toContain("OpenZCAD channel");
  });
  it("offers a timeframe only on pages that use one", () => {
    for (const view of ["home", "traffic", "events", "audience", "usage"])
      expect(open(`?view=${view}`)).toContain("Timeframe: ");
    for (const view of ["apps", "privacy", "costs", "sources"])
      expect(open(`?view=${view}`)).not.toContain("Timeframe: ");
  });
  it("names the page and calls Sources Connections", () => {
    expect(open("?view=sources")).toMatch(/<h1[^>]*>Connections<\/h1>/);
    expect(open("")).toMatch(/<h1[^>]*>Overview<\/h1>/);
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

describe("Apps page", () => {
  const page = (apps: AppConfig[], selected = "all", adding = false) =>
    html(
      <AppsPage
        client={client}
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
  it("lists each app with its hosts, status and whether detailed collection is on", () => {
    const out = page([
      app({ detailed: true }),
      app({ id: "b", name: "B", lastSeen: null }),
      app({ id: "c", name: "C", hosts: [], lastSeen: null }),
      app({ id: "d", name: "D", collecting: false }),
    ]);
    for (const text of ["docs.example.com", "Waiting for first visit", "No hostname yet", "Paused"])
      expect(out).toContain(text);
    expect(out.match(/class="badge detailed"/g)).toHaveLength(1);
    expect(out.match(/class="badge">Basic</g)).toHaveLength(3);
    expect(out).not.toContain("app-detail");
  });
  it("opens the selected app with its snippet and settings", () => {
    const out = page([app()], "docs");
    expect(out).toContain("data-site=&quot;gl_0123456789abcdef&quot;");
    expect(out).toContain('role="switch"');
    expect(out).toContain("Delete app");
  });
  it("says an app is paused, however recent its last visit is", () => {
    const shown = (over: Partial<AppConfig>) => page([app(over)], "docs"),
      recent = new Date().toISOString();
    expect(shown({ lastSeen: recent })).toContain("Receiving visits.");
    expect(shown({ lastSeen: recent, collecting: false })).not.toContain("Receiving visits.");
    expect(shown({ lastSeen: recent, collecting: false })).toContain("Paused, so new visits are not stored.");
    expect(shown({ lastSeen: "2026-01-01T00:00:00Z" })).toContain("No recent visits.");
  });
  it("has a place for messages that outlives the form or row they are about", () => {
    expect(page([])).toMatch(/class="apps-message" role="status"/);
  });
  it("offers no snippet before there is a hostname, and no delete for built-in apps", () => {
    const out = page([{ ...builtinApps[0]!, siteKey: `gl_${"01234567"}89abcdef` }], "openzcad");
    expect(out).not.toContain("data-site");
    expect(out).toContain("Start with one website");
    expect(out).toContain("Replace site key");
    expect(out).not.toContain("Delete app");
    expect(page([], "all", true)).toContain("Website address");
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
