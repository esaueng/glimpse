// The page map: what exists, what each page shows, and which apps it applies to.
import { MAX_FILTER_VALUE, type AppConfig, type Filter } from "../../src/analytics/contract";
import { APPS } from "../../src/contract";
import { portableFilters, readFilters, readScope, type Scope } from "../ranges";

export type Page = {
  id: string;
  title: string;
  /** "" leads the list without a heading. */
  group: "" | "Analytics" | "Health" | "Product" | "Infrastructure" | "Settings";
  icon: string;
  /** Web analytics: uses the app registry and, in the Analytics group, filters. */
  web?: boolean;
  /** Daily aggregates sent through service bindings by the built-in apps. */
  stats?: boolean;
  /** Only the built-in apps have this data. */
  builtinOnly?: boolean;
  /** The page covers every app, so the switcher says so and choosing an app opens its traffic. */
  allApps?: boolean;
};
export const pages = [
  { id: "home", title: "Overview", group: "", icon: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z", web: true, stats: true, allApps: true },
  { id: "traffic", title: "Traffic", group: "Analytics", icon: "M3 17l6-6 4 4 8-9M15 6h6v6", web: true },
  { id: "events", title: "Events", group: "Analytics", icon: "M5 4l6 15 2.4-6.6L20 10 5 4Z", web: true },
  { id: "audience", title: "Audience", group: "Analytics", icon: "M16 20v-1.5a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4V20M9.5 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M21 20v-1.5a4 4 0 0 0-3-3.8M15.5 4.2a3.5 3.5 0 0 1 0 6.6", web: true },
  { id: "issues", title: "Issues", group: "Health", icon: "M12 3 2 20h20L12 3Zm0 6v5m0 3v.01", stats: true },
  { id: "performance", title: "Performance", group: "Health", icon: "M3 13a9 9 0 0 1 18 0M12 13l4-4M7 20h10", stats: true, builtinOnly: true },
  { id: "usage", title: "Usage", group: "Product", icon: "M4 20V10m6 10V4m6 16v-7m4 7H2", stats: true, builtinOnly: true },
  { id: "storage", title: "Storage", group: "Product", icon: "M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3Zm0 0v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3", stats: true, builtinOnly: true },
  { id: "costs", title: "Costs", group: "Infrastructure", icon: "M12 2v20M17 6H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6", allApps: true },
  { id: "apps", title: "Apps", group: "Settings", icon: "M4 5h16v14H4zM4 9h16M7 7v.01M10 7v.01", web: true, allApps: true },
  { id: "sources", title: "Connections", group: "Settings", icon: "M9 2v6m6-6v6M6 8h12v4a6 6 0 0 1-12 0V8Zm6 10v4", stats: true, allApps: true },
  { id: "privacy", title: "Privacy", group: "Settings", icon: "M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6Z", allApps: true },
] as const satisfies readonly Page[];
export type View = (typeof pages)[number]["id"];
export const pageOf = (view: View): Page & { id: View } => pages.find((p) => p.id === view)!;
export const isView = (view: string): view is View => pages.some((p) => p.id === view);
/** Pages that read and write `f=` filters. */
export const filtered = (view: View) => pageOf(view).group === "Analytics";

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
 * The filters and event a page opens with. Events always lists every event, so a filter by one,
 * from another page or an earlier link, becomes the event to look at.
 */
export function selection(view: View, filters: Filter[], event: string | null = null): Pick<Place, "filters" | "event"> {
  return view === "events"
    ? { filters: filters.filter((f) => f.dim !== "event"), event: filters.find((f) => f.dim === "event")?.value ?? event }
    : { filters, event: null };
}
export function readPlace(search: string, now = new Date()): Place {
  const query = new URLSearchParams(search),
    raw = query.get("view") ?? "",
    event = query.get("event"),
    view = isView(raw) ? raw : (legacyViews[raw] ?? "home"),
    { scope, notice } = readScope(search, now),
    read = filtered(view) ? readFilters(search) : { filters: [], notice: "" };
  return {
    // The overview always covers every app.
    range: view === "home" ? { ...scope, app: "all" } : scope,
    view,
    ...selection(view, read.filters, event && event.length <= MAX_FILTER_VALUE ? event : null),
    notice: [notice, read.notice].filter(Boolean).join(" "),
  };
}

/** Whether a page has anything to show for an app. */
export const applies = (page: Page, app: AppConfig | undefined) =>
  !page.builtinOnly || !app || app.builtin;

/** The page to show after choosing an app in the switcher. */
export function viewForApp(view: View, app: AppConfig | undefined): View {
  const page = pageOf(view);
  if (!app) return page.allApps ? "home" : view;
  return page.allApps || !applies(page, app) ? "traffic" : view;
}

/** Filters to carry to another page or app. */
export const carriedFilters = (filters: Filter[], from: Place, view: View, app: string) =>
  !filtered(view) ? [] : app === from.range.app ? filters : portableFilters(filters);

/** Stand-ins while the registry cannot be read, so the built-in apps' pages keep working. */
export const builtinApps: AppConfig[] = APPS.map((id, i) => ({
  id,
  name: { openzcad: "OpenZCAD", openfea: "OpenFEA", openlattice3d: "OpenLattice3D" }[id],
  siteKey: "",
  hosts: [],
  color: (["blue", "green", "violet"] as const)[i]!,
  collecting: true,
  detailed: false,
  builtin: true,
  createdAt: "",
  lastSeen: null,
}));
