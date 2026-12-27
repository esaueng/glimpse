// What an app counts with @esaueng/glimpse. The app sends its list of events (its glimpse.json) and
// how often they happened, and a person decides about each value. Only what is approved is stored, in
// the same daily totals as before. Decision record: docs/decisions/0004-apps-ask-and-a-person-approves.md
import { compare, EVENT, MAX_COUNT, MAX_ITEMS, parseFile, problem, PURPOSES, reworded, ruleOf, VALUE, valuesOf, type GlimpseFile, type Purpose } from "../packages/glimpse/src/file";
import { APP_DAILY_LIMIT, type AppLink } from "./analytics/contract";
import { DAY, isoDay } from "./dates";
import { missingMigrations } from "./migrations";

/** For the older record() call, which does not name a purpose. ?2 app, ?4 event, ?5 value. */
export const APPROVED = "EXISTS (SELECT 1 FROM approvals WHERE app=?2 AND event=?4 AND value=?5 AND allowed=1)";
export const noApprovals = (error: unknown) => /no such table: approvals/i.test(String(error));

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
/** No name can hold a slash. */
const key = (...names: string[]) => names.join("/");

function isSent(items: unknown): boolean {
  if (!Array.isArray(items) || items.length > MAX_ITEMS) return false;
  const seen = new Set<string>();
  for (const item of items as unknown[]) {
    if (!Array.isArray(item) || item.length !== 4) return false;
    const [event, value, purpose, count] = item as unknown[];
    if (typeof event !== "string" || !EVENT.test(event) || typeof value !== "string" || !VALUE.test(value)) return false;
    if (!(PURPOSES as readonly unknown[]).includes(purpose)) return false;
    if (!Number.isInteger(count) || (count as number) < 1 || (count as number) > MAX_COUNT) return false;
    seen.add(key(event, value));
  }
  return seen.size === items.length;
}

/**
 * Adds [event, value, purpose, count] items to today's totals. The approvals are read in the same
 * statement, so a decision holds for the very next message. What is not approved leaves no trace.
 */
export async function send(db: D1Database, app: string, items: unknown, now = new Date()): Promise<void> {
  if (!isSent(items)) throw new Error("Invalid items");
  await db
    .prepare(
      `INSERT INTO daily_counts(day,app,level,event,bucket,count)
      SELECT ?1, ?2, 'optional', a.event, a.value, i.value->>3 FROM json_each(?3) i
        CROSS JOIN approvals a ON a.app=?2 AND a.event=i.value->>0 AND a.value=i.value->>1 AND a.purpose=i.value->>2 AND a.allowed=1
      WHERE (SELECT COALESCE(SUM(count),0) FROM daily_counts WHERE day=?1 AND app=?2 AND level='optional') < ?4
      ON CONFLICT(day,app,level,event,bucket) DO UPDATE SET count=count+excluded.count`,
    )
    .bind(isoDay(now), app, JSON.stringify(items), APP_DAILY_LIMIT)
    .run();
}

/** The same file always gives the same text, whatever the order of its keys. */
const canonical = (file: unknown) =>
  JSON.stringify(file, (_, value: unknown) => (isObject(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))) : value));

/** Keeps a version of the app's list for a person to look at. Writes once an hour at most, however often it is called. */
export async function propose(db: D1Database, app: string, value: unknown, now = new Date()): Promise<void> {
  // Checked in the form in which it is stored and read again.
  const body = JSON.stringify(value) ?? "null",
    file: unknown = JSON.parse(body),
    wrong = problem(file);
  if (wrong) throw new Error(`Invalid glimpse.json. ${wrong}`);
  if ((file as { app: string }).app !== app) throw new Error(`This glimpse.json is not of ${app}`);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical(file))),
    hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join(""),
    // No finer: the message of one person with a yes brings the list.
    hour = `${now.toISOString().slice(0, 13)}:00:00Z`;
  await db
    .prepare(
      `INSERT INTO app_files(app,hash,first_seen,last_seen,body) VALUES(?,?,?,?,?)
      ON CONFLICT(app,hash) DO UPDATE SET last_seen=excluded.last_seen WHERE excluded.last_seen>last_seen`,
    )
    .bind(app, hash, hour, hour, body)
    .run();
}

type FileRow = { app: string; hash: string; last_seen: string; reviewed_at: string | null; body: string };
type Decision = { app: string; event: string; value: string; purpose: Purpose; allowed: number };
type Count = { app: string; event: string; value: string; count: number; today: number };

