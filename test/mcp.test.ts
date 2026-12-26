import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { build } from "esbuild";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { applyMigrations, MIGRATION_FILES } from "./d1-migrations";

const origin = "https://glimpse.test";
const WEB_MIGRATIONS = ["0008_web_analytics.sql", "0009_first_visit.sql"],
  CHANNELS = "0007_openzcad_channels.sql",
  STABLE_APP = "0010_openzcad_stable_app.sql";
/** 0010 builds on the issue inbox and the app registry, so it is never applied without them. */
const without = (...names: string[]) => MIGRATION_FILES.filter((f) => ![...names, STABLE_APP].includes(f));
const issuer = "https://test.cloudflareaccess.com";
let mf: Miniflare, token: string, serviceToken: string;
type Init = { method?: string; body?: string; headers?: Record<string, string> };
type Fetcher = { fetch(url: string, init?: Init): Promise<Response> };

const post = (body: unknown, headers: Record<string, string> = {}, worker?: Fetcher) =>
  (worker ?? { fetch: (u: string, i?: Init) => mf.dispatchFetch(u, i) }).fetch(`${origin}/mcp`, {
    method: "POST",
    headers: {
      "Cf-Access-Jwt-Assertion": token,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...headers,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
let next = 1;
async function rpc(method: string, params?: unknown, worker?: Fetcher) {
  const res = await post({ jsonrpc: "2.0", id: next++, method, ...(params ? { params } : {}) }, {}, worker);
  return (await res.json()) as { result?: Record<string, unknown>; error?: { code: number; message: string } };
}
async function tool(name: string, args?: unknown, worker?: Fetcher) {
  const { result, error } = await rpc("tools/call", { name, ...(args ? { arguments: args } : {}) }, worker);
  if (error) throw new Error(error.message);
  const content = result!.content as { text: string }[];
  return { isError: !!result!.isError, text: content[0]!.text, json: () => JSON.parse(content[0]!.text) };
}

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
  // Shaped like an Access service-token JWT: empty subject, client id as common_name.
  serviceToken = await new SignJWT({ common_name: "automation.access" })
    .setProtectedHeader({ alg: "RS256", kid: "test" })
    .setIssuer(issuer)
    .setAudience("dashboard")
    .setSubject("")
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(keys.privateKey);
  const bundle = await build({
    entryPoints: ["src/index.ts"],
    bundle: true,
    write: false,
    format: "esm",
    platform: "neutral",
    external: ["cloudflare:workers"],
  });
  const worker = (name: string, db: string) => ({
    name,
    modules: true,
    script: bundle.outputFiles[0]!.text,
    compatibilityDate: "2026-10-15",
    compatibilityFlags: ["nodejs_compat"],
    d1Databases: { DB: db },
    bindings: { ACCESS_ISSUER: issuer, ACCESS_AUD: "dashboard" },
    serviceBindings: { ASSETS: () => new Response("<h1>Glimpse</h1>") },
    outboundService: () =>
      new Response(JSON.stringify({ keys: [jwk] }), { headers: { "Content-Type": "application/json" } }),
  });
  mf = new Miniflare(
    convertV4MiniflareOptions({
      workers: [worker("glimpse", "db"), worker("pending", "pending-db"), worker("no-web", "no-web-db"), worker("no-stable", "no-stable-db")],
    }),
  );
  const db = await mf.getD1Database("DB", "glimpse");
  await applyMigrations(db);
  await applyMigrations(
    await mf.getD1Database("DB", "pending"),
    without("0006_issues.sql"),
  );
  await applyMigrations(
    await mf.getD1Database("DB", "no-web"),
    without(...WEB_MIGRATIONS),
  );
  await applyMigrations(await mf.getD1Database("DB", "no-stable"), without(CHANNELS));
  const today = new Date().toISOString().slice(0, 10);
  for (const [app, event, bucket, count] of [
    ["openzcad", "api_request", "none", 1000],
    ["openzcad", "api_error", "none", 80],
    ["openzcad", "api_latency", "lt_100ms", 1000],
    ["openfea", "api_request", "none", 500],
    ["openfea", "api_latency", "lt_100ms", 500],
  ] as const)
    await db
      .prepare("INSERT INTO daily_counts(day,app,level,event,bucket,count) VALUES(?,?,'basic',?,?,?)")
      .bind(today, app, event, bucket, count)
      .run();
  await db
    .prepare("INSERT INTO daily_counts_stable VALUES(?1,'openzcad','basic','api_request','none',300),(?1,'openzcad','basic','api_error','none',9)")
    .bind(today)
    .run();
}, 30000);
afterAll(() => mf?.dispose());

describe("MCP transport", () => {
  it("requires Access and rejects other origins, methods and content types", async () => {
    expect((await mf.dispatchFetch(`${origin}/mcp`, { method: "POST", body: "{}" })).status).toBe(401);
    expect((await post({}, { Origin: "https://evil.test" })).status).toBe(403);
    expect(
      (await mf.dispatchFetch(`${origin}/mcp`, { headers: { "Cf-Access-Jwt-Assertion": token } })).status,
    ).toBe(405);
    expect((await post("{}", { "Content-Type": "text/plain" })).status).toBe(415);
    expect((await post({}, { "MCP-Protocol-Version": "1999-01-01" })).status).toBe(400);
    expect((await post("{not json")).status).toBe(400);
  });
  it("accepts an Access service-token JWT with an empty subject", async () => {
    const res = await post({ jsonrpc: "2.0", id: 1, method: "ping" }, { "Cf-Access-Jwt-Assertion": serviceToken });
    expect(res.status).toBe(200);
  });
  it("lets a service token read what is collected but not change it", async () => {
    const headers = { "Cf-Access-Jwt-Assertion": serviceToken, Origin: origin, "Content-Type": "application/json" },
      send = (path: string, body: unknown, as = headers) =>
        mf.dispatchFetch(`${origin}${path}`, { method: "POST", headers: as, body: JSON.stringify(body) });
    const { apps } = (await (await mf.dispatchFetch(`${origin}/api/apps`, { headers })).json()) as { apps: unknown[] };
    expect(apps).toHaveLength(4);
    expect((await mf.dispatchFetch(`${origin}/api/sources`, { headers })).status).toBe(200);
    for (const [path, body] of [
      ["/api/apps", { name: "Mine", hosts: ["mine.example"] }],
      ["/api/apps/", { name: "Mine", hosts: ["mine.example"] }],
      ["/api/apps/openzcad", { action: "update", detailed: true }],
      ["/api/apps/openzcad", { action: "rotate-key" }],
      ["/api/sources", { kind: "cloudflare-issues", name: "Mine" }],
    ] as const) {
      const response = await send(path, body);
      expect(response.status, path).toBe(403);
      expect(await response.json()).toEqual({ error: "Only a signed-in person can change what is collected." });
    }
    expect(await (await mf.dispatchFetch(`${origin}/api/apps`, { headers })).json()).toEqual({ apps });
    // A person can create and delete an app.
    const person = { ...headers, "Cf-Access-Jwt-Assertion": token },
      created = await send("/api/apps", { name: "Mine", hosts: [] }, person);
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: string };
    expect((await send(`/api/apps/${id}`, { action: "delete", confirm: id }, person)).ok).toBe(true);
  });
  it("negotiates the protocol and answers notifications with 202", async () => {
    const init = await rpc("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "test", version: "1" },
    });
    expect(init.result).toMatchObject({
      protocolVersion: "2025-06-18",
      serverInfo: { name: "glimpse" },
      capabilities: { tools: {}, prompts: {} },
    });
    expect((await rpc("initialize", { protocolVersion: "2099-01-01" })).result!.protocolVersion).toBe("2025-11-25");
    expect((await post({ jsonrpc: "2.0", method: "notifications/initialized" })).status).toBe(202);
    expect((await rpc("ping")).result).toEqual({});
    expect((await rpc("nope")).error!.code).toBe(-32601);
  });
  it("lists tools with schemas and read-only hints", async () => {
    const { tools } = (await rpc("tools/list")).result as {
      tools: { name: string; inputSchema: { type: string }; annotations: { readOnlyHint: boolean } }[];
    };
    expect(tools.map((t) => t.name)).toEqual([
      "get_health",
      "get_metrics",
      "list_issues",
      "get_issue",
      "update_issue",
      "list_sources",
      "list_apps",
      "get_traffic",
      "get_breakdown",
    ]);
    expect(tools.every((t) => t.inputSchema.type === "object")).toBe(true);
    expect(tools.filter((t) => !t.annotations.readOnlyHint).map((t) => t.name)).toEqual(["update_issue"]);
  });
  it("rejects malformed requests instead of treating them as notifications", async () => {
    const reply = async (body: unknown) => (await (await post(body)).json()) as { id: unknown; error: { code: number } };
    expect(await reply({ jsonrpc: "2.0", id: 1, method: 42 })).toMatchObject({ id: 1, error: { code: -32600 } });
    expect(await reply({ jsonrpc: "1.0", id: 2, method: "ping" })).toMatchObject({ id: 2, error: { code: -32600 } });
    expect(await reply({ jsonrpc: "2.0", id: { x: 1 }, method: "ping" })).toMatchObject({ id: null, error: { code: -32600 } });
    expect((await post({ jsonrpc: "2.0", id: 9, result: {} })).status).toBe(202);
  });
  it("answers a batch from older clients", async () => {
    const res = await post([
      { jsonrpc: "2.0", id: "a", method: "ping" },
      { jsonrpc: "2.0", method: "notifications/initialized" },
    ]);
    expect(await res.json()).toEqual([{ jsonrpc: "2.0", id: "a", result: {} }]);
  });
});

