// Turns summed rows of daily totals into what the pages show. Pure, without Worker or DOM types: the
// Worker calls it with rows from D1 (./query.ts) and the public demo with rows it made up, so both
// follow the same rules. Shapes and meanings of the results are in ./contract.ts.
import { DAY, isoDay } from "../dates";
import {
  BREAKDOWN_LIMIT,
  DIMENSIONS,
  OTHER,
  SMALL_GROUP,
  comparisonOf,
  firstKeptDay,
  type Breakdown,
  type BreakdownRow,
  type Comparison,
  type Dimension,
  type EventReport,
  type Granularity,
  type Live,
  type Overview,
  type Point,
  type Query,
  type Report,
  type Totals,
} from "./contract";
import type { Who } from "./policy";

// ---- Input: rows of the table `counts` (migrations/0011_counts.sql), summed ----------------

/** Rows of kind 'hour'. */
export interface HourRow {
  app: string;
  day: string;
  /** 0 to 23, or null for the sum of a whole day. A range of one day, and an earlier day cut at `until`, need the hours. */
  hour: number | null;
  /** Pageviews. */
  count: number;
  visitors: number;
  visits: number;
  engaged: number;
  seconds: number;
}
export type ValueKind = "page" | "source" | "campaign" | "country" | "client" | "event";
/** Rows of the other kinds, summed over the days of the period. `value` as stored: 'Organic search/Google', 'signup/email'. */
export interface ValueRow {
  app: string;
  kind: ValueKind;
  value: string;
  count: number;
  visits: number;
  visitors: number;
}
/** Rows of kind 'event' for one name, by day. `value` as stored: 'signup' or 'signup/email'. */
export interface EventRow {
  app: string;
  day: string;
  value: string;
  count: number;
}
/** Everything counted in one period. Only rows of that period: the functions here cannot check it for `values`. */
export interface Period {
  hours: HourRow[];
  values: ValueRow[];
}
export interface AppInput {
  id: string;
  /** apps.first_day: the first day that ever counted something, or null. Retention does not move it. */
  since: string | null;
  /** The earliest day that still has totals, or null. */
  firstDay: string | null;
  /** Markers of the last 5 to 10 minutes. Ignored when the app does not count visitors now. */
  live: number;
  /** The saved policies in the order of their versions: who counts for visitors and for time, from `starts` (Unix seconds). */
  rules: { starts: number; visitor: Who; time: Who }[];
}
export interface Input {
  now: Date;
  /** The registered apps in the order to show them. Rows of any other app are ignored, and so are apps outside the query. */
  apps: AppInput[];
  current: Period;
}
export interface ComparedInput extends Input {
  /** Rows for `comparisonOf(range, now)`, whole days. Of the values only events are used. */
  previous: Period;
}

// ---- Sums ----------------------------------------------------------------------------------

type Range = { from: string; to: string };
type Sums = { visitors: number; visits: number; pageviews: number; events: number; engaged: number; timedVisits: number; timedSeconds: number };
const none = (): Sums => ({ visitors: 0, visits: 0, pageviews: 0, events: 0, engaged: 0, timedVisits: 0, timedSeconds: 0 });
const granularity = (q: Range): Granularity => (q.from === q.to ? "hour" : "day");
const inScope = (apps: AppInput[], app: string) => (app === "all" ? apps : apps.filter((a) => a.id === app));

/** The policy that applied at a moment: the highest version whose time had come. */
const ruleAt = (app: AppInput, seconds: number) => app.rules.filter((r) => r.starts <= seconds).at(-1);
const countsVisitors = (app: AppInput, now: Date) => (ruleAt(app, now.getTime() / 1000)?.visitor ?? "off") !== "off";
/**
 * Whether seconds and visits of a day come from the same visitors. Otherwise, for example with time
 * from everyone and visits only with a yes, seconds per visit would mean nothing.
 */
function timed(app: AppInput, day: string): boolean {
  const start = Date.parse(day) / 1000,
    moments = [start, ...app.rules.map((r) => r.starts).filter((s) => s > start && s < start + DAY / 1000)];
  return moments.every((at) => {
    const rule = ruleAt(app, at);
    return !rule || (rule.time === rule.visitor && rule.time !== "off");
  });
}

