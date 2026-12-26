// Reads for general-purpose analytics, shared by /api/analytics/* and the MCP tools.
// Every value reaches SQL as a bound parameter; the only names written into SQL come from
// COLUMNS. Each report is one db.batch, so it is one round trip and one consistent snapshot.
import { DAY, isoDay } from "../dates";
import {
  BASIC_DIMENSIONS,
  BASIC_RETENTION_DAYS,
  BREAKDOWN_LIMIT,
  DETAILED_DIMENSIONS,
  DETAILED_RETENTION_DAYS,
  LIVE_SECONDS,
  comparisonOf,
  type Audience,
  type Breakdown,
  type BreakdownRow,
  type Comparison,
  type Dimension,
  type Filter,
  type Granularity,
  type Journey,
  type Live,
  type Overview,
  type Point,
  type Query,
  type Report,
  type Totals,
} from "./contract";

type VisitDimension = Exclude<Dimension, "page" | "event">;
const COLUMNS: Record<VisitDimension, string> = {
  app: "app",
  channel: "channel",
  source: "source",
  referrer: "referrer",
  medium: "medium",
  campaign: "campaign",
  entry: "entry",
  exit: "exit",
  country: "country",
  browser: "browser",
  os: "os",
  device: "device",
  language: "language",
  screen: "screen",
  version: "version",
  region: "region",
};
const isVisitDimension = (dim: Dimension): dim is VisitDimension => dim !== "page" && dim !== "event";
const MAX_COHORTS = 12;
const MAX_JOURNEYS = 20;
const MAX_STEPS = 30;
const MAX_PAIRS = 12;
const MAX_VALUES = 5;

/** Numbered placeholders, so a value used twice is bound once. */
class Params {
  readonly values: (string | number)[] = [];
  add(value: string | number): string {
    const at = this.values.indexOf(value);
    return `?${at >= 0 ? at + 1 : this.values.push(value)}`;
  }
}
type Range = { from: string; to: string };
type Scope = Range & { app: string; filters: Filter[] };
const seconds = (at: Date) => Math.floor(at.getTime() / 1000);

/** First day still inside a retention window of `days` UTC days, today included. */
const keptFrom = (days: number, now: Date) => isoDay(new Date(now.getTime() - (days - 1) * DAY));
// Rows and details past retention stay hidden even when the nightly job has not run yet.
const detailsKept = (p: Params, now: Date, t: string) => `${t}.day >= ${p.add(keptFrom(DETAILED_RETENTION_DAYS, now))}`;
const isDetailed = (dim: Dimension) => (DETAILED_DIMENSIONS as readonly Dimension[]).includes(dim);
const DETAILS = ["person", ...DETAILED_DIMENSIONS] as const;
const PLAIN = ["id", "started", "last", "visitor", ...Object.values(COLUMNS).filter((c) => !isDetailed(c as Dimension))];
const inApp = (p: Params, app: string, column: string) =>
  app === "all" ? `${column} IN (SELECT id FROM apps)` : `${column} = ${p.add(app)}`;

const filterOf = (filters: Filter[], dim: Dimension) => filters.find((f) => f.dim === dim);
const anyOf = (p: Params, column: string, values: string[]) =>
  values.length === 1 ? `${column} = ${p.add(values[0]!)}` : `${column} IN (${values.map((v) => p.add(v)).join(", ")})`;
/** Pageviews (or events) that count: all, or with an "is" filter only those of the chosen paths (or names). */
const pageviewOf = (p: Params, page: Filter | undefined, t = "e") =>
  `${t}.name = 'pageview'${!page || page.not ? "" : ` AND ${anyOf(p, `${t}.path`, page.values)}`}`;
const eventOf = (p: Params, event: Filter | undefined, t = "e") =>
  `${t}.name <> 'pageview'${!event || event.not ? "" : ` AND ${anyOf(p, `${t}.name`, event.values)}`}`;
