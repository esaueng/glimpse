import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { readJsonConfig } from "./json-config";
import { firstKeptDay, SMALL_GROUP } from "../src/analytics/contract";
import { COLLECT_CRON, CRONS, forgetVisitors, mergeRare, RETENTION_CRON, retain, retainCounts, retainWeb, runScheduled } from "../src/schedule";
import { RETENTION_SOURCE } from "../src/cloudflare/model";
import { applyMigration, applyMigrations, MIGRATION_FILES } from "./d1-migrations";

describe("scheduled triggers", () => {
  it("dispatches on exactly the crons configured in wrangler.jsonc", () => {
    const config = readJsonConfig("wrangler.jsonc") as {
      triggers?: { crons?: string[] };
    };
    const configured = config.triggers?.crons ?? [];
    expect([...configured].sort()).toEqual([...CRONS].sort());
    expect(configured).toContain(COLLECT_CRON);
    expect(configured).toContain(RETENTION_CRON);
    expect(new Set(configured).size).toBe(configured.length);
  });
});

describe("web analytics retention", () => {
  const now = new Date("2026-12-22T03:31:00Z"),
    WEB = "0008_web_analytics.sql",
    FIRST = "0009_first_visit.sql",
    CHANNELS = "0007_openzcad_channels.sql",
    STABLE_APP = "0010_openzcad_stable_app.sql",
    COUNTS = "0011_counts.sql",
    APP_EVENTS = "0012_app_events.sql";
  let mf: Miniflare, db: Awaited<ReturnType<Miniflare["getD1Database"]>>;
  const env = () => ({ DB: db }) as never;
  const day = (ago: number) => new Date(now.getTime() - ago * 86400000).toISOString().slice(0, 10);
  const add = (id: string, ago: number, detailed: 0 | 1) =>
    db.batch([
      db
        .prepare("INSERT INTO visits(id,app,day,started,last,visitor,channel,source,browser,os,device,detailed,person,language,screen,version,region) VALUES(?1,'openfea',?2,0,0,'v','Direct','Direct','Chrome','Linux','Desktop',?3,?4,?4,?4,?4,?4)")
        .bind(id, day(ago), detailed, detailed ? "x" : null),
      // A basic event from before the opt-in, and one at the visit's own level.
      db.prepare("INSERT INTO events(app,day,hour,visit,visitor,name) VALUES('openfea',?,0,?,'v','pageview')").bind(day(ago), id),
      db.prepare("INSERT INTO events(app,day,hour,visit,visitor,name,detailed,at,props,person) VALUES('openfea',?1,0,?2,'v','Click',?3,?4,?5,?5)").bind(day(ago), id, detailed, detailed ? 1 : null, detailed ? "{}" : null),
    ]);
  const visits = async () => (await db.prepare("SELECT id FROM visits ORDER BY id").all<{ id: string }>()).results.map((r: { id: string }) => r.id);
  const heartbeat = () => db.prepare("SELECT * FROM cf_coverage WHERE source=?").bind(RETENTION_SOURCE).first<Record<string, string>>();

  beforeAll(async () => {
    mf = new Miniflare(convertV4MiniflareOptions({ modules: true, script: "export default {}", compatibilityDate: "2026-10-15", d1Databases: ["DB"] }));
    db = await mf.getD1Database("DB");
    await applyMigrations(db, MIGRATION_FILES.filter((f) => ![CHANNELS, WEB, FIRST, STABLE_APP, COUNTS, APP_EVENTS].includes(f)));
  }, 30000);
  afterAll(() => mf?.dispose());

  const firstDays = async () => (await db.prepare("SELECT id, first_day FROM apps ORDER BY id").all<{ id: string; first_day: string | null }>()).results.map((r) => [r.id, r.first_day]);

  it("needs only the tables, and the later migration takes over the first day of earlier visits", async () => {
    expect(await retainWeb(db as never, now)).toBe(false);
    await retain(env(), now);
    await applyMigration(db, WEB);
    // Expired data goes even while the first-visit migration is still pending.
    await add("expired", 180, 0);
    await db.prepare("INSERT INTO visitor_salts VALUES(?,'old')").bind(day(1)).run();
    expect(await retainWeb(db as never, now)).toBe(true);
    await forgetVisitors(db as never, now);
    expect(await visits()).toEqual([]);
    expect(await db.prepare("SELECT count(*) AS n FROM visitor_salts").first("n")).toBe(0);
    await add("before", 200, 0);
    await add("after", 199, 0);
    await applyMigration(db, FIRST);
    expect(await firstDays()).toEqual([["openfea", day(200)], ["openlattice3d", null], ["openzcad", null]]);
  });

  it("keeps visits for 180 days, their details for 90 and only today's salt", async () => {
    await add("basic-179", 179, 0);
    await add("basic-180", 180, 0);
    await add("detailed-89", 89, 1);
    await add("detailed-90", 90, 1);
    await add("detailed-180", 180, 1);
    await add("today", 0, 1);
    const hours = (ago: number) => Math.floor(now.getTime() / 1000) - ago * 3600;
    await db.prepare("INSERT INTO erased VALUES('old',?),('recent',?)").bind(hours(25), hours(23)).run();
    await db.prepare("INSERT INTO visitor_salts VALUES(?,'a'),(?,'b')").bind(day(1), day(0)).run();
    await retain(env(), now);
    expect(await visits()).toEqual(["basic-179", "detailed-89", "detailed-90", "today"]);
    // The day of the first visit outlives the visit itself.
    expect((await firstDays())[0]).toEqual(["openfea", day(200)]);
    // Every surviving visit keeps both events, and no event outlives its visit.
    expect((await db.prepare("SELECT visit, count(*) AS n FROM events GROUP BY visit ORDER BY visit").all()).results).toEqual(
      ["basic-179", "detailed-89", "detailed-90", "today"].map((visit) => ({ visit, n: 2 })),
    );
    // Past 90 days a visit holds nothing that a basic one would not.
    const gone = { detailed: 0, person: null };
    expect(await db.prepare("SELECT detailed, person, language, screen, version, region FROM visits WHERE id='detailed-90'").first()).toEqual({ ...gone, language: null, screen: null, version: null, region: null });
    expect((await db.prepare("SELECT detailed, person, at, props FROM events WHERE visit='detailed-90'").all()).results).toEqual(Array(2).fill({ ...gone, at: null, props: null }));
    expect(await db.prepare("SELECT detailed, person, language FROM visits WHERE id='detailed-89'").first()).toEqual({ detailed: 1, person: "x", language: "x" });
    expect(await db.prepare("SELECT COUNT(*) AS n FROM events WHERE visit='detailed-89' AND at=1 AND props='{}'").first("n")).toBe(1);
    expect((await db.prepare("SELECT mark FROM erased").all()).results).toEqual([{ mark: "recent" }]);
    expect((await db.prepare("SELECT day FROM visitor_salts").all()).results).toEqual([{ day: day(0) }]);
  });

  it("removes expired totals of OpenZCAD Beta and Stable, once Stable has tables", async () => {
    const old = new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10),
      kept = new Date(Date.now() - 88 * 86400000).toISOString().slice(0, 10);
    const add = (table: string) =>
      db.prepare(`INSERT INTO ${table} VALUES(?1,'openzcad','basic','api_request','none',1),(?2,'openzcad','basic','api_request','none',1)`).bind(old, kept).run();
    const days = async (table: string) => (await db.prepare(`SELECT day FROM ${table}`).all<{ day: string }>()).results.map((r) => r.day);
    await add("daily_counts");
    await retain(env(), now);
    expect(await days("daily_counts")).toEqual([kept]);
    await applyMigration(db, CHANNELS);
    await applyMigration(db, STABLE_APP);
    await add("daily_counts_stable");
    await db.prepare("INSERT INTO daily_openzcad_adoption VALUES(?1,'stable',1,1,1,1),(?2,'stable',2,1,1,1)").bind(old, kept).run();
    await retain(env(), now);
    expect(await days("daily_counts_stable")).toEqual([kept]);
    expect(await days("daily_openzcad_adoption")).toEqual([kept]);
    await db.exec("DELETE FROM daily_counts;");
  });

  it("does not depend on the older tables, and they do not depend on it", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await add("old", 200, 0);
    await db.exec("ALTER TABLE daily_census RENAME TO away");
    await expect(retain(env(), now)).rejects.toThrow();
    expect(await visits()).not.toContain("old");
    await db.exec("ALTER TABLE away RENAME TO daily_census");

    await db.prepare("INSERT INTO daily_counts VALUES('2020-01-01','openfea','basic','api_request','none',1)").run();
    await db.exec("ALTER TABLE visitor_salts RENAME TO away");
    await expect(retain(env(), now)).rejects.toThrow();
    expect(await db.prepare("SELECT count(*) AS n FROM daily_counts").first("n")).toBe(0);
    expect(await heartbeat()).toMatchObject({ status: "unavailable" });
    await db.exec("ALTER TABLE away RENAME TO visitor_salts");
    await retain(env(), now);
    expect(await heartbeat()).toMatchObject({ status: "ok" });
    expect(log.mock.calls.flat().join(" ")).not.toMatch(/openfea|SELECT|DELETE/);
    log.mockRestore();
  });

  it("does nothing to the totals before their tables exist", async () => {
    for (const step of [forgetVisitors, retainCounts, mergeRare]) await step(db as never, now);
    expect(await db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name IN ('counts','seen')").first("n")).toBe(0);
  });
});

