// OpenZCAD Beta and Stable are read as two apps while they keep reporting as one product. These
// tests cover what that touches on the server: the daily totals, migration 0010, the registry and
// what works before a migration is applied.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { BUILTIN_APPS, dateRange, productOf, type BuiltinApp, type Level } from "../src/contract";
import { SITE_KEY, type AppConfig } from "../src/analytics/contract";
import { presetPolicy } from "../src/analytics/policy";
import { applyMigration, applyMigrations, MIGRATION_FILES, migrationSql } from "./d1-migrations";

const CHANNELS = "0007_openzcad_channels.sql",
  STABLE_APP = "0010_openzcad_stable_app.sql",
  LEDGER = { missingMigrations: [STABLE_APP], error: expect.stringContaining(STABLE_APP) };
type Db = D1Database;
const open: Miniflare[] = [];
/** A new database with these migrations, and the Worker's modules without what they remember of another one. */
async function database(files: string[]) {
  vi.resetModules();
  const mf = new Miniflare(convertV4MiniflareOptions({ modules: true, script: "export default {}", compatibilityDate: "2026-10-15", d1Databases: ["DB"] }));
  open.push(mf);
  const db = (await mf.getD1Database("DB")) as unknown as Db;
  await applyMigrations(db, files);
  return db;
}
afterAll(() => Promise.all(open.map((mf) => mf.dispose())));
beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => {}));

const before = (name: string) => MIGRATION_FILES.filter((f) => f < name),
  without = (...names: string[]) => MIGRATION_FILES.filter((f) => !names.includes(f)),
  day = (ago: number) => new Date(Date.now() - ago * 86400000).toISOString().slice(0, 10),
  today = day(0),
  yesterday = day(1);

describe("ids", () => {
  it("gives Beta the id its history is stored under, and both the same product", () => {
    expect(BUILTIN_APPS).toEqual(["openzcad", "openzcad-stable", "openfea", "openlattice3d"]);
    expect(BUILTIN_APPS.map(productOf)).toEqual(["openzcad", "openzcad", "openfea", "openlattice3d"]);
    for (const app of ["all", ...BUILTIN_APPS]) expect(dateRange(new URLSearchParams({ app }))?.app).toBe(app);
    for (const app of ["beta", "stable", "openzcad-beta", "OpenZCAD-Stable", ""]) expect(dateRange(new URLSearchParams({ app }))).toBeNull();
  });
});

