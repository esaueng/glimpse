// Reads for general-purpose analytics, shared by /api/analytics/* and the MCP tools. SQL only adds
// up daily totals; ./report.ts makes the reports from the sums. Every value is a bound parameter,
// and each report is one db.batch, so it is one round trip and one consistent snapshot.
import { isoDay } from "../dates";
import { comparisonOf, firstKeptDay, type Dimension, type EventReport, type Live, type Overview, type Query, type Report } from "./contract";
import { parsePolicy, presetOf, presetPolicy, type Policy, type Preset, type Who } from "./policy";
import {
  buildBreakdown,
  buildEvent,
  buildLive,
  buildOverview,
  buildReport,
  keepsComparison,
  kindOf,
  type AppInput,
  type EventRow,
  type HourRow,
  type Period,
  type ValueKind,
  type ValueRow,
} from "./report";

type Range = { from: string; to: string };
type Scope = Range & { app: string };
/** What a statement adds to the results. Statements of one report run together, in one batch. */
type Read<T> = { statement: D1PreparedStatement; take(rows: Record<string, unknown>[]): T };
async function readAll<T extends readonly Read<unknown>[]>(db: D1Database, ...reads: T): Promise<{ [K in keyof T]: T[K] extends Read<infer R> ? R : never }> {
  const results = await db.batch<Record<string, unknown>>(reads.map((r) => r.statement));
  return reads.map((r, i) => r.take(results[i]!.results)) as never;
}
const read = <R>(db: D1Database, sql: string, ...values: (string | number)[]): Read<R[]> => ({
  statement: db.prepare(sql).bind(...values),
  take: (rows) => rows as R[],
});

// The primary key of counts is (app, kind, day, value). Starting from the registered apps and naming
// the kind lets every read below seek to its rows: hours never touch pages, and an app that is not
// registered is never found. CROSS JOIN keeps SQLite from choosing another order.
const COUNTS = `FROM apps a CROSS JOIN counts c WHERE (?1 = 'all' OR a.id = ?1) AND c.app = a.id AND c.day BETWEEN ?2 AND ?3`;
/** Days past retention stay hidden even when the nightly job has not run yet. */
const kept = (from: string, now: Date) => (from > firstKeptDay(now) ? from : firstKeptDay(now));

/** Sums per app and day, and by the hour for the day `byHour`. */
const hours = (db: D1Database, { app, from, to }: Scope, now: Date, byHour = "") =>
  read<HourRow>(
    db,
    `SELECT c.app, c.day, CASE c.day WHEN ?4 THEN CAST(c.value AS INTEGER) END AS hour, SUM(c.count) AS count, SUM(c.visitors) AS visitors,
      SUM(c.visits) AS visits, SUM(c.engaged) AS engaged, SUM(c.seconds) AS seconds ${COUNTS} AND c.kind = 'hour' GROUP BY 1, 2, 3`,
    app, kept(from, now), to, byHour,
  );
const values = (db: D1Database, { app, from, to }: Scope, now: Date, kinds: readonly ValueKind[]) =>
  read<ValueRow>(
    db,
    `SELECT c.app, c.kind, c.value, SUM(c.count) AS count, SUM(c.visits) AS visits, SUM(c.visitors) AS visitors
      ${COUNTS} AND c.kind IN (${kinds.map((_, i) => `?${i + 4}`).join(", ")}) GROUP BY 1, 2, 3`,
    app, kept(from, now), to, ...kinds,
  );
/** How many events per app, without their names: enough for totals. */
const events = (db: D1Database, { app, from, to }: Scope, now: Date) =>
  read<ValueRow>(
    db,
    `SELECT c.app, c.kind, '' AS value, SUM(c.count) AS count, 0 AS visits, 0 AS visitors ${COUNTS} AND c.kind = 'event' GROUP BY 1`,
    app, kept(from, now), to,
  );
/** One event by day, alone or with its values. Names hold no "/", and "0" is the character after it. */
const named = (db: D1Database, { app, from, to }: Scope, now: Date, name: string) =>
  read<EventRow>(
    db,
    `SELECT c.app, c.day, c.value, c.count ${COUNTS} AND c.kind = 'event' AND (c.value = ?4 OR (c.value > ?4 || '/' AND c.value < ?4 || '0'))`,
    app, kept(from, now), to, name,
  );
