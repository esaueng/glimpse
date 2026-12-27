import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { build } from "esbuild";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { COLORS, SITE_KEY, type AppConfig } from "../src/analytics/contract";
import { MAX_LIMIT, presetPolicy, type Policy } from "../src/analytics/policy";
import { appsApi, listApps, siteByKey, siteHistory } from "../src/analytics/registry";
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
        bindings: { ACCESS_ISSUER: issuer, ACCESS_AUD: "dashboard", VISITOR_SECRET: "a-made-up-secret-of-enough-characters" },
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
        expect.objectContaining({ id, name: APP_NAMES[id], hosts: [], builtin: true, lastSeen: null, siteKey: expect.stringMatching(SITE_KEY), policy: presetPolicy("none"), policyVersion: 1, pending: null }),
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
      builtin: false,
      createdAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
      lastSeen: null,
      policy: presetPolicy("visits"),
      policyVersion: 1,
      pending: null,
      counted: false,
      refusals: [],
      refusedHost: null,
      link: null,
    });
    expect(await app("/api/apps", { name: "Cafe planner", hosts: [], preset: "ask", color: "pink" }, 201)).toMatchObject({ id: "cafe-planner-2", color: "pink", policy: presetPolicy("ask") });
    expect((await app("/api/apps", { name: "All", hosts: [] }, 201)).id).toBe("all-2");
    expect((await app("/api/apps", { name: "分析", hosts: [] }, 201)).id).toBe("app");
    const same = await Promise.all([1, 2, 3].map(() => app("/api/apps", { name: "Race", hosts: [] }, 201)));
    expect(new Set(same.map((a) => a.id)).size).toBe(3);
    expect(new Set(same.map((a) => a.siteKey)).size).toBe(3);
    // Every app has the one policy it was created with.
    for (const a of same) expect(a).toMatchObject({ policy: presetPolicy("visits"), policyVersion: 1 });
    expect((await db.prepare("SELECT count(*) AS n FROM policies WHERE version<>1 OR app NOT IN (SELECT id FROM apps)").all()).results).toEqual([{ n: 0 }]);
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
    expect(await error("/api/apps/race", { action: "update", collecting: 1 })).toContain("true or false");
    for (const body of [{ name: "X", hosts: [], detailed: true }, { name: "X", hosts: [], policy: {} }]) expect(await error("/api/apps", body)).toContain("Unknown field");
    expect(await error("/api/apps", { name: "X", hosts: [], preset: "everything" })).toBe("Choose one of these presets: visits, ask, pages, none.");
  });

  it("updates, rotates the key, reports the last activity and deletes with confirmation", async () => {
    const before = await app("/api/apps", { name: "Temp", hosts: ["temp.example.com"] }, 201);
    expect(await app("/api/apps/temp", { action: "update", name: "Temporary", collecting: false, color: "teal", hosts: ["t.example.com"] })).toEqual({
      ...before, name: "Temporary", collecting: false, color: "teal", hosts: ["t.example.com"],
    });
    const rotated = await app("/api/apps/temp", { action: "rotate-key" });
    expect(rotated.siteKey).toMatch(SITE_KEY);
    expect(rotated.siteKey).not.toBe(before.siteKey);

    const hour = "INSERT INTO counts(app,kind,day,value,count,seconds) VALUES(?,?,?,?,?,9)";
    await db.batch([
      db.prepare(hour).bind("temp", "hour", "2026-12-20", "23", 1),
      db.prepare(hour).bind("temp", "hour", "2026-12-21", "07", 1),
      db.prepare(hour).bind("temp", "hour", "2026-12-21", "09", 2),
      // Time in view alone is not a page.
      db.prepare(hour).bind("temp", "hour", "2026-12-21", "10", 0),
      db.prepare(hour).bind("race", "hour", "2026-12-22", "10", 1),
      ...["temp", "race"].flatMap((id) => [
        db.prepare("INSERT INTO seen(day,app,visitor,slot) VALUES('2026-12-21',?,?,0)").bind(id, "a".repeat(32)),
        db.prepare("INSERT INTO refusals VALUES(?,'2026-12-21','host',1)").bind(id),
        db.prepare("INSERT INTO visits(id,app,day,started,last,visitor,channel,source,browser,os,device) VALUES(?1,?1,'2026-12-20',0,0,'v','Direct','Direct','Chrome','Linux','Desktop')").bind(id),
        db.prepare("INSERT INTO events(app,day,hour,visit,visitor,name) VALUES(?1,'2026-12-20',0,?1,'v','pageview')").bind(id),
      ]),
    ]);
    expect((await apps()).find((a) => a.id === "temp")!.lastSeen).toBe("2026-12-21T09:00:00Z");

    expect(await error("/api/apps/temp", { action: "delete" })).toBe("Type temp to confirm.");
    expect(await error("/api/apps/temp", { action: "delete", confirm: "Temp" })).toBe("Type temp to confirm.");
    const response = await call("/api/apps/temp", { action: "delete", confirm: "temp" });
    expect(response.status).toBe(204);
    expect((await apps()).some((a) => a.id === "temp")).toBe(false);
    for (const table of ["visits", "events", "counts", "seen", "refusals"])
      expect((await db.prepare(`SELECT app FROM ${table}`).all()).results, table).toEqual([{ app: "race" }]);
    expect(await db.prepare("SELECT count(*) AS n FROM policies WHERE app='temp'").first("n")).toBe(0);
    for (const table of ["visits", "events", "counts", "seen", "refusals"]) await db.exec(`DELETE FROM ${table}`);
  });

  it("says whether visitors can be counted", async () => {
    const setup = async (env: object) => ((await (await appsApi(new Request(`${origin}/api/apps`), { DB: db as never, ...env })).json()) as { setup: unknown }).setup;
    expect(((await (await call("/api/apps")).json()) as { setup: unknown }).setup).toEqual({ visitorSecret: true });
    expect(await setup({})).toEqual({ visitorSecret: false });
    expect(await setup({ VISITOR_SECRET: "x".repeat(31) })).toEqual({ visitorSecret: false });
  });

  describe("what is collected", () => {
    const T = "2026-12-22T10:00:00Z",
      visits = presetPolicy("visits"),
      signup = { who: "all" as const, says: "Creates an account" };
    let id = "",
      n = 0;
    const save = async (body: Record<string, unknown>, at = T, status = 200) => {
      const response = await appsApi(
        new Request(`${origin}/api/apps/${id}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ action: "policy", ...body }) }),
        { DB: db as never },
        new Date(at),
      );
      expect(response.status, await response.clone().text()).toBe(status);
      return (await response.json()) as AppConfig & { error: string };
    };
    const now = async (at: string) => (await listApps(db as never, new Date(at))).find((a) => a.id === id)!;
    const count = () => db.exec(`UPDATE apps SET first_day='2026-12-20' WHERE id='${id}'`);
    const versions = async () => (await db.prepare("SELECT version, starts, notice FROM policies WHERE app=? ORDER BY version").bind(id).all<Record<string, number>>()).results.map((r) => Object.values(r));
    const unix = (at: string) => Date.parse(at) / 1000;
    beforeEach(async () => {
      id = (await app("/api/apps", { name: `Policy ${++n}`, hosts: ["p.example.com"] }, 201)).id;
      await db.exec(`UPDATE policies SET starts=${unix("2026-12-01T00:00:00Z")} WHERE app='${id}'`);
    });

    it("applies a wider policy at once while nothing was counted", async () => {
      await save({ policy: presetPolicy("none"), version: 1 });
      expect(await save({ policy: { ...visits, events: { signup } }, version: 2 })).toMatchObject({ policy: { ...visits, events: { signup } }, policyVersion: 3, pending: null });
    });

    it("applies what is narrower at once and what is wider from the next day", async () => {
      await count();
      const to = { ...visits, fields: { ...visits.fields, country: "off" }, events: { signup } } as Policy,
        saved = await save({ policy: to, version: 1 });
      expect(saved).toMatchObject({ policy: { ...to, events: {} }, policyVersion: 3, pending: { policy: to, starts: "2026-12-23T00:00:00.000Z" } });
      expect(await versions()).toEqual([[1, unix("2026-12-01T00:00:00Z"), 0], [2, unix(T), 0], [3, unix("2026-12-23T00:00:00Z"), 0]]);
      expect(await now("2026-12-22T23:59:59Z")).toMatchObject({ policy: { events: {} }, pending: { policy: to } });
      expect(await now("2026-12-23T00:00:00Z")).toMatchObject({ policy: to, policyVersion: 3, pending: null });
      // The collector and the public page read the same.
      const { siteKey } = saved,
        site = (at: string) => siteByKey(db as never, siteKey, new Date(at));
      expect((await site(T))!.policy.events).toEqual({});
      expect((await site("2026-12-23T00:00:00Z"))!.policy).toEqual(to);
      expect((await siteHistory(db as never, id, new Date("2026-12-23T00:00:00Z"))).map((h) => h.starts)).toEqual(["2026-12-01T00:00:00.000Z", "2026-12-22T10:00:00.000Z", "2026-12-23T00:00:00.000Z"]);
    });

    it("saves only tomorrow's version when nothing changes today", async () => {
      await count();
      await save({ policy: { ...visits, events: { signup } }, version: 1 });
      expect(await versions()).toEqual([[1, unix("2026-12-01T00:00:00Z"), 0], [2, unix("2026-12-23T00:00:00Z"), 0]]);
    });

    it("replaces a change that still waits, and can take it back", async () => {
      await count();
      await save({ policy: { ...visits, events: { signup } }, version: 1 });
      const other = { ...visits, events: { export: { who: "all", says: "Exports a file" } } };
      expect(await save({ policy: other, version: 2 })).toMatchObject({ policy: visits, pending: { policy: other }, policyVersion: 3 });
      expect(await save({ policy: visits, version: 3 })).toMatchObject({ policy: visits, pending: null, policyVersion: 4 });
      expect(await now("2026-12-24T00:00:00Z")).toMatchObject({ policy: visits, pending: null });
      // Neither replaced version ever applied, so the public page does not name them.
      expect(await siteHistory(db as never, id, new Date("2026-12-24T00:00:00Z"))).toHaveLength(2);
    });

    it("gives every new question a higher number, also after one that never applied", async () => {
      await count();
      const ask = (...fields: string[]) => ({ ...visits, fields: { ...visits.fields, ...Object.fromEntries(fields.map((f) => [f, "ask"])) } });
      // The numbers are Glimpse's own; what the form sends is ignored.
      expect((await save({ policy: { ...ask("country"), since: { country: 99 } }, version: 1 })).policy.since).toEqual({ country: 1 });
      expect((await save({ policy: ask("country", "client"), version: 2 })).policy.since).toEqual({ country: 1, client: 2 });
      // Asks for time in view at once. The device from everyone and sign-ups wait for tomorrow.
      await save({ policy: { ...ask("country", "time"), events: { signup } }, version: 3 });
      expect((await now(T)).policy.since).toEqual({ country: 1, client: 2, time: 3 });
      expect((await now(T)).pending!.policy.since).toEqual({ country: 1, time: 3 });
      expect((await versions()).map((v) => v[2])).toEqual([0, 1, 2, 3, 3]);
      // Asked again after it was off: an old yes does not cover it, even though version 5 never applied.
      await save({ policy: { ...visits, fields: { ...ask("country", "time").fields, client: "off" } }, version: 5 });
      expect((await save({ policy: ask("country", "client", "time"), version: 6 })).policy.since).toEqual({ country: 1, client: 4, time: 3 });
    });

    it("does not let two people undo each other", async () => {
      expect((await save({ policy: presetPolicy("pages"), version: 0 }, T, 409)).error).toContain("Someone else");
      const at = ["pages", "none"].map((p) =>
        appsApi(
          new Request(`${origin}/api/apps/${id}`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ action: "policy", policy: presetPolicy(p as "none"), version: 1 }) }),
          { DB: db as never },
          new Date(T),
        ),
      );
      expect((await Promise.all(at)).map((r) => r.status).sort()).toEqual([200, 409]);
      expect(await versions()).toHaveLength(2);
    });

    it("explains what is wrong", async () => {
      const wrong = async (body: Record<string, unknown>) => (await save({ version: 1, policy: visits, ...body }, T, 400)).error;
      expect(await wrong({})).toBe("Nothing to change.");
      expect(await wrong({ policy: undefined })).toContain("not a list of what a site sends");
      expect(await wrong({ policy: { ...visits, limit: MAX_LIMIT + 1 } })).toContain("daily limit");
      expect(await wrong({ version: undefined })).toContain("version");
      expect(await wrong({ note: 1 })).toBe('Unknown field "note".');
      expect(await wrong({ erase: "page" })).toContain("list");
      for (const item of ["hour", "event:", "event:a/b", "event:%", 3, null]) expect(await wrong({ erase: [item] }), String(item)).toContain("cannot be deleted");
      expect(await wrong({ erase: ["country"] })).toBe("Turn country off before you delete its totals.");
      expect(await wrong({ policy: { ...visits, events: { signup } }, erase: ["event:signup"] })).toBe("Turn signup off before you delete its totals.");
      const long = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`event-${i}`, { who: "all", says: "x".repeat(160), values: Array.from({ length: 50 }, (_, v) => `value-with-a-long-name-${v}`) }]));
      expect(await wrong({ policy: { ...visits, events: long } })).toContain("too long");
      expect(await versions()).toHaveLength(1);
    });

    const totals = async () => {
      const add = (kind: string, value: string, [count, visitors, visits, engaged, seconds]: number[]) =>
        db.prepare("INSERT INTO counts(app,kind,day,value,count,visitors,visits,engaged,seconds) VALUES(?,?,'2026-12-20',?,?,?,?,?,?)").bind(id, kind, value, count!, visitors!, visits!, engaged!, seconds!);
      await count();
      await db.batch([
        add("hour", "10", [5, 2, 3, 1, 60]), add("hour", "11", [0, 0, 0, 1, 0]), add("page", "/", [5, 0, 3, 0, 0]), add("source", "Direct/Direct", [0, 2, 3, 0, 0]),
        add("country", "CH", [0, 2, 3, 0, 0]), add("country", "DE", [4, 1, 1, 0, 0]), add("event", "export", [1, 0, 0, 0, 0]), add("event", "export/step", [1, 0, 0, 0, 0]), add("event", "export-all", [1, 0, 0, 0, 0]),
        db.prepare("INSERT INTO seen(day,app,visitor,slot) VALUES('2026-12-22',?,?,0)").bind(id, "b".repeat(32)),
      ]);
    };
    const stored = async () =>
      Object.fromEntries((await db.prepare("SELECT * FROM counts WHERE app=? ORDER BY kind, value").bind(id).all<Record<string, number>>()).results.map((r) => [`${r.kind} ${r.value}`, [r.count, r.visitors, r.visits, r.engaged, r.seconds]]));
    const off = (...fields: string[]) => ({ ...visits, fields: { ...visits.fields, ...Object.fromEntries(fields.map((f) => [f, "off"])) } });

    it("deletes totals of what was switched off, and nothing else", async () => {
      await totals();
      const all = await stored(),
        { "country CH": _, "country DE": _de, "event export": __, "event export/step": ___, "hour 10": ____, ...rest } = all;
      // Switched off first, deleted later: there is nothing to save then.
      await save({ policy: off("country", "time"), version: 1 });
      expect(await stored()).toEqual(all);
      expect(await save({ policy: off("country", "time"), version: 2, erase: ["country", "time", "event:export", "country"] })).toMatchObject({ policyVersion: 2 });
      expect(await stored()).toEqual({ ...rest, "hour 10": [5, 2, 3, 1, 0] });
      expect(await db.prepare("SELECT count(*) AS n FROM seen WHERE app=?").bind(id).first("n")).toBe(1);
    });

    it("deletes visitors and visits with today's markers and every list that counted visits, and keeps pageviews and events", async () => {
      await totals();
      await save({ policy: off("visitor"), version: 1, erase: ["visitor"] });
      // While visitors are counted, a source or a country holds nothing but visits, so nothing is left of
      // it, although it is still switched on. The page that asks says so. DE has views from another time.
      expect(await stored()).toEqual({
        "hour 10": [5, 0, 0, 0, 60], "page /": [5, 0, 0, 0, 0], "country DE": [4, 0, 0, 0, 0],
        "event export": [1, 0, 0, 0, 0], "event export/step": [1, 0, 0, 0, 0], "event export-all": [1, 0, 0, 0, 0],
      });
      expect(await db.prepare("SELECT count(*) AS n FROM seen WHERE app=?").bind(id).first("n")).toBe(0);
    });

    it("names what was refused in seven days, and the host until it is registered", async () => {
      await db.batch([
        db.prepare("INSERT INTO refusals VALUES(?1,'2026-12-15','limit',99),(?1,'2026-12-16','host',2),(?1,'2026-12-22','host',3),(?1,'2026-12-22','event',9)").bind(id),
        db.prepare("UPDATE apps SET refused_host='www.p.example.com', refused_at=? WHERE id=?").bind("2026-12-22", id),
      ]);
      expect(await now(T)).toMatchObject({ refusals: [{ reason: "event", count: 9 }, { reason: "host", count: 5 }], refusedHost: { host: "www.p.example.com", at: "2026-12-22" } });
      const host = () => db.prepare("SELECT refused_host FROM apps WHERE id=?").bind(id).first("refused_host");
      await app(`/api/apps/${id}`, { action: "update", hosts: ["p.example.com", "q.example.com"] });
      expect(await host()).toBe("www.p.example.com");
      expect(await app(`/api/apps/${id}`, { action: "update", hosts: ["p.example.com", "*.p.example.com"] })).toMatchObject({ refusedHost: null });
      expect(await host()).toBeNull();
      // Another isolate may write it once more within the minute.
      await db.prepare("UPDATE apps SET refused_host='www.p.example.com', refused_at=? WHERE id=?").bind(T, id).run();
      expect((await now(T)).refusedHost).toBeNull();
    });

    it("takes a policy that is much larger than other settings, through Access", async () => {
      const events = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`event-${i}`, { who: "all", says: "x".repeat(160) }]));
      expect(Object.keys((await app(`/api/apps/${id}`, { action: "policy", policy: { ...visits, events }, version: 1 })).policy.events)).toHaveLength(50);
      expect((await call(`/api/apps/${id}`, { action: "policy", junk: "x".repeat(100_001) })).status).toBe(413);
    });
  });
});