/** Sums per app; every app in `apps` has an entry. With `until`, `last` counts only the hours before it. */
function sums(apps: AppInput[], { hours, values }: Period, until: string | null = null, last?: string): Map<string, Sums> {
  const result = new Map(apps.map((a) => [a.id, none()])),
    byId = new Map(apps.map((a) => [a.id, a])),
    usable = new Map<string, boolean>(),
    end = until === null ? 24 : Number(until.slice(0, 2));
  for (const r of hours) {
    const sum = result.get(r.app);
    if (!sum || (r.day === last && r.hour !== null && r.hour >= end)) continue;
    sum.visitors += r.visitors;
    sum.visits += r.visits;
    sum.pageviews += r.count;
    sum.engaged += r.engaged;
    const key = `${r.app} ${r.day}`;
    if (!usable.has(key)) usable.set(key, timed(byId.get(r.app)!, r.day));
    if (usable.get(key)) {
      sum.timedVisits += r.visits;
      sum.timedSeconds += r.seconds;
    }
  }
  for (const r of values) if (r.kind === "event" && result.has(r.app)) result.get(r.app)!.events += r.count;
  return result;
}
function total(all: Map<string, Sums>, apps: Iterable<string> = all.keys()): Sums {
  const sum = none();
  for (const id of apps) for (const [key, n] of Object.entries(all.get(id)!) as [keyof Sums, number][]) sum[key] += n;
  return sum;
}
const totals = (s: Sums): Totals => ({
  visitors: s.visitors,
  visits: s.visits,
  pageviews: s.pageviews,
  events: s.events,
  // `engaged` can belong to a visit opened in an hour outside the sum, so it could be the larger one.
  bounceRate: s.visits ? Math.max(0, s.visits - s.engaged) / s.visits : null,
  // Zero seconds in all means that nothing was measured, for example because the totals were erased.
  timeInView: s.timedVisits && s.timedSeconds ? s.timedSeconds / s.timedVisits : null,
});
const active = (s: Sums) => s.visits + s.pageviews + s.events > 0;

const daysOf = ({ from, to }: Range) => {
  const days: string[] = [];
  for (let t = Date.parse(from); t <= Date.parse(to); t += DAY) days.push(isoDay(new Date(t)));
  return days;
};
/** Every day or hour of the range, zeros included. `hours` leaves out hours that have not begun. */
function series(rows: HourRow[], q: Range, hours: number, apps: ReadonlySet<string>): Point[] {
  const at = (hour: number) => `${q.from}T${String(hour).padStart(2, "0")}`,
    hourly = granularity(q) === "hour",
    keys = hourly ? Array.from({ length: hours }, (_, n) => at(n)) : daysOf(q),
    points = new Map(keys.map((key): [string, Point] => [key, { at: key, visitors: 0, visits: 0, pageviews: 0 }]));
  for (const r of rows) {
    const point = apps.has(r.app) && points.get(!hourly ? r.day : r.day === q.from && r.hour !== null ? at(r.hour) : "");
    if (!point) continue;
    point.visitors += r.visitors;
    point.visits += r.visits;
    point.pageviews += r.count;
  }
  return [...points.values()];
}
const begunHours = (q: Range, now: Date) => (q.to === isoDay(now) ? now.getUTCHours() + 1 : 24);

// ---- Comparison ------------------------------------------------------------------------------

/** Whether retention still holds the whole earlier period. Without it there is no `previous`. */
export const keepsComparison = (range: Range, now: Date): boolean => comparisonOf(range, now).from >= firstKeptDay(now);
/**
 * Whether an app was already counting when a period began. Days without counts since then are zero,
 * also those when it was paused or sent less: only totals are kept, not why there are none.
 */
const knownBy = ({ since }: AppInput, day: string) => since !== null && since <= day;
/**
 * The apps an earlier period can be compared for, or null when an app that counts now was not known
 * for all of it: its visits would look like growth.
 */
function comparable(range: Range, apps: AppInput[], now: Date, current: Map<string, Sums>): Set<string> | null {
  if (!keepsComparison(range, now)) return null;
  const { from } = comparisonOf(range, now),
    complete = new Set(apps.filter((a) => knownBy(a, from)).map((a) => a.id));
  return complete.size && apps.every((a) => complete.has(a.id) || !active(current.get(a.id)!)) ? complete : null;
}

// ---- Breakdowns --------------------------------------------------------------------------------

