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
/** After this an opted-in visit is reduced to a basic one: its detailed fields are erased. */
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
  /** Random per-app browser ID (UUID), created at opt-in and not used again after opt-out. */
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
  /** BUILTIN_APPS in ../contract.ts: these also have service-binding data and cannot be deleted. */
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
// Units: days and hours are UTC. The database keeps `started`, `last` and `at` in Unix seconds;
// responses carry ISO 8601 times, durations in seconds and shares from 0 to 1.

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
/**
 * Dimensions that exist only on opted-in visits of the last DETAILED_RETENTION_DAYS. `region` is
 * ISO 3166-2, country and subdivision, such as "CH-ZH"; `language` is a tag such as "de-CH".
 */
export const DETAILED_DIMENSIONS = ["language", "screen", "version", "region"] as const;
export const DIMENSIONS = [...BASIC_DIMENSIONS, ...DETAILED_DIMENSIONS] as const;
export type Dimension = (typeof DIMENSIONS)[number];
/**
 * One condition on visits: the dimension has any of `values`, or with `not` none of them. A
 * dimension appears in at most one filter, and different dimensions are combined with "and".
 *
 * `page` and `event` ask what happened during a visit: "is" selects visits with such a pageview
 * or event and counts only those; "is not" selects visits without any. Elsewhere "is not" keeps
 * visits whose value is unknown, except for opted-in dimensions, which say nothing about a visit
 * that did not opt in.
 */
export type Filter = { dim: Dimension; values: string[]; not?: true };
export const MAX_FILTERS = 8;
export const MAX_FILTER_VALUE = 300;
/** Over all filters together, so that a query stays within D1's limit of 100 parameters. */
export const MAX_FILTER_VALUES = 30;

export interface Query {
  app: string;
  from: string;
  to: string;
  filters: Filter[];
}
/**
 * `f=country:DE`, one per value: `f=country:DE&f=country:FR` is any of the two and
 * `f=country!:DE` is anything but. The first colon separates the dimension from the value.
 */
export const filterParams = (f: Filter) => f.values.map((value) => `${f.dim}${f.not ? "!" : ""}:${value}`);
type Condition = { dim: Dimension; value: string; not: boolean };
export function parseCondition(raw: string): Condition | null {
  const at = raw.indexOf(":"),
    not = raw[at - 1] === "!",
    dim = raw.slice(0, not ? at - 1 : at),
    value = raw.slice(at + 1);
  return at > 0 && (DIMENSIONS as readonly string[]).includes(dim) && value && value.length <= MAX_FILTER_VALUE
    ? { dim: dim as Dimension, value, not }
    : null;
}
/**
 * Filters from `f` values. What cannot be used is counted in `dropped`: anything malformed or
 * surplus, a value given twice, and a condition that contradicts the first one of its dimension.
 */
export function parseFilters(raw: string[]): { filters: Filter[]; dropped: number } {
  const filters: Filter[] = [];
  let total = 0;
  for (const text of raw) {
    const c = parseCondition(text);
    if (!c || total >= MAX_FILTER_VALUES) continue;
    const same = filters.find((f) => f.dim === c.dim);
    if (same ? !!same.not !== c.not || same.values.includes(c.value) : filters.length >= MAX_FILTERS) continue;
    if (same) same.values.push(c.value);
    else filters.push({ dim: c.dim, values: [c.value], ...(c.not ? { not: true as const } : {}) });
    total++;
  }
  return { filters, dropped: raw.length - total };
}
export function queryParams(q: Query): URLSearchParams {
  const params = new URLSearchParams({ app: q.app, from: q.from, to: q.to });
  for (const f of q.filters) for (const value of filterParams(f)) params.append("f", value);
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
    { filters, dropped } = parseFilters(params.getAll("f"));
  if (
    !APP_ID.test(app) ||
    !validDay(from) ||
    !validDay(to) ||
    from > to ||
    to > isoDay(today) ||
    (Date.parse(to) - Date.parse(from)) / DAY + 1 > MAX_RANGE_DAYS ||
    dropped
  )
    return null;
  return { app, from, to, filters };
}
/**
 * The equally long earlier period that `q` is compared with:
 * - one day: the day before;
 * - 2 to 7 days: the same weekdays one week earlier;
 * - more than 7 days from the first of a month, within that month: the same day numbers of the
 *   month before, when it has them all (31 December has no counterpart in November);
 * - anything else: moved back by whole weeks, so both periods hold the same weekdays. A 90-day
 *   range moves back exactly 90 days, because the 91st would be past retention.
 * It depends on the dates alone, so the same range always has the same counterpart.
 */
