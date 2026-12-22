// Shared contract for general-purpose analytics: the tracker payload, the app registry and
// the query API. Imported by the Worker and the dashboard, so no Worker or DOM types here.
// Decision record: docs/decisions/0002-general-purpose-analytics.md
import { DAY, isoDay, validDay } from "../dates";

/** Public, Access-bypassed prefix. Everything a visitor's browser touches lives under it. */
export const TRACK_PREFIX = "/t/";
export const SCRIPT_PATH = "/t/script.js";
export const EVENT_PATH = "/t/event";
export const FORGET_PATH = "/t/forget";

/** Basic rows outlive a 90-day range so it can be compared with the period before it. */
export const BASIC_RETENTION_DAYS = 180;
export const DETAILED_RETENTION_DAYS = 90;
export const MAX_RANGE_DAYS = 90;
export const VISIT_TIMEOUT_SECONDS = 1800;
export const LIVE_SECONDS = 300;
/** Opt-ins recorded under an older version are ignored: raising it asks everyone again. */
export const CONSENT_VERSION = 1;

/** App identity colours in a fixed, validated order; the dashboard always shows the name too. */
export const COLORS = ["blue", "green", "violet", "amber", "indigo", "coral", "teal", "pink"] as const;
export type Color = (typeof COLORS)[number];

// ---- Tracker payload ------------------------------------------------------------------

/** Body of POST /t/event: text/plain JSON, sent without credentials. */
export interface TrackPayload {
  v: 1;
  /** Public site key from the snippet. */
  k: string;
  /** "pageview", "engagement" (extends the current visit, stores no event) or a custom name. */
  n: string;
  /** Page URL. Only the path and utm_* / ref / source parameters are ever read. */
  u: string;
  /** document.referrer; only its hostname is kept. */
  r?: string;
  /** Present only after opt-in. The server also requires the app's detailed switch. */
  d?: DetailedPayload;
}
export interface DetailedPayload {
  /** Consent version the visitor accepted. */
  c: number;
  /** Random per-app browser ID (UUID), created at opt-in and deleted at opt-out. */
  id: string;
  /** Language tag, e.g. "de-CH". */
  l?: string;
  /** Viewport width class, already coarse: "xs" | "sm" | "md" | "lg" | "xl". */
  s?: string;
  /** App version set by the site (data-version). */
  a?: string;
  /** Event properties: at most 10 flat values. */
  p?: Record<string, string | number | boolean>;
}
/** Body of POST /t/forget: erases every row stored for this opted-in ID. */
export interface ForgetPayload {
  v: 1;
  k: string;
  id: string;
}
export const SITE_KEY = /^gl_[0-9a-f]{16}$/;
export const APP_ID = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
/** "all" is a scope, not an app. */
export const RESERVED_APP_IDS = ["all"];
export const PERSON_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const SCREENS = ["xs", "sm", "md", "lg", "xl"] as const;
export const MAX_PROPS = 10;

// ---- App registry (/api/apps) ---------------------------------------------------------

export interface AppConfig {
  id: string;
  name: string;
  siteKey: string;
  /** Exact hostnames, or "*.example.com" for its subdomains. Empty means nothing is collected. */
  hosts: string[];
  color: Color;
  collecting: boolean;
  detailed: boolean;
  /** OpenZCAD, OpenFEA, OpenLattice3D: also have service-binding data; cannot be deleted. */
  builtin: boolean;
  createdAt: string;
  /** ISO time of the most recent visit activity, or null when none was ever received. */
  lastSeen: string | null;
}
// GET  /api/apps                 -> { apps: AppConfig[] }
// POST /api/apps                 NewApp -> 201 AppConfig
// POST /api/apps/<id>            AppAction -> AppConfig, or 204 for delete
export interface NewApp {
  name: string;
  hosts: string[];
  color?: Color;
  detailed?: boolean;
}
export type AppPatch = Partial<Pick<AppConfig, "name" | "hosts" | "color" | "collecting" | "detailed">>;
export type AppAction =
  | ({ action: "update" } & AppPatch)
  | { action: "rotate-key" }
  /** Deletes the app and all of its visits and events. `confirm` must equal the app id. */
  | { action: "delete"; confirm: string };

// ---- Query API (/api/analytics/*) -----------------------------------------------------

/** Dimensions available for every visitor. */
export const BASIC_DIMENSIONS = [
  "app",
  "channel",
  "source",
  "referrer",
  "medium",
  "campaign",
  "page",
  "entry",
  "exit",
  "country",
  "browser",
  "os",
  "device",
  "event",
] as const;
/** Dimensions that exist only on opted-in visits. */
export const DETAILED_DIMENSIONS = ["language", "screen", "version", "region"] as const;
export const DIMENSIONS = [...BASIC_DIMENSIONS, ...DETAILED_DIMENSIONS] as const;
export type Dimension = (typeof DIMENSIONS)[number];
export type Filter = { dim: Dimension; value: string };
export const MAX_FILTERS = 8;
export const MAX_FILTER_VALUE = 300;