/** A filter on a column of the visit. See Filter in ./contract.ts for what "is not" does with unknown values. */
function ofColumn(p: Params, { dim, values, not }: Filter & { dim: VisitDimension }): string {
  const column = `v.${COLUMNS[dim]}`,
    any = anyOf(p, column, values);
  return !not ? any : isDetailed(dim) ? `NOT (${any})` : `(${column} IS NULL OR NOT (${any}))`;
}

/**
 * The selected visits as CTE `s`. `pv` and `ev` are the pageviews and custom events that count
 * towards totals: all of them, or only the filtered path or event name.
 */
function selected(p: Params, q: Scope, now: Date, detailedOnly = false): string {
  const page = filterOf(q.filters, "page"),
    event = filterOf(q.filters, "event"),
    details = detailedOnly || q.filters.some((f) => isDetailed(f.dim)),
    first = keptFrom(details ? DETAILED_RETENTION_DAYS : BASIC_RETENTION_DAYS, now),
    ofVisit = (what: string, condition: string) => `(SELECT ${what} FROM events e WHERE e.visit = v.id AND ${condition})`;
  const where = [
    inApp(p, q.app, "v.app"),
    // One lower bound: given two, SQLite may start its index search at the earlier one.
    `v.day BETWEEN ${p.add(q.from > first ? q.from : first)} AND ${p.add(q.to)}`,
    ...(detailedOnly ? ["v.detailed = 1"] : []),
    ...q.filters.flatMap((f) => (isVisitDimension(f.dim) ? [ofColumn(p, { ...f, dim: f.dim })] : [])),
    // "is not" excludes the whole visit, so it looks for the very pageview that "is" would count.
    ...(page ? [`${page.not ? "NOT EXISTS" : "EXISTS"} ${ofVisit("1", pageviewOf(p, { ...page, not: undefined }))}`] : []),
    ...(event ? [`${event.not ? "NOT EXISTS" : "EXISTS"} ${ofVisit("1", eventOf(p, { ...event, not: undefined }))}`] : []),
  ];
  return `s AS MATERIALIZED (SELECT v.day, ${PLAIN.map((c) => `v.${c}`).join(", ")},
    v.detailed = 1 AND ${detailsKept(p, now, "v")} AS detailed,
    ${DETAILS.map((c) => `CASE WHEN ${detailsKept(p, now, "v")} THEN v.${c} END AS ${c}`).join(", ")},
    ${!page || page.not ? "v.pageviews" : ofVisit("COUNT(*)", pageviewOf(p, page))} AS pv,
    ${!event || event.not ? "v.events" : ofVisit("COUNT(*)", eventOf(p, event))} AS ev,
    v.pageviews <= 1 AND v.events = 0 AS bounced
    FROM visits v WHERE ${where.join(" AND ")})`;
}
// CROSS JOIN and INDEXED BY keep the work proportional to the visits selected: without table
// statistics SQLite otherwise reads every event, or every visit of the app, for small ranges.
/** Events of the selected visits as CTE `e`. A visit never spans midnight, so its events share its day. */
const ofSelected = `e AS MATERIALIZED (SELECT s.app, s.visitor, x.hour, x.name, x.path FROM s CROSS JOIN events x ON x.visit = s.id)`;

// Rows travel as one JSON column per list. D1 allows only five terms in a UNION, and reading
// the CTEs from one statement scans the visits once instead of once per breakdown.
const list = (columns: string, from: string) => `(SELECT json_group_array(json_array(${columns})) FROM (${from}))`;
const parse = <T>(json: unknown) => JSON.parse(json as string) as T[];

/**
 * Rows of one dimension, best first. The visitor value is a hash of app, day and a salt that is
 * replaced every day, so the same value never recurs across days or apps: a plain DISTINCT over
 * the range equals the sum of the daily unique visitors.
 */
