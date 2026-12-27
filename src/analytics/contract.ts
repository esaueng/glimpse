// Shared contract for general-purpose analytics: public addresses, the app registry and the query
// API. What a site may send, and the messages it sends, are in ./policy.ts. Imported by the Worker and the dashboard, so no Worker or DOM types here.
// Decision records: docs/decisions/0002-general-purpose-analytics.md and 0003-totals-only.md
import { DAY, isoDay, validDay } from "../dates";
import type { Purpose } from "../../packages/glimpse/src/file";
import type { Policy, Preset } from "./policy";

/** Public, Access-bypassed prefix. Everything a visitor's browser touches lives under it. */
export const TRACK_PREFIX = "/t/";
/** Where the build puts the tracker. The Worker serves it as /t/<site key>.js with the site's settings inside. */
export const SCRIPT_ASSET = "/t/script.js";
export const EVENT_PATH = "/t/event";
export const scriptPath = (siteKey: string) => `${TRACK_PREFIX}${siteKey}.js`;
/** The public page that says what a site collects. */
export const noticePath = (siteKey: string) => `${TRACK_PREFIX}${siteKey}`;

/** Totals of websites, in months (owner, 26 December 2026): two years and the current month. */
export const RETENTION_MONTHS = 25;
export const MAX_RANGE_DAYS = 90;
/** The five-minute slots a visit may pause for: 30 to 35 minutes. */
export const VISIT_SLOTS = 6;
/** Below this many visits (or pageviews, where visits are not counted) no breakdown is shown. */
export const SMALL_GROUP = 5;
/** Values that stayed below SMALL_GROUP in a whole month become "Other" this long after it ends. */
export const MERGE_AFTER_DAYS = 30;
export const OTHER = "Other";
/** A visitor's yes or no lasts this long, then the site may ask again. */
export const CHOICE_MONTHS = 6;

/** App identity colours in a fixed, validated order; the dashboard always shows the name too. */
export const COLORS = ["blue", "green", "violet", "amber", "indigo", "coral", "teal", "pink"] as const;
export type Color = (typeof COLORS)[number];

// ---- Identifiers ----------------------------------------------------------------------

export const SITE_KEY = /^gl_[0-9a-f]{16}$/;
export const APP_ID = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
/** "all" is a scope, not an app. */
export const RESERVED_APP_IDS = ["all"];

// ---- App registry (/api/apps) ---------------------------------------------------------

/** Why messages were not counted. "visitor": counted, but without the visitor, because the address or the secret was missing. */
export const REFUSALS = ["host", "event", "value", "format", "limit", "visitor"] as const;
export type RefusalReason = (typeof REFUSALS)[number];

export interface AppConfig {
  id: string;
  name: string;
  siteKey: string;
  /** Exact hostnames, or "*.example.com" for its subdomains. Empty means nothing is collected. */
  hosts: string[];
  color: Color;
  collecting: boolean;
  /** BUILTIN_APPS in ../contract.ts: these also have service-binding data and cannot be deleted. */
  builtin: boolean;
  createdAt: string;
  /** The UTC hour of the last counted page, "2026-12-26T14:00:00Z", or null when there was none. */
  lastSeen: string | null;
  /** What the site sends now. */
  policy: Policy;
  /** The newest saved version. Send it back when saving, so that two people do not undo each other. */
  policyVersion: number;
  /** A saved change that starts later, because it counts more from everyone. ISO time. */
  pending: { policy: Policy; starts: string } | null;
  /** Totals exist, so a wider policy waits until the next day. */
  counted: boolean;
  /** Not counted in the last 7 UTC days, by reason, most frequent first. */
  refusals: { reason: RefusalReason; count: number }[];
  /** The last hostname that used this app's key without being registered, and the UTC day. Kept for 30 days. */
  refusedHost: { host: string; at: string } | null;
  /** What the app itself says it counts (its glimpse.json), or null while it has not sent that. */
  link: AppLink | null;
}
/**
 * The list an app sent with @esaueng/glimpse and what a person decided about it. Independent of
 * `collecting`, `hosts` and `policy`, which are about website visits. See ../events.ts.
 */
