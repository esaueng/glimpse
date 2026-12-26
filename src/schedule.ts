import { collect } from "./cloudflare/collect";
import { RETENTION_SOURCE } from "./cloudflare/model";
import { coverage } from "./cloudflare/store";
import type { MonitorEnv } from "./cloudflare/env";
import { firstKeptDay, MERGE_AFTER_DAYS, OTHER, SMALL_GROUP } from "./analytics/contract";
import { REFUSAL_DAYS } from "./analytics/refusals";
import { DAY, isoDay } from "./dates";
import { missingMigrations } from "./migrations";
import { logFailure } from "./errors";
import { retainIssues } from "./sources/store";
// Must match wrangler.jsonc triggers.crons; test/schedule.test.ts enforces this.
export const RETENTION_CRON = "31 3 * * *";
export const COLLECT_CRON = "17 * * * *";
export const CRONS = [RETENTION_CRON, COLLECT_CRON] as const;
/** Visit records: nothing writes them any more. The ones from before end like this. */
const BASIC_RETENTION_DAYS = 180,
  DETAILED_RETENTION_DAYS = 90;
const daysBack = (now: Date, days: number) => isoDay(new Date(now.getTime() - (days - 1) * DAY));

/**
 * Deletes the markers that stop a visitor from counting twice, and the salts they were made with,
 * of every day but today. Hourly, so they are gone soon after midnight UTC, and nightly again.
 */
export async function forgetVisitors(db: D1Database, now = new Date()): Promise<void> {
  const tables: string[] = [];
  if (!(await missingMigrations(db, "web_counts")).length) tables.push("seen");
  if (!(await missingMigrations(db, "web_retention")).length) tables.push("visitor_salts");
  if (tables.length) await db.batch(tables.map((table) => db.prepare(`DELETE FROM ${table} WHERE day<?`).bind(isoDay(now))));
}
/**
 * Visit records for 180 UTC days, their detailed fields for 90, both including today, and erasure
 * marks for a day. Returns false when the tables do not exist yet.
 */
export async function retainWeb(db: D1Database, now = new Date()): Promise<boolean> {
  if ((await missingMigrations(db, "web_retention")).length) return false;
  const basic = daysBack(now, BASIC_RETENTION_DAYS),
    detailed = daysBack(now, DETAILED_RETENTION_DAYS),
    // Naming the apps lets the (app, day) indexes find old rows without a full scan.
    old = "app IN (SELECT id FROM apps) AND day<?1";
  await db.batch([
    db.prepare("DELETE FROM erased WHERE at<?1").bind(Math.floor((now.getTime() - DAY) / 1000)),
    // Only the details go: deleting the visits would lower older totals and invent growth.
    db.prepare("UPDATE events SET detailed=0, at=NULL, props=NULL, person=NULL WHERE detailed=1 AND day<?1").bind(detailed),
    db
      .prepare("UPDATE visits SET detailed=0, person=NULL, language=NULL, screen=NULL, version=NULL, region=NULL WHERE detailed=1 AND day<?1")
      .bind(detailed),
    db.prepare(`DELETE FROM events WHERE ${old}`).bind(basic),
    db.prepare(`DELETE FROM visits WHERE ${old}`).bind(basic),
  ]);
  return true;
}
// Both name every part of the key before the day, for the same reason.
const APPS = "app IN (SELECT id FROM apps)",
  RARE_KINDS = "'page','source','campaign','country','client'";
/** Totals of websites for RETENTION_MONTHS; reasons for refusals, and the last refused hostname, for REFUSAL_DAYS. */
export async function retainCounts(db: D1Database, now = new Date()): Promise<void> {
  if ((await missingMigrations(db, "web_counts")).length) return;
  const refusals = daysBack(now, REFUSAL_DAYS);
  await db.batch([
    db.prepare(`DELETE FROM counts WHERE ${APPS} AND kind IN ('hour','event',${RARE_KINDS}) AND day<?`).bind(firstKeptDay(now)),
    db.prepare(`DELETE FROM refusals WHERE ${APPS} AND day<?`).bind(refusals),
    db.prepare("UPDATE apps SET refused_host=NULL, refused_at=NULL WHERE refused_at<?").bind(refusals),
  ]);
}
/**
 * Turns the values that stayed under SMALL_GROUP in a whole month into one row "Other" a day, once
 * per month and MERGE_AFTER_DAYS after it ended. Catches up on every month since the oldest total.
 */
