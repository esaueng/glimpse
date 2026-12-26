import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { build } from "esbuild";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { COLORS, SITE_KEY, type AppConfig } from "../src/analytics/contract";
import { listApps } from "../src/analytics/registry";
import { APP_NAMES, BUILTIN_APPS } from "../src/contract";
import { applyMigrations } from "./d1-migrations";

describe("app registry", () => {
  const origin = "https://glimpse.test",
    issuer = "https://test.cloudflareaccess.com";
  let mf: Miniflare, token: string, db: Awaited<ReturnType<Miniflare["getD1Database"]>>;
  const call = (path: string, body?: unknown, headers: Record<string, string> = {}) =>
    mf.dispatchFetch(`${origin}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { "Cf-Access-Jwt-Assertion": token, ...(body !== undefined && { Origin: origin, "Content-Type": "application/json" }), ...headers },
      ...(body !== undefined && { body: typeof body === "string" ? body : JSON.stringify(body) }),
    });
  const app = async (path: string, body: unknown, status = 200) => {
    const response = await call(path, body);
    expect(response.status, await response.clone().text()).toBe(status);
    return (await response.json()) as AppConfig;
  };
  const error = async (path: string, body: unknown, status = 400) => {
    const response = await call(path, body);
    expect(response.status, JSON.stringify(body)).toBe(status);
    return ((await response.json()) as { error: string }).error;
  };
  const apps = async () => ((await (await call("/api/apps")).json()) as { apps: AppConfig[] }).apps;

  beforeAll(async () => {
    const keys = await generateKeyPair("RS256");
    const jwk = { ...(await exportJWK(keys.publicKey)), kid: "test", alg: "RS256" };
    token = await new SignJWT({})
      .setProtectedHeader({ alg: "RS256", kid: "test" })
      .setIssuer(issuer)
      .setAudience("dashboard")
      .setSubject("test")
      .setIssuedAt()
      .setExpirationTime("10m")
      .sign(keys.privateKey);
    const bundle = await build({ entryPoints: ["src/index.ts"], bundle: true, write: false, format: "esm", platform: "neutral", external: ["cloudflare:workers"] });
    mf = new Miniflare(
      convertV4MiniflareOptions({
        modules: true,
        script: bundle.outputFiles[0]!.text,
        compatibilityDate: "2026-10-15",
        compatibilityFlags: ["nodejs_compat"],
        d1Databases: ["DB"],
        bindings: { ACCESS_ISSUER: issuer, ACCESS_AUD: "dashboard" },
        serviceBindings: { ASSETS: () => new Response("asset") },
        outboundService: () => new Response(JSON.stringify({ keys: [jwk] }), { headers: { "Content-Type": "application/json" } }),
      }),
    );
    db = await mf.getD1Database("DB");
    await applyMigrations(db);
  }, 30000);
  afterAll(() => mf?.dispose());

  it("needs Access and same-origin JSON to write", async () => {
    expect((await mf.dispatchFetch(`${origin}/api/apps`)).status).toBe(401);
    expect((await call("/api/apps", { name: "X", hosts: [] }, { Origin: "https://evil.example" })).status).toBe(403);
    expect((await call("/api/apps", { name: "X", hosts: [] }, { "Content-Type": "text/plain" })).status).toBe(403);
    expect(await error("/api/apps", "{")).toBe("Invalid JSON");
    expect(await apps()).toHaveLength(BUILTIN_APPS.length);
  });

  it("starts with the built-in apps, OpenZCAD Beta and Stable apart, collecting nothing", async () => {
    const start = await apps();
    expect(start).toEqual(
      (["openfea", "openlattice3d", "openzcad", "openzcad-stable"] as const).map((id) =>
        expect.objectContaining({ id, name: APP_NAMES[id], hosts: [], builtin: true, detailed: false, lastSeen: null, siteKey: expect.stringMatching(SITE_KEY) }),
      ),
    );
    expect(new Set(start.map((a) => a.siteKey)).size).toBe(4);
    expect(new Set(start.map((a) => a.color)).size).toBe(4);
    expect(await listApps(db as never)).toEqual(start);
  });

  it("changes the built-in apps like any other, but never deletes them", async () => {
    for (const id of BUILTIN_APPS) {
      expect(await error(`/api/apps/${id}`, { action: "delete", confirm: id }, 409)).toBe(`${APP_NAMES[id]} is built in and cannot be deleted. Turn off collection instead.`);
      expect(await app(`/api/apps/${id}`, { action: "update", hosts: [`${id}.example.com`] })).toMatchObject({ id, hosts: [`${id}.example.com`], builtin: true });
      expect(await app(`/api/apps/${id}`, { action: "update", hosts: [] })).toMatchObject({ hosts: [] });
    }
    // Before migration 0010 an app of that id can only have been added by hand.
    await db.prepare("UPDATE apps SET builtin=0 WHERE id='openzcad-stable'").run();
    await error("/api/apps/openzcad-stable", { action: "delete", confirm: "openzcad-stable" }, 409);
    await db.prepare("UPDATE apps SET builtin=1 WHERE id='openzcad-stable'").run();
    // Their ids are taken, so a new app of the same name is another app.
    expect((await app("/api/apps", { name: "OpenZCAD Stable", hosts: [] }, 201)).id).toBe("openzcad-stable-2");
    expect((await call("/api/apps/openzcad-stable-2", { action: "delete", confirm: "openzcad-stable-2" })).status).toBe(204);
    expect(await apps()).toHaveLength(BUILTIN_APPS.length);
  });

  it("creates apps with a readable ID, a key, cleaned hostnames and the next free colour", async () => {
    const created = await app("/api/apps", { name: "  Café  Planner ", hosts: ["https://App.Example.com/start", "app.example.com", "*.Example.org", ""] }, 201);
    expect(created).toEqual({
      id: "cafe-planner",
      name: "Café Planner",
      siteKey: expect.stringMatching(SITE_KEY),
      hosts: ["app.example.com", "*.example.org"],
      color: COLORS[4],
      collecting: true,
      detailed: false,
      builtin: false,
      createdAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
      lastSeen: null,
    });
    expect(await app("/api/apps", { name: "Cafe planner", hosts: [], detailed: true, color: "pink" }, 201)).toMatchObject({ id: "cafe-planner-2", color: "pink", detailed: true });
    expect((await app("/api/apps", { name: "All", hosts: [] }, 201)).id).toBe("all-2");
    expect((await app("/api/apps", { name: "分析", hosts: [] }, 201)).id).toBe("app");
    const same = await Promise.all([1, 2, 3].map(() => app("/api/apps", { name: "Race", hosts: [] }, 201)));
    expect(new Set(same.map((a) => a.id)).size).toBe(3);
    expect(new Set(same.map((a) => a.siteKey)).size).toBe(3);
  });

  it("explains what is wrong", async () => {
    expect(await error("/api/apps", { hosts: [] })).toBe("Enter a name.");
    expect(await error("/api/apps", { name: "  ", hosts: [] })).toBe("Enter a name.");
    expect(await error("/api/apps", { name: "x".repeat(61), hosts: [] })).toContain("at most 60");
    expect(await error("/api/apps", { name: "X" })).toContain("hostnames");
    for (const host of ["*", "*.com", "intranet", "203.0.113.4"]) expect(await error("/api/apps", { name: "X", hosts: [host] })).toContain(`"${host}" is not a usable hostname`);
    expect(await error("/api/apps", { name: "X", hosts: Array.from({ length: 21 }, (_, i) => `a${i}.example.com`) })).toBe("Use at most 20 hostnames.");
    expect(await error("/api/apps", { name: "X", hosts: [], color: "red" })).toContain("colours");
    expect(await error("/api/apps", { name: "X", hosts: [], siteKey: "gl_0" })).toBe('Unknown field "siteKey".');
    expect(await error("/api/apps/nope", { action: "rotate-key" }, 404)).toBe("App not found.");
    expect(await error("/api/apps/race", { action: "explode" })).toBe("Unknown action.");
    expect(await error("/api/apps/race", { action: "update" })).toBe("Nothing to change.");
    expect(await error("/api/apps/race", { action: "update", builtin: true })).toContain("builtin");
    expect(await error("/api/apps/race", { action: "update", detailed: 1 })).toContain("true or false");
  });

  it("updates, rotates the key, reports the last activity and deletes with confirmation", async () => {
    const before = await app("/api/apps", { name: "Temp", hosts: ["temp.example.com"] }, 201);
    expect(await app("/api/apps/temp", { action: "update", name: "Temporary", collecting: false, detailed: true, color: "teal", hosts: ["t.example.com"] })).toEqual({
      ...before, name: "Temporary", collecting: false, detailed: true, color: "teal", hosts: ["t.example.com"],
    });
    const rotated = await app("/api/apps/temp", { action: "rotate-key" });
    expect(rotated.siteKey).toMatch(SITE_KEY);
    expect(rotated.siteKey).not.toBe(before.siteKey);

    const visit = "INSERT INTO visits(id,app,day,started,last,visitor,channel,source,browser,os,device) VALUES(?,?,?,?,?,'v','Direct','Direct','Chrome','Linux','Desktop')";
    await db.batch([
      db.prepare(visit).bind("a", "temp", "2026-12-20", 1797724800, 1797724860),
      db.prepare(visit).bind("b", "temp", "2026-12-21", 1797811200, 1797811260),
      db.prepare(visit).bind("c", "race", "2026-12-22", 1797897600, 1797897660),
      db.prepare("INSERT INTO events(app,day,hour,visit,visitor,name) VALUES('temp','2026-12-21',0,'b','v','pageview'),('race','2026-12-22',0,'c','v','pageview')"),
    ]);
    expect((await apps()).find((a) => a.id === "temp")!.lastSeen).toBe("2026-12-21T00:01:00.000Z");

    expect(await error("/api/apps/temp", { action: "delete" })).toBe("Type temp to confirm.");
    expect(await error("/api/apps/temp", { action: "delete", confirm: "Temp" })).toBe("Type temp to confirm.");
    const response = await call("/api/apps/temp", { action: "delete", confirm: "temp" });
    expect(response.status).toBe(204);
    expect((await apps()).some((a) => a.id === "temp")).toBe(false);
    for (const table of ["visits", "events"]) expect((await db.prepare(`SELECT app FROM ${table}`).all()).results).toEqual([{ app: "race" }]);
  });
});