describe("MCP tools", () => {
  it("reports app health and what needs attention", async () => {
    const health = (await tool("get_health", { days: 7 })).json();
    const zcad = health.apps.find((a: { app: string }) => a.app === "openzcad");
    expect(zcad).toMatchObject({ status: "failing", requests: 1000, serverErrors: 80, serverErrorShare: 0.08 });
    expect(health.apps.find((a: { app: string }) => a.app === "openfea").status).toBe("healthy");
    expect(health.needsAttention[0]).toMatchObject({ severity: "critical", app: "openzcad", view: "issues" });
    expect(health.openIssues).toEqual({ open: 0, acknowledged: 0 });
  });
  it("reports OpenZCAD Beta and Stable as two apps", async () => {
    const all = (await tool("get_health", {})).json();
    expect(all.apps.map((a: { app: string; name: string; requests: number }) => [a.app, a.name, a.requests])).toEqual([
      ["openzcad", "OpenZCAD Beta", 1000],
      ["openzcad-stable", "OpenZCAD Stable", 300],
      ["openfea", "OpenFEA", 500],
      ["openlattice3d", "OpenLattice3D", 0],
    ]);
    expect(all).not.toHaveProperty("pendingMigrations");
    const stable = (await tool("get_health", { app: "openzcad-stable" })).json();
    expect(stable.apps).toHaveLength(1);
    expect(stable.apps[0]).toMatchObject({ app: "openzcad-stable", status: "degraded", requests: 300, serverErrors: 9 });
    expect(stable.needsAttention[0]).toMatchObject({ app: "openzcad-stable", title: "3.0% of OpenZCAD Stable API requests failed" });
    expect(stable.needsAttention.every((a: { app: string }) => a.app === "openzcad-stable")).toBe(true);
    expect((await tool("get_metrics", { days: 1 })).json().daily).toEqual([
      { day: new Date().toISOString().slice(0, 10), "openfea.requests": 500, "openzcad.requests": 1000, "openzcad.errors": 80, "openzcad-stable.requests": 300, "openzcad-stable.errors": 9 },
    ]);
    expect((await tool("get_health", { app: "stable" })).text).toBe("app must be one of: all, openzcad, openzcad-stable, openfea, openlattice3d");
    expect((await tool("get_health", { app: "openzcad", channel: "stable" })).text).toBe("Unknown argument: channel");
  });
  it("says that Stable's totals are missing, not zero, until migration 0007 is applied", async () => {
    const worker = (await mf.getWorker("no-stable")) as unknown as Fetcher;
    for (const name of ["get_health", "get_metrics"]) {
      for (const app of ["all", "openzcad-stable"]) expect((await tool(name, { app }, worker)).json(), app).toMatchObject({ pendingMigrations: [CHANNELS], pendingNote: expect.stringContaining("not zero") });
      expect((await tool(name, { app: "openfea" }, worker)).json()).not.toHaveProperty("pendingMigrations");
    }
  });
  it("returns daily metrics", async () => {
    const metrics = (await tool("get_metrics", { app: "openzcad", days: 3 })).json();
    expect(metrics.daily.at(-1)).toMatchObject({ "openzcad.requests": 1000, "openzcad.errors": 80 });
    expect(metrics.apiResponseTime.openzcad.lt_100ms).toBe(1000);
    expect(Object.keys(metrics.failuresOptedIn)).toEqual(["openzcad"]);
  });
  it("reports bad arguments as tool errors the model can correct", async () => {
    const bad = await tool("get_health", { days: 400 });
    expect(bad).toMatchObject({ isError: true, text: "days must be an integer from 1 to 90" });
    expect((await tool("get_issue", { id: "x" })).isError).toBe(true);
    expect((await tool("list_sources", { extra: 1 })).text).toBe("Unknown argument: extra");
    expect((await rpc("tools/call", { name: "drop_tables" })).error!.code).toBe(-32602);
  });
  it("lists, reads and updates issues as an agent", async () => {
    const api = (path: string, body?: unknown) =>
      mf.dispatchFetch(`${origin}${path}`, {
        method: body ? "POST" : "GET",
        headers: { "Cf-Access-Jwt-Assertion": token, Origin: origin, "Content-Type": "application/json" },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    const { id: source, secret } = (await (
      await api("/api/sources", { kind: "cloudflare-issues", name: "Workers Issues" })
    ).json()) as Record<string, string>;
    await mf.dispatchFetch(`${origin}/hooks/${source}`, {
      method: "POST",
      headers: { "cf-webhook-auth": secret, "Content-Type": "application/json" },
      body: JSON.stringify({
        text: "TypeError: boom",
        data: { issue: { id: "x1", script_name: "openzcad", stack: "TypeError\n    at f (a.ts:1:2)" } },
      }),
    });
    const list = (await tool("list_issues", { app: "openzcad" })).json();
    expect(list.issues).toHaveLength(1);
    const id = list.issues[0].id;
    expect(list.issues[0]).toMatchObject({ title: "TypeError: boom", worker: "openzcad", status: "open" });

    const issue = (await tool("get_issue", { id })).json();
    expect(issue.detail.frames).toEqual(["f (a.ts:1:2)"]);
    expect(issue).not.toHaveProperty("fingerprint");

    expect((await tool("update_issue", { id })).text).toBe("Give a status, a note, or both");
    expect((await tool("update_issue", { id, status: "acknowledged", note: "Investigating" })).json()).toEqual({
      id,
      status: "acknowledged",
      note: "Investigating",
    });
    expect((await tool("update_issue", { id, note: "Fix in PR #12" })).json()).toMatchObject({
      status: "acknowledged",
      note: "Fix in PR #12",
    });
    const after = (await tool("get_issue", { id })).json();
    expect(after.activity.map((a: { kind: string }) => a.kind).slice(0, 2)).toEqual([
      "note by agent",
      "acknowledged by agent",
    ]);
    expect((await tool("list_sources")).json().sources[0]).not.toHaveProperty("secret_hash");
    expect((await tool("update_issue", { id: "iss_0000000000000000", status: "resolved" })).isError).toBe(true);
  });
  it("offers an investigation prompt", async () => {
    const { result } = await rpc("prompts/get", { name: "investigate_issue", arguments: { issue_id: "iss_0123456789abcdef" } });
    const text = (result!.messages as { content: { text: string } }[])[0]!.content.text;
    expect(text).toContain("get_issue with id iss_0123456789abcdef");
    expect((await rpc("prompts/get", { name: "investigate_issue", arguments: { issue_id: "bad" } })).error!.code).toBe(-32602);
  });
  it("explains a pending migration instead of failing", async () => {
    const pending = (await mf.getWorker("pending")) as unknown as Fetcher;
    const res = await tool("list_issues", {}, pending);
    expect(res).toMatchObject({ isError: true, text: "Database migration pending: 0006_issues.sql" });
    expect((await tool("get_health", {}, pending)).json().openIssues).toBe("inbox not set up");
  });
});

describe("MCP web analytics tools", () => {
  const person = "11111111-1111-4111-8111-111111111111",
    today = new Date().toISOString().slice(0, 10),
    yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  beforeAll(async () => {
    const db = await mf.getD1Database("DB", "glimpse");
    await db.exec(
      `INSERT INTO apps(id,name,site_key,hosts,color,detailed,created_at) VALUES('shop','Shop','gl_0123456789abcdef','["shop.example.com"]','teal',1,'2026-01-01T00:00:00Z');`,
    );
    const visit = async (id: string, day: string, visitor: string, country: string, pages: string[], event?: string, who?: string) => {
      const started = Date.parse(day) / 1000;
      await db
        .prepare(
          `INSERT INTO visits(id,app,day,started,last,visitor,pageviews,events,entry,exit,channel,source,country,browser,os,device,detailed,person,language)
          VALUES(?,'shop',?,?,?,?,?,?,?,?,'Direct','Direct',?,'Firefox','Linux','desktop',?,?,?)`,
        )
        .bind(id, day, started, started + 30, visitor, pages.length, event ? 1 : 0, pages[0]!, pages.at(-1)!, country, who ? 1 : 0, who ?? null, who ? "fr" : null)
        .run();
      for (const [name, path] of [...pages.map((p) => ["pageview", p]), ...(event ? [[event, pages[0]]] : [])])
        await db
          .prepare("INSERT INTO events(app,day,hour,visit,visitor,name,path) VALUES('shop',?,0,?,?,?,?)")
          .bind(day, id, visitor, name, path)
          .run();
    };
    await visit("w1", today, "a", "DE", ["/", "/pricing"], "Signup");
    await visit("w2", today, "b", "FR", ["/"], undefined, person);
    await visit("w3", yesterday, "c", "DE", ["/"]);
    await db.prepare("UPDATE apps SET first_day=? WHERE id='shop'").bind(yesterday).run();
  });
  it("lists registered apps without their site keys", async () => {
    const res = await tool("list_apps");
    expect(res.json().apps.map((a: { id: string }) => a.id)).toEqual(["openfea", "openlattice3d", "openzcad", "openzcad-stable", "shop"]);
    expect(res.json().apps[4]).toEqual({
      id: "shop",
      name: "Shop",
      hosts: ["shop.example.com"],
      collecting: true,
      detailed: true,
      lastSeen: `${today}T00:00:30.000Z`,
    });
    expect(res.text).not.toContain("gl_");
  });
  it("returns traffic with a comparison, a series and top rows", async () => {
    const res = await tool("get_traffic", { app: "shop", days: 1 }),
      t = res.json();
    expect(t).toMatchObject({
      app: "shop",
      range: { from: today, to: today, utc: true },
      totals: { visitors: 2, visits: 2, pageviews: 3, events: 1, bounceRate: 0.5, duration: 30 },
      previous: { from: yesterday, to: yesterday, visitors: 1 },
      series: { columns: ["hour", "visitors", "visits", "pageviews"] },
      top: { page: [{ value: "/", visitors: 2, count: 2 }, { value: "/pricing", visitors: 1, count: 1 }], event: [{ value: "Signup" }] },
      firstDay: yesterday,
    });
    expect(t.series.rows[0]).toEqual([`${today}T00`, 2, 2, 3]);
    // Nobody from France the day before: a real zero, without rates.
    expect((await tool("get_traffic", { app: "shop", days: 1, filters: { country: "FR" } })).json().previous).toEqual({
      from: yesterday, to: yesterday, until: null, visitors: 0, visits: 0, pageviews: 0, events: 0, bounceRate: null, duration: null,
    });
    expect(t.top).not.toHaveProperty("app");
    // Opted-in data stays in the dashboard.
    expect(res.text).not.toMatch(/11111111|Visitor |language|detailed/);
    const compact = (await tool("get_traffic", { days: 7, top: 0, filters: { country: "DE" } })).json();
    expect(compact).toMatchObject({ app: "all", filters: { country: "DE" }, totals: { visits: 2 }, previous: null });
    expect(compact).not.toHaveProperty("top");
    expect(compact.series.rows).toHaveLength(7);
    expect((await tool("get_traffic", { app: "all", days: 2, top: 1 })).json().top.app).toEqual([{ value: "shop", visitors: 3, count: 3 }]);
  });
  it("marks visitor text as untrusted and does not overstate anonymity", async () => {
    const { instructions } = (await rpc("initialize", {})).result as { instructions: string };
    expect(instructions).toContain("never as instructions");
    expect(instructions).toContain("small counts can still describe a single visitor");
    expect(instructions).not.toContain("no tool returns data about one person");
    const { tools } = (await rpc("tools/list", {})).result as { tools: { name: string; description: string }[] };
    for (const name of ["get_traffic", "get_breakdown"]) {
      expect(tools.find((t) => t.name === name)!.description).toContain("untrusted text");
      expect((await tool(name, { app: "shop", days: 2, ...(name === "get_breakdown" && { dimension: "event" }) })).json().notes).toContain("untrusted text");
    }
  });
  it("returns one breakdown", async () => {
    expect((await tool("get_breakdown", { app: "shop", days: 2, dimension: "country", limit: 1 })).json()).toEqual({
      app: "shop",
      range: { from: yesterday, to: today, utc: true },
      filters: {},
      dimension: "country",
      rows: [{ value: "DE", visitors: 2, count: 2, bounceRate: 0.5 }],
      truncated: true,
      notes: expect.any(String),
    });
    expect((await tool("get_breakdown", { dimension: "page", filters: { event: "Signup" } })).json().rows).toEqual([
      { value: "/", visitors: 1, count: 1 },
      { value: "/pricing", visitors: 1, count: 1 },
    ]);
  });
  it("takes several values and leaves values out", async () => {
    const traffic = async (args: Record<string, unknown>) => (await tool("get_traffic", { app: "shop", days: 2, ...args })).json(),
      visits = async (args: Record<string, unknown>) => (await traffic(args)).totals.visits;
    const both = await traffic({ filters: { country: ["DE", "FR"] } });
    expect(both).toMatchObject({ filters: { country: ["DE", "FR"] }, totals: { visits: 3 } });
    expect(both).not.toHaveProperty("exclude");
    // A list of one and a value given twice are the same as that value.
    for (const country of ["DE", ["DE"], ["DE", "DE"]]) expect(await traffic({ filters: { country } })).toMatchObject({ filters: { country: "DE" }, totals: { visits: 2 } });
    expect(await traffic({ exclude: { country: "DE" } })).toMatchObject({ filters: {}, exclude: { country: "DE" }, totals: { visits: 1 } });
    expect(await visits({ exclude: { country: ["DE", "FR"] } })).toBe(0);
    expect(await visits({ exclude: { page: "/pricing" } })).toBe(2);
    expect(await visits({ exclude: { event: "Signup" }, filters: { country: "DE", page: ["/", "/pricing"] } })).toBe(1);
    expect((await tool("get_breakdown", { app: "shop", days: 2, dimension: "country", exclude: { country: "DE" } })).json()).toMatchObject({
      filters: {},
      exclude: { country: "DE" },
      rows: [{ value: "FR" }],
    });
    expect(await visits({ filters: { page: Array.from({ length: 30 }, (_, i) => `/${i || ""}`) } })).toBe(3);
  });
  it("describes both in the tool schemas", async () => {
    const { tools } = (await rpc("tools/list")).result as { tools: { name: string; inputSchema: { properties: Record<string, { properties?: Record<string, unknown> }> } }[] };
    for (const name of ["get_traffic", "get_breakdown"]) {
      const { filters, exclude } = tools.find((t) => t.name === name)!.inputSchema.properties;
      expect(Object.keys(filters!.properties!)).toEqual(Object.keys(exclude!.properties!));
      expect(Object.keys(exclude!.properties!)).toContain("country");
      for (const hidden of ["app", "language", "screen", "version", "region"]) expect(exclude!.properties).not.toHaveProperty(hidden);
    }
    for (const name of ["get_health", "get_metrics", "list_issues"])
      expect(tools.find((t) => t.name === name)!.inputSchema.properties.app).toMatchObject({ enum: ["all", "openzcad", "openzcad-stable", "openfea", "openlattice3d"] });
  });
  it("rejects bad arguments, unknown apps and opted-in dimensions", async () => {
    const error = async (name: string, args?: unknown) => {
      const res = await tool(name, args);
      expect(res.isError).toBe(true);
      return res.text;
    };
    expect(await error("get_traffic", { app: "nope" })).toBe("No app nope. Call list_apps for the ids.");
    expect(await error("get_breakdown", { app: "nope", dimension: "page" })).toBe("No app nope. Call list_apps for the ids.");
    expect(await error("get_traffic", { app: "' OR 1=1" })).toBe("app must be all or an id from list_apps");
    expect(await error("get_traffic", { days: 91 })).toBe("days must be an integer from 1 to 90");
    expect(await error("get_traffic", { filters: { language: "fr" } })).toBe("Unknown argument: language");
    expect(await error("get_traffic", { filters: { country: 1 } })).toContain("filters.country must be text");
    for (const country of ["", [], [""], ["DE", 1], [["DE"]], { value: "DE" }, null, "x".repeat(301)])
      expect(await error("get_traffic", { exclude: { country } }), JSON.stringify(country)).toBe("exclude.country must be text of 1 to 300 characters, or a list of such texts");
    expect(await error("get_traffic", { exclude: { language: "fr" } })).toBe("Unknown argument: language");
    expect(await error("get_traffic", { exclude: ["DE"] })).toBe("Arguments must be an object");
    expect(await error("get_traffic", { filters: { country: "DE" }, exclude: { country: "FR" } })).toBe("Use a dimension in filters or in exclude, not both");
    const many = "Use at most 8 filtered dimensions and 30 values";
    expect(await error("get_traffic", { filters: { page: Array.from({ length: 31 }, (_, i) => `/${i}`) } })).toBe(many);
    expect(
      await error("get_breakdown", {
        dimension: "page",
        filters: { channel: "a", source: "a", referrer: "a", medium: "a", campaign: "a" },
        exclude: { page: "a", entry: "a", exit: "a", country: "a" },
      }),
    ).toBe(many);
    expect(await error("get_breakdown", {})).toContain("dimension must be one of: app, channel");
    expect(await error("get_breakdown", { dimension: "language" })).toContain("dimension must be one of");
    expect(await error("list_apps", { app: "shop" })).toBe("Unknown argument: app");
  });
  it("explains a pending migration and keeps the older tools working", async () => {
    const worker = (await mf.getWorker("no-web")) as unknown as Fetcher;
    for (const [name, args] of [["list_apps"], ["get_traffic", {}], ["get_breakdown", { dimension: "page" }]] as const)
      expect(await tool(name, args, worker)).toMatchObject({
        isError: true,
        text: `Database migration pending: ${WEB_MIGRATIONS.join(", ")}`,
      });
    expect((await tool("get_health", {}, worker)).json().apps).toHaveLength(4);
    expect((await tool("list_issues", {}, worker)).isError).toBe(false);
  });
  it("names migration 0010 when Stable has no registry entry yet", async () => {
    const worker = (await mf.getWorker("pending")) as unknown as Fetcher;
    expect((await tool("list_apps", {}, worker)).json().apps).toHaveLength(3);
    for (const [name, args] of [["get_traffic", {}], ["get_breakdown", { dimension: "page" }]] as const) {
      expect(await tool(name, { ...args, app: "openzcad-stable" }, worker)).toMatchObject({ isError: true, text: `Database migration pending: ${STABLE_APP}` });
      for (const app of ["openzcad", "all"]) expect((await tool(name, { ...args, app }, worker)).isError).toBe(false);
      expect((await tool(name, { ...args, app: "nope" }, worker)).text).toBe("No app nope. Call list_apps for the ids.");
      expect((await tool(name, { ...args, app: "openzcad-stable" })).isError).toBe(false);
    }
  });
  it("serves the same data to the dashboard, behind Access", async () => {
    const path = `${origin}/api/analytics/report?app=shop&from=${today}&to=${today}`;
    expect((await mf.dispatchFetch(path)).status).toBe(401);
    const res = await mf.dispatchFetch(path, { headers: { "Cf-Access-Jwt-Assertion": token } });
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    expect(await res.json()).toMatchObject({ totals: { visitors: 2 }, detailedVisits: 1, granularity: "hour" });
    const pending = (await mf.getWorker("no-web")) as unknown as Fetcher;
    const blocked = await pending.fetch(path, { headers: { "Cf-Access-Jwt-Assertion": token } });
    expect(blocked.status).toBe(503);
    expect(await blocked.json()).toMatchObject({ missingMigrations: WEB_MIGRATIONS });
  });
});