export interface Query {
  app: string;
  from: string;
  to: string;
  filters: Filter[];
}
/** `f=country:DE`, repeatable. The first colon separates the dimension from the value. */
export const filterParam = (f: Filter) => `${f.dim}:${f.value}`;
export function parseFilter(raw: string): Filter | null {
  const at = raw.indexOf(":"),
    dim = raw.slice(0, at),
    value = raw.slice(at + 1);
  return at > 0 && (DIMENSIONS as readonly string[]).includes(dim) && value && value.length <= MAX_FILTER_VALUE
    ? { dim: dim as Dimension, value }
    : null;
}
export function queryParams(q: Query): URLSearchParams {
  const params = new URLSearchParams({ app: q.app, from: q.from, to: q.to });
  for (const f of q.filters) params.append("f", filterParam(f));
  return params;
}
/** Parses app, from, to and f; null when anything is invalid or not in `extra`. */
export function parseQuery(params: URLSearchParams, extra: readonly string[] = [], today = new Date()): Query | null {
  const known = ["app", "from", "to", "f", ...extra];
  for (const key of new Set(params.keys()))
    if (!known.includes(key) || (key !== "f" && params.getAll(key).length !== 1)) return null;
  const app = params.get("app") ?? "all",
    to = params.get("to") ?? isoDay(today),
    from = params.get("from") ?? isoDay(new Date(today.getTime() - 29 * DAY)),
    filters = params.getAll("f").map(parseFilter);
  if (
    !APP_ID.test(app) ||
    !validDay(from) ||
    !validDay(to) ||
    from > to ||
    to > isoDay(today) ||
    (Date.parse(to) - Date.parse(from)) / DAY + 1 > MAX_RANGE_DAYS ||
    filters.length > MAX_FILTERS ||
    filters.some((f) => f === null) ||
    new Set(filters.map((f) => f!.dim)).size !== filters.length
  )
    return null;
  return { app, from, to, filters: filters as Filter[] };
}
/** The equally long period immediately before `q`. */
export function previousPeriod(q: { from: string; to: string }): { from: string; to: string } {
  const span = Date.parse(q.to) - Date.parse(q.from) + DAY;
  return {
    from: isoDay(new Date(Date.parse(q.from) - span)),
    to: isoDay(new Date(Date.parse(q.from) - DAY)),
  };
}

export interface Totals {
  /** Unique per app and UTC day, then summed: someone visiting on two days counts twice. */
  visitors: number;
  visits: number;
  pageviews: number;
  /** Custom events. */
  events: number;
  /** Share 0..1 of visits with at most one pageview and no custom event; null without visits. */
  bounceRate: number | null;
  /** Mean visit length in seconds; null without visits. */
  duration: number | null;
}
export interface Point {
  /** "2026-12-22", or "2026-12-22T09" (UTC hour) for a single-day range. */
  at: string;
  visitors: number;
  visits: number;
  pageviews: number;
}
export interface BreakdownRow {
  value: string;
  visitors: number;
  /** Pageviews for page, custom events for event, visits for every other dimension. */
  count: number;
  /** Only for visit dimensions (not page or event). */
  bounceRate?: number | null;
}
export type Granularity = "hour" | "day";
// GET /api/analytics/report?app&from&to&f…  -> Report
export interface Report {
  query: Query;
  granularity: Granularity;
  totals: Totals;
  /** Same measures for previousPeriod(query), or null when it predates retention or any data. */
  previous: Totals | null;
  /** Every hour or day in range, including zeros; hours that have not begun are omitted. */
  series: Point[];
  previousSeries: Point[] | null;
  /** Top BREAKDOWN_LIMIT rows by visitors for each basic dimension; null values are left out. */
  breakdowns: Record<(typeof BASIC_DIMENSIONS)[number], BreakdownRow[]>;
  /** Visitors active in the last LIVE_SECONDS, ignoring range and filters. */
  live: number;
  /** Visits in range from opted-in visitors. */
  detailedVisits: number;
  /** Earliest day with any data for this scope, or null when nothing was ever received. */
  firstDay: string | null;
  receivedAt: string;
}
export const BREAKDOWN_LIMIT = 9;
export const BREAKDOWN_MAX = 500;
// GET /api/analytics/breakdown?…&dim=page&limit=200 -> Breakdown
export interface Breakdown {
  dim: Dimension;
  rows: BreakdownRow[];
  /** More rows exist than `limit`. */
  truncated: boolean;
}
// GET /api/analytics/overview?from&to -> Overview (one entry per registered app)
export interface OverviewApp {
  id: string;
  totals: Totals;
  previous: Totals | null;
  series: Point[];
  live: number;
}
export interface Overview {
  from: string;
  to: string;
  granularity: Granularity;
  apps: OverviewApp[];
  receivedAt: string;
}
// GET /api/analytics/live?app -> Live
export interface Live {
  visitors: number;
  pages: { value: string; visitors: number }[];
  sources: { value: string; visitors: number }[];
  countries: { value: string; visitors: number }[];
  receivedAt: string;
}
// GET /api/analytics/audience?…f -> Audience. Opted-in visits only.
export interface Audience {
  query: Query;
  /** Opted-in visits and all visits in range, so the share is always visible. */
  visits: number;
  allVisits: number;
  people: number;
  /** People whose first stored visit falls before `from`. */
  returning: number;
  /** People by number of visits in range. */
  frequency: { label: "1" | "2–3" | "4–9" | "10+"; people: number }[];
  /** Weekly cohorts, oldest first: size and people seen again n weeks after their first week. */
  retention: { week: string; size: number; weeks: number[] }[];
  breakdowns: Record<(typeof DETAILED_DIMENSIONS)[number], BreakdownRow[]>;
  /** Event properties: top values per event and key. */
  properties: { event: string; key: string; values: { value: string; count: number }[] }[];
  /** Most recent opted-in visits, newest first (at most 20), with at most 30 steps each. */
  journeys: Journey[];
  receivedAt: string;
}
export interface Journey {
  /** Short, display-only label derived from the opted-in ID; never the ID itself. */
  person: string;
  app: string;
  started: string;
  duration: number;
  source: string;
  country: string | null;
  device: string;
  browser: string;
  version: string | null;
  steps: { at: string; name: string; path: string | null; props: Record<string, string | number | boolean> | null }[];
}
