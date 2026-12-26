import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { readJsonConfig } from "./json-config";
import { COLLECT_CRON, CRONS, RETENTION_CRON, retain, retainWeb } from "../src/schedule";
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
    STABLE_APP = "0010_openzcad_stable_app.sql";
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
    await applyMigrations(db, MIGRATION_FILES.filter((f) => ![CHANNELS, WEB, FIRST, STABLE_APP].includes(f)));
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
});