export async function mergeRare(db: D1Database, now = new Date()): Promise<void> {
  if ((await missingMigrations(db, "web_counts")).length) return;
  // Every view has an hour row, so the oldest of those is the oldest of all that can be merged.
  const oldest = await db
    .prepare("SELECT MIN((SELECT MIN(day) FROM counts WHERE app=apps.id AND kind='hour')) AS day FROM apps")
    .first<string | null>("day");
  if (!oldest) return;
  const done = new Set((await db.prepare("SELECT month FROM merged").all<{ month: string }>()).results.map((r) => r.month)),
    [year, month] = oldest.split("-").map(Number) as [number, number];
  for (let i = month - 1; ; i++) {
    const next = new Date(Date.UTC(year, i + 1, 1)),
      name = isoDay(new Date(Date.UTC(year, i, 1))).slice(0, 7);
    if (now.getTime() < next.getTime() + MERGE_AFTER_DAYS * DAY) return;
    if (done.has(name)) continue;
    const inMonth = `${APPS} AND kind IN (${RARE_KINDS}) AND day>=?1 AND day<?2 AND value<>?3`,
      // Views of a page; for the others visits, or views where visits are not counted.
      rare = `SELECT app, kind, value FROM counts WHERE ${inMonth} GROUP BY app, kind, value HAVING SUM(count + CASE kind WHEN 'page' THEN 0 ELSE visits END) < ?4`,
      bind = (sql: string) => db.prepare(sql).bind(`${name}-01`, isoDay(next), OTHER, SMALL_GROUP);
    // One transaction with the note that it is done, so nothing is added twice or lost.
    await db.batch([
      bind(
        `INSERT INTO counts(app,kind,day,value,count,visitors,visits)
        SELECT app, kind, day, ?3, SUM(count), SUM(visitors), SUM(visits) FROM counts
        WHERE ${inMonth} AND (app, kind, value) IN (${rare}) GROUP BY app, kind, day
        ON CONFLICT(app,kind,day,value) DO UPDATE SET count=count+excluded.count, visitors=visitors+excluded.visitors, visits=visits+excluded.visits`,
      ),
      bind(`DELETE FROM counts WHERE ${inMonth} AND (app, kind, value) IN (${rare})`),
      db.prepare("INSERT INTO merged(month) VALUES(?)").bind(name),
    ]);
  }
}
// Removes expired app analytics, then records a data-free heartbeat (status and time only)
// so the Collection coverage table can show that retention actually ran.
export async function retain(env: Pick<MonitorEnv, "DB">, now = new Date()) {
  const record = async (status: "ok" | "unavailable", message: string) => {
    try {
      await coverage(env.DB, RETENTION_SOURCE, status, message, now.toISOString());
    } catch (error) {
      logFailure("Retention heartbeat not recorded", error);
    }
  };
  // Independent of the older tables and of each other: a failure on one side never stops the rest.
  let webError: unknown;
  for (const step of [forgetVisitors, retainWeb, retainCounts, mergeRare])
    try {
      await step(env.DB, now);
    } catch (error) {
      webError ??= error;
      logFailure("Web analytics retention failed", error);
    }
  try {
    const tables = ["daily_counts", "daily_census"];
    if (!(await missingMigrations(env.DB, "openzcad_channels")).length)
      tables.push("daily_counts_stable", "daily_census_stable", "daily_openzcad_adoption");
    await env.DB.batch(
      tables.map((table) =>
        env.DB.prepare(
          `DELETE FROM ${table} WHERE day < date('now','-89 days')`,
        ),
      ),
    );
  } catch (error) {
    await record("unavailable", "Retention failed; expired rows remain hidden.");
    throw error;
  }
  try {
    await retainIssues(env.DB);
  } catch (error) {
    // Migration 0006 may not be applied yet; analytics retention above still ran.
    if (!/no such table/i.test(String(error))) logFailure("Issue retention failed", error);
  }
  if (webError) {
    await record("unavailable", "Web analytics retention failed; expired rows remain until the next run.");
    throw webError;
  }
  await record("ok", "Expired analytics removed (90-day window).");
}
export async function runScheduled(
  cron: string | undefined,
  env: MonitorEnv,
  now = new Date(),
) {
  // Anything other than the hourly collector runs retention, which only deletes expired rows.
  if (cron !== COLLECT_CRON) return retain(env, now);
  // First and on its own: it does not depend on the cost page's settings or on its connection.
  let failure: unknown;
  try {
    await forgetVisitors(env.DB, now);
  } catch (error) {
    failure = error;
    logFailure("Visitor markers not deleted", error);
  }
  await collect(env, now);
  if (failure) throw failure;
}