const nothing = <R>(db: D1Database) => read<R>(db, "SELECT 1 WHERE 0");
/** The totals of the earlier period, or no rows when retention has already cut into it. */
function earlier(db: D1Database, scope: Scope, now: Date) {
  const { from, to, until } = comparisonOf(scope, now),
    before = { app: scope.app, from, to },
    // Its last day is cut at `until`, and a single day is drawn by the hour.
    byHour = until !== null || from === to ? to : "";
  return keepsComparison(scope, now)
    ? ([hours(db, before, now, byHour), events(db, before, now)] as const)
    : ([nothing<HourRow>(db), nothing<ValueRow>(db)] as const);
}
const singleDay = ({ from, to }: Range) => (from === to ? from : "");

// ---- Apps ------------------------------------------------------------------------------------

type AppRow = { id: string; since: string | null; hour: string | null; event: string | null; rules: string };
/** The apps in scope with what a report has to know about them. No row means an unknown app. */
const appsIn = (db: D1Database, app: string, now: Date) => {
  const first = (kind: string) => `(SELECT MIN(c.day) FROM counts c WHERE c.app = a.id AND c.kind = '${kind}' AND c.day >= ?2)`;
  return read<AppRow>(
    db,
    // Events alone can be all that an app counts, so the first day looks at both.
    `SELECT a.id, a.first_day AS since, ${first("hour")} AS hour, ${first("event")} AS event,
      (SELECT json_group_array(json_array(starts, visitor, time)) FROM (SELECT p.starts, json_extract(p.body, '$.fields.visitor') AS visitor,
        json_extract(p.body, '$.fields.time') AS time FROM policies p WHERE p.app = a.id ORDER BY p.version)) AS rules
      FROM apps a WHERE ?1 = 'all' OR a.id = ?1 ORDER BY a.name COLLATE NOCASE, a.id`,
    app, firstKeptDay(now),
  );
};
type Seen = Map<string, number>;
const inputs = (rows: AppRow[], live: Seen): AppInput[] =>
  rows.map(({ id, since, hour, event, rules }) => ({
    id,
    since,
    firstDay: hour && event ? (hour < event ? hour : event) : (hour ?? event),
    live: live.get(id) ?? 0,
    rules: (JSON.parse(rules) as [number, Who, Who][]).map(([starts, visitor, time]) => ({ starts, visitor, time })),
  }));

// Counting markers reads all of the day's, so an answer is kept for half a minute in this isolate.
const LIVE_MS = 30_000;
const cached = new WeakMap<D1Database, Map<string, { at: number; seen: Seen }>>();
/** Markers per app of the current five minutes and the five before. */
function liveIn(db: D1Database, app: string, now: Date): Read<Seen> {
  const answers = cached.get(db) ?? new Map<string, { at: number; seen: Seen }>();
  cached.set(db, answers);
  for (const scope of new Set([app, "all"])) {
    const known = answers.get(scope),
      age = known ? now.getTime() - known.at : -1;
    if (age >= 0 && age < LIVE_MS) return { statement: nothing(db).statement, take: () => known!.seen };
  }
  const slot = Math.floor((now.getTime() % 86400000) / 300000);
  return {
    statement: db
      .prepare(`SELECT s.app, COUNT(*) AS visitors FROM apps a CROSS JOIN seen s WHERE (?1 = 'all' OR a.id = ?1) AND s.day = ?2 AND s.app = a.id AND s.slot >= ?3 GROUP BY 1`)
      .bind(app, isoDay(now), slot - 1),
    take(rows) {
      const seen: Seen = new Map((rows as { app: string; visitors: number }[]).map((r) => [r.app, r.visitors]));
      answers.set(app, { at: now.getTime(), seen });
      return seen;
    },
  };
}

// ---- Reports -----------------------------------------------------------------------------------

/** null when the app is not registered. `limit` is the number of rows per breakdown. */
export async function readReport(db: D1Database, query: Query, now = new Date(), limit?: number): Promise<Report | null> {
  const [rows, live, sums, all, before, eventsBefore] = await readAll(
    db,
    appsIn(db, query.app, now),
    liveIn(db, query.app, now),
    hours(db, query, now, singleDay(query)),
    values(db, query, now, ["page", "source", "campaign", "country", "client", "event"]),
    ...earlier(db, query, now),
  );
  if (query.app !== "all" && !rows.length) return null;
  return buildReport({ query, now, apps: inputs(rows, live), current: { hours: sums, values: all }, previous: { hours: before, values: eventsBefore } }, limit);
}

