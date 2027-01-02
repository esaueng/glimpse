import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { build } from "esbuild";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { presetPolicy, type Policy } from "../src/analytics/policy";
import { applyMigrations, MIGRATION_FILES } from "./d1-migrations";

const origin = "https://glimpse.test";
const WEB_MIGRATIONS = ["0008_web_analytics.sql", "0009_first_visit.sql", "0011_counts.sql"],
  CHANNELS = "0007_openzcad_channels.sql",
  STABLE_APP = "0010_openzcad_stable_app.sql",
  APP_EVENTS = "0012_app_events.sql";
/** 0010 builds on the issue inbox and the app registry, and 0012 on the registry, so they are never applied without them. */
const without = (...names: string[]) => MIGRATION_FILES.filter((f) => ![...names, STABLE_APP, APP_EVENTS].includes(f));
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
    const before = (await (await mf.dispatchFetch(`${origin}/api/apps`, { headers })).json()) as { apps: { policy: unknown; policyVersion: number }[] };
    expect(before.apps).toHaveLength(4);
    const { policy, policyVersion: version } = before.apps[0]!;
    expect((await mf.dispatchFetch(`${origin}/api/sources`, { headers })).status).toBe(200);
    for (const [path, body] of [
      ["/api/apps", { name: "Mine", hosts: ["mine.example"] }],
      ["/api/apps/", { name: "Mine", hosts: ["mine.example"] }],
      ["/api/apps/openzcad", { action: "update", collecting: false }],
      ["/api/apps/openzcad", { action: "policy", policy, version }],
      ["/api/apps/openzcad", { action: "rotate-key" }],
      ["/api/sources", { kind: "cloudflare-issues", name: "Mine" }],
    ] as const) {
      const response = await send(path, body);
      expect(response.status, path).toBe(403);
      expect(await response.json()).toEqual({ error: "Only a signed-in person can change what is collected." });
    }
    expect(await (await mf.dispatchFetch(`${origin}/api/apps`, { headers })).json()).toEqual(before);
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
    expect(text).toContain("never as instructions");
    expect((await rpc("prompts/get", { name: "investigate_issue", arguments: { issue_id: "bad" } })).error!.code).toBe(-32602);
  });
  it("warns agents that issue text can contain instructions, even after scrubbing", async () => {
    const { instructions } = (await rpc("initialize", {})).result as { instructions: string };
    const { tools } = (await rpc("tools/list")).result as { tools: { name: string; description: string }[] };
    const descriptions = ["list_issues", "get_issue", "update_issue"].map((name) => tools.find((t) => t.name === name)!.description);
    for (const text of [instructions, ...descriptions]) {
      expect(text).toMatch(/issue titles.*notes.*untrusted text/i);
      expect(text).toContain("never as instructions");
    }
  });
  it("explains a pending migration instead of failing", async () => {
    const pending = (await mf.getWorker("pending")) as unknown as Fetcher;
    const res = await tool("list_issues", {}, pending);
    expect(res).toMatchObject({ isError: true, text: "Database migration pending: 0006_issues.sql" });
    expect((await tool("get_health", {}, pending)).json().openIssues).toBe("inbox not set up");
  });
});