describe("daily totals per app", () => {
  const snapshot = (table: string, at: string, accounts: number, activity: (number | null)[] = [null, null, null, null]) =>
    [
      `INSERT INTO ${table}(day,app,generation,accounts,projects,revisions,storedBytes,logicalBytes,unknownArtifacts,lt1mib,mib1to10,mib10to100,gte100mib,activityReported,active7d,active30d,idle90d)
        VALUES(?,'openzcad',1,?,1,1,10,10,0,1,0,0,0,?,?,?,?)`,
      [at, accounts, ...activity],
    ] as const;
  const seed = async (db: Db, separate: boolean) => {
    const count = (table: string, at: string, app: string, level: Level, event: string, n: number) =>
      [`INSERT INTO ${table} VALUES(?,?,?,?,'none',?)`, [at, app, level, event, n]] as const;
    const adoption = (at: string, channel: string, accounts: number) =>
      ["INSERT INTO daily_openzcad_adoption VALUES(?,?,1,?,1,1)", [at, channel, accounts]] as const;
    await db.batch(
      [
        count("daily_counts", yesterday, "openzcad", "basic", "api_request", 10),
        count("daily_counts", today, "openzcad", "basic", "api_request", 20),
        count("daily_counts", today, "openzcad", "optional", "workspace_opened", 3),
        count("daily_counts", today, "openfea", "basic", "api_request", 30),
        count("daily_counts", today, "openlattice3d", "optional", "workspace_opened", 4),
        count("daily_counts", day(90), "openzcad", "basic", "api_request", 999),
        snapshot("daily_census", yesterday, 40, [1, 12, 20, 9]),
        snapshot("daily_census", today, 41, [1, 13, 21, 9]),
        ...(separate
          ? [
              count("daily_counts_stable", today, "openzcad", "basic", "api_request", 100),
              count("daily_counts_stable", today, "openzcad", "optional", "workspace_opened", 5),
              count("daily_counts_stable", day(90), "openzcad", "basic", "api_request", 999),
              snapshot("daily_census_stable", today, 70),
              adoption(yesterday, "beta", 6),
              adoption(today, "beta", 7),
              adoption(today, "stable", 90),
            ]
          : []),
      ].map(([sql, values]) => db.prepare(sql).bind(...values)),
    );
  };
  type Read = { rows: { day: string; app: string; event: string; count: number }[]; census: { day: string; app: string; accounts: number }[]; adoption?: { day: string; app: string; accounts: number }[]; pendingMigrations?: string[] };
  /** What one read says, as short rows. */
  const reader = async (db: Db) => {
    const { readStats } = await import("../src/stats");
    return async (app: BuiltinApp | "all", level: Level, from = day(89)) => {
      const read = (await readStats(db, { from, to: today, app, level })) as unknown as Read;
      return {
        rows: read.rows.map((r) => [r.day, r.app, r.count]),
        census: read.census.map((r) => [r.day, r.app, r.accounts]),
        adoption: read.adoption?.map((r) => [r.day, r.app, r.accounts]),
        pending: read.pendingMigrations,
      };
    };
  };
  const nothing = { rows: [], census: [], adoption: undefined, pending: undefined };

  it("keeps Beta, Stable and the other apps apart, and all of them in all", async () => {
    const db = await database(MIGRATION_FILES);
    await seed(db, true);
    const read = await reader(db);
    const beta = [[yesterday, "openzcad", 10], [today, "openzcad", 20]],
      stable = [[today, "openzcad-stable", 100]],
      adoption = [[yesterday, "openzcad", 6], [today, "openzcad", 7]];
    expect(await read("openzcad", "basic")).toEqual({ ...nothing, rows: beta, adoption });
    expect(await read("openzcad-stable", "basic")).toEqual({ ...nothing, rows: stable, adoption: [[today, "openzcad-stable", 90]] });
    expect(await read("openfea", "basic")).toEqual({ ...nothing, rows: [[today, "openfea", 30]] });
    expect(await read("openlattice3d", "basic")).toEqual(nothing);
    expect(await read("all", "basic")).toEqual({
      ...nothing,
      rows: [beta[0], [today, "openfea", 30], beta[1], stable[0]],
      adoption: [...adoption, [today, "openzcad-stable", 90]],
    });

    const betaCensus = [[today, "openzcad", 41], [yesterday, "openzcad", 40]],
      stableCensus = [[today, "openzcad-stable", 70]];
    expect(await read("openzcad", "optional")).toEqual({ ...nothing, rows: [[today, "openzcad", 3]], census: betaCensus });
    expect(await read("openzcad-stable", "optional")).toEqual({ ...nothing, rows: [[today, "openzcad-stable", 5]], census: stableCensus });
    expect(await read("openfea", "optional")).toEqual(nothing);
    expect(await read("all", "optional")).toEqual({
      ...nothing,
      rows: [[today, "openlattice3d", 4], [today, "openzcad", 3], [today, "openzcad-stable", 5]],
      census: [...betaCensus, ...stableCensus],
    });
  });

  it("gives each app its own 90 days of snapshots", async () => {
    const db = await database(MIGRATION_FILES),
      read = await reader(db);
    await db.batch(
      Array.from({ length: 90 }, (_, ago) => ["daily_census", "daily_census_stable"].map((table) => snapshot(table, day(ago), 5)))
        .flat()
        .map(([sql, values]) => db.prepare(sql).bind(...values)),
    );
    const { census } = await read("all", "optional");
    for (const app of ["openzcad", "openzcad-stable"]) expect(census.filter((c) => c[1] === app)).toHaveLength(90);
  });

  it("applies the threshold and the missing-field rule to Stable's snapshots too", async () => {
    const db = await database(MIGRATION_FILES),
      { readStats } = await import("../src/stats");
    const add = async (at: string, activity: (number | null)[]) => {
      const [sql, values] = snapshot("daily_census_stable", at, 12, activity);
      await db.prepare(sql).bind(...values).run();
    };
    await add(yesterday, [null, null, null, null]);
    await add(today, [1, 6, 9, null]);
    const { census } = await readStats(db, { from: yesterday, to: today, app: "openzcad-stable", level: "optional" });
    // 9 of 12 would leave three accounts outside the count.
    expect(census[0]).toMatchObject({ app: "openzcad-stable", active7d: 6, active30d: null, idle90d: null });
    for (const key of ["active7d", "activityReported"]) expect(census[1]).not.toHaveProperty(key);
  });

  it("reads everything but Stable while migration 0007 is pending, and says so", async () => {
    const db = await database(without(CHANNELS, STABLE_APP));
    await seed(db, false);
    const read = await reader(db),
      pending = [CHANNELS];
    expect(await read("openzcad-stable", "basic")).toEqual({ ...nothing, pending });
    expect(await read("openzcad-stable", "optional")).toEqual({ ...nothing, pending });
    expect(await read("openzcad", "basic")).toEqual({ ...nothing, rows: [[yesterday, "openzcad", 10], [today, "openzcad", 20]], pending });
    expect(await read("all", "basic")).toMatchObject({ rows: { length: 3 }, pending });
    expect(await read("all", "optional")).toMatchObject({ rows: { length: 2 }, census: { length: 2 }, pending });
    expect(await read("openfea", "basic")).toEqual({ ...nothing, rows: [[today, "openfea", 30]] });
    // It is noticed as soon as it is applied, without a new deployment.
    await applyMigration(db, CHANNELS);
    expect(await read("openzcad-stable", "basic")).toEqual(nothing);
  });
});

