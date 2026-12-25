// What the Costs page shows: which apps and cost groups go together, and the cf_* URL parameters.
// They live next to the dashboard's own app/range/from/to/view parameters, which are preserved.
import { DAY, isoDay, validRange, type CloudflareData, type Visibility } from "../../src/cloudflare/model";
import type { ActiveFilter } from "../filters";
import { writeSearch, type HistoryMode } from "../hooks";
import { isCurrency } from "./format";

// ---- Apps and cost groups -------------------------------------------------------------

type Ided = readonly { id: string }[];
const BETA = "openzcad",
  BETA_GROUP = "openzcad-beta";

/**
 * The cost group that holds an app's costs, or null when it has none. Groups are named after
 * Workers, so an app's group has its id, except for OpenZCAD Beta: its app id is still
 * "openzcad", and that Worker name does not say which release it serves. Once Beta has a group
 * of its own, a group called "openzcad" is nobody's.
 */
export function groupOfApp(app: string, groups: Ided): string | null {
  const has = (id: string) => groups.some((g) => g.id === id);
  if (app === BETA && has(BETA_GROUP)) return BETA_GROUP;
  return has(app) ? app : null;
}
/** The app a cost group belongs to, or null for one of its own, such as shared infrastructure. */
export const appOfGroup = <T extends { id: string }>(group: string, apps: readonly T[], groups: Ided): T | null =>
  apps.find((a) => groupOfApp(a.id, groups) === group) ?? null;

/**
 * Where a link with `cf_app` leads. An app's costs are shown by choosing the app; only a group
 * without an app stays a filter, under all apps.
 */
export function placeOfGroup(group: string, app: string, apps: Ided, groups: Ided): { app: string; group: string } {
  if (group === "all") return { app, group };
  const owner = appOfGroup(group, apps, groups);
  return owner ? { app: owner.id, group: "all" } : { app: "all", group };
}

// ---- URL parameters -------------------------------------------------------------------

export type Filters = {
  /** A cost group without an app, or "all". The name is that of its older links. */
  app: string;
  visibility: string[];
  product: string[];
  period: string;
  from: string;
  to: string;
  currency: string;
};
export const defaultFilters: Filters = {
  app: "all",
  visibility: [],
  product: [],
  period: "current",
  from: "",
  to: "",
  currency: "USD",
};
export const visibilityLabels: Record<Visibility, string> = {
  public: "Public",
  private: "Private",
  unknown: "Not classified",
};
const keys = Object.keys(defaultFilters) as (keyof Filters)[];

export function readFilters(search = location.search): Filters {
  const q = new URLSearchParams(search),
    one = (key: keyof Filters) => q.get(`cf_${key}`) || (defaultFilters[key] as string),
    // "all" is how earlier links could spell no filter.
    many = (key: keyof Filters) => [...new Set(q.getAll(`cf_${key}`))].filter((v) => v && v !== "all");
  return {
    app: one("app"),
    visibility: many("visibility"),
    product: many("product"),
    period: one("period"),
    from: one("from"),
    to: one("to"),
    currency: one("currency"),
  };
}

/** The query string for these filters; everything that is not theirs stays. */
export function filterSearch(filters: Filters, search: string): string {
  const q = new URLSearchParams(search);
  q.set("view", "costs");
  for (const key of keys) {
    q.delete(`cf_${key}`);
    const value = filters[key];
    if (Array.isArray(value)) for (const v of value) q.append(`cf_${key}`, v);
    else if (value !== defaultFilters[key]) q.set(`cf_${key}`, value);
  }
  return `?${q}`;
}
export const writeFilters = (filters: Filters, mode: HistoryMode) =>
  writeSearch(filterSearch(filters, location.search), mode);

export const sameFilters = (a: Filters, b: Filters) =>
  keys.every((key) => JSON.stringify(a[key]) === JSON.stringify(b[key]));

// ---- What the loaded data offers ------------------------------------------------------

/** Products by what they cost in everything loaded, so a product keeps its place under any filter. */
export function productOptions({ charges }: Pick<CloudflareData, "charges">): string[] {
  const cost = new Map<string, number>();
  for (const c of charges) cost.set(c.family, (cost.get(c.family) ?? 0) + c.cost);
  return [...cost].sort(([a, x], [b, y]) => y - x || a.localeCompare(b)).map(([family]) => family);
}
export const currencyOptions = (data: Pick<CloudflareData, "charges" | "subscriptions">) =>
  [...new Set(["USD", ...data.charges.map((c) => c.currency), ...data.subscriptions.map((s) => s.currency)])].filter(isCurrency);

export const currentPeriod = ({ periods }: Pick<CloudflareData, "periods">, now = new Date()) =>
  periods.find((p) => p.start <= now.toISOString() && p.end > now.toISOString());

/** Keeps only values the loaded data can show; anything else falls back to its default. */
export function sanitizeFilters(f: Filters, data: CloudflareData, now = new Date()): Filters {
  const products = productOptions(data),
    custom = f.period === "custom" && validRange(f.from, f.to, now),
    known = f.period !== currentPeriod(data, now)?.start && data.periods.some((p) => p.start === f.period);
  return {
    app: data.apps.some((a) => a.id === f.app) ? f.app : "all",
    visibility: f.visibility.filter((v) => Object.hasOwn(visibilityLabels, v)),
    product: f.product.filter((p) => products.includes(p)),
    period: custom || known ? f.period : "current",
    from: custom ? f.from : "",
    to: custom ? f.to : "",
    currency: currencyOptions(data).includes(f.currency) ? f.currency : "USD",
  };
}

/** The UTC days to show, up to today, and their billing period when they are one. */
export function selectedDates(f: Pick<Filters, "period" | "from" | "to">, data: Pick<CloudflareData, "periods">, now = new Date()) {
  if (f.period === "custom") return { from: f.from, to: f.to, period: undefined };
  const period = f.period === "current" ? currentPeriod(data, now) : data.periods.find((p) => p.start === f.period);
  if (!period) return { from: isoDay(new Date(now.getTime() - 29 * DAY)), to: isoDay(now), period };
  return {
    from: period.start.slice(0, 10),
    to: isoDay(new Date(Math.min(Date.parse(period.end) - DAY, now.getTime()))),
    period,
  };
}

// ---- The filter control ---------------------------------------------------------------

export function toActive(f: Filters): ActiveFilter[] {
  return [
    ...(f.app === "all" ? [] : [{ field: "app", values: [f.app] }]),
    ...(["visibility", "product"] as const).flatMap((field) => (f[field].length ? [{ field, values: f[field] }] : [])),
    ...(f.currency === defaultFilters.currency ? [] : [{ field: "currency", values: [f.currency] }]),
  ];
}
export function fromActive(active: ActiveFilter[]): Pick<Filters, "app" | "visibility" | "product" | "currency"> {
  const values = (field: string) => active.find((a) => a.field === field)?.values ?? [];
  return {
    app: values("app")[0] ?? defaultFilters.app,
    visibility: values("visibility"),
    product: values("product"),
    currency: values("currency")[0] ?? defaultFilters.currency,
  };
}
