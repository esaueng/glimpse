// GET /api/analytics/{report,breakdown,overview,live,audience}. Behind Access and the
// migration guard in src/index.ts; shapes and semantics are in ./contract.ts.
import { migrationPending, missingForApp } from "../migrations";
import { APP_ID, BREAKDOWN_MAX, DIMENSIONS, MAX_FILTERS, MAX_FILTER_VALUES, MAX_RANGE_DAYS, parseQuery, type Dimension } from "./contract";
import { readAudience, readBreakdown, readLive, readOverview, readReport } from "./query";

const fail = (status: number, error: string) => Response.json({ error }, { status });
const invalid = () =>
  fail(
    400,
    `Choose a valid app, a UTC date range of at most ${MAX_RANGE_DAYS} days that does not end in the future, and filters such as f=country:DE or f=country!:DE: up to ${MAX_FILTERS} dimensions and ${MAX_FILTER_VALUES} values.`,
  );
async function unknown(db: D1Database, app: string) {
  const missing = await missingForApp(db, app);
  return missing.length ? migrationPending(missing) : fail(404, "Unknown app");
}
const DEFAULT_ROWS = 100;

export async function analyticsApi(request: Request, db: D1Database, now = new Date()): Promise<Response> {
  const url = new URL(request.url),
    params = url.searchParams,
    name = url.pathname.replace(/^\/api\/analytics\/?/, "");
  if (!["report", "breakdown", "overview", "live", "audience"].includes(name)) return fail(404, "Not found");
  if (request.method !== "GET" && request.method !== "HEAD")
    return Response.json({ error: "Method not allowed" }, { status: 405, headers: { Allow: "GET, HEAD" } });

  const found = (result: object | null, app: string) => (result ? Response.json(result) : unknown(db, app));
  if (name === "live") {
    const app = params.get("app") ?? "all";
    if ([...params.keys()].some((k) => k !== "app") || params.getAll("app").length > 1 || !APP_ID.test(app))
      return fail(400, "Live visitors take one parameter: app.");
    return found(await readLive(db, app, now), app);
  }
  const query = parseQuery(params, name === "breakdown" ? ["dim", "limit"] : [], now);
  if (!query) return invalid();
  switch (name) {
    case "report":
      return found(await readReport(db, query, now), query.app);
    case "audience":
      return found(await readAudience(db, query, now), query.app);
    case "overview":
      if (query.app !== "all" || query.filters.length)
        return fail(400, "The overview covers every app and takes only from and to.");
      return found(await readOverview(db, query, now), query.app);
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