// Of each app the version in use, which is the last one here, with what it is compared with: the
// version that somebody looked at last, and those that came since. People agreed to these too.
const FILES = `WITH f AS (SELECT rowid AS id, hash, last_seen, reviewed_at,
    ROW_NUMBER() OVER (PARTITION BY app ORDER BY last_seen DESC, rowid DESC) AS age,
    ROW_NUMBER() OVER (PARTITION BY app ORDER BY reviewed_at DESC, last_seen DESC, rowid DESC) AS looked
    FROM app_files WHERE ?1 IS NULL OR app=?1)
  SELECT b.app, f.hash, f.last_seen, f.reviewed_at, b.body FROM f JOIN app_files b ON b.rowid=f.id
  WHERE f.age=1 OR (f.reviewed_at IS NULL AND f.age<=10) OR (f.reviewed_at IS NOT NULL AND f.looked=1) ORDER BY f.age DESC`;

/** What a version says differently from the ones before it, apart from new events and values. */
function news(rows: FileRow[], file: GlimpseFile): Pick<AppLink, "warnings" | "changed"> {
  const before = rows.flatMap((r) => parseFile(JSON.parse(r.body)) ?? []),
    // The same complaint about several versions differs only in the notice to use. The newest is the right one.
    warnings = new Map(before.flatMap((old) => compare(old, file).map((text) => [text.split(/ notice \d/)[0], text]))),
    differs = before.flatMap((old) => reworded(old, file).map((event) => ({ event, asked: file.events[event]!.notice > old.notice }))),
    // Where people are not asked again, a warning names it already.
    silent = new Set(differs.filter((d) => !d.asked).map((d) => d.event));
  return { warnings: [...warnings.values()], changed: [...new Set(differs.map((d) => d.event))].filter((event) => !silent.has(event)) };
}

/** What each app (or only `id`) says it counts, with the decisions about it. Apps that sent no list are not in it. */
export async function links(db: D1Database, id: string | null, now: Date): Promise<Map<string, AppLink>> {
  const found = new Map<string, AppLink>();
  if ((await missingMigrations(db, "app_events")).length) return found;
  const [files, decisions, counts] = (await db.batch([
      db.prepare(FILES).bind(id),
      db.prepare("SELECT app, event, value, purpose, allowed FROM approvals WHERE ?1 IS NULL OR app=?1").bind(id),
      db
        .prepare(
          `SELECT app, event, bucket AS value, SUM(count) AS count, SUM(CASE WHEN day=?3 THEN count ELSE 0 END) AS today FROM daily_counts
          WHERE day>=?2 AND level='optional' AND app IN (SELECT app FROM app_files WHERE ?1 IS NULL OR app=?1) GROUP BY app, event, bucket`,
        )
        .bind(id, isoDay(new Date(now.getTime() - 29 * DAY)), isoDay(now)),
    ])) as [D1Result<FileRow>, D1Result<Decision>, D1Result<Count>],
    decided = new Map(decisions.results.map((d) => [key(d.app, d.event, d.value, d.purpose), d.allowed])),
    counted = new Map(counts.results.map((c) => [key(c.app, c.event, c.value), c.count]));
  for (const app of new Set(files.results.map((r) => r.app))) {
    const rows = files.results.filter((r) => r.app === app),
      current = rows.at(-1)!,
      file = parseFile(JSON.parse(current.body));
    // Kept by a version of Glimpse with other rules.
    if (!file) continue;
    const events = Object.entries(file.events).map(([event, rule]) => ({
        event,
        purpose: rule.purpose,
        says: rule.says,
        notice: rule.notice,
        values: valuesOf(rule).map((value) => {
          const allowed = decided.get(key(app, event, value, rule.purpose));
          return {
            value,
            state: allowed === undefined ? ("waiting" as const) : allowed ? ("counted" as const) : ("left out" as const),
            count: counted.get(key(app, event, value)) ?? 0,
          };
        }),
        ...(rule.ranges && { ranges: rule.ranges }),
        ...(rule.unit && { unit: rule.unit }),
      }));
    // Where something of an event counts in this version, stopping it there stops all of it.
    const shown = new Set(events.filter((e) => e.values.some((v) => v.state === "counted")).map((e) => e.event)),
      others = decisions.results.filter((d) => d.app === app && d.allowed && !shown.has(d.event)).map((d) => d.event);
    found.set(app, {
      file: current.hash,
      seen: current.last_seen,
      unseen: current.reviewed_at === null,
      ...news(rows.slice(0, -1), file),
      full: counts.results.reduce((n, c) => n + (c.app === app ? c.today : 0), 0) >= APP_DAILY_LIMIT,
      name: file.name,
      notice: file.notice,
      purposes: file.purposes,
      never: file.never,
      events,
      others: [...new Set(others)],
    });
  }
  return found;
}

/** A decision that cannot be saved; its message is shown as is. */
export class Refused extends Error {
  constructor(
    message: string,
    readonly status: 400 | 409 = 400,
  ) {
    super(message);
  }
}

