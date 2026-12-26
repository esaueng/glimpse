// Apps that bring their own list of events (src/events.ts), on a real local D1 and through the real
// entrypoints: what is approved counts, and nothing about the rest is stored.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { build } from "esbuild";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { parseFile, valuesOf, type EventRule, type GlimpseFile } from "../packages/glimpse/src/file";
import { APP_DAILY_LIMIT, type AppConfig, type AppLink, type LinkDecision } from "../src/analytics/contract";
import { decide, links, propose, send } from "../src/events";
import { applyMigration, applyMigrations, MIGRATION_FILES } from "./d1-migrations";

const MIGRATION = "0012_app_events.sql",
  APP = "openlattice3d",
  origin = "https://glimpse.test",
  issuer = "https://test.cloudflareaccess.com",
  lattice = parseFile(JSON.parse(readFileSync("test/fixtures/openlattice3d.glimpse.json", "utf8")))!,
  pairs = Object.entries(lattice.events).flatMap(([event, rule]) => valuesOf(rule).map((value) => [event, value, rule.purpose] as const)),
  now = new Date(),
  day = (ago: number) => new Date(now.getTime() - ago * 86400000).toISOString().slice(0, 10),
  today = day(0),
  /** `at` hours later. */
  later = (hours: number) => new Date(now.getTime() + hours * 3600000);
/** The app's list with other events added or replaced. */
const version = (events: Record<string, EventRule>, more: Partial<GlimpseFile> = {}): GlimpseFile => ({ ...lattice, notice: 3, ...more, events: { ...lattice.events, ...events } });
const slices: EventRule = { purpose: "usage", says: "How many layers you previewed", notice: 3, values: ["few", "many"] };

type Rpc = { record(v: unknown): Promise<void>; send(v: unknown): Promise<void>; propose(v: unknown): Promise<void> };
let mf: Miniflare, person: string, service: string, db: D1Database;
const rpc = async (worker = "lattice") => (await mf.getBindings<{ GLIMPSE: Rpc }>(worker)).GLIMPSE;
const optional = (event: string, bucket = "none") => ({ level: "optional", event, bucket });
const all = async <T = Record<string, unknown>>(sql: string, on = db) => (await on.prepare(sql).all<T>()).results;
const totals = async (on = db) =>
  Object.fromEntries((await all<{ k: string; count: number }>(`SELECT event||'/'||bucket AS k, count FROM daily_counts WHERE app='${APP}' AND level='optional' AND day='${today}' ORDER BY k`, on)).map((r) => [r.k, r.count]));
