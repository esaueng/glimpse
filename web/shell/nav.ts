// The page map: what exists, what each page shows, and which apps it applies to.
import { MAX_FILTER_VALUE, type AppConfig, type Color, type Filter } from "../../src/analytics/contract";
import { APP_NAMES, BUILTIN_APPS, type BuiltinApp } from "../../src/contract";
import { portableFilters, readFilters, readScope, type Scope } from "../ranges";

export type Page = {
  id: string;
  title: string;
  /** Tabs of one group stand together. Settings is behind the gear and has tabs of its own. */
  group: "overview" | "web" | "product" | "costs" | "settings";
  /** Web analytics: uses the app registry and, in the web group, filters. */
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
  { id: "audience", title: "Audience", group: "web", web: true },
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
/** Pages that read and write `f=` filters. */
export const filtered = (view: View) => pageOf(view).group === "web";
/** Settings cover every app: the chosen one only says which to return to. */
export const isSettings = (view: View) => pageOf(view).group === "settings";

// Earlier links named the pages Overview, Diagnostics and Cloudflare.
const legacyViews: Record<string, View> = {
  overview: "usage",
  diagnostics: "issues",
  cloudflare: "costs",
};

export type Place = {
  range: Scope;
  view: View;
  filters: Filter[];
  /** The event being looked at on Events. It is not a filter, so it never narrows another page. */
  event: string | null;
  notice: string;
};
/**
 * The filters and event a page opens with. Events lists every event, so a filter by one, from
 * another page or an earlier link, becomes the event to look at. Leaving events out, or asking
 * for several, is a real filter there too, and so is any beside an event that is already named.
 */
export function selection(view: View, filters: Filter[], event: string | null = null): Pick<Place, "filters" | "event"> {
  if (view !== "events") return { filters, event: null };
  if (event !== null) return { filters, event };
  const one = filters.find((f) => f.dim === "event" && !f.not && f.values.length === 1);
  return { filters: filters.filter((f) => f !== one), event: one?.values[0] ?? null };
}
export function readPlace(search: string, now = new Date()): Place {
  const query = new URLSearchParams(search),
    raw = query.get("view") ?? "",
    event = query.get("event"),
    view = isView(raw) ? raw : (legacyViews[raw] ?? "home"),
    { scope, notice } = readScope(search, now),
    read = filtered(view) ? readFilters(search, scope.app) : { filters: [], notice: "" };
  return {
    range: scope,
    view,
    ...selection(view, read.filters, event && event.length <= MAX_FILTER_VALUE ? event : null),
    notice: [notice, read.notice].filter(Boolean).join(" "),
  };
}

/** Whether a page has anything to show for an app. */
export const applies = (page: Page, app: AppConfig | undefined) => !page.builtinOnly || !app || app.builtin;

/** The page to show after choosing an app: the same one, unless it has nothing for that app. */
export const viewForApp = (view: View, app: AppConfig | undefined): View =>
  isSettings(view) ? "home" : applies(pageOf(view), app) ? view : "traffic";

/** Filters to carry to another page or app. */
export const carriedFilters = (filters: Filter[], from: Place, view: View, app: string) =>
  !filtered(view) ? [] : app === from.range.app ? filters : portableFilters(filters);

const colors: Record<BuiltinApp, Color> = { openzcad: "blue", "openzcad-stable": "amber", openfea: "green", openlattice3d: "violet" };
/** Stand-ins while the registry cannot be read, so the built-in apps' pages keep working. */
export const builtinApps: AppConfig[] = BUILTIN_APPS.map((id) => ({
  id,
  name: APP_NAMES[id],
  siteKey: "",
  hosts: [],
  color: colors[id],
  collecting: true,
  detailed: false,
  builtin: true,
  createdAt: "",
  lastSeen: null,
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