/** What a small group is measured by: visits, or what the app counts instead of them. */
const size = (s: Sums) => s.visits || s.pageviews || s.events;
/**
 * The apps that may be broken down. Each app is judged alone, also when all are shown together: a
 * small one would otherwise be what remains when the others are subtracted.
 */
const largeEnough = (all: Map<string, Sums>) => new Set([...all].filter(([, s]) => size(s) >= SMALL_GROUP).map(([id]) => id));
/** Apps that counted something, but too little. */
const tooSmall = (all: Map<string, Sums>, shown: Set<string>) => [...all].filter(([id, s]) => !shown.has(id) && active(s)).map(([id]) => id);
/** Decided by the apps that are shown, so that a few visits of a small one do not empty the others' lists. */
const basisOf = (all: Map<string, Sums>, shown: Set<string>): Report["basis"] =>
  total(all, shown.size ? shown : undefined).visits > 0 ? "visits" : "pageviews";

// Position in 'Channel/Source' and 'Browser/System/Device'. The last part keeps any further "/".
const PARTS = { channel: 0, source: 1, browser: 0, os: 1, device: 2 } as const;
const KINDS: Record<Exclude<Dimension, "app">, ValueKind> = {
  page: "page",
  entry: "page",
  source: "source",
  channel: "source",
  campaign: "campaign",
  country: "country",
  browser: "client",
  os: "client",
  device: "client",
  event: "event",
};
/** The stored kind a dimension is read from; null for "app", which comes from the hours. */
export const kindOf = (dim: Dimension): ValueKind | null => (dim === "app" ? null : KINDS[dim]);
/** The value of a dimension within a stored value. What was merged as rare is "Other" in every part. */
function valueOf(dim: Exclude<Dimension, "app">, stored: string): string {
  if (stored === OTHER) return OTHER;
  if (dim === "event") return stored.split("/", 1)[0]!;
  if (!(dim in PARTS)) return stored;
  const at = PARTS[dim as keyof typeof PARTS],
    parts = stored.split("/"),
    last = KINDS[dim] === "source" ? 1 : 2;
  return (at === last ? parts.slice(at).join("/") : parts[at]) || OTHER;
}
/** Most frequent first; equal ones by name, so that the order never changes by itself. */
const order = (a: BreakdownRow, b: BreakdownRow) =>
  b.count - a.count || (b.visitors ?? 0) - (a.visitors ?? 0) || (a.value < b.value ? -1 : a.value > b.value ? 1 : 0);

function rowsOf(dim: Dimension, all: Map<string, Sums>, values: ValueRow[], shown: Set<string>, basis: Report["basis"]): BreakdownRow[] | null {
  // Totals of whole apps are always there, small or not.
  if (dim === "app")
    return [...all]
      .filter(([, s]) => active(s))
      .map(([value, s]) => ({ value, count: s[basis], visitors: s.visitors }))
      .sort(order);
  if (!shown.size) return null;
  const plain = dim === "page" || dim === "entry" || dim === "event",
    rows = new Map<string, BreakdownRow>();
  for (const r of values) {
    if (r.kind !== KINDS[dim] || !shown.has(r.app)) continue;
    const count = dim === "entry" || (!plain && basis === "visits") ? r.visits : r.count;
    if (!count) continue;
    const value = valueOf(dim, r.value),
      row = rows.get(value) ?? { value, count: 0, ...(!plain && { visitors: 0 }) };
    row.count += count;
    if (!plain) row.visitors! += r.visitors;
    rows.set(value, row);
  }
  return [...rows.values()].sort(order);
}

// ---- Results -------------------------------------------------------------------------------------

const liveOf = (apps: AppInput[], now: Date) => {
  const counting = apps.filter((a) => countsVisitors(a, now));
  return counting.length ? counting.reduce((n, a) => n + a.live, 0) : null;
};