export function previousPeriod(q: { from: string; to: string }): { from: string; to: string } {
  const from = new Date(q.from),
    to = new Date(q.to),
    days = (to.getTime() - from.getTime()) / DAY + 1;
  if (days > 7 && q.from.endsWith("-01") && q.from.slice(0, 7) === q.to.slice(0, 7)) {
    const last = new Date(Date.UTC(to.getUTCFullYear(), to.getUTCMonth() - 1, to.getUTCDate()));
    if (last.getUTCDate() === to.getUTCDate()) return { from: `${isoDay(last).slice(0, 7)}-01`, to: isoDay(last) };
  }
  const shift = days === 1 ? 1 : Math.min(Math.ceil(days / 7) * 7, BASIC_RETENTION_DAYS - days);
  return { from: isoDay(new Date(from.getTime() - shift * DAY)), to: isoDay(new Date(to.getTime() - shift * DAY)) };
}
/** What `previous` totals cover. Name these dates wherever a change is shown. */
export interface Comparison {
  from: string;
  to: string;
  /**
   * "07:14" (UTC) when the range has several days and today is one of them: the last earlier day
   * then counts only visits that had started by this time, like today does. Otherwise null and
   * whole days are counted, also for today alone, which is not comparable until it ends.
   */
  until: string | null;
}
export function comparisonOf(q: { from: string; to: string }, now: Date): Comparison {
  return { ...previousPeriod(q), until: q.to === isoDay(now) && q.from !== q.to ? now.toISOString().slice(11, 16) : null };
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
  /** Mean visit length in seconds, from first to last activity; null without visits. */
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
  /**
   * Same measures for `comparison`, or null when that period is incomplete: past retention, or
   * before the first visit ever of any app that has visits in the range. An app whose first visit falls
   * inside the earlier period and that has no visits in the range is left out of `previous`.
   */
  previous: Totals | null;
  /** The earlier dates, also when `previous` is null. The server always sends it. */
  comparison?: Comparison;
  /** Every hour or day in range, including zeros; hours that have not begun are omitted. */
  series: Point[];
  /** Whole days, and all 24 hours for a single day, so it can sum to more than `previous`. */
  previousSeries: Point[] | null;
  /** Top BREAKDOWN_LIMIT rows by visitors for each basic dimension; null values are left out. */
  breakdowns: Record<(typeof BASIC_DIMENSIONS)[number], BreakdownRow[]>;
  /** Visitors active in the last LIVE_SECONDS, ignoring range and filters. */
  live: number;
  /** Visits in range from opted-in visitors. */
  detailedVisits: number;
  /** Earliest day still kept with any data for this scope, or null when there is none. */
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
  /** The earlier dates behind every app's `previous`. The server always sends it. */
  comparison?: Comparison;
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
// Limits: details are erased after DETAILED_RETENTION_DAYS, so days before that hold no opted-in
// visits, and someone whose last visit is older than that counts as new. A person is one browser
// in one app. Opting in starts a new visit: what came before stays basic and is not shown here.
export interface Audience {
  query: Query;
  /** Opted-in visits and all visits in range, so the share is always visible. */
  visits: number;
  allVisits: number;
  people: number;
  /** People whose first stored visit falls before `from`. Meaningless unless `returningKnown`. */
  returning: number;
  /**
   * False when the range starts on or before the first day details are kept: nothing earlier
   * exists to tell new from returning people, so show neither. The server always sends it.
   */
  returningKnown?: boolean;
  /** People by number of visits in range. */
  frequency: { label: "1" | "2–3" | "4–9" | "10+"; people: number }[];
  /**
   * Weekly cohorts by first stored visit, oldest first, at most 12: size, then people seen again n
   * weeks later (`weeks[0]` is the size). Weeks start on Monday (UTC). The week in which stored
   * details begin is left out when `returningKnown` is false.
   */
  retention: { week: string; size: number; weeks: number[] }[];
  breakdowns: Record<(typeof DETAILED_DIMENSIONS)[number], BreakdownRow[]>;
  /**
   * Event properties: at most 12 pairs of event and key with their 5 most frequent values.
   * `total` counts every value of the pair, shown or not: use it for shares. The server always
   * sends it.
   */
  properties: { event: string; key: string; total?: number; values: { value: string; count: number }[] }[];
  /**
   * Most recent opted-in visits, newest first (at most 20), with at most 30 steps each. `started`
   * and `at` are ISO times, `duration` is in seconds.
   */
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