function breakdownSql(p: Params, dim: Dimension, filters: Filter[], limit: number): string {
  const order = `GROUP BY 1 ORDER BY visitors DESC, count DESC, value LIMIT ${p.add(limit)}`;
  if (isVisitDimension(dim)) {
    const column = COLUMNS[dim];
    return `SELECT ${column} AS value, COUNT(DISTINCT visitor) AS visitors, COUNT(*) AS count, SUM(bounced) AS bounced
      FROM s WHERE ${column} IS NOT NULL ${order}`;
  }
  const [column, condition] =
    dim === "page"
      ? ["path", pageviewOf(p, filterOf(filters, "page"))]
      : ["name", eventOf(p, filterOf(filters, "event"))];
  return `SELECT ${column} AS value, COUNT(DISTINCT visitor) AS visitors, COUNT(*) AS count, NULL AS bounced
    FROM e WHERE ${condition} AND ${column} IS NOT NULL ${order}`;
}
type RawRow = [value: string, visitors: number, count: number, bounced: number | null];
const toRow = ([value, visitors, count, bounced]: RawRow): BreakdownRow => ({
  value,
  visitors,
  count,
  ...(bounced === null ? {} : { bounceRate: bounced / count }),
});
const breakdownList = (p: Params, dim: Dimension, filters: Filter[], limit: number) =>
  list("value, visitors, count, bounced", breakdownSql(p, dim, filters, limit));

// ---- Totals and series ------------------------------------------------------------------

type Sums = {
  visitors: number;
  visits: number;
  pageviews: number;
  events: number;
  bounced: number;
  seconds: number;
  detailed: number;
};
type Day = [app: string, day: string, visitors: number, visits: number, pageviews: number, events: number, bounced: number, seconds: number, detailed: number];
/** Sums per app and day, and per hour for a single-day range. */
type Summary = {
  days: Day[];
  /** The last day again, up to the time given as `until`. */
  cut: Day[] | null;
  active: [app: string, hour: number, visitors: number, pageviews: number][];
  started: [app: string, hour: number, visits: number][];
};
const granularity = (q: Range): Granularity => (q.from === q.to ? "hour" : "day");