export interface AppLink {
  /** Identifies this version of the list. Send it back with a decision. */
  file: string;
  /** When a message with this list last arrived, to the hour. ISO time. */
  seen: string;
  /** Nobody has looked at this version yet. */
  unseen: boolean;
  /** Against the version somebody last looked at: what it says differently without asking people again. */
  warnings: string[];
  /** Events that say something else than in that version, and for which people are asked again. */
  changed: string[];
  /** Today's daily limit is reached, so nothing more of this app is counted before midnight UTC. */
  full: boolean;
  name: string;
  notice: number;
  purposes: Partial<Record<Purpose, string>>;
  never: readonly string[];
  events: AppLinkEvent[];
  /** Approved, but not in the form that this version of the list has. An older version of the app may still send them. */
  others: string[];
}
/** Optional totals of one app and UTC day. Stops a runaway or a misused app, not a person. */
export const APP_DAILY_LIMIT = 20_000;
export interface AppLinkEvent {
  event: string;
  purpose: Purpose;
  /** The sentence people read. */
  says: string;
  notice: number;
  /** Every value it can carry, with a person's decision; one entry "none" for an event without values. */
  values: { value: string; state: "waiting" | "counted" | "left out"; /** In the last 30 days. */ count: number }[];
  /** For ranges: the label and its exclusive upper limit. */
  ranges?: Readonly<Record<string, number | null>>;
  unit?: string;
}
/** What GET /api/apps says about this installation. */
export interface Setup {
  /** VISITOR_SECRET is set. Without it pages are counted, visitors and visits are not. */
  visitorSecret: boolean;
}
// GET  /api/apps                 -> { apps: AppConfig[]; setup: Setup }
// POST /api/apps                 NewApp -> 201 AppConfig
// POST /api/apps/<id>            AppAction -> AppConfig, or 204 for delete
export interface NewApp {
  name: string;
  hosts: string[];
  color?: Color;
  /** "visits" when left out. */
  preset?: Preset;
}
export type AppPatch = Partial<Pick<AppConfig, "name" | "hosts" | "color" | "collecting">>;
/** What can be deleted after it was switched off. "event:<name>" for one event. */
export type Erasable = "page" | "source" | "campaign" | "country" | "client" | "time" | "visitor" | `event:${string}`;
export interface PolicyChange {
  policy: Policy;
  /** `policyVersion` as it was read; 409 when someone saved in between. */
  version: number;
  /** Also delete these totals. Only what the new policy no longer collects. */
  erase?: Erasable[];
}
/** A person's decision about what an app sends. Only what is named changes. */
export interface LinkDecision {
  /** `link.file` as it was shown. */
  file: string;
  /** Values that count from now on, by event. */
  allow?: Record<string, string[]>;
  /** Values that are not counted, and no longer wait. */
  leave?: Record<string, string[]>;
  /** Events that stop with all of their values, whatever version of the app sends them. */
  stop?: string[];
  /** Also delete the totals of these events. Only events that are not counted after this decision. */
  erase?: string[];
}
export type AppAction =
  | ({ action: "update" } & AppPatch)
  | ({ action: "policy" } & PolicyChange)
  | ({ action: "events" } & LinkDecision)
  | { action: "rotate-key" }
  /** Deletes the app and all of its totals. `confirm` must equal the app id. */
  | { action: "delete"; confirm: string };

// ---- Query API (/api/analytics/*) -----------------------------------------------------
// Units: days and hours are UTC, times are ISO 8601, durations are seconds, shares go from 0 to 1.
// Everything is read from daily totals. Each dimension is a list of its own: nothing says which
// page a visitor from one country saw, so there are no filters.

export const DIMENSIONS = ["app", "page", "entry", "source", "channel", "campaign", "country", "browser", "os", "device", "event"] as const;
export type Dimension = (typeof DIMENSIONS)[number];

export interface Query {
  app: string;
  from: string;
  to: string;
}
export const queryParams = (q: Query) => new URLSearchParams({ app: q.app, from: q.from, to: q.to });
/** Parses app, from and to; null when anything is invalid or not in `extra`. */
export function parseQuery(params: URLSearchParams, extra: readonly string[] = [], today = new Date()): Query | null {
  const known = ["app", "from", "to", ...extra];
  for (const key of new Set(params.keys())) if (!known.includes(key) || params.getAll(key).length !== 1) return null;
  const app = params.get("app") ?? "all",
    to = params.get("to") ?? isoDay(today),
    from = params.get("from") ?? isoDay(new Date(today.getTime() - 29 * DAY));
  if (
    !APP_ID.test(app) ||
    !validDay(from) ||
    !validDay(to) ||
    from > to ||
    to > isoDay(today) ||
    (Date.parse(to) - Date.parse(from)) / DAY + 1 > MAX_RANGE_DAYS
  )
    return null;
  return { app, from, to };
}
/**
 * The equally long earlier period that `q` is compared with:
 * - one day: the day before;
 * - 2 to 7 days: the same weekdays one week earlier;
 * - more than 7 days from the first of a month, within that month: the same day numbers of the
 *   month before, when it has them all (31 December has no counterpart in November);
 * - anything else: moved back by whole weeks, so both periods hold the same weekdays.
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
  const shift = days === 1 ? 1 : Math.ceil(days / 7) * 7;
  return { from: isoDay(new Date(from.getTime() - shift * DAY)), to: isoDay(new Date(to.getTime() - shift * DAY)) };
}
/** The first day still kept. */
export function firstKeptDay(now: Date): string {
  return isoDay(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - RETENTION_MONTHS, now.getUTCDate())));
}
/** What `previous` totals cover. Name these dates wherever a change is shown. */
export interface Comparison {
  from: string;
  to: string;
  /**
   * "07:00" (UTC) when the range has several days and today is one of them: the last earlier day
   * then counts only up to this hour, the full hour nearest to now. Otherwise null and whole days
   * are counted, also for today alone, which is not comparable until it ends.
   */
  until: string | null;
}
export function comparisonOf(q: { from: string; to: string }, now: Date): Comparison {
  const hour = now.getUTCHours() + (now.getUTCMinutes() >= 30 ? 1 : 0);
  return { ...previousPeriod(q), until: q.to === isoDay(now) && q.from !== q.to ? `${String(hour).padStart(2, "0")}:00` : null };
}