describe("totals of websites", () => {
  let mf: Miniflare, db: D1Database;
  const now = new Date("2026-12-22T03:31:00Z");
  const env = (more: Record<string, unknown> = {}) => ({ DB: db, ...more }) as never;
  const rows = async (sql: string) => (await db.prepare(sql).all<Record<string, unknown>>()).results;
  type Total = [app: string, kind: string, day: string, value: string, count: number, visits?: number, visitors?: number];
  const add = (totals: Total[]) =>
    db.batch(totals.map(([app, kind, day, value, count, visits = 0, visitors = 0]) => db.prepare("INSERT INTO counts(app,kind,day,value,count,visits,visitors) VALUES(?,?,?,?,?,?,?)").bind(app, kind, day, value, count, visits, visitors)));
  const stored = async (where = "1") => (await rows(`SELECT app, kind, day, value, count, visits, visitors FROM counts WHERE ${where} ORDER BY app, kind, day, value`)).map((r) => Object.values(r));

  beforeAll(async () => {
    mf = new Miniflare(convertV4MiniflareOptions({ modules: true, script: "export default {}", compatibilityDate: "2026-10-15", d1Databases: ["DB"] }));
    db = (await mf.getD1Database("DB")) as unknown as D1Database;
    await applyMigrations(db);
  }, 30000);
  afterAll(() => mf?.dispose());
  beforeEach(async () => {
    for (const table of ["counts", "seen", "refusals", "merged", "visitor_salts"]) await db.exec(`DELETE FROM ${table}`);
  });

  const markers = async () => {
    const seen = "INSERT INTO seen(day,app,visitor,slot) VALUES(?,'openfea',?,0)";
    await db.batch([
      db.prepare(seen).bind("2026-12-21", "a".repeat(32)),
      db.prepare(seen).bind("2026-12-22", "a".repeat(32)),
      db.prepare("INSERT INTO visitor_salts VALUES('2026-12-21','old'),('2026-12-22','new')"),
    ]);
  };
  const left = async () => [await rows("SELECT day FROM seen"), await rows("SELECT day FROM visitor_salts")];
  const TODAY = [[{ day: "2026-12-22" }], [{ day: "2026-12-22" }]];

  it("deletes markers and salts of earlier days every hour, whatever the cost page does", async () => {
    // Switched off, and switched on without a connection that works.
    for (const monitor of [{}, { CF_MONITOR_ENABLED: "true", CF_ACCOUNT_ID: "0".repeat(32), CF_API_TOKEN: "x" }]) {
      await markers();
      const log = vi.spyOn(console, "error").mockImplementation(() => {}),
        // Nothing answers, so the cost collection fails.
        offline = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
      await runScheduled(COLLECT_CRON, env(monitor), new Date("2026-12-22T00:17:00Z")).catch(() => {});
      expect(await left()).toEqual(TODAY);
      if ("CF_MONITOR_ENABLED" in monitor) expect(await rows("SELECT status FROM cf_coverage WHERE source='Cloudflare connection'")).toEqual([{ status: "unavailable" }]);
      offline.mockRestore();
      log.mockRestore();
      for (const table of ["seen", "visitor_salts"]) await db.exec(`DELETE FROM ${table}`);
    }
  });

  it("still collects costs when the markers cannot be deleted, and reports the failure", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {}),
      offline = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
    await db.exec("ALTER TABLE seen RENAME TO away");
    await db.exec("DELETE FROM cf_coverage");
    await db.exec("DELETE FROM cf_leases");
    try {
      await expect(runScheduled(COLLECT_CRON, env({ CF_MONITOR_ENABLED: "true", CF_ACCOUNT_ID: "0".repeat(32), CF_API_TOKEN: "x" }), now)).rejects.toThrow();
      expect((await rows("SELECT count(*) AS n FROM cf_coverage"))[0]!.n).toBeGreaterThan(0);
    } finally {
      await db.exec("ALTER TABLE away RENAME TO seen");
      offline.mockRestore();
      log.mockRestore();
    }
  });

  it("keeps totals for 25 months, refusals and the refused hostname for 30 days, and deletes markers at night too", async () => {
    expect(firstKeptDay(now)).toBe("2024-11-22");
    await markers();
    await add([
      ["openfea", "hour", "2024-11-21", "10", 5, 1, 1],
      ["openfea", "event", "2024-11-21", "signup", 5],
      ["openfea", "page", "2024-11-21", "/", 5],
      ["openfea", "hour", "2024-11-22", "10", 5, 1, 1],
      ["openfea", "page", "2024-11-22", "/", 5],
    ]);
    await db.exec("INSERT INTO refusals VALUES('openfea','2026-11-22','host',1),('openfea','2026-11-23','host',1)");
    // As it is written now, and with the time, as it was.
    const host = db.prepare("UPDATE apps SET refused_host='jane.example.net', refused_at=? WHERE id=?");
    await db.batch([host.bind("2026-11-22T23:59:59.999Z", "openfea"), host.bind("2026-11-22", "openlattice3d"), host.bind("2026-11-23", "openzcad")]);
    await runScheduled(RETENTION_CRON, env(), now);
    expect(await rows("SELECT id, refused_at FROM apps WHERE refused_host IS NOT NULL OR refused_at IS NOT NULL")).toEqual([{ id: "openzcad", refused_at: "2026-11-23" }]);
    await db.exec("UPDATE apps SET refused_host=NULL, refused_at=NULL");
    expect(await stored()).toEqual([["openfea", "hour", "2024-11-22", "10", 5, 1, 1], ["openfea", "page", "2024-11-22", "/", 5, 0, 0]]);
    expect(await rows("SELECT day FROM refusals")).toEqual([{ day: "2026-11-23" }]);
    expect(await left()).toEqual(TODAY);
  });

  it("merges values that stayed rare in a whole month into Other, day by day", async () => {
    const few = SMALL_GROUP - 1;
    await add([
      // Rare together over two days, and just enough.
      ["openfea", "page", "2026-10-01", "/rare", few - 1, 2],
      ["openfea", "page", "2026-10-31", "/rare", 1],
      ["openfea", "page", "2026-10-31", "/rare-too", 2],
      ["openfea", "page", "2026-10-01", "/kept", few],
      ["openfea", "page", "2026-10-31", "/kept", 1],
      // For the others visits count, or views where visits are not counted.
      ["openfea", "country", "2026-10-01", "LI", 0, few, 3],
      ["openfea", "country", "2026-10-01", "CH", 0, SMALL_GROUP, 3],
      ["openfea", "country", "2026-10-01", "DE", 3, 2, 1],
      ["openfea", "source", "2026-10-01", "Referral/example.net", 1],
      ["openfea", "campaign", "2026-10-01", "spring", 0, 1, 1],
      ["openfea", "client", "2026-10-01", "Opera/Linux/Desktop", 0, 1, 1],
      // Each app by itself.
      ["openlattice3d", "country", "2026-10-01", "LI", 0, few, 1],
      // Totals and declared events stay as they are.
      ["openfea", "hour", "2026-10-01", "10", 1, 1, 1],
      ["openfea", "event", "2026-10-01", "signup", 1],
      // The month after.
      ["openfea", "page", "2026-11-01", "/rare", 1],
    ]);
    const sums = () => rows("SELECT app, kind, substr(day,1,7) AS month, SUM(count) AS count, SUM(visits) AS visits, SUM(visitors) AS visitors FROM counts GROUP BY 1,2,3 ORDER BY 1,2,3"),
      before = await sums();
    // Not until 30 days after the month's end.
    await mergeRare(db, new Date("2026-11-30T03:31:00Z"));
    expect(await rows("SELECT month FROM merged")).toEqual([]);
    await mergeRare(db, new Date("2026-12-01T03:31:00Z"));
    expect(await rows("SELECT month FROM merged")).toEqual([{ month: "2026-10" }]);
    expect(await stored("day<'2026-11-01'")).toEqual([
      ["openfea", "campaign", "2026-10-01", "Other", 0, 1, 1],
      ["openfea", "client", "2026-10-01", "Other", 0, 1, 1],
      ["openfea", "country", "2026-10-01", "CH", 0, SMALL_GROUP, 3],
      ["openfea", "country", "2026-10-01", "DE", 3, 2, 1],
      ["openfea", "country", "2026-10-01", "Other", 0, few, 3],
      ["openfea", "event", "2026-10-01", "signup", 1, 0, 0],
      ["openfea", "hour", "2026-10-01", "10", 1, 1, 1],
      ["openfea", "page", "2026-10-01", "/kept", few, 0, 0],
      ["openfea", "page", "2026-10-01", "Other", few - 1, 2, 0],
      ["openfea", "page", "2026-10-31", "/kept", 1, 0, 0],
      ["openfea", "page", "2026-10-31", "Other", 3, 0, 0],
      ["openfea", "source", "2026-10-01", "Other", 1, 0, 0],
      ["openlattice3d", "country", "2026-10-01", "Other", 0, few, 1],
    ]);
    expect(await sums()).toEqual(before);
    // Once is enough: a merged month is not looked at again.
    const once = await stored();
    await add([["openfea", "country", "2026-10-02", "FR", 0, 1, 1]]);
    await mergeRare(db, new Date("2026-12-01T03:31:00Z"));
    expect(await stored("value<>'FR'")).toEqual(once);
    expect(await stored("value='FR'")).toHaveLength(1);
  });

  it("catches up on months it missed, also empty ones and past the end of a year", async () => {
    await add([
      ["openfea", "hour", "2025-11-03", "10", 1],
      ["openfea", "page", "2025-11-03", "/a", 1],
      ["openfea", "hour", "2026-01-31", "10", 1],
      ["openfea", "page", "2026-01-31", "/b", 1],
    ]);
    await db.exec("INSERT INTO merged VALUES('2025-12')");
    await mergeRare(db, new Date("2026-04-15T03:31:00Z"));
    expect((await rows("SELECT month FROM merged ORDER BY month")).map((r) => r.month)).toEqual(["2025-11", "2025-12", "2026-01", "2026-02"]);
    expect((await stored("kind='page'")).map((r) => r[3])).toEqual(["Other", "Other"]);
  });

  it("undoes a month that fails, and the other nightly jobs still run", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await add([["openfea", "hour", "2026-10-01", "10", 1], ["openfea", "page", "2026-10-01", "/a", 1]]);
    await db.exec("CREATE TRIGGER refuse BEFORE INSERT ON merged BEGIN SELECT RAISE(ABORT, 'no'); END");
    await markers();
    await db.prepare("INSERT INTO daily_counts VALUES('2020-01-01','openfea','basic','api_request','none',1)").run();
    try {
      await expect(retain(env(), now)).rejects.toThrow();
      expect((await stored("kind='page'")).map((r) => r[3])).toEqual(["/a"]);
      expect(await left()).toEqual(TODAY);
      expect(await rows("SELECT * FROM daily_counts")).toEqual([]);
    } finally {
      await db.exec("DROP TRIGGER refuse");
      log.mockRestore();
    }
    await retain(env(), now);
    expect((await stored("kind='page'")).map((r) => r[3])).toEqual(["Other"]);
  });
});