function names(given: unknown): string[] {
  if (!Array.isArray(given) || !given.every((name) => typeof name === "string" && EVENT.test(name))) throw new Refused("Send the names of events as a list.");
  return given as string[];
}

/**
 * Saves a LinkDecision, all of it or nothing. An empty one says that the list looks right. Any other
 * says so only where nothing else is to be looked at, so that a warning does not go away unread.
 */
export async function decide(db: D1Database, app: string, decision: Record<string, unknown>, now: Date): Promise<void> {
  const { file: hash, allow = {}, leave = {}, stop = [], erase = [], ...other } = decision,
    extra = Object.keys(other)[0];
  if (extra !== undefined) throw new Refused(`Unknown field "${extra.slice(0, 40)}".`);
  if (typeof hash !== "string") throw new Refused("Say which version of the list you looked at.");
  const stopped = names(stop),
    erased = names(erase),
    [found, versions] = (await db.batch([db.prepare("SELECT body FROM app_files WHERE app=? AND hash=?").bind(app, hash), db.prepare(FILES).bind(app)])) as [
      D1Result<{ body: string }>,
      D1Result<FileRow>,
    ],
    file = found.results[0] ? parseFile(JSON.parse(found.results[0].body)) : null;
  if (!file) throw new Refused("Glimpse does not have this version of the app's list. Reload the page and try again.", 409);
  const pairs = new Map<string, readonly [event: string, value: string, purpose: Purpose, allowed: 0 | 1]>();
  for (const [given, allowed] of [[allow, 1], [leave, 0]] as const) {
    if (!isObject(given)) throw new Refused("Send a list of values for each event.");
    for (const [event, values] of Object.entries(given)) {
      const rule = ruleOf(file, event);
      if (!rule) throw new Refused(`"${event.slice(0, 40)}" is not in this list.`);
      if (!Array.isArray(values) || !values.every((value) => typeof value === "string")) throw new Refused("Send a list of values for each event.");
      for (const value of values as string[]) {
        if (!valuesOf(rule).includes(value)) throw new Refused(`"${event}" does not have the value "${value.slice(0, 40)}" in this list.`);
        if ((allowed && stopped.includes(event)) || (pairs.get(key(event, value))?.[3] ?? allowed) !== allowed)
          throw new Refused(`Decide once about "${event}" with the value "${value}": count it or not.`);
        pairs.set(key(event, value), [event, value, rule.purpose, allowed]);
      }
    }
  }
  // A version that arrived in the meantime is not what the person looked at.
  const place = versions.results.findIndex((r) => r.hash === hash),
    { warnings, changed } = news(versions.results.filter((r, i) => r.hash !== hash && (r.reviewed_at !== null || i < place)), file),
    looked = !(pairs.size || stopped.length || erased.length) || !(warnings.length || changed.length),
    at = now.toISOString(),
    inList = "event IN (SELECT value FROM json_each(?2))";
  try {
    await db.batch([
      db.prepare(`UPDATE approvals SET allowed=0, decided_at=?3 WHERE app=?1 AND ${inList} AND allowed=1`).bind(app, JSON.stringify(stopped), at),
      db
        .prepare(
          `INSERT INTO approvals(app,event,value,purpose,allowed,decided_at)
          SELECT ?1, value->>0, value->>1, value->>2, value->>3, ?3 FROM json_each(?2) WHERE true
          ON CONFLICT(app,event,value,purpose) DO UPDATE SET allowed=excluded.allowed, decided_at=excluded.decided_at`,
        )
        .bind(app, JSON.stringify([...pairs.values()]), at),
      ...(erased.length
        ? [
            // Fails, and with it everything here, when an event would still be counted: the text is not JSON.
            db.prepare(`SELECT json('counted: ' || event) FROM approvals WHERE app=?1 AND ${inList} AND allowed=1`).bind(app, JSON.stringify(erased)),
            db.prepare(`DELETE FROM daily_counts WHERE app=?1 AND level='optional' AND ${inList}`).bind(app, JSON.stringify(erased)),
          ]
        : []),
      ...(looked ? [
            // The versions before it are settled with it, but stay behind it.
            db
              .prepare(
                `UPDATE app_files SET reviewed_at=CASE WHEN hash=?2 THEN ?3 ELSE first_seen END
                WHERE app=?1 AND (hash=?2 OR (reviewed_at IS NULL AND (last_seen, rowid) < (SELECT last_seen, rowid FROM app_files WHERE app=?1 AND hash=?2)))`,
              )
              .bind(app, hash, at),
          ] : []),
    ]);
  } catch (error) {
    if (/malformed JSON/i.test(String(error))) throw new Refused("Stop an event before you delete its totals.");
    throw error;
  }
}
