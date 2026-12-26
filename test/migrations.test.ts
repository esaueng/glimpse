import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { build } from "esbuild";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import {
  OPTIONAL_SURFACES,
  REQUIRED_MIGRATIONS,
  requiredFor,
} from "../src/migrations";
import {
  applyMigration,
  MIGRATION_FILES,
  migrationSql,
  recordMigration,
} from "./d1-migrations";

describe("REQUIRED_MIGRATIONS", () => {
  it("lists every migration file, and only those, with at least one surface each", () => {
    expect(MIGRATION_FILES.length).toBeGreaterThan(0);
    expect(Object.keys(REQUIRED_MIGRATIONS).sort()).toEqual(MIGRATION_FILES);
    for (const surfaces of Object.values(REQUIRED_MIGRATIONS))
      expect(surfaces.length).toBeGreaterThan(0);
    expect(requiredFor("stats")).toEqual([
      "0001_aggregates.sql",
      "0002_openlattice3d.sql",
      "0003_census.sql",
    ]);
    expect(requiredFor("cloudflare")).toEqual(["0004_cloudflare.sql"]);
    expect(requiredFor("census_activity")).toEqual(["0005_census_activity.sql"]);
    expect(requiredFor("openzcad_channels")).toEqual(["0007_openzcad_channels.sql"]);
    expect(requiredFor("analytics")).toEqual(["0008_web_analytics.sql", "0009_first_visit.sql", "0011_counts.sql"]);
    // Expired visit records and salts go even while the totals' tables are missing.
    expect(requiredFor("web_retention")).toEqual(["0008_web_analytics.sql"]);
    expect(requiredFor("web_counts")).toEqual(["0011_counts.sql"]);
    expect(requiredFor("openzcad_stable_app")).toEqual(["0010_openzcad_stable_app.sql"]);
    expect(requiredFor("app_events")).toEqual(["0012_app_events.sql"]);
  });
  it("never lets an optional surface's migration block a page", () => {
    const blocking = ["stats", "cloudflare", "issues", "analytics", "web_retention", "web_counts"] as const;
    for (const surface of OPTIONAL_SURFACES)
      for (const name of requiredFor(surface))
        for (const page of blocking) expect(requiredFor(page)).not.toContain(name);
    // Optional migrations may add nullable columns, isolated tables or rows. 0010 also corrects two
    // labels, a name and the app of an issue, which the code before and after it both read.
    for (const surface of OPTIONAL_SURFACES)
      for (const name of requiredFor(surface))
        for (const statement of migrationSql(name).split(";").filter((s) => s.trim())) {
          if (/^\s*CREATE TABLE /i.test(statement)) continue;
          if (name === "0010_openzcad_stable_app.sql" && /^\s*(INSERT INTO apps\(|UPDATE apps SET name = |UPDATE issues SET app = )/.test(statement)) continue;
          // The rows of a table that the same migration adds.
          if (name === "0012_app_events.sql" && /^\s*WITH sent\(.*INSERT INTO approvals\(/.test(statement)) continue;
          expect(statement).toMatch(/^\s*ALTER TABLE \w+ ADD COLUMN /i);
          expect(statement).not.toMatch(/NOT NULL/i);
        }
  });
});

const issuer = "https://test.cloudflareaccess.com";
const today = new Date().toISOString().slice(0, 10);
let mf: Miniflare;
let token: string;
beforeAll(async () => {
  const keys = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(keys.publicKey)), kid: "test", alg: "RS256" };
  token = await new SignJWT({})
    .setProtectedHeader({ alg: "RS256", kid: "test" })
    .setIssuer(issuer)
    .setAudience("dashboard")
    .setSubject("test")
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(keys.privateKey);
  const bundle = await build({
    entryPoints: ["src/index.ts"],
    bundle: true,
    write: false,
    format: "esm",
    platform: "neutral",
    external: ["cloudflare:workers"],
  });
  const caller = `export default {async fetch(r,env){try {await env.GLIMPSE.record(await r.json()); return new Response(null,{status:204});}catch{return new Response(null,{status:400});}}}`;
  mf = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          name: "collector",
          modules: true,
          script: bundle.outputFiles[0]!.text,
          compatibilityDate: "2026-10-15",
          compatibilityFlags: ["nodejs_compat"],
          d1Databases: ["DB"],
          bindings: { ACCESS_ISSUER: issuer, ACCESS_AUD: "dashboard" },
          serviceBindings: { ASSETS: () => new Response("<h1>Private</h1>") },
          outboundService: () =>
            new Response(JSON.stringify({ keys: [jwk] }), {
              headers: { "Content-Type": "application/json" },
            }),
        },
        {
          name: "fea",
          modules: true,
          script: caller,
          compatibilityDate: "2026-10-15",
          serviceBindings: {
            GLIMPSE: { name: "collector", entrypoint: "OpenFEAIngest" },
          },
        },
        {
          name: "cad",
          modules: true,
          script: caller,
          compatibilityDate: "2026-10-15",
          serviceBindings: {
            GLIMPSE: { name: "collector", entrypoint: "OpenZCADIngest" },
          },
        },
      ],
    }),
  );
}, 30000);
afterAll(async () => {
  await mf?.dispose();
});