describe("migration 0010", () => {
  const register = (db: Db, id: string, name: string, more: Partial<Record<"hosts" | "color" | "site_key" | "first_day", string>> = {}) =>
    db
      .prepare("INSERT INTO apps(id,name,site_key,hosts,color,created_at,first_day) VALUES(?,?,?,?,?,'2026-01-01T00:00:00Z',?)")
      .bind(id, name, more.site_key ?? "gl_00000000000000aa", more.hosts ?? "[]", more.color ?? "teal", more.first_day ?? null)
      .run();
  const issue = (db: Db, id: string, app: string | null, service: string | null) =>
    db
      .prepare(
        "INSERT INTO issues(id,source,fingerprint,app,service,category,severity,title,first_seen,last_seen,updated_at,status_at) VALUES(?1,'s',?1,?2,?3,'error','warning','t','a','a','a','a')",
      )
      .bind(id, app, service)
      .run();
  const visit = (db: Db, id: string, app: string) =>
    db
      .prepare("INSERT INTO visits(id,app,day,started,last,visitor,channel,source,browser,os,device) VALUES(?,?,?,0,60,'v','Direct','Direct','Chrome','Linux','desktop')")
      .bind(id, app, yesterday)
      .run();
  /** Every row of every table, so that nothing changes unseen. */
  const dump = async (db: Db) => {
    const { results } = await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE '%\\_cf\\_%' ESCAPE '\\' AND name NOT IN ('d1_migrations','sqlite_sequence')").all<{ name: string }>();
    return Object.fromEntries(await Promise.all(results.map(async ({ name }) => [name, (await db.prepare(`SELECT * FROM ${name}`).all<Record<string, unknown>>()).results] as const)));
  };
  const appsOf = (rows: Awaited<ReturnType<typeof dump>>) => Object.fromEntries(rows.apps!.map((a) => [a.id as string, a]));

  it("adds Stable, renames Beta and moves Stable's issues, and changes nothing else", async () => {
    const db = await database(before(STABLE_APP));
    await db.prepare("UPDATE apps SET hosts='[\"cad.example.com\"]', first_day='2026-12-01', detailed=1 WHERE id='openzcad'").run();
    await register(db, "shop", "OpenZCAD");
    await visit(db, "a", "openzcad");
    await db.prepare("INSERT INTO daily_counts VALUES(?,'openzcad','basic','api_request','none',7)").bind(today).run();
    await db.prepare("INSERT INTO daily_counts_stable VALUES(?,'openzcad','basic','api_request','none',8)").bind(today).run();
    const services: [string, string | null, string | null, string | null][] = [
      ["i1", "openzcad", "openzcad-stable", "openzcad-stable"],
      ["i2", "openzcad", "OpenZCAD-Stable-API", "openzcad-stable"],
      ["i3", "openzcad", "openzcad-stable_jobs", "openzcad-stable"],
      ["i4", "openzcad", "openzcad", "openzcad"],
      ["i5", "openzcad", "openzcad-api", "openzcad"],
      ["i6", "openzcad", "openzcad-stables", "openzcad"],
      ["i7", "openzcad", null, "openzcad"],
      // Assigned to another app on the Costs page.
      ["i8", "openfea", "openzcad-stable", "openfea"],
      ["i9", null, "blog", null],
    ];
    for (const [id, app, service] of services) await issue(db, id, app, service);

    const was = await dump(db);
    await applyMigration(db, STABLE_APP);
    const now = await dump(db),
      apps = appsOf(now);
    expect(apps["openzcad-stable"]).toEqual({
      id: "openzcad-stable", name: "OpenZCAD Stable", site_key: expect.stringMatching(SITE_KEY), hosts: "[]", color: "amber",
      collecting: 1, detailed: 0, builtin: 1, created_at: expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:]{8}Z$/), first_day: null,
    });
    expect(apps.openzcad).toEqual({ ...appsOf(was).openzcad, name: "OpenZCAD Beta" });
    // Another app that happens to have the old name is left alone.
    expect(apps.shop).toEqual(appsOf(was).shop);
    expect(now.issues!.map((i) => [i.id, i.app])).toEqual(services.map(([id, , , app]) => [id, app]));
    expect(now.issues!.map(({ app: _, ...i }) => i)).toEqual(was.issues!.map(({ app: _, ...i }) => i));
    // The next delivery files each of them under the app the migration chose.
    const { appFor } = await import("../src/sources/store");
    for (const [id, app, service, moved] of services) if (app === "openzcad" && service) expect(await appFor(db, service), id).toBe(moved);
    for (const table of Object.keys(was)) if (!["apps", "issues"].includes(table)) expect(now[table], table).toEqual(was[table]);
    expect(Object.keys(now)).toEqual(Object.keys(was));
  });

  it("keeps a name that was chosen for OpenZCAD", async () => {
    const db = await database(before(STABLE_APP));
    await db.prepare("UPDATE apps SET name='CAD preview' WHERE id='openzcad'").run();
    await applyMigration(db, STABLE_APP);
    expect(Object.values(appsOf(await dump(db))).map((a) => a.name)).toEqual(["OpenFEA", "OpenLattice3D", "CAD preview", "OpenZCAD Stable"]);
  });

  it("takes over an app that somebody already added as OpenZCAD Stable, with its visits", async () => {
    const db = await database(before(STABLE_APP));
    await register(db, "openzcad-stable", "Stable site", { hosts: '["stable.example.com"]', color: "pink", site_key: "gl_00000000000000bb", first_day: yesterday });
    await visit(db, "a", "openzcad-stable");
    const was = await dump(db);
    await applyMigration(db, STABLE_APP);
    const now = await dump(db);
    // The snippet on that site carries the key, so it must stay valid.
    expect(appsOf(now)["openzcad-stable"]).toEqual({ ...appsOf(was)["openzcad-stable"], builtin: 1 });
    expect(now.visits).toEqual(was.visits);
  });

  it("changes nothing when it runs again", async () => {
    const db = await database(MIGRATION_FILES);
    await db.prepare("UPDATE apps SET hosts='[\"stable.example.com\"]', name='Stable', collecting=0 WHERE id='openzcad-stable'").run();
    await issue(db, "i1", "openzcad-stable", "openzcad-stable");
    const once = await dump(db);
    await db.exec(migrationSql(STABLE_APP));
    expect(await dump(db)).toEqual(once);
  });
});