function summaryStatement(db: D1Database, q: Scope, now: Date, dims: readonly Dimension[] = [], until: string | null = null): D1PreparedStatement {
  const p = new Params(),
    s = selected(p, q, now),
    hourly = granularity(q) === "hour";
  const days = (last: string, where = "") =>
    list(
      "app, day, visitors, visits, pageviews, events, bounced, seconds, detailed",
      `SELECT app, day, COUNT(DISTINCT visitor) AS visitors, COUNT(*) AS visits, SUM(pv) AS pageviews, SUM(ev) AS events,
        SUM(bounced) AS bounced, SUM(${last} - started) AS seconds, SUM(detailed) AS detailed FROM s ${where} GROUP BY app, day`,
    );
  const cut = until && p.add(seconds(new Date(`${q.to}T${until}:59Z`)));
  const columns = [
    `${days("last")} AS days`,
    // Whole visits by their start: basic events have no exact time to cut at.
    ...(cut ? [`${days(`MIN(last, ${cut})`, `WHERE day = ${p.add(q.to)} AND started <= ${cut}`)} AS cut`] : []),
    ...(hourly
      ? [
          `${list(
            "app, hour, visitors, pageviews",
            `SELECT app, hour, COUNT(DISTINCT visitor) AS visitors, SUM(${pageviewOf(p, filterOf(q.filters, "page"))}) AS pageviews
              FROM e GROUP BY app, hour`,
          )} AS active`,
          `${list("app, hour, visits", "SELECT app, started / 3600 % 24 AS hour, COUNT(*) AS visits FROM s GROUP BY app, 2")} AS started`,
        ]
      : []),
    ...dims.map((dim) => `${breakdownList(p, dim, q.filters, BREAKDOWN_LIMIT)} AS "${dim}"`),
  ];
  return db.prepare(`WITH ${s}, ${ofSelected} SELECT ${columns.join(", ")}`).bind(...p.values);
}
const readSummary = (row: Record<string, unknown>): Summary => ({
  days: parse(row.days),
  cut: row.cut ? parse(row.cut) : null,
  active: row.active ? parse(row.active) : [],
  started: row.started ? parse(row.started) : [],
});
type Apps = ReadonlySet<string>;
/** `last` is the day that `summary.cut` replaces. */
function sum(summary: Summary, apps: Apps | null = null, last?: string): Sums {
  const sums: Sums = { visitors: 0, visits: 0, pageviews: 0, events: 0, bounced: 0, seconds: 0, detailed: 0 };
  const days = summary.cut ? [...summary.days.filter(([, day]) => day !== last), ...summary.cut] : summary.days;
  for (const [id, , visitors, visits, pageviews, events, bounced, seconds, detailed] of days) {
    if (apps && !apps.has(id)) continue;
    sums.visitors += visitors;
    sums.visits += visits;
    sums.pageviews += pageviews;
    sums.events += events;
    sums.bounced += bounced;
    sums.seconds += seconds;
    sums.detailed += detailed;
  }
  return sums;
}
const totals = ({ visitors, visits, pageviews, events, bounced, seconds }: Sums): Totals => ({
  visitors,
  visits,
  pageviews,
  events,
  bounceRate: visits ? bounced / visits : null,
  duration: visits ? seconds / visits : null,
});
/** Every day or hour of `q`, zeros included. `hours` leaves out hours that have not begun. */
function series(summary: Summary, q: Range, hours: number, apps: Apps | null = null): Point[] {
  const points = new Map<string, Point>();
  const point = (at: string): Point => ({ at, visitors: 0, visits: 0, pageviews: 0 });
  const hour = (n: number) => `${q.from}T${String(n).padStart(2, "0")}`;
  const mine = (id: string) => !apps || apps.has(id);
  if (granularity(q) === "hour") {
    for (let n = 0; n < hours; n++) points.set(hour(n), point(hour(n)));
    for (const [id, n, visitors, pageviews] of summary.active) {
      const at = points.get(hour(n));
      if (!at || !mine(id)) continue;
      at.visitors += visitors;
      at.pageviews += pageviews;
    }
    for (const [id, n, visits] of summary.started) {
      const at = points.get(hour(n));
      if (at && mine(id)) at.visits += visits;
    }
  } else {
    for (let t = Date.parse(q.from); t <= Date.parse(q.to); t += DAY) points.set(isoDay(new Date(t)), point(isoDay(new Date(t))));
    for (const [id, day, visitors, visits, pageviews] of summary.days) {
      const at = points.get(day);
      if (!at || !mine(id)) continue;
      at.visitors += visitors;
      at.visits += visits;
      at.pageviews += pageviews;
    }
  }
  return [...points.values()];
}
const begunHours = (q: Range, now: Date) => (q.to === isoDay(now) ? now.getUTCHours() + 1 : 24);

/**
 * Apps in scope with the first day still kept and the day of their first visit ever, which
 * retention does not move. No row means an unknown app.
 */
function appsStatement(db: D1Database, app: string, now: Date): D1PreparedStatement {
  const p = new Params();
  return db
    .prepare(
      `SELECT a.id, (SELECT MIN(v.day) FROM visits v WHERE v.app = a.id AND v.day >= ${p.add(keptFrom(BASIC_RETENTION_DAYS, now))}) AS firstDay,
        a.first_day AS since
        FROM apps a ${app === "all" ? "" : `WHERE a.id = ${p.add(app)}`} ORDER BY a.name COLLATE NOCASE, a.id`,
    )
    .bind(...p.values);
}
type AppRow = { id: string; firstDay: string | null; since: string | null };
/**
 * Whether an app was already known when a period began. Days without visits since then count as zero,
 * also those when collection was paused or no hostname was registered: no history of that is kept.
 */
