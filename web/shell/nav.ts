// The page map: what exists, what each page shows, and which apps it applies to.
import type { AppConfig, Color } from "../../src/analytics/contract";
import { EVENT_NAME, presetPolicy } from "../../src/analytics/policy";
import { APP_NAMES, BUILTIN_APPS, type BuiltinApp } from "../../src/contract";
import { readScope, type Scope } from "../ranges";

export type Page = {
  id: string;
  title: string;
  /** Tabs of one group stand together. Settings is behind the gear and has tabs of its own. */
  group: "overview" | "web" | "product" | "costs" | "settings";
  /** Web analytics: uses the app registry. */
  web?: boolean;
  /** Daily aggregates sent through service bindings by the built-in apps. */
  stats?: boolean;
  /** Only the built-in apps have this data. */
  builtinOnly?: boolean;
};
export const pages = [
  { id: "home", title: "Overview", group: "overview", web: true, stats: true },
  { id: "traffic", title: "Traffic", group: "web", web: true },
  { id: "events", title: "Events", group: "web", web: true },
  { id: "usage", title: "Usage", group: "product", stats: true, builtinOnly: true },
  { id: "performance", title: "Performance", group: "product", stats: true, builtinOnly: true },
  { id: "storage", title: "Storage", group: "product", stats: true, builtinOnly: true },
  { id: "issues", title: "Issues", group: "product", stats: true, builtinOnly: true },
  { id: "costs", title: "Costs", group: "costs" },
  { id: "apps", title: "Apps", group: "settings", web: true },
  { id: "sources", title: "Connections", group: "settings", stats: true },
  { id: "privacy", title: "Privacy", group: "settings" },
] as const satisfies readonly Page[];
export type View = (typeof pages)[number]["id"];
export const pageOf = (view: View): Page & { id: View } => pages.find((p) => p.id === view)!;
export const isView = (view: string): view is View => pages.some((p) => p.id === view);
/** Settings cover every app: the chosen one only says which to return to. */
export const isSettings = (view: View) => pageOf(view).group === "settings";

// Names in earlier links. Audience showed single visitors, which Glimpse no longer keeps.
const legacyViews: Record<string, View> = {
  overview: "usage",
  diagnostics: "issues",
  cloudflare: "costs",
  audience: "traffic",
};

export type Place = {
  range: Scope;
  view: View;
  /** The event being looked at on Events. */
  event: string | null;
  notice: string;
};
/** Said once for a link from before: the address is rewritten without its filters. */
export const NO_FILTERS = "This link had filters. They are gone because Glimpse now keeps only daily totals, not single visits.";
export function readPlace(search: string, now = new Date()): Place {
  const query = new URLSearchParams(search),
    raw = query.get("view") ?? "",
    event = query.get("event"),
    view = isView(raw) ? raw : (legacyViews[raw] ?? "home"),
    { scope, notice } = readScope(search, now),
    old = query.has("f") && pageOf(view).group === "web";
  return {
    range: scope,
    view,
    event: view === "events" && event !== null && EVENT_NAME.test(event) ? event : null,
    notice: [notice, old && NO_FILTERS].filter(Boolean).join(" "),
  };
}

/** Whether a page has anything to show for an app. */
export const applies = (page: Page, app: AppConfig | undefined) => !page.builtinOnly || !app || app.builtin;

/** The page to show after choosing an app: the same one, unless it has nothing for that app. */
export const viewForApp = (view: View, app: AppConfig | undefined): View =>
  isSettings(view) ? "home" : applies(pageOf(view), app) ? view : "traffic";

const colors: Record<BuiltinApp, Color> = { openzcad: "blue", "openzcad-stable": "amber", openfea: "green", openlattice3d: "violet" };
/** Stand-ins while the registry cannot be read, so the built-in apps' pages keep working. */
export const builtinApps: AppConfig[] = BUILTIN_APPS.map((id) => ({
  id,
  name: APP_NAMES[id],
  siteKey: "",
  hosts: [],
  color: colors[id],
  collecting: true,
  builtin: true,
  createdAt: "",
  lastSeen: null,
  policy: presetPolicy("none"),
  policyVersion: 0,
  pending: null,
  counted: false,
  refusals: [],
  refusedHost: null,
  link: null,
}));
/**
 * The registry with every built-in app in it. OpenZCAD Stable gets its entry from migration 0010;
 * until that is applied it is listed all the same, because its service data does not depend on it,
 * and the entry still called OpenZCAD is Beta.
 */
export function withBuiltins(registry: AppConfig[]): AppConfig[] {
  const missing = builtinApps.filter((b) => !registry.some((a) => a.id === b.id));
  if (!missing.length) return registry;
  return [...registry.map((a) => (a.id === "openzcad" && a.name === "OpenZCAD" ? { ...a, name: APP_NAMES.openzcad } : a)), ...missing].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
}
