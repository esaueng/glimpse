// GET /api/analytics/{report,breakdown,event,overview,live}. Behind Access and the migration
// guard in src/index.ts; shapes and semantics are in ./contract.ts.
import { migrationPending, missingForApp } from "../migrations";
import { APP_ID, BREAKDOWN_MAX, DIMENSIONS, MAX_RANGE_DAYS, parseQuery, type Dimension } from "./contract";
import { EVENT_NAME } from "./policy";
import { readBreakdown, readEvent, readLive, readOverview, readReport } from "./query";

const fail = (status: number, error: string) => Response.json({ error }, { status });
/** What each report takes besides app, from and to. */
const EXTRA: Record<string, readonly string[]> = { report: [], breakdown: ["dim", "limit"], event: ["name"], overview: [], live: [] };
async function unknown(db: D1Database, app: string) {
  const missing = await missingForApp(db, app);
  return missing.length ? migrationPending(missing) : fail(404, "Unknown app");
}
const DEFAULT_ROWS = 100;

export async function analyticsApi(request: Request, db: D1Database, now = new Date()): Promise<Response> {
  const url = new URL(request.url),
    params = url.searchParams,
    name = url.pathname.replace(/^\/api\/analytics\/?/, "");
  if (!Object.hasOwn(EXTRA, name)) return fail(404, "Not found");
  if (request.method !== "GET" && request.method !== "HEAD")
    return Response.json({ error: "Method not allowed" }, { status: 405, headers: { Allow: "GET, HEAD" } });

  const found = (result: object | null, app: string) => (result ? Response.json(result) : unknown(db, app));
  if (name === "live") {
    const app = params.get("app") ?? "all";
    if ([...params.keys()].some((k) => k !== "app") || params.getAll("app").length > 1 || !APP_ID.test(app))
      return fail(400, "Live visitors take one parameter: app.");
    return found(await readLive(db, app, now), app);
  }
  // An old link or script may still filter. Ignoring that would answer with the wrong numbers.
  if (params.has("f")) return fail(400, "Filters are not available: only totals are kept, and nothing links one list to another.");
  const query = parseQuery(params, EXTRA[name], now);
  if (!query)
    return fail(
      400,
      `Choose a valid app and a UTC date range of at most ${MAX_RANGE_DAYS} days that does not end in the future. Allowed here: ${["app", "from", "to", ...EXTRA[name]!].join(", ")}, each once.`,
    );
  switch (name) {
    case "report":
      return found(await readReport(db, query, now), query.app);
    case "overview":
      if (query.app !== "all") return fail(400, "The overview covers every app and takes only from and to.");
      return found(await readOverview(db, query, now), query.app);
    case "event": {
      const event = params.get("name") ?? "";
      if (!EVENT_NAME.test(event)) return fail(400, "name must be the name of an event, such as sign-up, without its value.");
      return found(await readEvent(db, query, event, now), query.app);
    }
    default: {
      const dim = params.get("dim") as Dimension,
        raw = params.get("limit") ?? String(DEFAULT_ROWS),
        limit = /^\d{1,3}$/.test(raw) ? Number(raw) : 0;
      if (!DIMENSIONS.includes(dim)) return fail(400, `dim must be one of: ${DIMENSIONS.join(", ")}.`);
      if (limit < 1 || limit > BREAKDOWN_MAX) return fail(400, `limit must be a whole number from 1 to ${BREAKDOWN_MAX}.`);
      return found(await readBreakdown(db, query, dim, limit, now), query.app);
    }
  }
}
