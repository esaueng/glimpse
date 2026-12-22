import { collect } from "./cloudflare/collect";
import { RETENTION_SOURCE } from "./cloudflare/model";
import { coverage } from "./cloudflare/store";
import type { MonitorEnv } from "./cloudflare/env";
import { BASIC_RETENTION_DAYS, DETAILED_RETENTION_DAYS } from "./analytics/contract";
import { DAY, isoDay } from "./dates";
import { missingMigrations } from "./migrations";
import { logFailure } from "./errors";
import { retainIssues } from "./sources/store";
// Must match wrangler.jsonc triggers.crons; test/schedule.test.ts enforces this.
export const RETENTION_CRON = "31 3 * * *";
export const COLLECT_CRON = "17 * * * *";
export const CRONS = [RETENTION_CRON, COLLECT_CRON] as const;
/**
 * Web analytics: rows for 180 UTC days, their detailed fields for 90, both including today, no
 * salt older than today and erasure marks for a day. Returns false when the tables do not exist yet.
 */
export async function retainWeb(db: D1Database, now = new Date()): Promise<boolean> {
  if ((await missingMigrations(db, "web_retention")).length) return false;
  const first = (days: number) => isoDay(new Date(now.getTime() - (days - 1) * DAY)),
    basic = first(BASIC_RETENTION_DAYS),
    detailed = first(DETAILED_RETENTION_DAYS),
    // Naming the apps lets the (app, day) indexes find old rows without a full scan.
    old = "app IN (SELECT id FROM apps) AND day<?1";
  await db.batch([
    db.prepare(`DELETE FROM visitor_salts WHERE day<?1`).bind(isoDay(now)),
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
  // Independent of the older tables: a failure on either side never stops the other.
  let webError: unknown;
  try {
    await retainWeb(env.DB, now);
  } catch (error) {
    webError = error;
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
  if (cron === COLLECT_CRON) return collect(env, now);
  return retain(env, now);
}