const link = async (at = now): Promise<AppLink> => (await links(db, APP, at)).get(APP)!;
const states = (l: AppLink, event: string) => Object.fromEntries(l.events.find((e) => e.event === event)!.values.map((v) => [v.value, v.state]));
const call = (path: string, body?: unknown, { token = person, to = "collector" } = {}) =>
  mf.dispatchFetch(`${origin}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "X-To": to, "Cf-Access-Jwt-Assertion": token, ...(body !== undefined && { Origin: origin, "Content-Type": "application/json" }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
/** Miniflare throws at once where a Worker would get a promise that fails. */
const refused = (run: () => Promise<void>, why?: string) => expect((async () => run())(), why).rejects;
const save = async (decision: Partial<LinkDecision> & Record<string, unknown>, status = 200) => {
  const response = await call(`/api/apps/${APP}`, { action: "events", ...decision });
  expect(response.status, JSON.stringify(decision)).toBe(status);
  return (await response.json()) as AppConfig & { error: string };
};
const listed = async (to = "collector") => {
  const response = await call("/mcp", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_apps" } }, { to, token: service });
  return (JSON.parse(((await response.json()) as { result: { content: { text: string }[] } }).result.content[0]!.text) as { apps: { id: string; eventsWaiting?: number }[] }).apps;
};

beforeAll(async () => {
  const keys = await generateKeyPair("RS256"),
    jwk = { ...(await exportJWK(keys.publicKey)), kid: "test", alg: "RS256" },
    sign = (claims: Record<string, unknown>, subject: string) =>
      new SignJWT(claims).setProtectedHeader({ alg: "RS256", kid: "test" }).setIssuer(issuer).setAudience("dashboard").setSubject(subject).setIssuedAt().setExpirationTime("10m").sign(keys.privateKey);
  person = await sign({}, "test");
  service = await sign({ common_name: "automation.access" }, "");
  const bundle = await build({ entryPoints: ["src/index.ts"], bundle: true, write: false, format: "esm", platform: "neutral", external: ["cloudflare:workers"] });
  const glimpse = (name: string, database: string) => ({
      name,
      modules: true,
      script: bundle.outputFiles[0]!.text,
      compatibilityDate: "2026-10-15",
      compatibilityFlags: ["nodejs_compat"],
      d1Databases: { DB: database },
      bindings: { ACCESS_ISSUER: issuer, ACCESS_AUD: "dashboard" },
      serviceBindings: { ASSETS: () => new Response("asset") },
      outboundService: () => new Response(JSON.stringify({ keys: [jwk] }), { headers: { "Content-Type": "application/json" } }),
    }),
    app = (name: string, collector: string, entrypoint: string) => ({
      name,
      modules: true,
      script: "export default { fetch: () => new Response(null) }",
      compatibilityDate: "2026-10-15",
      serviceBindings: { GLIMPSE: { name: collector, entrypoint } },
    });
  mf = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          name: "door",
          modules: true,
          script: 'export default { fetch: (request, env) => env[request.headers.get("X-To")].fetch(request) }',
          compatibilityDate: "2026-10-15",
          serviceBindings: { collector: "collector", early: "early" },
        },
        glimpse("collector", "db"),
        glimpse("early", "early-db"),
        app("lattice", "collector", "OpenLattice3DIngest"),
        app("cad", "collector", "OpenZCADIngest"),
        app("stable", "collector", "OpenZCADStableIngest"),
        app("fea", "collector", "OpenFEAIngest"),
        app("early-lattice", "early", "OpenLattice3DIngest"),
        app("early-fea", "early", "OpenFEAIngest"),
      ],
    }),
  );
  db = (await mf.getD1Database("DB", "collector")) as unknown as D1Database;
  await applyMigrations(db);
}, 30000);
afterAll(() => mf?.dispose());

/** As the migration leaves it. */
let seed: Record<string, unknown>[] | undefined;
beforeEach(async () => {
  seed ??= await all("SELECT * FROM approvals");
  await db.batch([
    ...["app_files", "approvals", "daily_counts", "daily_counts_stable"].map((table) => db.prepare(`DELETE FROM ${table}`)),
    db.prepare("INSERT INTO approvals(app,event,value,purpose,allowed,decided_at) SELECT value->>0, value->>1, value->>2, value->>3, 1, 'seed' FROM json_each(?)").bind(JSON.stringify(seed.map((r) => [r.app, r.event, r.value, r.purpose]))),
  ]);
});

describe("migration 0012", () => {
  it("approves exactly what OpenLattice3D's list holds, and nothing of another app", async () => {
    expect(pairs).toHaveLength(36);
    expect(seed!.map((r) => [r.app, r.event, r.value, r.purpose, r.allowed].join(" ")).sort()).toEqual(pairs.map((p) => [APP, ...p, 1].join(" ")).sort());
  });

  // One database: first with the new Worker and the old schema, then with both.
  it("can be applied after the deployment: counts go on, and what needs it says so", async () => {
    const early = (await mf.getD1Database("DB", "early")) as unknown as D1Database,
      app = await rpc("early-lattice");
    await applyMigrations(early, MIGRATION_FILES.filter((f) => f < MIGRATION));
    await early.batch(
      [
        ["daily_counts", day(1), "openzcad", "basic", "api_request", "none", 7],
        ["daily_counts", day(1), "openfea", "optional", "solver_completed", "none", 3],
        ["daily_counts", day(40), APP, "optional", "feature_category", "other", 2],
        ["daily_counts_stable", day(1), "openzcad", "optional", "workspace_opened", "none", 5],
      ].map(([table, ...values]) => early.prepare(`INSERT INTO ${table} VALUES(?,?,?,?,?,?)`).bind(...values)),
    );
    await app.record(optional("export_completed"));
    await app.record(optional("feature_category", "other"));
    await app.record({ level: "basic", event: "api_request", bucket: "none" });
    await refused(() => app.record(optional("invented"))).toThrow("Invalid metric");
    // The app's server hears that a new message was not kept; it does not look like a success.
    await refused(() => app.send([["export_completed", "none", "usage", 1]])).toThrow("no such table");
    await refused(() => app.propose(lattice)).toThrow("no such table");

    const apps = async () => ((await (await call("/api/apps", undefined, { to: "early" })).json()) as { apps: AppConfig[] }).apps;
    expect((await apps()).map((a) => a.link)).toEqual([null, null, null, null]);
    const response = await call(`/api/apps/${APP}`, { action: "events", file: "0".repeat(64) }, { to: "early" });
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ missingMigrations: [MIGRATION] });
    for (const a of await listed("early")) expect(a).not.toHaveProperty("eventsWaiting");
    expect((await call(`/api/stats?level=optional&app=${APP}`, undefined, { to: "early" })).status).toBe(200);

    const tables = (await all<{ name: string }>("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE '\\_cf%' ESCAPE '\\' AND name NOT LIKE 'sqlite%' AND name<>'d1_migrations'", early)).map((t) => t.name),
      dump = async () => JSON.stringify(await Promise.all(tables.map((t) => all(`SELECT * FROM ${t}`, early)))),
      schema = () => all("SELECT name, sql FROM sqlite_master WHERE name NOT IN ('app_files','approvals','sqlite_autoindex_app_files_1','d1_migrations','sqlite_autoindex_d1_migrations_1') ORDER BY name", early),
      was = [await dump(), await schema()];
    expect(tables).toEqual(expect.arrayContaining(["daily_counts", "daily_counts_stable", "apps", "policies"]));
    await applyMigration(early, MIGRATION);
    expect([await dump(), await schema()]).toEqual(was);

    // The same isolate uses it at once.
    await app.record(optional("export_completed"));
    await app.record(optional("feature_category", "other"));
    await app.send([["export_completed", "none", "usage", 3]]);
    await app.propose(lattice);
    await (await rpc("early-fea")).record(optional("solver_completed"));
    expect(await totals(early)).toEqual({ "export_completed/none": 5, "feature_category/other": 1 });
    expect((await apps()).find((a) => a.id === APP)!.link).toMatchObject({ name: "OpenLattice3D", unseen: true });
    expect((await listed("early")).find((a) => a.id === APP)!.eventsWaiting).toBe(0);
  });

  it("leaves the Worker from before it working, which writes to the same totals", async () => {
    // What record() did until then, for an app and a value that nobody approved here.
    const old = "INSERT INTO daily_counts(day,app,level,event,bucket,count) VALUES(?,?,?,?,?,1) ON CONFLICT(day,app,level,event,bucket) DO UPDATE SET count=count+1";
    await send(db, APP, [["export_completed", "none", "usage", 2]], now);
    await db.prepare(old).bind(today, APP, "optional", "export_completed", "none").run();
    await db.prepare(old).bind(today, APP, "optional", "feature_category", "other").run();
    expect(await totals()).toEqual({ "export_completed/none": 3, "feature_category/other": 1 });
  });
});

describe("counting", () => {
  it("adds what is approved to the totals of the day, and leaves no trace of the rest", async () => {
    const app = await rpc();
    await app.send([
      ["export_completed", "none", "usage", 2],
      ["lattice_cells", "1k_10k", "usage", 1],
      ["secret_plan", "none", "usage", 5],
      ["lattice_cells", "gte_1m", "usage", 5],
      // Approved, but people were told another purpose.
      ["export_failed", "none", "usage", 5],
    ]);
    await app.send([["export_completed", "none", "usage", 20]]);
    expect(await totals()).toEqual({ "export_completed/none": 22, "lattice_cells/1k_10k": 1 });
    const everything = await Promise.all(
      (await all<{ name: string }>("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE '\\_cf%' ESCAPE '\\'")).map((t) => all(`SELECT * FROM ${t.name}`)),
    );
    expect(JSON.stringify(everything)).toContain("lattice_cells");
    for (const word of ["secret_plan", "gte_1m"]) expect(JSON.stringify(everything)).not.toContain(word);
    // The dashboard reads them like the ones from before.
    const { rows } = (await (await call(`/api/stats?level=optional&app=${APP}&from=${today}&to=${today}`)).json()) as { rows: { event: string; count: number }[] };
    expect(rows.map((r) => [r.event, r.count])).toEqual([["export_completed", 22], ["lattice_cells", 1]]);
  });

  it("refuses a message that is not in the agreed form, whole", async () => {
    const good = ["export_completed", "none", "usage", 1],
      app = await rpc();
    for (const [name, items] of Object.entries({
      nothing: undefined,
      "no list": { 0: good, length: 1 },
      "51 items": Array.from({ length: 51 }, (_, i) => [`e${i}`, "none", "usage", 1]),
      "the same twice": [good, good],
      "the same for two purposes": [good, ["export_completed", "none", "performance", 1]],
      zero: [good, ["generation_completed", "none", "usage", 0]],
      "too often": [good, ["generation_completed", "none", "usage", 21]],
      half: [good, ["generation_completed", "none", "usage", 1.5]],
      text: [good, ["generation_completed", "none", "usage", "1"]],
      "one too few": [good, ["generation_completed", "none", "usage"]],
      "one too many": [good, ["generation_completed", "none", "usage", 1, "me"]],
      "a sentence": [good, ["generation completed", "none", "usage", 1]],
      "no purpose": [good, ["generation_completed", "none", "marketing", 1]],
      gap: [good, , ["generation_completed", "none", "usage", 1]],
    }))
      await refused(() => app.send(items), name).toThrow("Invalid items");
    expect(await totals()).toEqual({});
    await app.send([]);
    await app.send(Array.from({ length: 50 }, (_, i) => (i ? [`e${i}`, "none", "usage", 1] : [...good.slice(0, 3), 20])));
    expect(await totals()).toEqual({ "export_completed/none": 20 });
  });

  it("stops at the daily limit of the app, and goes on the next day", async () => {
    const add = (app: string, level: string, event: string, count: number) => db.prepare("INSERT INTO daily_counts VALUES(?,?,?,?,'none',?)").bind(today, app, level, event, count).run(),
      one = [["generation_completed", "none", "usage", 1]];
    await add(APP, "optional", "export_completed", APP_DAILY_LIMIT - 1);
    await add(APP, "basic", "api_request", 1_000_000);
    await add("openfea", "optional", "export_completed", 1_000_000);
    await send(db, APP, one, now);
    await send(db, APP, one, now);
    expect(await totals()).toEqual({ "export_completed/none": APP_DAILY_LIMIT - 1, "generation_completed/none": 1 });
    // The owner sees it, on that day only.
    await propose(db, APP, lattice, now);
    expect((await link()).full).toBe(true);
    expect((await listed()).find((a) => a.id === APP)).toMatchObject({ dailyLimitReached: true });
    expect((await links(db, APP, later(24))).get(APP)!.full).toBe(false);
    await send(db, APP, one, later(24));
    expect(await all("SELECT day, count FROM daily_counts WHERE event='generation_completed' ORDER BY day")).toEqual([{ day: today, count: 1 }, { day: day(-1), count: 1 }]);
  });

  it("adds up messages that arrive together", async () => {
    const app = await rpc();
    await Promise.all(Array.from({ length: 12 }, () => app.send([["export_completed", "none", "usage", 2], ["error_worker", "none", "diagnostics", 1]])));
    expect(await totals()).toEqual({ "error_worker/none": 12, "export_completed/none": 24 });
  });

  it("holds the older call of OpenLattice3D to the same approvals, and no other app or level", async () => {
    const app = await rpc();
    await propose(db, APP, lattice, now);
    await save({ file: (await link()).file, stop: ["export_completed"] });
    await app.record(optional("export_completed"));
    await app.record(optional("feature_category", "other"));
    await app.record(optional("feature_category", "measure"));
    expect(await totals()).toEqual({ "feature_category/measure": 1 });
    await app.record({ level: "basic", event: "api_request", bucket: "none" });
    for (const name of ["cad", "stable", "fea"]) for (let i = 0; i < 2; i++) await (await rpc(name)).record(optional("export_completed"));
    const row = { day: today, event: "export_completed", bucket: "none", level: "optional", count: 2 };
    expect(await all("SELECT * FROM daily_counts WHERE event<>'feature_category' ORDER BY app")).toEqual([
      { ...row, app: "openfea" },
      { ...row, app: APP, level: "basic", event: "api_request", count: 1 },
      { ...row, app: "openzcad" },
    ]);
    expect(await all("SELECT * FROM daily_counts_stable")).toEqual([{ ...row, app: "openzcad" }]);
    // Only OpenLattice3D has the new calls.
    for (const name of ["cad", "stable", "fea"]) await refused(async () => (await rpc(name)).send([["export_completed", "none", "usage", 1]])).toThrow();
  });
});

describe("the app's list", () => {
  it("is kept once per version, whatever the order of its keys, and written once an hour at most", async () => {
    await db.exec("CREATE TABLE writes(n INTEGER);");
    for (const on of ["INSERT", "UPDATE"]) await db.exec(`CREATE TRIGGER t_${on} AFTER ${on} ON app_files BEGIN INSERT INTO writes VALUES(1); END;`);
    try {
      const start = new Date("2026-12-20T10:05:00Z"),
        turned = Object.fromEntries(Object.entries({ ...lattice, events: Object.fromEntries(Object.entries(lattice.events).reverse()) }).reverse());
      for (const minutes of [0, 1, 20, 54]) await propose(db, APP, minutes % 2 ? turned : lattice, new Date(start.getTime() + minutes * 60000));
      expect(await all("SELECT count(*) AS n FROM writes")).toEqual([{ n: 1 }]);
      await propose(db, APP, turned, new Date("2026-12-20T11:00:00Z"));
      // Another isolate's clock may be behind.
      await propose(db, APP, lattice, start);
      expect(await all("SELECT count(*) AS n FROM writes")).toEqual([{ n: 2 }]);
      expect(await all("SELECT app, first_seen, last_seen, reviewed_at FROM app_files")).toEqual([
        { app: APP, first_seen: "2026-12-20T10:00:00Z", last_seen: "2026-12-20T11:00:00Z", reviewed_at: null },
      ]);
      const { createHash } = await import("node:crypto"),
        sorted = (v: unknown): unknown => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted((v as Record<string, unknown>)[k])])) : v);
      expect((await link()).file).toBe(createHash("sha256").update(JSON.stringify(sorted(lattice))).digest("hex"));
      // In the order in which the app gives them.
      expect((await link()).events.map((e) => e.event)).toEqual(Object.keys(lattice.events));
    } finally {
      await db.exec("DROP TRIGGER t_INSERT;");
      await db.exec("DROP TRIGGER t_UPDATE;");
      await db.exec("DROP TABLE writes;");
    }
  });

  it("is checked again when it arrives, and belongs to the app that sends it", async () => {
    const app = await rpc();
    await refused(() => app.propose({ ...lattice, app: "openfea" })).toThrow("not of openlattice3d");
    await refused(() => app.propose({ ...lattice, email: "x" })).toThrow('Unknown entry "email"');
    await refused(() => app.propose(version({ slices: { ...slices, says: "x".repeat(161) } }))).toThrow("needs a sentence");
    // A gap in a list would be stored as null.
    await refused(() => app.propose({ ...lattice, never: ["Your models", , "Your files"] })).toThrow('"never"');
    for (const nothing of [undefined, null, "{}"]) await refused(() => app.propose(nothing)).toThrow("Invalid glimpse.json");
    expect(await all("SELECT * FROM app_files")).toEqual([]);
    expect(await link()).toBeUndefined();
  });

  it("shows what each value is and how often it counted in 30 days", async () => {
    const add = (ago: number, event: string, bucket: string, count: number) => db.prepare("INSERT INTO daily_counts VALUES(?,?,'optional',?,?,?)").bind(day(ago), APP, event, bucket, count).run();
    await add(0, "lattice_cells", "lt_1k", 2);
    await add(29, "lattice_cells", "lt_1k", 3);
    await add(30, "lattice_cells", "lt_1k", 100);
    await add(1, "export_completed", "none", 4);
    await (await rpc()).propose(lattice);
    const apps = ((await (await call("/api/apps")).json()) as { apps: AppConfig[] }).apps,
      shown = apps.find((a) => a.id === APP)!.link!;
    expect(apps.filter((a) => a.link).map((a) => a.id)).toEqual([APP]);
    expect(shown).toMatchObject({ unseen: true, warnings: [], others: [], name: lattice.name, notice: 2, purposes: lattice.purposes, never: lattice.never });
    expect(shown.seen).toMatch(/^\d{4}-\d\d-\d\dT\d\d:00:00Z$/);
    expect(shown.events.find((e) => e.event === "lattice_cells")).toEqual({
      event: "lattice_cells",
      purpose: "usage",
      says: "How many unit cells a lattice has, in four ranges",
      notice: 2,
      ranges: { lt_1k: 1000, "1k_10k": 10000, "10k_100k": 100000, gte_100k: null },
      unit: "unit cells",
      values: [["lt_1k", 5], ["1k_10k", 0], ["10k_100k", 0], ["gte_100k", 0]].map(([value, count]) => ({ value, count, state: "counted" })),
    });
    expect(shown.events.find((e) => e.event === "export_completed")!.values).toEqual([{ value: "none", state: "counted", count: 4 }]);
    expect(shown.events.flatMap((e) => e.values.filter((v) => v.state !== "counted"))).toEqual([]);
  });

  it("lets two versions of the app run at once, and follows the one in use", async () => {
    const next = version({ slices, feature_category: { ...lattice.events.feature_category!, values: ["create", "import", "export", "repair"] } }),
      { error_worker: _, ...rest } = next.events;
    await propose(db, APP, lattice, now);
    const first = await link();
    expect(first.unseen).toBe(true);
    await save({ file: first.file });
    await propose(db, APP, { ...next, events: rest }, new Date(now.getTime() + 1));
    // In the same hour, the one that came later is the new one, also when the old one is still there.
    await propose(db, APP, lattice, new Date(now.getTime() + 2));
    const second = await link();
    expect(second.file).not.toBe(first.file);
    expect(second).toMatchObject({ unseen: true, notice: 3, warnings: [], others: ["error_worker"] });
    expect(states(second, "slices")).toEqual({ few: "waiting", many: "waiting" });
    expect(states(second, "feature_category")).toEqual({ create: "counted", import: "counted", export: "counted", repair: "waiting" });
    expect((await listed()).map((a) => [a.id, a.eventsWaiting])).toEqual([["openfea", undefined], [APP, 2], ["openzcad", undefined], ["openzcad-stable", undefined]]);
    // Both send: the old one what only it knows, the new one what still waits.
    await send(db, APP, [["error_worker", "none", "diagnostics", 1], ["feature_category", "measure", "usage", 1]], now);
    await send(db, APP, [["slices", "few", "usage", 1], ["feature_category", "repair", "usage", 1], ["feature_category", "create", "usage", 1]], now);
    expect(await totals()).toEqual({ "error_worker/none": 1, "feature_category/create": 1, "feature_category/measure": 1 });

    // Back to the old version: from the next hour on it is the one in use, and nobody has to look again.
    await save({ file: second.file, allow: { slices: ["few"] }, leave: { slices: ["many"] } });
    await propose(db, APP, lattice, later(1));
    expect(await link()).toMatchObject({ file: first.file, unseen: false, others: ["slices"], warnings: expect.arrayContaining([expect.stringContaining("It can only go up")]) });
  });

  it("warns about what changed without a new notice, against the version somebody looked at", async () => {
    await propose(db, APP, lattice, now);
    await save({ file: (await link()).file });
    // Nobody saw this one, so it is not what the next one is compared with.
    await propose(db, APP, version({ export_completed: { ...lattice.events.export_completed!, says: "That you saved a file" } }, { notice: 2 }), later(1));
    expect((await link()).warnings).toEqual([expect.stringContaining('"export_completed" has another sentence')]);
    await propose(db, APP, version({ export_completed: { ...lattice.events.export_completed!, says: "That you saved a file", notice: 3 } }), later(2));
    // People are asked again, and whoever approves should know too.
    expect(await link()).toMatchObject({ warnings: [], changed: ["export_completed"] });
  });

  it("keeps a warning until a person says that the list looks right, whatever else is decided", async () => {
    await propose(db, APP, lattice, now);
    await save({ file: (await link()).file });
    const { export_completed, operation_latency } = lattice.events,
      altered = { slices, export_completed: { ...export_completed!, says: "That you saved a file" }, operation_latency: { ...operation_latency!, unit: "s", notice: 3 } };
    await propose(db, APP, version(altered), later(1));
    const { file, warnings } = await link(),
      still = { unseen: true, warnings, changed: ["operation_latency"] };
    expect(warnings).toEqual([expect.stringContaining('"export_completed" has another sentence')]);
    expect((await save({ file, allow: { slices: ["few", "many"] } })).link).toMatchObject(still);
    expect((await save({ file, stop: ["error_worker"], erase: ["error_worker"] })).link).toMatchObject(still);
    expect((await save({ file })).link).toMatchObject({ unseen: false, warnings: [], changed: [] });
  });

  it("compares with every version since the last look, because people agreed to those too", async () => {
    await propose(db, APP, lattice, now);
    await save({ file: (await link()).file });
    const saved = { ...lattice.events.export_completed!, says: "That you saved a file", notice: 3 };
    await propose(db, APP, version({ slices, export_completed: saved }), later(1));
    const second = await link();
    await save({ file: second.file, allow: { slices: ["few", "many"] } });
    // The third says something else about both, and asks nobody who said yes to the second.
    await propose(db, APP, version({ slices: { ...slices, says: "Every slice" }, export_completed: { ...saved, says: "Every file" } }), later(2));
    const third = await link();
    expect(third.warnings).toEqual([expect.stringMatching(/"export_completed" has another sentence.* notice 4 /), expect.stringMatching(/"slices" has another sentence.* notice 4 /)]);
    expect(third).toMatchObject({ unseen: true, changed: [] });
    // A decision about the second version says nothing about the third.
    await save({ file: second.file });
    expect((await link()).warnings).toHaveLength(2);
    expect((await save({ file: third.file })).link).toMatchObject({ unseen: false, warnings: [], changed: [] });
  });

  it("asks again for everything of an event that gets another purpose", async () => {
    await propose(db, APP, version({ project_size: { ...lattice.events.project_size!, purpose: "performance", notice: 3 } }), now);
    const moved = await link();
    expect(new Set(Object.values(states(moved, "project_size")))).toEqual(new Set(["waiting"]));
    // The version from before still counts, and this is where that shows.
    expect(moved.others).toEqual(["project_size"]);
    await send(db, APP, [["project_size", "lt_1mib", "performance", 1], ["export_completed", "none", "usage", 1]], now);
    await send(db, APP, [["project_size", "1_10mib", "usage", 1]], now);
    expect(await totals()).toEqual({ "export_completed/none": 1, "project_size/1_10mib": 1 });
  });
});

describe("a decision", () => {
  const file = async (events: Record<string, EventRule> = { slices }) => {
    await propose(db, APP, version(events), now);
    return (await link()).file;
  };
  const both = [["slices", "few", "usage", 1], ["slices", "many", "usage", 1]];

  it("counts from the next message on, only what is named, and never what came before", async () => {
    const hash = await file(),
      app = await rpc();
    await app.send(both);
    const saved = await save({ file: hash, allow: { slices: ["few"] } });
    expect(saved.link).toMatchObject({ file: hash, unseen: false });
    expect(states(saved.link!, "slices")).toEqual({ few: "counted", many: "waiting" });
    expect(await totals()).toEqual({});
    await app.send(both);
    expect(states((await save({ file: hash, leave: { slices: ["many"] } })).link!, "slices")).toEqual({ few: "counted", many: "left out" });
    await app.send(both);
    expect(await totals()).toEqual({ "slices/few": 2 });
    // Nothing else moved.
    expect(await all("SELECT count(*) AS n FROM approvals WHERE allowed=1 AND decided_at='seed'")).toEqual([{ n: 36 }]);
  });

  it("stops an event for every version and purpose, and can count it again", async () => {
    const hash = await file({ slices, project_size: { ...lattice.events.project_size!, purpose: "performance", notice: 3 } });
    await save({ file: hash, allow: { project_size: ["lt_1mib"] } });
    const sent = [["project_size", "1_10mib", "usage", 1], ["export_completed", "none", "usage", 1]];
    await send(db, APP, sent, now);
    const stopped = await save({ file: hash, stop: ["project_size"] });
    expect(states(stopped.link!, "project_size").lt_1mib).toBe("left out");
    expect(stopped.link!.others).toEqual([]);
    await send(db, APP, sent, now);
    await send(db, APP, [["project_size", "lt_1mib", "performance", 1]], now);
    expect(await totals()).toEqual({ "export_completed/none": 2, "project_size/1_10mib": 1 });
    await save({ file: hash, allow: { project_size: ["lt_1mib"] } });
    await send(db, APP, [["project_size", "lt_1mib", "performance", 1]], now);
    expect((await totals())["project_size/lt_1mib"]).toBe(1);
  });

  it("deletes the totals of an event only when none of it counts any more, or changes nothing at all", async () => {
    const hash = await file(),
      add = (at: string, app: string, level: string, event: string, bucket: string) => db.prepare("INSERT INTO daily_counts VALUES(?,?,?,?,?,1)").bind(at, app, level, event, bucket).run();
    await add(day(60), APP, "optional", "feature_category", "other");
    await add(today, APP, "optional", "feature_category", "create");
    await add(today, APP, "optional", "export_completed", "none");
    await add(today, APP, "basic", "api_request", "none");
    await add(today, "openfea", "optional", "feature_category", "create");
    const before = [await all("SELECT * FROM daily_counts"), await all("SELECT * FROM approvals"), await all("SELECT * FROM app_files")];
    expect((await save({ file: hash, erase: ["feature_category"] }, 400)).error).toBe("Stop an event before you delete its totals.");
    // Three of four values, and another event that would have been fine: all or nothing.
    await save({ file: hash, stop: ["export_completed"], leave: { feature_category: ["create", "import", "export"] }, erase: ["export_completed", "feature_category"] }, 400);
    expect([await all("SELECT * FROM daily_counts"), await all("SELECT * FROM approvals"), await all("SELECT * FROM app_files")]).toEqual(before);
    await save({ file: hash, stop: ["feature_category", "api_request"], erase: ["feature_category", "api_request"] });
    expect(await all("SELECT app, level, event FROM daily_counts ORDER BY app, level")).toEqual([
      { app: "openfea", level: "optional", event: "feature_category" },
      { app: APP, level: "basic", event: "api_request" },
      { app: APP, level: "optional", event: "export_completed" },
    ]);
  });

  it("is safe when messages and other decisions arrive at the same moment", async () => {
    const hash = await file(),
      app = await rpc();
    await save({ file: hash, allow: { slices: ["few", "many"] } });
    await Promise.all([...Array.from({ length: 10 }, () => app.send(both)), save({ file: hash, stop: ["slices"], erase: ["slices"] }), ...Array.from({ length: 10 }, () => app.send(both))]);
    // Whatever came first, nothing is left and nothing comes back.
    expect(await totals()).toEqual({});
    for (let i = 0; i < 5; i++) {
      const [erased] = await Promise.all([
        call(`/api/apps/${APP}`, { action: "events", file: hash, stop: ["slices"], erase: ["slices"] }),
        call(`/api/apps/${APP}`, { action: "events", file: hash, allow: { slices: ["few", "many"] } }),
        app.send(both),
      ]);
      expect(erased.status).toBe(200);
      // One of the two decisions was last, as a whole.
      const { few, many } = states(await link(), "slices");
      expect(few).toBe(many);
      if (few === "left out") expect(await totals()).toEqual({});
    }
  });

  it("is bound to the version that was shown", async () => {
    const hash = await file();
    expect((await save({ file: "0".repeat(64), allow: { slices: ["few"] } }, 409)).error).toContain("Reload the page");
    // The app moved on meanwhile: the decision is about the texts that the person read.
    await propose(db, APP, version({ slices: { ...slices, purpose: "performance" } }), later(1));
    const { link: shown } = await save({ file: hash, allow: { slices: ["few"] } });
    expect(shown).toMatchObject({ unseen: true });
    expect(states((await link())!, "slices")).toEqual({ few: "waiting", many: "waiting" });
    await send(db, APP, [["slices", "few", "usage", 1]], now);
    await send(db, APP, [["slices", "few", "performance", 1]], now);
    expect(await totals()).toEqual({ "slices/few": 1 });
  });

  it("explains what is wrong, and then saves nothing", async () => {
    const hash = await file(),
      was = await all("SELECT * FROM approvals"),
      error = async (decision: Record<string, unknown>) => (await save({ file: hash, ...decision }, 400)).error;
    expect(await error({ file: undefined })).toContain("Say which version");
    expect(await error({ allow: { slices: ["few"], invented: ["none"] } })).toBe('"invented" is not in this list.');
    expect(await error({ allow: { constructor: ["none"] } })).toBe('"constructor" is not in this list.');
    expect(await error({ allow: { slices: ["few", "none"] } })).toBe('"slices" does not have the value "none" in this list.');
    expect(await error({ allow: { slices: ["few"] }, leave: { slices: ["few"] } })).toContain("Decide once");
    expect(await error({ allow: { slices: ["few"] }, stop: ["slices"] })).toContain("Decide once");
    for (const allow of [["slices"], { slices: "few" }, { slices: [{ toString: 1 }] }, "slices", null]) expect(await error({ allow })).toBe("Send a list of values for each event.");
    for (const names of ["slices", [1], ["a b"], null]) for (const field of ["stop", "erase"]) expect(await error({ [field]: names })).toBe("Send the names of events as a list.");
    expect(await error({ values: [] })).toBe('Unknown field "values".');
    expect(await all("SELECT * FROM approvals")).toEqual(was);
    expect((await link()).unseen).toBe(true);
    await expect(decide(db, "openfea", { file: hash }, now)).rejects.toMatchObject({ status: 409 });
  });

  it("is a person's: a service token reads what waits and decides nothing", async () => {
    const hash = await file(),
      was = await all("SELECT * FROM approvals");
    const response = await call(`/api/apps/${APP}`, { action: "events", file: hash, allow: { slices: ["few"] } }, { token: service });
    expect(response.status).toBe(403);
    expect(await all("SELECT * FROM approvals")).toEqual(was);
    expect((await listed()).find((a) => a.id === APP)!.eventsWaiting).toBe(1);
    expect((await link()).unseen).toBe(true);
    // What a person left out no longer waits.
    await save({ file: hash, leave: { slices: ["few", "many"] } });
    expect((await listed()).find((a) => a.id === APP)!.eventsWaiting).toBe(0);
  });
});