const knownBy = ({ since }: AppRow, day: string) => since !== null && since <= day;
const isLive = (p: Params, app: string, now: Date) =>
  `last >= ${p.add(seconds(now) - LIVE_SECONDS)} AND ${inApp(p, app, "app")}`;
function liveStatement(db: D1Database, app: string, now: Date): D1PreparedStatement {
  const p = new Params();
  return db
    .prepare(`SELECT app, COUNT(DISTINCT visitor) AS visitors FROM visits INDEXED BY visits_live WHERE ${isLive(p, app, now)} GROUP BY app`)
    .bind(...p.values);
}
type LiveRow = { app: string; visitors: number };

/**
 * The apps an earlier period can be compared for: it must be complete, so not start before the
 * app's first visit. null when an app with visits now has no complete earlier period, because its
 * visits would then count as growth. The Overview applies the same rule to its total.
 */
function comparable(apps: AppRow[], current: Summary, before: Range): Apps | null {
  const complete = new Set(apps.filter((a) => knownBy(a, before.from)).map((a) => a.id));
  return complete.size && current.days.every(([id]) => complete.has(id)) ? complete : null;
}
// A filter on opted-in details finds nothing in days whose details are erased, which would look
// like growth.
const retained = (before: Range, filters: Filter[], now: Date) =>
  before.from >= keptFrom(filters.some((f) => isDetailed(f.dim)) ? DETAILED_RETENTION_DAYS : BASIC_RETENTION_DAYS, now);
const before = (db: D1Database, query: Scope, { from, to, until }: Comparison, now: Date) =>
  retained({ from, to }, query.filters, now) ? [summaryStatement(db, { ...query, from, to }, now, [], until)] : [];

/** null when the app is not registered. */
export async function readReport(db: D1Database, query: Query, now = new Date()): Promise<Report | null> {
  const comparison = comparisonOf(query, now);
  const [apps, live, current, previous] = await db.batch<Record<string, unknown>>([
    appsStatement(db, query.app, now),
    liveStatement(db, query.app, now),
    summaryStatement(db, query, now, BASIC_DIMENSIONS),
    ...before(db, query, comparison, now),
  ]);
  const rows = apps!.results as AppRow[];
  if (query.app !== "all" && !rows.length) return null;
  const row = current!.results[0]!,
    summary = readSummary(row),
    sums = sum(summary),
    firstDay = rows.reduce<string | null>((a, r) => (r.firstDay && (!a || r.firstDay < a) ? r.firstDay : a), null),
    earlier = previous ? readSummary(previous.results[0]!) : null,
    compared = earlier && comparable(rows, summary, comparison);
  return {
    query,
    granularity: granularity(query),
    totals: totals(sums),
    previous: compared && totals(sum(earlier!, compared, comparison.to)),
    comparison,
    series: series(summary, query, begunHours(query, now)),
    previousSeries: compared && series(earlier!, comparison, 24, compared),
    breakdowns: Object.fromEntries(
      BASIC_DIMENSIONS.map((dim) => [dim, parse<RawRow>(row[dim]).map(toRow)]),
    ) as Report["breakdowns"],
    live: (live!.results as LiveRow[]).reduce((n, r) => n + r.visitors, 0),
    detailedVisits: sums.detailed,
    firstDay,
    receivedAt: now.toISOString(),
  };
}