const get = (path: string, auth = true) =>
  mf.dispatchFetch(`https://glimpse.test${path}`, {
    headers: auth ? { "Cf-Access-Jwt-Assertion": token } : {},
  });
const stats = (auth = true) =>
  get(`/api/stats?from=${today}&to=${today}`, auth);
const pending = async (response: Awaited<ReturnType<typeof get>>) => {
  expect(response.status).toBe(503);
  expect(response.headers.get("cache-control")).toContain("no-store");
  const body = (await response.json()) as {
    error: string;
    missingMigrations: string[];
  };
  for (const name of body.missingMigrations)
    expect(body.error).toContain(name);
  return body.missingMigrations;
};
const ingest = async () => {
  const { GLIMPSE } = await mf.getBindings<{
    GLIMPSE: { record(value: unknown): Promise<void> };
  }>("fea");
  try {
    await GLIMPSE.record({ level: "basic", event: "api_request", bucket: "none" });
    return 204;
  } catch {
    return 400;
  }
};

// Ordered: each step applies more of the schema to the same database.
describe("pending-migration guard on authenticated API paths", () => {
  it("names every missing migration when the ledger does not exist", async () => {
    expect((await stats(false)).status).toBe(401);
    expect((await get("/api/cloudflare", false)).status).toBe(401);
    expect(await pending(await stats())).toEqual(requiredFor("stats"));
    expect(await pending(await get("/api/cloudflare"))).toEqual(
      requiredFor("cloudflare"),
    );
    // Static assets and unknown API paths are not guarded.
    expect((await get("/")).status).toBe(200);
    expect((await get("/api/unknown")).status).toBe(404);
  });
  it("leaves ingestion RPC unchanged: it still writes when the schema exists without a ledger entry", async () => {
    const db = await mf.getD1Database("DB", "collector");
    expect(await ingest()).toBe(400); // no table yet, exactly as before the guard
    await db.exec(migrationSql("0001_aggregates.sql"));
    await db.exec(migrationSql("0002_openlattice3d.sql"));
    expect(await ingest()).toBe(204);
    expect(
      await db.prepare("SELECT SUM(count) AS n FROM daily_counts").first("n"),
    ).toBe(1);
    expect(await pending(await stats())).toEqual(requiredFor("stats"));
  });
  it("reports only the migrations still missing, then serves once they are applied", async () => {
    const db = await mf.getD1Database("DB", "collector");
    // Record the two migrations whose SQL was applied above.
    await recordMigration(db, "0001_aggregates.sql");
    await recordMigration(db, "0002_openlattice3d.sql");
    expect(await pending(await stats())).toEqual(["0003_census.sql"]);
    await applyMigration(db, "0003_census.sql");
    const ok = await stats();
    expect(ok.status).toBe(200);
    expect(
      ((await ok.json()) as { rows: { count: number }[] }).rows.map(
        (r) => r.count,
      ),
    ).toEqual([1]);
    // The Cloudflare page needs its own migration, independently of analytics.
    expect(await pending(await get("/api/cloudflare"))).toEqual([
      "0004_cloudflare.sql",
    ]);
    await applyMigration(db, "0004_cloudflare.sql");
    expect((await get("/api/cloudflare")).status).toBe(200);
  });
  it("keeps analytics and census ingestion working while optional 0005 is pending, then adds activity counts", async () => {
    const census = {
      generation: 1,
      accounts: 40,
      projects: 1,
      revisions: 1,
      storedBytes: 10,
      logicalBytes: 10,
      unknownArtifacts: 0,
      lt1mib: 1,
      mib1to10: 0,
      mib10to100: 0,
      gte100mib: 0,
    };
    const activity = { active7d: 12, active30d: 20, idle90d: 9 };
    const { GLIMPSE } = await mf.getBindings<{
      GLIMPSE: { snapshot(v: unknown): Promise<{ accepted: boolean }> };
    }>("cad");
    type Body = {
      census: Record<string, unknown>[];
      pendingMigrations?: string[];
    };
    const optional = async () => {
      const response = await get(
        `/api/stats?from=${today}&to=${today}&level=optional`,
      );
      expect(response.status).toBe(200);
      return (await response.json()) as Body;
    };
    // Before 0005: a new OpenZCAD's snapshot is still accepted; only activity is dropped.
    expect(await GLIMPSE.snapshot({ ...census, ...activity })).toEqual({
      accepted: true,
    });
    let body = await optional();
    expect(body.pendingMigrations).toEqual(["0005_census_activity.sql", "0007_openzcad_channels.sql"]);
    expect(body.census).toHaveLength(1);
    expect(body.census[0]).toMatchObject({ accounts: 40, generation: 1 });
    expect(body.census[0]).not.toHaveProperty("active7d");
    // Basic reads do not report missing optional census fields.
    expect(((await (await stats()).json()) as Body).pendingMigrations).toEqual(["0007_openzcad_channels.sql"]);

    const db = await mf.getD1Database("DB", "collector");
    await applyMigration(db, "0005_census_activity.sql");
    await applyMigration(db, "0007_openzcad_channels.sql");
    // Rows written before 0005 have no activity flag and stay "not collected".
    body = await optional();
    expect(body.pendingMigrations).toBeUndefined();
    expect(body.census[0]).not.toHaveProperty("active7d");
    expect(
      await GLIMPSE.snapshot({ ...census, ...activity, generation: 2 }),
    ).toEqual({ accepted: true });
    expect((await optional()).census[0]).toMatchObject(activity);
  });
  it("serves every app but OpenZCAD Stable's web pages while optional 0010 is pending", async () => {
    const db = await mf.getD1Database("DB", "collector"),
      web = (app: string) => get(`/api/analytics/report?app=${app}&from=${today}&to=${today}`);
    expect(await pending(await web("openzcad"))).toEqual(requiredFor("analytics"));
    for (const name of ["0006_issues.sql", "0008_web_analytics.sql", "0009_first_visit.sql"]) await applyMigration(db, name);
    // The totals replace the visit records, so the pages wait for their tables too.
    expect(await pending(await web("openzcad"))).toEqual(["0011_counts.sql"]);
    await applyMigration(db, "0011_counts.sql");
    for (const app of ["all", "openzcad", "openfea"]) expect((await web(app)).status, app).toBe(200);
    expect(await pending(await web("openzcad-stable"))).toEqual(["0010_openzcad_stable_app.sql"]);
    // Its totals and issues do not need the entry.
    for (const path of [`/api/stats?app=openzcad-stable&from=${today}&to=${today}`, "/api/issues?app=openzcad-stable"]) {
      const response = await get(path);
      expect(response.status, path).toBe(200);
      expect(await response.json()).not.toHaveProperty("pendingMigrations");
    }
    await applyMigration(db, "0010_openzcad_stable_app.sql");
    expect((await web("openzcad-stable")).status).toBe(200);
  });
  it("caches a satisfied schema per isolate instead of re-reading the ledger", async () => {
    const db = await mf.getD1Database("DB", "collector");
    await db.exec("DROP TABLE d1_migrations;");
    expect((await stats()).status).toBe(200);
    expect((await get("/api/cloudflare")).status).toBe(200);
  });
});