export interface Totals {
  /** Unique per app and UTC day, then summed: someone visiting on two days counts twice. 0 where not counted. */
  visitors: number;
  visits: number;
  pageviews: number;
  /** Declared events. They have no hour, so in `previous` they count whole days even when `until` is set. */
  events: number;
  /** Share 0..1 of visits with one pageview and no event; null without visits. */
  bounceRate: number | null;
  /**
   * Mean seconds in view per visit, over the days on which both were counted from the same visitors
   * (everyone, or those with a yes). null when there are none.
   */
  timeInView: number | null;
}
export interface Point {
  /** "2026-12-22", or "2026-12-22T09" (UTC hour) for a single-day range. */
  at: string;
  /** By the hour, a visitor counts once, in the hour of their first page that day. */
  visitors: number;
  visits: number;
  pageviews: number;
}
export interface BreakdownRow {
  value: string;
  /**
   * Pageviews for page, how often for event, visits for entry, and `Report.basis` for the others.
   * Rows of what was too rare to keep are one row with the value OTHER.
   */
  count: number;
  /** Not for page, entry and event, and 0 where visitors are not counted. */
  visitors?: number;
}
export type Granularity = "hour" | "day";
// GET /api/analytics/report?app&from&to  -> Report
export interface Report {
  query: Query;
  granularity: Granularity;
  totals: Totals;
  /**
   * What app, source, channel, campaign, country, browser, os and device rows count: visits when an
   * app that is broken down counts them, otherwise pageviews.
   */
  basis: "visits" | "pageviews";
  /**
   * Same measures for `comparison`, or null when that period is incomplete: past retention, or
   * before the first count ever of any app that has counts in the range.
   */
  previous: Totals | null;
  comparison: Comparison;
  /** Every hour or day in range, including zeros; hours that have not begun are omitted. */
  series: Point[];
  /** Whole days, and all 24 hours for a single day, so it can sum to more than `previous`. */
  previousSeries: Point[] | null;
  /**
   * Top BREAKDOWN_LIMIT rows for each dimension, or null when the range has fewer than SMALL_GROUP
   * visits. Only "app" is always there: those are totals.
   */
  breakdowns: Record<Dimension, BreakdownRow[] | null>;
  /** Apps left out of the breakdowns because each has fewer than SMALL_GROUP visits in the range. */
  tooSmall: string[];
  /** Visitors seen in the last 5 to 10 minutes; null where visitors are not counted. */
  live: number | null;
  /** Earliest day with totals in this scope, or null when there is none. */
  firstDay: string | null;
  receivedAt: string;
}
export const BREAKDOWN_LIMIT = 9;
export const BREAKDOWN_MAX = 500;
// GET /api/analytics/breakdown?…&dim=page&limit=200 -> Breakdown
export interface Breakdown {
  dim: Dimension;
  /** null when the range is too small to break down. */
  rows: BreakdownRow[] | null;
  basis: Report["basis"];
  /** More rows exist than `limit`. */
  truncated: boolean;
}
// GET /api/analytics/event?app&from&to&name -> EventReport
export interface EventReport {
  query: Query;
  name: string;
  granularity: "day";
  /**
   * How often in the range, by the apps that are large enough to break down; null when only smaller
   * ones counted it. `previous` is null too when the earlier period is incomplete.
   */
  count: number | null;
  previous: number | null;
  /** `until` is always null here: events have no hour. */
  comparison: Comparison;
  /** Per day; empty when `count` is null. */
  series: { at: string; count: number }[];
  previousSeries: { at: string; count: number }[] | null;
  /** Its listed values, most frequent first; empty for an event without values, null when `count` is. */
  values: { value: string; count: number }[] | null;
  receivedAt: string;
}
// GET /api/analytics/overview?from&to -> Overview (one entry per registered app)
export interface OverviewApp {
  id: string;
  totals: Totals;
  previous: Totals | null;
  series: Point[];
  live: number | null;
}
export interface Overview {
  from: string;
  to: string;
  granularity: Granularity;
  /** The earlier dates behind every app's `previous`. */
  comparison: Comparison;
  apps: OverviewApp[];
  receivedAt: string;
}
// GET /api/analytics/live?app -> Live
export interface Live {
  /** null where visitors are not counted. */
  visitors: number | null;
  receivedAt: string;
}