export async function readOverview(db: D1Database, range: Range, now = new Date()): Promise<Overview> {
  const { from, to } = range,
    query = { app: "all", from, to, filters: [] },
    comparison = comparisonOf(range, now);
  const [apps, live, current, previous] = await db.batch<Record<string, unknown>>([
    appsStatement(db, "all", now),
    liveStatement(db, "all", now),
    summaryStatement(db, query, now),
    ...before(db, query, comparison, now),
  ]);
  const summary = readSummary(current!.results[0]!),
    earlier = previous ? readSummary(previous.results[0]!) : null,
    active = new Map((live!.results as LiveRow[]).map((r) => [r.app, r.visitors]));
  return {
    from,
    to,
    granularity: granularity(range),
    comparison,
    apps: (apps!.results as AppRow[]).map((app) => {
      const { id } = app,
        only = new Set([id]);
      return {
        id,
        totals: totals(sum(summary, only)),
        previous: earlier && knownBy(app, comparison.from) ? totals(sum(earlier, only, comparison.to)) : null,
        series: series(summary, range, begunHours(range, now), only),
        live: active.get(id) ?? 0,
      };
    }),
    receivedAt: now.toISOString(),
  };
}

/** null when the app is not registered. */
export async function readBreakdown(
  db: D1Database,
  query: Query,
  dim: Dimension,
  limit: number,
  now = new Date(),
): Promise<Breakdown | null> {
  const p = new Params(),
    s = selected(p, query, now),
    sql = breakdownSql(p, dim, query.filters, limit + 1);
  const [apps, found] = await db.batch<Record<string, unknown>>([
    appsStatement(db, query.app, now),
    db.prepare(`WITH ${s}, ${ofSelected} ${sql}`).bind(...p.values),
  ]);
  if (query.app !== "all" && !apps!.results.length) return null;
  const rows = (found!.results as { value: string; visitors: number; count: number; bounced: number | null }[]).map((r) =>
    toRow([r.value, r.visitors, r.count, r.bounced]),
  );
  return { dim, rows: rows.slice(0, limit), truncated: rows.length > limit };
}

/** null when the app is not registered. */
export async function readLive(db: D1Database, app: string, now = new Date()): Promise<Live | null> {
  const p = new Params();
  const top = (column: string) =>
    list(
      "value, visitors",
      `SELECT ${column} AS value, COUNT(DISTINCT visitor) AS visitors FROM s WHERE ${column} IS NOT NULL
        GROUP BY 1 ORDER BY visitors DESC, value LIMIT ${BREAKDOWN_LIMIT}`,
    );
  const known = app === "all" ? "1" : `EXISTS (SELECT 1 FROM apps WHERE id = ${p.add(app)})`;
  const row = (await db
    .prepare(
      `WITH s AS MATERIALIZED (SELECT visitor, exit, source, country FROM visits INDEXED BY visits_live WHERE ${isLive(p, app, now)})
        SELECT ${known} AS known, (SELECT COUNT(DISTINCT visitor) FROM s) AS visitors,
        ${top("exit")} AS pages, ${top("source")} AS sources, ${top("country")} AS countries`,
    )
    .bind(...p.values)
    .first<Record<string, unknown>>())!;
  if (!row.known) return null;
  const rows = (json: unknown) => parse<[string, number]>(json).map(([value, visitors]) => ({ value, visitors }));
  return {
    visitors: row.visitors as number,
    pages: rows(row.pages),
    sources: rows(row.sources),
    countries: rows(row.countries),
    receivedAt: now.toISOString(),
  };
}

// ---- Audience: opted-in visits only -------------------------------------------------------

