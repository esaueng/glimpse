// Why messages were not counted, as a number per app, day and reason. Never what they said.
import { DAY, isoDay } from "../dates";
import { logFailure } from "../errors";
import type { RefusalReason } from "./contract";

/** One write per app and reason in this time and isolate, so refused messages cannot become a flood of writes. */
const PAUSE = 60_000;
/** The Apps page names what was refused in this many UTC days, today included; older rows go after REFUSAL_DAYS. */
const SHOWN_DAYS = 7;
export const REFUSAL_DAYS = 30;

type Tally = { at: number; waiting: number };
const tallies = new WeakMap<D1Database, Map<string, Tally>>();

/**
 * Counts a refusal. The first of its reason is written at once, because its owner may be testing
 * right now; the next ones wait and are added to the first after the pause. What still waits when
 * the isolate ends is lost, so a number is "at least". `host` is the name that is not registered,
 * kept with the day alone: an exact time would say when one visitor was there.
 */
export async function refuse(db: D1Database, app: string, reason: RefusalReason, now: Date, host: string | null = null): Promise<void> {
  const all = tallies.get(db) ?? new Map<string, Tally>(),
    key = `${app} ${reason}`,
    last = all.get(key),
    at = now.getTime();
  tallies.set(db, all);
  if (last && at >= last.at && at < last.at + PAUSE) {
    last.waiting++;
    return;
  }
  // Before the write, so that simultaneous refusals wait too.
  all.set(key, { at, waiting: 0 });
  const add = db
    .prepare(
      `INSERT INTO refusals(app,day,reason,count) SELECT id,?2,?3,?4 FROM apps WHERE id=?1
      ON CONFLICT(app,day,reason) DO UPDATE SET count=count+excluded.count`,
    )
    .bind(app, isoDay(now), reason, 1 + (last?.waiting ?? 0));
  try {
    await db.batch(
      host ? [add, db.prepare("UPDATE apps SET refused_host=?2, refused_at=?3 WHERE id=?1").bind(app, host, isoDay(now))] : [add],
    );
  } catch (error) {
    // The sender's answer does not depend on it.
    logFailure("Refusal not recorded", error);
  }
}

/** Reads what the Apps page shows: rows of app, reason and count, most frequent first. */
export const recentRefusals = (db: D1Database, now: Date): D1PreparedStatement =>
  db
    .prepare("SELECT app, reason, SUM(count) AS count FROM refusals WHERE day>=? GROUP BY app, reason ORDER BY SUM(count) DESC, reason")
    .bind(isoDay(new Date(now.getTime() - (SHOWN_DAYS - 1) * DAY)));