describe("migration 0011", () => {
  it("lets the built-in apps send nothing and other apps the Visits preset, in a form the code reads", async () => {
    const db = await database(MIGRATION_FILES.filter((f) => f < "0011"));
    await db.prepare("INSERT INTO apps(id,name,site_key,hosts,color,created_at,first_day) VALUES('shop','Shop','gl_00000000000000aa','[]','teal','2026-01-01T00:00:00Z','2026-02-01')").run();
    await applyMigration(db, "0011_counts.sql");
    const { listApps } = await import("../src/analytics/registry"),
      apps = await listApps(db);
    expect(apps.map((a) => [a.id, a.policy, a.policyVersion, a.pending, a.counted])).toEqual([
      ...["openfea", "openlattice3d", "openzcad", "openzcad-stable"].map((id) => [id, presetPolicy("none"), 1, null, false]),
      ["shop", presetPolicy("visits"), 1, null, false],
    ]);
  });
});

describe("the registry entry of Stable", () => {
  const origin = "https://glimpse.test";
  const client = async (db: Db) => {
    const [{ analyticsApi }, { appsApi }] = await Promise.all([import("../src/analytics/api"), import("../src/analytics/registry")]);
    const answer = async (response: Response) => ({ status: response.status, body: (await response.json()) as Record<string, unknown> });
    return {
      get: async (path: string) => answer(await analyticsApi(new Request(`${origin}/api/analytics/${path}`), db)),
      apps: async () => ((await (await appsApi(new Request(`${origin}/api/apps`), { DB: db })).json()) as { apps: AppConfig[] }).apps,
      post: async (path: string, body: unknown) =>
        answer(await appsApi(new Request(`${origin}/api/apps${path}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify(body) }), { DB: db })),
    };
  };
  const READS = ["report?app=", "event?name=signup&app=", "live?app=", "breakdown?dim=page&app="];

  it("is named as pending until 0010 is applied, while every other app works", async () => {
    const db = await database(without(STABLE_APP)),
      { get, apps, post } = await client(db);
    expect((await apps()).map((a) => a.id)).toEqual(["openfea", "openlattice3d", "openzcad"]);
    for (const path of READS) {
      expect(await get(`${path}openzcad-stable`), path).toEqual({ status: 503, body: LEDGER });
      expect((await get(`${path}openzcad`)).status).toBe(200);
      expect((await get(`${path}all`)).status).toBe(200);
      expect(await get(`${path}ghost`)).toEqual({ status: 404, body: { error: "Unknown app" } });
    }
    expect((await get("overview?from=" + today)).body.apps).toHaveLength(3);
    // The dashboard lists Stable before it has an entry, so its settings can be sent.
    expect(await post("/openzcad-stable", { action: "update", hosts: ["stable.example.com"] })).toEqual({ status: 503, body: LEDGER });
    expect(await post("/ghost", { action: "update", hosts: [] })).toEqual({ status: 404, body: { error: "App not found." } });

    await applyMigration(db, STABLE_APP);
    for (const path of READS) expect((await get(`${path}openzcad-stable`)).status, path).toBe(200);
    expect((await get("overview?from=" + today)).body.apps).toHaveLength(4);
    // Its entry came after the policies, so it has none, which collects nothing.
    const updated = await post("/openzcad-stable", { action: "update", hosts: ["stable.example.com"] });
    expect(updated).toMatchObject({ status: 200, body: { hosts: ["stable.example.com"], builtin: true, policy: presetPolicy("none"), policyVersion: 0, pending: null } });
    expect(await post("/openzcad-stable", { action: "policy", policy: presetPolicy("pages"), version: 0 })).toMatchObject({ status: 200, body: { policy: presetPolicy("pages"), policyVersion: 1, pending: null } });
    expect((await post("/openzcad-stable", { action: "delete", confirm: "openzcad-stable" })).status).toBe(409);
  });

  it("never goes to an app that somebody adds, before or after 0010", async () => {
    for (const files of [without(STABLE_APP), MIGRATION_FILES]) {
      const { post } = await client(await database(files));
      for (const name of ["OpenZCAD Stable", "openzcad-stable"]) expect((await post("", { name, hosts: [] })).body).toMatchObject({ name, builtin: false, id: expect.stringMatching(/^openzcad-stable-[23]$/) });
      expect((await post("", { name: "OpenZCAD", hosts: [] })).body.id).toBe("openzcad-2");
    }
  });
});

describe("cost groups", () => {
  it("name a Worker after its release only when its own name says which one it is", async () => {
    const db = await database(MIGRATION_FILES),
      { discover } = await import("../src/cloudflare/collect"),
      workers = ["openzcad", "openzcad-beta", "openzcad-stable", "openfea", "blog"].map((id) => ({ id }));
    const client = { list: async (path: string) => (path === "/workers/scripts" ? workers : []), accountRequest: async () => ({ result: { bindings: [] } }) };
    await discover(client as never, db, `${today}T00:00:00Z`);
    const { results } = await db.prepare("SELECT id, name, visibility FROM cf_apps WHERE id NOT IN ('shared','unassigned') ORDER BY id").all();
    expect(results).toEqual([
      { id: "blog", name: "blog", visibility: "unknown" },
      { id: "openfea", name: "OpenFEA", visibility: "public" },
      { id: "openzcad", name: "OpenZCAD", visibility: "public" },
      { id: "openzcad-beta", name: "OpenZCAD Beta", visibility: "public" },
      { id: "openzcad-stable", name: "OpenZCAD Stable", visibility: "public" },
    ]);
  });
});
