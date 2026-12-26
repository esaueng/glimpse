// Pending-migration guard. Main deploys automatically while D1 migrations are applied by
// hand, so code can reach an environment before its schema. Authenticated API surfaces
// check Wrangler's migration ledger and fail with a clear 503 instead of a vague error.
// Ingestion RPC is deliberately not guarded: its behaviour is unchanged.
//
// Two kinds of surface:
// - Blocking ("stats", "cloudflare", "issues", "analytics"): the API returns the 503 until every migration listed
//   for it is applied.
// - Optional ("census_activity"): an additive schema that a blocking surface uses only when
//   present. A missing optional migration never blocks; /api/stats keeps serving existing
//   analytics and reports it in `pendingMigrations`, and the dashboard shows the affected
//   fields as not collected, or says that Stable's totals are missing ("openzcad_channels").
//   Ingestion falls back to the older columns (src/index.ts).
//   "openzcad_stable_app" adds a registry row: until then only that app's web pages and settings
//   wait for it (missingForApp), and the dashboard lists it from its own stand-in.
//   "app_events" adds what apps list themselves and what a person approved of it (src/events.ts).
//   Until then the Apps page shows nothing of it and OpenLattice3D is counted by its fixed list.
// "web_retention" and "web_counts" are no pages but what the scheduled jobs need: the tables of
// visit records and salts, and those of the totals. Expired data goes from the ones that exist, even
// while a later analytics migration is pending.
import { isBuiltinApp } from "./contract";

export type Surface = "stats" | "cloudflare" | "census_activity" | "issues" | "openzcad_channels" | "openzcad_stable_app" | "app_events" | "analytics" | "web_retention" | "web_counts";
export const OPTIONAL_SURFACES = [
  "census_activity",
  "openzcad_channels",
  "openzcad_stable_app",
  "app_events",
] as const satisfies readonly Surface[];

// Every file in migrations/ must be listed here, mapped to the API surfaces whose schema
// depends on it; test/migrations.test.ts fails when a migration is added without this.
// A migration listed only under an optional surface must be additive (new tables, nullable columns or rows).
export const REQUIRED_MIGRATIONS = {
  "0001_aggregates.sql": ["stats"],
  "0002_openlattice3d.sql": ["stats"],
  "0003_census.sql": ["stats"],
  "0004_cloudflare.sql": ["cloudflare"],
  "0005_census_activity.sql": ["census_activity"],
  "0006_issues.sql": ["issues"],
  "0007_openzcad_channels.sql": ["openzcad_channels"],
  "0008_web_analytics.sql": ["analytics", "web_retention"],
  "0009_first_visit.sql": ["analytics"],
  "0010_openzcad_stable_app.sql": ["openzcad_stable_app"],
  "0011_counts.sql": ["analytics", "web_counts"],
  "0012_app_events.sql": ["app_events"],
} as const satisfies Record<string, readonly Surface[]>;

// Wrangler's default ledger table (wrangler.jsonc sets no `migrations_table`).
export const MIGRATIONS_TABLE = "d1_migrations";

export function requiredFor(surface: Surface): string[] {
  return Object.entries(REQUIRED_MIGRATIONS)
    .filter(([, surfaces]) => (surfaces as readonly Surface[]).includes(surface))
    .map(([name]) => name);
}

// Positive results only, per isolate: once a surface's schema is present it stays present,
// while a missing migration is re-checked on every request until it is applied.
const satisfied = new Set<Surface>();

/** Returns the required migrations not yet recorded in the ledger (empty when ready). */
export async function missingMigrations(
  db: D1Database,
  surface: Surface,
): Promise<string[]> {
  if (satisfied.has(surface)) return [];
  const required = requiredFor(surface);
  let applied: Set<string>;
  try {
    const { results } = await db
      .prepare(
        `SELECT name FROM ${MIGRATIONS_TABLE} WHERE name IN (${required.map(() => "?").join(",")})`,
      )
      .bind(...required)
      .all<{ name: string }>();
    applied = new Set(results.map((row) => row.name));
  } catch (error) {
    // No ledger at all means no migration was ever applied with Wrangler. Any other
    // failure (for example D1 unavailable) is left to the caller's error handling.
    if (!/no such table/i.test(error instanceof Error ? error.message : ""))
      throw error;
    applied = new Set();
  }
  const missing = required.filter((name) => !applied.has(name));
  if (missing.length === 0) satisfied.add(surface);
  return missing;
}

/** What a built-in app that has no registry entry is waiting for; nothing for any other id. */
export const missingForApp = async (db: D1Database, app: string): Promise<string[]> =>
  isBuiltinApp(app) ? missingMigrations(db, "openzcad_stable_app") : [];

/** A data-free 503 naming the missing migrations (public file names only). */
export function migrationPending(missing: string[]): Response {
  console.error(`Required D1 migrations missing: ${missing.join(", ")}`);
  return Response.json(
    {
      error: `Database migration pending: ${missing.join(", ")}. Apply it with \`wrangler d1 migrations apply\` before using this page.`,
      missingMigrations: missing,
    },
    { status: 503, headers: { "Retry-After": "300" } },
  );
}