export function buildReport(input: ComparedInput & { query: Query }, limit = BREAKDOWN_LIMIT): Report {
  const { query, now, current, previous } = input,
    apps = inScope(input.apps, query.app),
    comparison = comparisonOf(query, now),
    all = sums(apps, current),
    compared = comparable(query, apps, now, all),
    shown = largeEnough(all),
    basis = basisOf(all, shown);
  return {
    query,
    granularity: granularity(query),
    totals: totals(total(all)),
    basis,
    previous: compared && totals(total(sums(apps, previous, comparison.until, comparison.to), compared)),
    comparison,
    series: series(current.hours, query, begunHours(query, now), new Set(all.keys())),
    previousSeries: compared && series(previous.hours, comparison, 24, compared),
    breakdowns: Object.fromEntries(DIMENSIONS.map((dim) => [dim, rowsOf(dim, all, current.values, shown, basis)?.slice(0, limit) ?? null])) as Report["breakdowns"],
    tooSmall: tooSmall(all, shown),
    live: liveOf(apps, now),
    firstDay: apps.reduce<string | null>((first, a) => (a.firstDay && (!first || a.firstDay < first) ? a.firstDay : first), null),
    receivedAt: now.toISOString(),
  };
}

/** `tooSmall` as in a report, for readers who do not have the report as well. */
export function buildBreakdown({ query, apps, current }: Input & { query: Query }, dim: Dimension, limit: number): Breakdown & Pick<Report, "tooSmall"> {
  const all = sums(inScope(apps, query.app), current),
    shown = largeEnough(all),
    basis = basisOf(all, shown),
    rows = rowsOf(dim, all, current.values, shown, basis);
  return { dim, rows: rows && rows.slice(0, limit), basis, truncated: !!rows && rows.length > limit, tooSmall: tooSmall(all, shown) };
}

export function buildOverview({ from, to, now, apps, current, previous }: ComparedInput & Range): Overview {
  const range = { from, to },
    comparison = comparisonOf(range, now),
    all = sums(apps, current),
    earlier = keepsComparison(range, now) ? sums(apps, previous, comparison.until, comparison.to) : null;
  return {
    from,
    to,
    granularity: granularity(range),
    comparison,
    apps: apps.map((app) => ({
      id: app.id,
      totals: totals(all.get(app.id)!),
      previous: earlier && knownBy(app, comparison.from) ? totals(earlier.get(app.id)!) : null,
      series: series(current.hours, range, begunHours(range, now), new Set([app.id])),
      live: liveOf([app], now),
    })),
    receivedAt: now.toISOString(),
  };
}

/** `current` decides whether the values may be shown; `events` and `previousEvents` hold the rows of `name`. */
export function buildEvent(input: Input & { query: Query; name: string; events: EventRow[]; previousEvents: EventRow[] }): EventReport {
  const { query, name, now, events, previousEvents } = input,
    apps = inScope(input.apps, query.app),
    all = sums(apps, input.current),
    compared = comparable(query, apps, now, all),
    shown = largeEnough(all),
    // Events have no hour, so both periods count whole days.
    comparison: Comparison = { ...comparisonOf(query, now), until: null };
  const count = (rows: EventRow[], ids: { has(id: string): boolean }, range: Range) => {
    const days = new Map(daysOf(range).map((day) => [day, 0]));
    for (const r of rows) if (ids.has(r.app) && days.has(r.day)) days.set(r.day, days.get(r.day)! + r.count);
    return [...days].map(([at, n]) => ({ at, count: n }));
  };
  const sum = (list: { count: number }[]) => list.reduce((n, p) => n + p.count, 0),
    small = events.some((r) => all.has(r.app) && !shown.has(r.app)),
    // The same apps as in the list of events: otherwise the difference would be a small app's number.
    points = count(events, shown, query),
    // Only small apps counted it: zero would be wrong, and the number says too much.
    hidden = small && !sum(points),
    before = hidden ? null : compared && count(previousEvents, new Set([...compared].filter((id) => shown.has(id))), comparison);
  const values = new Map<string, number>();
  for (const r of events) {
    const value = r.value.slice(name.length + 1);
    if (value && shown.has(r.app)) values.set(value, (values.get(value) ?? 0) + r.count);
  }
  return {
    query,
    name,
    granularity: "day",
    count: hidden ? null : sum(points),
    previous: before && sum(before),
    comparison,
    series: hidden ? [] : points,
    previousSeries: before,
    // An empty list says that the event has no values.
    values: hidden ? null : [...values].map(([value, n]) => ({ value, count: n })).sort(order),
    receivedAt: now.toISOString(),
  };
}

export const buildLive = ({ app, apps, now }: { app: string; apps: AppInput[]; now: Date }): Live => ({
  visitors: liveOf(inScope(apps, app), now),
  receivedAt: now.toISOString(),
});
