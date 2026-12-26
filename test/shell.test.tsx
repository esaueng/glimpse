// @vitest-environment node
// The shell: page map, URL state, app switching and the Apps page, checked as pure logic
// and static HTML so no DOM library is needed.
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RETENTION_MONTHS, SITE_KEY, type AppConfig } from "../src/analytics/contract";
import { presetPolicy } from "../src/analytics/policy";
import { nameFromHost, parseHosts } from "../web/analytics/apps/hosts";
import { installSnippet } from "../web/analytics/apps/snippet";
import { appHint, appState } from "../web/analytics/apps/status";
import type { AnalyticsClient } from "../web/analytics/client";
import { Dashboard } from "../web/Dashboard";
import { matchApps } from "../web/shell/AppSwitcher";
import {
  applies,
  builtinApps,
  NO_FILTERS,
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
  builtin: false,
  createdAt: "2026-12-01T00:00:00Z",
  lastSeen: "2026-12-22T12:00:00Z",
  policy: presetPolicy("visits"),
  policyVersion: 1,
  pending: null,
  counted: true,
  refusals: [],
  refusedHost: null,
  link: null,
  ...over,
});
const client = { origin: "https://glimpse.example.com" } as AnalyticsClient;

describe("page map and URL", () => {
  it("opens every page by its id and keeps earlier links working", () => {
    for (const { id } of pages) expect(readPlace(`?view=${id}`, now).view).toBe(id);
    expect(readPlace("?view=overview", now).view).toBe("usage");
    expect(readPlace("?view=diagnostics", now).view).toBe("issues");
    expect(readPlace("?view=cloudflare", now).view).toBe("costs");
    // Audience showed single visitors; what is left of it is on Traffic.
    expect(readPlace("?view=audience&app=docs&range=7d", now)).toMatchObject({ view: "traffic", range: { app: "docs", preset: "7d" }, notice: "" });
    expect(readPlace("?view=nope", now).view).toBe("home");
    expect(readPlace("", now)).toMatchObject({ view: "home", range: { app: "all", preset: "30d" }, notice: "" });
    expect(readPlace("?app=openzcad&channel=stable&view=performance", now).range.app).toBe("openzcad-stable");
  });
  it("keeps the chosen app on the overview", () => {
    expect(readPlace("?app=openfea&range=7d&view=home", now).range).toMatchObject({ app: "openfea", preset: "7d" });
  });
  it("opens a link that had filters without them, and says so once", () => {
    for (const view of ["traffic", "events", "audience"])
      expect(readPlace(`?view=${view}&f=country:DE&f=page!:/`, now).notice).toBe(NO_FILTERS);
    // Other pages never had these filters, so there is nothing to explain.
    for (const view of ["home", "usage", "costs", "issues"]) expect(readPlace(`?view=${view}&f=country:DE`, now).notice).toBe("");
    expect(readPlace("?view=traffic&range=999d&f=country:DE", now).notice).toMatch(/^The timeframe .* This link had filters\./);
  });
  it("reads the event being looked at, on Events only", () => {
    expect(readPlace("?view=events&event=sign-up", now)).toMatchObject({ event: "sign-up", notice: "" });
    expect(readPlace("?view=traffic&event=signup", now).event).toBeNull();
    // Names from before were free text. No event is called that now.
    expect(readPlace("?view=events&event=Sign%20up", now).event).toBeNull();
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
  it("stands in for the registry without claiming that anything is sent", () => {
    for (const a of builtinApps) expect(a).toMatchObject({ builtin: true, hosts: [], lastSeen: null, policy: presetPolicy("none") });
  });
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
  it("has no filters on web analytics pages, and says why an old link lost them", () => {
    for (const view of ["home", "traffic", "events", "audience"]) expect(open(`?view=${view}`)).not.toContain('aria-label="Filters"');
    expect(open("?view=traffic&f=country:DE")).toContain(NO_FILTERS);
    expect(open("?view=traffic")).not.toContain("This link had filters");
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
  it("tells receiving, waiting, paused, silent and unconfigured apps apart", () => {
    expect(appState(app(), at)).toBe("live");
    expect(appState(app({ lastSeen: "2026-12-22T09:00:00Z" }), at)).toBe("receiving");
    expect(appState(app({ lastSeen: "2026-12-10T09:00:00Z" }), at)).toBe("quiet");
    expect(appState(app({ lastSeen: null }), at)).toBe("waiting");
    expect(appState(app({ collecting: false }), at)).toBe("paused");
    expect(appState(app({ hosts: [], lastSeen: null }), at)).toBe("unset");
    // Nothing can arrive from an app that sends nothing, so it is not waiting.
    expect(appState(app({ policy: presetPolicy("none"), lastSeen: null }), at)).toBe("off");
  });
  it("claims no more than the hour, which is all that is kept", () => {
    expect(appHint(app(), at)).toBe("This hour");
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
  it("installs one script made for the app, loaded without cookies", () => {
    const snippet = installSnippet("https://glimpse.example.com", app()),
      key = /src="https:\/\/glimpse\.example\.com\/t\/(.*)\.js"/.exec(snippet)![1]!;
    expect(key).toBe(app().siteKey);
    expect(key).toMatch(SITE_KEY);
    expect(snippet).toContain('crossorigin="anonymous"');
    expect(snippet).not.toContain("data-ask");
  });
});

describe("Privacy page", () => {
  const text = html(<PrivacyPage />)
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
  it("keeps every commitment", () => {
    for (const fact of [
      "no record of a visit",
      `${RETENTION_MONTHS} months`,
      "IP addresses and user-agent strings",
      "deleted in the first hour after midnight UTC",
      "Global Privacy Control and Do Not Track stop counting altogether",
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