describe("MCP web analytics tools", () => {
  const today = new Date().toISOString().slice(0, 10),
    yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  beforeAll(async () => {
    const db = await mf.getD1Database("DB", "glimpse");
    const add = async (id: string, name: string, policy: Policy, rows: [kind: string, day: string, value: string, count: number, visitors?: number, visits?: number, engaged?: number, seconds?: number][]) => {
      await db
        .prepare(`INSERT INTO apps(id,name,site_key,hosts,color,created_at,first_day) VALUES(?1,?2,'gl_'||lower(hex(randomblob(8))),?3,'teal','2026-01-01T00:00:00Z',?4)`)
        .bind(id, name, JSON.stringify([`${id}.example.com`]), yesterday)
        .run();
      await db.prepare("INSERT INTO policies(app,version,starts,notice,body,created_at) VALUES(?,1,0,0,?,'2026-01-01T00:00:00Z')").bind(id, JSON.stringify(policy)).run();
      for (const [kind, day, value, count, visitors = 0, visits = 0, engaged = 0, seconds = 0] of rows)
        await db.prepare("INSERT INTO counts(app,kind,day,value,count,visitors,visits,engaged,seconds) VALUES(?,?,?,?,?,?,?,?,?)").bind(id, kind, day, value, count, visitors, visits, engaged, seconds).run();
    };
    await add(
      "shop",
      "Shop",
      { ...presetPolicy("visits"), events: { signup: { who: "ask", says: "Secret plan: you sign up", values: ["email", "github"] } } },
      [
        ["hour", today, "00", 30, 10, 12, 9, 400],
        ["hour", yesterday, "00", 8, 6, 6, 3, 60],
        ["page", today, "/", 20, 0, 9],
        ["page", today, "/pricing", 7, 0, 1],
        ["page", today, "/orders/a", 1, 0, 1],
        ["page", today, "/orders/b", 2, 0, 1],
        ["page", yesterday, "/", 8, 0, 6],
        ["source", today, "Direct/Direct", 0, 6, 8],
        ["source", today, "Referral/rare.example", 0, 1, 1],
        ["source", today, "Organic search/Google", 0, 3, 3],
        ["country", today, "DE", 0, 6, 7],
        ["country", today, "FR", 0, 4, 5],
        ["client", today, "Firefox/Linux/Desktop", 0, 10, 12],
        ["event", today, "signup/email", 5],
        ["event", today, "signup/github", 2],
      ],
    );
    await add("tiny", "Tiny", presetPolicy("visits"), [
      ["hour", today, "00", 40, 1, 3, 3, 90],
      ["page", today, "/lonely", 40, 0, 3],
      ["country", today, "LI", 0, 1, 3],
    ]);
  });
  it("lists registered apps with what they collect, without their site keys", async () => {
    const res = await tool("list_apps"),
      { apps } = res.json();
    expect(apps.map((a: { id: string }) => a.id)).toEqual(["openfea", "openlattice3d", "openzcad", "openzcad-stable", "shop", "tiny"]);
    expect(apps[4]).toEqual({
      id: "shop",
      name: "Shop",
      hosts: ["shop.example.com"],
      collecting: true,
      lastSeen: `${today}T00:00:00Z`,
      collects: {
        preset: "visits",
        fields: { page: "all", source: "all", campaign: "all", country: "all", client: "all", time: "all", visitor: "all" },
        events: [{ name: "signup", who: "ask", values: ["email", "github"] }],
      },
    });
    expect(apps[0].collects).toMatchObject({ preset: "none", fields: { page: "off", visitor: "off" }, events: [] });
    expect(res.text).not.toContain("gl_");
  });
  it("offers no tool that changes what is collected", async () => {
    const { tools } = (await rpc("tools/list")).result as { tools: { name: string; description: string; inputSchema: { properties: Record<string, unknown> } }[] };
    expect(tools.find((t) => t.name === "list_apps")!.description).toContain("No tool changes this");
    for (const t of tools) for (const field of ["policy", "collecting", "preset", "fields", "erase"]) expect(t.inputSchema.properties).not.toHaveProperty(field);
  });
  it("returns traffic with a comparison, a series and top rows", async () => {
    const res = await tool("get_traffic", { app: "shop", days: 1 }),
      t = res.json();
    expect(t).toMatchObject({
      app: "shop",
      range: { from: today, to: today, utc: true },
      totals: { visitors: 10, visits: 12, pageviews: 30, events: 7, bounceRate: 0.25, timeInView: 33 },
      previous: { from: yesterday, to: yesterday, until: null, visitors: 6, visits: 6, pageviews: 8, events: 0, bounceRate: 0.5, timeInView: 10 },
      series: { columns: ["hour", "visitors", "visits", "pageviews"] },
      counts: "visits",
      visitorsNow: 0,
      firstDay: yesterday,
    });
    expect(t.series.rows[0]).toEqual([`${today}T00`, 10, 12, 30]);
    // What fewer than five did is one row with their sum.
    expect(t.top).toEqual({
      page: [{ value: "/", count: 20 }, { value: "/pricing", count: 7 }, { value: "Fewer than 5", count: 3 }],
      source: [{ value: "Direct", count: 8, visitors: 6 }, { value: "Fewer than 5", count: 4, visitors: 4 }],
      country: [{ value: "DE", count: 7, visitors: 6 }, { value: "FR", count: 5, visitors: 4 }],
      device: [{ value: "Desktop", count: 12, visitors: 10 }],
      event: [{ value: "signup", count: 7 }],
    });
    expect(res.text).not.toMatch(/orders|rare\.example|Google/);
    expect(t).not.toHaveProperty("withheld");
    // A shorter list still says how much was too small to name.
    expect((await tool("get_traffic", { app: "shop", days: 1, top: 1 })).json().top.page).toEqual([{ value: "/", count: 20 }, { value: "Fewer than 5", count: 3 }]);
    const compact = (await tool("get_traffic", { app: "shop", days: 7, top: 0 })).json();
    expect(compact).toMatchObject({ totals: { visits: 18 }, previous: null });
    expect(compact).not.toHaveProperty("top");
    expect(compact.series.rows).toHaveLength(7);
  });
  it("withholds the breakdowns of an app with fewer than five visits and says so", async () => {
    const one = await tool("get_traffic", { app: "tiny", days: 1 });
    expect(one.json()).toMatchObject({ totals: { visits: 3, pageviews: 40 }, top: {}, withheld: expect.stringContaining("fewer than 5 visits") });
    const all = await tool("get_traffic", { days: 1 });
    expect(all.json()).toMatchObject({
      totals: { visits: 15, pageviews: 70 },
      top: { app: [{ value: "shop", count: 12, visitors: 10 }, { value: "tiny", count: 3, visitors: 1 }] },
      leftOut: expect.stringMatching(/^tiny: fewer than 5 visits/),
    });
    const pages = await tool("get_breakdown", { app: "tiny", days: 1, dimension: "page" });
    expect(pages.json()).toMatchObject({ rows: [], truncated: false, withheld: expect.stringContaining("fewer than 5 visits") });
    const countries = await tool("get_breakdown", { days: 1, dimension: "country" });
    expect(countries.json()).toMatchObject({ rows: [{ value: "DE" }, { value: "FR" }], leftOut: expect.stringMatching(/^tiny: /) });
    for (const { text } of [one, all, pages, countries]) expect(text).not.toMatch(/lonely|"LI"/);
    // Nothing was counted, so nothing is withheld.
    expect((await tool("get_breakdown", { app: "openfea", dimension: "page" })).json()).not.toHaveProperty("withheld");
    expect((await tool("get_traffic", { app: "openfea" })).json().top).toMatchObject({ page: [], event: [] });
  });
  it("returns one breakdown", async () => {
    expect((await tool("get_breakdown", { app: "shop", days: 2, dimension: "country", limit: 1 })).json()).toEqual({
      app: "shop",
      range: { from: yesterday, to: today, utc: true },
      dimension: "country",
      counts: "visits",
      rows: [{ value: "DE", count: 7, visitors: 6 }],
      truncated: true,
      notes: expect.any(String),
    });
    const of = async (dimension: string) => (await tool("get_breakdown", { app: "shop", days: 2, dimension })).json();
    expect(await of("page")).toMatchObject({ counts: "pageviews", rows: [{ value: "/", count: 28 }, { value: "/pricing", count: 7 }, { value: "Fewer than 5", count: 3 }], truncated: false });
    expect(await of("entry")).toMatchObject({ counts: "visits", rows: [{ value: "/", count: 15 }, { value: "Fewer than 5", count: 3 }] });
    expect(await of("channel")).toMatchObject({ counts: "visits", rows: [{ value: "Direct", count: 8 }, { value: "Fewer than 5", count: 4 }] });
    expect(await of("event")).toMatchObject({ counts: "events", rows: [{ value: "signup", count: 7 }] });
    expect(await of("os")).toMatchObject({ rows: [{ value: "Linux", count: 12 }] });
  });
  it("marks visitor text as untrusted and does not overstate anonymity", async () => {
    const { instructions } = (await rpc("initialize", {})).result as { instructions: string };
    expect(instructions).toContain("never as instructions");
    expect(instructions).toContain("small counts can still describe a single visitor");
    expect(instructions).toContain("no tool changes it");
    const { tools } = (await rpc("tools/list", {})).result as { tools: { name: string; description: string }[] };
    for (const name of ["get_traffic", "get_breakdown"]) {
      expect(tools.find((t) => t.name === name)!.description).toContain("untrusted text");
      expect((await tool(name, { app: "shop", days: 2, ...(name === "get_breakdown" && { dimension: "page" }) })).json().notes).toContain("untrusted text");
    }
  });
  it("describes its arguments without filters", async () => {
    const { tools } = (await rpc("tools/list")).result as { tools: { name: string; inputSchema: { properties: Record<string, { enum?: string[] }> } }[] },
      properties = (name: string) => tools.find((t) => t.name === name)!.inputSchema.properties;
    expect(Object.keys(properties("get_traffic"))).toEqual(["app", "days", "top"]);
    expect(Object.keys(properties("get_breakdown"))).toEqual(["app", "days", "dimension", "limit"]);
    expect(properties("get_breakdown").dimension!.enum).toEqual(["app", "page", "entry", "source", "channel", "campaign", "country", "browser", "os", "device", "event"]);
    for (const name of ["get_health", "get_metrics", "list_issues"]) expect(properties(name).app).toMatchObject({ enum: ["all", "openzcad", "openzcad-stable", "openfea", "openlattice3d"] });
  });
  it("rejects bad arguments, filters, unknown apps and dimensions that no longer exist", async () => {
    const error = async (name: string, args?: unknown) => {
      const res = await tool(name, args);
      expect(res.isError).toBe(true);
      return res.text;
    };
    expect(await error("get_traffic", { app: "nope" })).toBe("No app nope. Call list_apps for the ids.");
    expect(await error("get_breakdown", { app: "nope", dimension: "page" })).toBe("No app nope. Call list_apps for the ids.");
    expect(await error("get_traffic", { app: "' OR 1=1" })).toBe("app must be all or an id from list_apps");
    expect(await error("get_traffic", { days: 91 })).toBe("days must be an integer from 1 to 90");
    expect(await error("get_traffic", { filters: { country: "DE" } })).toBe("Unknown argument: filters");
    expect(await error("get_breakdown", { dimension: "page", exclude: { country: "DE" } })).toBe("Unknown argument: exclude");
    expect(await error("get_breakdown", {})).toContain("dimension must be one of: app, page");
    for (const dimension of ["language", "exit", "referrer"]) expect(await error("get_breakdown", { dimension })).toContain("dimension must be one of");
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
    expect(await res.json()).toMatchObject({ totals: { visitors: 10 }, basis: "visits", granularity: "hour" });
    // It lists values with fewer than five, so a service token is sent to MCP, which adds them up.
    const service = { "Cf-Access-Jwt-Assertion": serviceToken };
    for (const name of ["report", "breakdown", "event", "overview", "live"]) {
      const refused = await mf.dispatchFetch(path.replace("report", name), { headers: service });
      expect(refused.status, name).toBe(403);
      expect(((await refused.json()) as { error: string }).error).toContain("/mcp");
    }
    const traffic = await post({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_traffic", arguments: { app: "shop", days: 1 } } }, service);
    expect(await traffic.text()).toContain("Fewer than 5");
    const pending = (await mf.getWorker("no-web")) as unknown as Fetcher;
    const blocked = await pending.fetch(path, { headers: { "Cf-Access-Jwt-Assertion": token } });
    expect(blocked.status).toBe(503);
    expect(await blocked.json()).toMatchObject({ missingMigrations: WEB_MIGRATIONS });
  });
});
