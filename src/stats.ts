// Reads the daily aggregates for one scope. Shared by /api/stats and the MCP tools.
import type { AdoptionRow, BuiltinApp, Level, Row } from "./contract";
import { publicCensus } from "./expanded";
import { missingMigrations } from "./migrations";

export type StatsScope = {
  from: string;
  to: string;
  app: BuiltinApp | "all";
  level: Level;
};

/**
 * OpenZCAD Stable is stored in tables of its own, where rows still say `openzcad`; here they get
 * the id they are read under. Until migration 0007 is applied it has no rows and everything else
 * reads as usual.
 */
export async function readStats(db: D1Database, range: StatsScope) {
  const { from, to, app, level } = range;
  const beta = app === "all" || app === "openzcad",
    stable = app === "all" || app === "openzcad-stable",
    optional = level === "optional";
  const [channelsPending, activityPending] = await Promise.all([
    beta || stable ? missingMigrations(db, "openzcad_channels") : [],
    optional && (beta || stable) ? missingMigrations(db, "census_activity") : [],
  ]);
  const separate = channelsPending.length === 0,
    dates = "day>=?1 AND day<=?2 AND day>=date('now','-89 days')";
  const counts = [
    ...(app === "openzcad-stable"
      ? []
      : [`SELECT day,app,level,event,bucket,count FROM daily_counts WHERE ${dates} AND level=?3${app === "all" ? "" : " AND app=?4"}`]),
    ...(stable && separate
      ? [`SELECT day,'openzcad-stable' AS app,level,event,bucket,count FROM daily_counts_stable WHERE ${dates} AND level=?3`]
      : []),
  ];
  // SELECT * permits older beta snapshots without the optional activity columns.
  const census = async (table: string, id: BuiltinApp) =>
    (
      await db
        .prepare(`SELECT * FROM ${table} WHERE ${dates} AND app='openzcad' ORDER BY day DESC LIMIT 90`)
        .bind(from, to)
        .all<Record<string, unknown>>()
    ).results.map((row) => publicCensus({ ...row, app: id }));
  const [rows, betaCensus, stableCensus, adoption] = await Promise.all([
    counts.length
      ? db
          .prepare(`${counts.join(" UNION ALL ")} ORDER BY day,app,event,bucket`)
          .bind(from, to, level, ...(app === "all" || app === "openzcad-stable" ? [] : [app]))
          .all<Row>()
      : { results: [] },
    optional && beta ? census("daily_census", "openzcad") : [],
    optional && stable && separate ? census("daily_census_stable", "openzcad-stable") : [],
    !optional && (beta || stable) && separate
      ? db
          .prepare(
            `SELECT day,CASE channel WHEN 'stable' THEN 'openzcad-stable' ELSE 'openzcad' END AS app,accounts,signedInAccounts,signInSessions
            FROM daily_openzcad_adoption WHERE ${dates}${beta && stable ? "" : " AND channel=?3"} ORDER BY day,app`,
          )
          .bind(from, to, ...(beta && stable ? [] : [stable ? "stable" : "beta"]))
          .all<AdoptionRow>()
      : { results: [] },
  ]);
  const pendingMigrations = [...activityPending, ...channelsPending];
  return {
    range,
    rows: rows.results,
    census: [...betaCensus, ...stableCensus],
    ...(adoption.results.length ? { adoption: adoption.results } : {}),
    ...(pendingMigrations.length ? { pendingMigrations } : {}),
    receivedAt: new Date().toISOString(),
  };
}