export async function readOverview(db: D1Database, { from, to }: Range, now = new Date()): Promise<Overview> {
  const scope = { app: "all", from, to };
  const [rows, live, sums, all, before, eventsBefore] = await readAll(
    db,
    appsIn(db, "all", now),
    liveIn(db, "all", now),
    hours(db, scope, now, singleDay(scope)),
    events(db, scope, now),
    ...earlier(db, scope, now),
  );
  return buildOverview({ from, to, now, apps: inputs(rows, live), current: { hours: sums, values: all }, previous: { hours: before, values: eventsBefore } });
}

/** null when the app is not registered. */
export async function readBreakdown(db: D1Database, query: Query, dim: Dimension, limit: number, now = new Date()): Promise<ReturnType<typeof buildBreakdown> | null> {
  const kind = kindOf(dim);
  const [rows, sums, counted, found] = await readAll(
    db,
    appsIn(db, query.app, now),
    hours(db, query, now),
    // An app that counts nothing but events is measured by those.
    kind === "event" ? nothing<ValueRow>(db) : events(db, query, now),
    kind ? values(db, query, now, [kind]) : nothing<ValueRow>(db),
  );
  if (query.app !== "all" && !rows.length) return null;
  const current: Period = { hours: sums, values: [...counted, ...found] };
  return buildBreakdown({ query, now, apps: inputs(rows, new Map()), current }, dim, limit);
}

/** null when the app is not registered. An event that was never counted has zeros. */
export async function readEvent(db: D1Database, query: Query, name: string, now = new Date()): Promise<EventReport | null> {
  const [rows, sums, counted, found, before] = await readAll(
    db,
    appsIn(db, query.app, now),
    hours(db, query, now),
    events(db, query, now),
    named(db, query, now, name),
    keepsComparison(query, now) ? named(db, { app: query.app, ...comparisonOf(query, now) }, now, name) : nothing<EventRow>(db),
  );
  if (query.app !== "all" && !rows.length) return null;
  return buildEvent({ query, name, now, apps: inputs(rows, new Map()), current: { hours: sums, values: counted }, events: found, previousEvents: before });
}

/** null when the app is not registered. */
export async function readLive(db: D1Database, app: string, now = new Date()): Promise<Live | null> {
  const [rows, live] = await readAll(db, appsIn(db, app, now), liveIn(db, app, now));
  return app !== "all" && !rows.length ? null : buildLive({ app, apps: inputs(rows, live), now });
}

// ---- Registry summary for agents ----------------------------------------------------------

export interface AppSummary {
  id: string;
  name: string;
  hosts: string[];
  collecting: boolean;
  /** The UTC hour of the last counted page, or null. */
  lastSeen: string | null;
  /** What the site sends now: a preset or a mix of one's own, and who each part is counted from. */
  collects: { preset: Preset | "custom"; fields: Policy["fields"]; events: { name: string; who: Who; values?: string[] }[] };
}
export async function readApps(db: D1Database, now = new Date()): Promise<AppSummary[]> {
  const { results } = await db
    .prepare(
      `SELECT a.id, a.name, a.hosts, a.collecting,
        (SELECT c.day || 'T' || c.value || ':00:00Z' FROM counts c WHERE c.app = a.id AND c.kind = 'hour' AND c.day >= ?1 AND c.count > 0
          ORDER BY c.day DESC, c.value DESC LIMIT 1) AS lastSeen,
        (SELECT p.body FROM policies p WHERE p.app = a.id AND p.starts <= ?2 ORDER BY p.version DESC LIMIT 1) AS policy
        FROM apps a ORDER BY a.name COLLATE NOCASE, a.id`,
    )
    .bind(firstKeptDay(now), Math.floor(now.getTime() / 1000))
    .all<{ id: string; name: string; hosts: string; collecting: number; lastSeen: string | null; policy: string | null }>();
  return results.map((a) => {
    // Without a policy that can be read, nothing is counted.
    const policy = (a.policy && parsePolicy(a.policy)) || presetPolicy("none");
    return {
      id: a.id,
      name: a.name,
      hosts: JSON.parse(a.hosts) as string[],
      collecting: a.collecting === 1,
      lastSeen: a.lastSeen,
      collects: {
        preset: presetOf(policy) ?? "custom",
        fields: policy.fields,
        events: Object.entries(policy.events).map(([name, { who, values }]) => ({ name, who, ...(values && { values }) })),
      },
    };
  });
}