/** Monday of the ISO week that contains a day. */
const monday = (day: string) => `date(${day}, '-6 days', 'weekday 1')`;
const iso = (seconds: number) => new Date(seconds * 1000).toISOString();
/** The person ID stays on the server: responses carry four hex digits of its hash. */
async function personLabel(app: string, person: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${app}:${person}`)));
  return `Visitor ${[...digest.slice(0, 2)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}
type JourneyRow = {
  app: string;
  person: string;
  started: number;
  last: number;
  source: string;
  country: string | null;
  device: string;
  browser: string;
  version: string | null;
  steps: string;
};
type RawStep = [at: number, name: string, path: string | null, props: string | null];

/** null when the app is not registered. */
export async function readAudience(db: D1Database, query: Query, now = new Date()): Promise<Audience | null> {
  const p = new Params(),
    s = selected(p, query, now, true),
    from = p.add(query.from),
    firstKept = keptFrom(DETAILED_RETENTION_DAYS, now),
    returningKnown = query.from > firstKept,
    oldest = p.add(firstKept),
    event = filterOf(query.filters, "event");
  // One row per person with the weeks they visited in. "First" looks past the range and filters.
  const who = `who AS MATERIALIZED (SELECT visits, weeks, first, ${monday("first")} AS week FROM (
    SELECT g.visits, g.weeks, (SELECT MIN(f.day) FROM visits f INDEXED BY visits_person WHERE f.app = g.app AND f.person = g.person AND f.day >= ${oldest}) AS first
    FROM (SELECT app, person, COUNT(*) AS visits, json_group_array(DISTINCT ${monday("day")}) AS weeks
      FROM s WHERE person IS NOT NULL GROUP BY app, person) g))`;
  const people = `(SELECT json_array(COUNT(*), COALESCE(SUM(first < ${from}), 0), COALESCE(SUM(visits = 1), 0),
    COALESCE(SUM(visits BETWEEN 2 AND 3), 0), COALESCE(SUM(visits BETWEEN 4 AND 9), 0), COALESCE(SUM(visits >= 10), 0)) FROM who)`;
  // Without an earlier day to look back to, the first week would hold everyone seen before it too.
  const fresh = returningKnown ? `first >= ${from}` : `week > ${monday(oldest)}`;
  const cohorts = list("week, size", `SELECT week, COUNT(*) AS size FROM who WHERE ${fresh} GROUP BY week`);
  const seen = list(
    "week, later, people",
    `SELECT who.week, w.value AS later, COUNT(*) AS people FROM who, json_each(who.weeks) w WHERE ${fresh} GROUP BY 1, 2`,
  );
  const properties = list(
    "event, key, value, count, total",
    `SELECT * FROM (SELECT *, DENSE_RANK() OVER (ORDER BY total DESC, event, key) AS pair FROM (
      SELECT *, SUM(count) OVER (PARTITION BY event, key) AS total,
        ROW_NUMBER() OVER (PARTITION BY event, key ORDER BY count DESC, value) AS place FROM (
        SELECT x.name AS event, j.key AS key, CASE j.type WHEN 'true' THEN 'true' WHEN 'false' THEN 'false' ELSE CAST(j.value AS TEXT) END AS value,
          COUNT(*) AS count FROM s CROSS JOIN events x ON x.visit = s.id CROSS JOIN json_each(x.props) j
        WHERE x.detailed = 1${!event || event.not ? "" : ` AND ${eventOf(p, event, "x")}`} GROUP BY 1, 2, 3))) WHERE pair <= ${MAX_PAIRS} AND place <= ${MAX_VALUES} ORDER BY pair, place`,
  );
  const base = db
    .prepare(
      `WITH ${s}, ${who} SELECT (SELECT COUNT(*) FROM s) AS visits, ${people} AS people, ${cohorts} AS cohorts, ${seen} AS seen,
        ${DETAILED_DIMENSIONS.map((dim) => `${breakdownList(p, dim, query.filters, BREAKDOWN_LIMIT)} AS ${dim}`).join(", ")},
        ${properties} AS properties`,
    )
    .bind(...p.values);

  const all = new Params(),
    allSelected = selected(all, query, now);
  const j = new Params(),
    recent = selected(j, query, now, true);
  const [apps, everyone, main, journeys] = await db.batch<Record<string, unknown>>([
    appsStatement(db, query.app, now),
    db.prepare(`WITH ${allSelected} SELECT COUNT(*) AS visits FROM s`).bind(...all.values),
    base,
    // Events from before the visitor opted in are basic rows, so they are not shown as steps.
    db
      .prepare(
        `WITH ${recent} SELECT app, person, started, last, source, country, device, browser, version,
          ${list(
            "at, name, path, props",
            `SELECT x.at, x.name, x.path, x.props FROM events x WHERE x.visit = s.id AND x.detailed = 1 AND x.at IS NOT NULL
              ORDER BY x.at, x.id LIMIT ${MAX_STEPS}`,
          )} AS steps
          FROM s WHERE person IS NOT NULL ORDER BY started DESC, id LIMIT ${MAX_JOURNEYS}`,
      )
      .bind(...j.values),
  ]);
  if (query.app !== "all" && !apps!.results.length) return null;
  const row = main!.results[0]!,
    [count, returning, once, few, several, many] = parse<number>(row.people);
  const later = new Map(parse<[string, string, number]>(row.seen).map(([week, at, n]) => [`${week} ${at}`, n]));
  const retention = parse<[string, number]>(row.cohorts)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .slice(-MAX_COHORTS)
    .map(([week, size]) => {
      const weeks = [size];
      for (let t = Date.parse(week) + 7 * DAY; t <= Date.parse(query.to); t += 7 * DAY)
        weeks.push(later.get(`${week} ${isoDay(new Date(t))}`) ?? 0);
      return { week, size, weeks };
    });
  const pairs: Audience["properties"] = [];
  for (const [name, key, value, n, total] of parse<[string, string, string, number, number]>(row.properties)) {
    let pair = pairs.at(-1);
    if (pair?.event !== name || pair.key !== key) pairs.push((pair = { event: name, key, total, values: [] }));
    pair.values.push({ value, count: n });
  }
  return {
    query,
    visits: row.visits as number,
    allVisits: everyone!.results[0]!.visits as number,
    people: count!,
    returning: returning!,
    returningKnown,
    frequency: [
      { label: "1", people: once! },
      { label: "2–3", people: few! },
      { label: "4–9", people: several! },
      { label: "10+", people: many! },
    ],
    retention,
    breakdowns: Object.fromEntries(
      DETAILED_DIMENSIONS.map((dim) => [dim, parse<RawRow>(row[dim]).map(toRow)]),
    ) as Audience["breakdowns"],
    properties: pairs,
    journeys: await Promise.all((journeys!.results as JourneyRow[]).map(toJourney)),
    receivedAt: now.toISOString(),
  };
}
async function toJourney(v: JourneyRow): Promise<Journey> {
  return {
    person: await personLabel(v.app, v.person),
    app: v.app,
    started: iso(v.started),
    duration: v.last - v.started,
    source: v.source,
    country: v.country,
    device: v.device,
    browser: v.browser,
    version: v.version,
    steps: parse<RawStep>(v.steps).map(([at, name, path, props]) => ({
      at: iso(at),
      name,
      path,
      props: props === null ? null : JSON.parse(props),
    })),
  };
}

// ---- Registry summary for agents ----------------------------------------------------------

export interface AppSummary {
  id: string;
  name: string;
  hosts: string[];
  collecting: boolean;
  detailed: boolean;
  lastSeen: string | null;
}
export async function readApps(db: D1Database): Promise<AppSummary[]> {
  const { results } = await db
    .prepare(
      `SELECT id, name, hosts, collecting, detailed, (SELECT MAX(last) FROM visits v WHERE v.app = a.id
        AND v.day = (SELECT MAX(day) FROM visits d WHERE d.app = a.id)) AS lastSeen FROM apps a ORDER BY name COLLATE NOCASE, id`,
    )
    .all<{ id: string; name: string; hosts: string; collecting: number; detailed: number; lastSeen: number | null }>();
  return results.map((a) => ({
    id: a.id,
    name: a.name,
    hosts: JSON.parse(a.hosts),
    collecting: a.collecting === 1,
    detailed: a.detailed === 1,
    lastSeen: a.lastSeen === null ? null : iso(a.lastSeen),
  }));
}
