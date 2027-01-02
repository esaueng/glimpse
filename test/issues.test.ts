import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { build } from "esbuild";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { applyMigrations, MIGRATION_FILES } from "./d1-migrations";
import { cloudflareIssues } from "../src/sources/model";
import { frames, scrub, shape } from "../src/sources/scrub";
import { appFor } from "../src/sources/store";

describe("scrub", () => {
  it("removes identifying values and keeps the explanation", () => {
    expect(
      scrub(
        "TypeError at https://api.example.com/v1/users/42?token=abc#x for jane@example.com from 203.0.113.9 id 3f2a9c1e-1b2c-4d5e-8f90-123456789abc",
      ),
    ).toBe("TypeError at https://api.example.com/v1/users/42 for [email] from [ip] id [id]");
    // Assembled at runtime so the secret scanner does not flag a fake token in the source.
    const jwt = ["eyJhbGciOiJIUzI1NiJ9", "eyJzdWIiOiIxMjM0NTY3ODkwIn0", "abcdefghijklmnop"].join(".");
    expect(scrub(`Authorization: Bearer ${jwt}`)).toBe("Authorization: [secret]");
    expect(scrub("password=hunter2 failed")).toBe("[secret] failed");
    // Compressed IPv6, without touching frames, times, C++ scopes or plain colons.
    expect(scrub("Failure from 2001:db8::1234, fe80::1%eth0 and ::1")).toBe("Failure from [ip], [ip] and [ip]");
    expect(scrub("TypeError: x at index.ts:22:5 at 12:30:45 in Foo::bar, a : b")).toBe(
      "TypeError: x at index.ts:22:5 at 12:30:45 in Foo::bar, a : b",
    );
    expect(scrub("at abc::def (file.cpp:12)")).toBe("at abc::def (file.cpp:12)");
    expect(scrub("word ".repeat(100), 20)).toHaveLength(20);
    expect(scrub("  ")).toBeNull();
    expect(scrub({})).toBeNull();
  });
  it("removes any word after a credential label, because error text contains real ones", () => {
    for (const [text, clean] of [
      ["Invalid token abc", "Invalid [secret]"],
      ["wrong password letmein for user", "wrong [secret] for user"],
      ["Password reset failed", "[secret] failed"],
      ["key  =  value", "[secret]"],
      ["user-key abc", "user-[secret]"],
      ["auth Bearer abcdef", "[secret] abcdef"],
      ["password token abc", "[secret] abc"],
      ["key =", "[secret]"],
      ["bad key ", "bad key"],
    ])
      expect(scrub(text), text).toBe(clean);
  });
  it("keeps only stack frames, with file names and no query strings", () => {
    expect(
      frames(
        "Error: user jane@example.com not found\n    at handler (src/routes/users.ts:12:5)\n    at https://x.example/worker.js?v=2:40:1\nsecret line",
      ),
    ).toEqual(["handler (users.ts:12:5)", "worker.js:40:1"]);
  });
  it("redacts complete quoted credential fields while preserving diagnostics", () => {
    const value = "example-value";
    for (const key of ["bearer", "token", "key", "secret", "password", "pwd", "auth", "Authorization", "api_key", "accessToken", "client-secret", "newPassword", "user_password", "passwd", "private_key", "x-api-key"]) {
      for (const quote of ['"', "'"])
        expect(scrub(`Failed: {${quote}${key}${quote}: ${quote}${value} with spaces${quote}, "code":"bad-input"} retry`))
          .toBe('Failed: {[secret], "code":"bad-input"} retry');
    }
    expect(scrub(`Failed: ${JSON.stringify({ password: `${value} with "quotes" and \\slashes`, code: "bad-input" })} retry`))
      .toBe('Failed: {[secret],"code":"bad-input"} retry');
    expect(scrub(`Failed: {'password': '${value} with \\'quotes\\' and \\\\slashes'} retry`))
      .toBe("Failed: {[secret]} retry");
    expect(scrub(`Failed: {"pass\\u0077ord":"${value}"} retry`)).toBe("Failed: {[secret]} retry");
    expect(scrub('Failed: {"pass\\u0077ord":"example \\"quoted\\" value"} retry')).toBe("Failed: {[secret]} retry");
    expect(scrub('Failed: {"Password\\u0000":"example value"} retry')).toBe("Failed: {[secret]} retry");
    expect(scrub(`Failed: password="${value} with spaces" retry`)).toBe("Failed: [secret] retry");
    expect(scrub(`Failed: {"password":"${value}","token":"other-value"} retry`)).toBe("Failed: {[secret],[secret]} retry");
    expect(scrub(`Failed: {"password": "${value} unfinished`)).toBe("Failed: {[secret]");
    expect(scrub(`Failed: {"password": "${value} unfinished\\`)).toBe("Failed: {[secret]");
    expect(scrub('TypeError: {"code":"bad-input","message":"cannot load"} at main.ts:4:2'))
      .toBe('TypeError: {"code":"bad-input","message":"cannot load"} at main.ts:4:2');
    expect(scrub('Unexpected token " in JSON at position 0 at main.ts:4:2'))
      .toBe("Unexpected [secret] in JSON at position 0 at main.ts:4:2");
    expect(scrub('Unexpected token " in JSON at position 0, file "a.json" line 3'))
      .toBe('Unexpected [secret] in JSON at position 0, file "a.json" line 3');
    expect(scrub("Authorization: Basic example-value")).toBe("Authorization: [secret]");
  });
  it("withholds structured and repeatedly serialized credential values", () => {
    for (const value of [["example-first", "example second"], { value: "example first", nested: ["example second"] }]) {
      const json = JSON.stringify({ password: value, code: "bad-input" });
      expect(scrub(`Failed: ${json} retry`)).toBe('Failed: {[secret],"code":"bad-input"} retry');
    }
    let json = JSON.stringify({ password: 'example first "quoted" \\ path', code: "bad-input" });
    for (let depth = 0; depth < 4; depth++) {
      const result = scrub(`Failed: ${json} retry`);
      expect(result).toContain("[secret]");
      expect(result).not.toContain("example");
      expect(result).not.toContain("quoted");
      json = JSON.stringify(json);
    }
    expect(scrub('body={\\"password\\":\\"example first\\"} retry')).toBe("body={[secret]} retry");
    for (const quote of ['"', "'"]) {
      let assignment = `password=${quote}example first${quote} tail`;
      for (let depth = 0; depth < 4; depth++) {
        expect(scrub(assignment)).toContain("[secret]");
        expect(scrub(assignment)).not.toContain("first");
        assignment = JSON.stringify(assignment);
      }
      expect(scrub(`x password=\\${quote}example first\\${quote} tail`)).toBe("x [secret] tail");
    }
    expect(scrub("Failed: {'pass\\u0077ord':'example value'} retry")).toBe("Failed: {[secret]} retry");
    expect(scrub('Failed: {"password":{"nested":["example value"]}')).toBe("Failed: {[secret]");
    expect(scrub('Failed: {"password":["example value"} trailing')).toBe("Failed: {[secret]");
    expect(scrub('Path C:\\work\\file.js and \\"quoted\\" prose')).toBe('Path C:\\work\\file.js and \\"quoted\\" prose');
  });
  it("handles maximum-size escaped-quote text without rescanning every escaped delimiter", () => {
    for (const quote of ['"', "'"]) {
      const text = `\\${quote}`.repeat(21000);
      expect(scrub(text)).toHaveLength(200);
      expect(scrub(`${text} {"password":"example secret"}`)).not.toContain("example");
    }
  });
  it("describes a payload by key paths only", () => {
    expect(shape({ data: { issue: { id: "secret-value", tags: ["a"] } }, ts: 1 })).toEqual([
      "data",
      "data.issue",
      "data.issue.id",
      "data.issue.tags",
      "ts",
    ]);
  });
});

describe("Cloudflare Workers Issues adapter", () => {
  it("reads the Workers Issues delivery rather than its notification timestamp", () => {
    const issue = {
      id: "abc", title: "HTTP 503", count: "17", status: "active",
      services: [{ name: "openzcad-beta", type: "worker" }],
      first_observed: "2026-12-01T00:00:00Z", last_observed: "2026-12-02T00:00:00Z",
    };
    const parse = (value: unknown) => cloudflareIssues.parse({ data: { issue: value }, ts: 1800000000 });
    expect(parse(issue)).toMatchObject({ events: [{
      fingerprint: "id:abc", service: "openzcad-beta", occurrences: 17, resolved: false,
      firstSeen: "2026-12-01T00:00:00.000Z", lastSeen: "2026-12-02T00:00:00.000Z",
    }] });
    expect(parse({ ...issue, status: "resolved", services: [...issue.services, { name: "other" }] }))
      .toMatchObject({ events: [{ service: null, resolved: true }] });
  });
  it("recognises the Save and Test message", () => {
    expect(
      cloudflareIssues.parse({
        text: "Hello World! This is a test message sent from https://cloudflare.com. If you can see this, your webhook is configured properly.",
      }),
    ).toEqual({ kind: "test" });
  });
  it("classifies vulnerability scans as security with the reported risk", () => {
    const parsed = cloudflareIssues.parse({
      name: "Issues",
      text: "Potential vulnerability scan · wordpress · low risk",
      data: { script_name: "openzcad", occurrences: 48 },
      ts: 1794700000,
    });
    expect(parsed.kind).toBe("events");
    const [event] = parsed.kind === "events" ? parsed.events : [];
    expect(event).toMatchObject({
      title: "Potential vulnerability scan · wordpress · low risk",
      category: "security",
      severity: "info",
      service: "openzcad",
      occurrences: 48,
      fingerprint: "title:openzcad:potential vulnerability scan · wordpress · low risk",
      resolved: false,
    });
  });
  it("uses an issue id, error type and scrubbed stack when present", () => {
    const parsed = cloudflareIssues.parse({
      alert_type: "workers_observability_alert",
      alert_correlation_id: "per-delivery",
      data: {
        issue: {
          id: "abc123",
          title: "TypeError: Cannot read properties of undefined (reading 'name')",
          script_name: "openfea-api",
          error_type: "TypeError",
          stack: "TypeError: x\n    at load (src/a.ts:1:2)",
          url: "https://dash.cloudflare.com/acct/workers/services/view/openfea-api/production/issues/abc123?tab=1",
        },
      },
    });
    const [event] = parsed.kind === "events" ? parsed.events : [];
    expect(event).toMatchObject({
      fingerprint: "id:abc123",
      category: "error",
      severity: "warning",
      service: "openfea-api",
      url: "https://dash.cloudflare.com/acct/workers/services/view/openfea-api/production/issues/abc123",
      detail: { errorType: "TypeError", frames: ["load (a.ts:1:2)"] },
    });
  });
  it("marks alert end events as resolved and rejects payloads without a title", () => {
    const parsed = cloudflareIssues.parse({
      alert_event: "ALERT_STATE_EVENT_END",
      data: { episode: { id: "ep1", summary: "Error rate above 5%" } },
    });
    expect(parsed.kind === "events" && parsed.events[0]!.resolved).toBe(true);
    expect(cloudflareIssues.parse({ data: {} })).toEqual({ kind: "unrecognised" });
    expect(cloudflareIssues.parse([])).toEqual({ kind: "unrecognised" });
  });
});

describe("the app of a Worker", () => {
  let mf: Miniflare;
  const names: [worker: string | null, app: string | null][] = [
    ["openzcad", "openzcad"],
    ["openzcad-api", "openzcad"],
    ["openzcad_jobs", "openzcad"],
    ["openzcad-beta", "openzcad"],
    ["openzcad-stable", "openzcad-stable"],
    ["OpenZCAD-Stable", "openzcad-stable"],
    ["openzcad-stable-api", "openzcad-stable"],
    ["openzcad-stable_jobs", "openzcad-stable"],
    // Only a whole word counts.
    ["openzcad-stables", "openzcad"],
    ["openzcadstable", null],
    ["openfea", "openfea"],
    ["openlattice3d-api", "openlattice3d"],
    ["blog", null],
    ["", null],
    [null, null],
  ];
  const database = async (binding: string) => (await mf.getD1Database(binding)) as unknown as D1Database;
  beforeAll(async () => {
    mf = new Miniflare(convertV4MiniflareOptions({ modules: true, script: "export default {}", compatibilityDate: "2026-10-15", d1Databases: ["DB", "EMPTY"] }));
    await applyMigrations(await database("DB"));
  }, 30000);
  afterAll(() => mf?.dispose());

  it("comes from the Worker's name, and Stable's Workers are not Beta's", async () => {
    // Also without the tables of the Costs page.
    for (const binding of ["DB", "EMPTY"]) for (const [worker, app] of names) expect(await appFor(await database(binding), worker), `${binding} ${worker}`).toBe(app);
  });
  it("follows the group chosen on the Costs page, except that a name says more than the OpenZCAD group", async () => {
    const db = await database("DB");
    await db.exec("INSERT INTO cf_apps(id,name) VALUES('openzcad','OpenZCAD'),('openzcad-stable','OpenZCAD Stable'),('openfea','OpenFEA'),('blog','Blog');");
    for (const [worker, group, app, active = 1] of [
      ["cad-api", "openzcad-stable", "openzcad-stable"],
      ["cad-web", "openzcad", "openzcad"],
      ["openzcad-api", "openzcad-stable", "openzcad-stable"],
      ["openzcad-stable-api", "openzcad", "openzcad-stable"],
      ["openzcad-stable-solver", "openfea", "openfea"],
      ["openzcad-stable", "blog", "openzcad-stable"],
      ["openzcad-old", "openfea", "openzcad", 0],
    ] as [string, string, string, number?][]) {
      await db.prepare("INSERT INTO cf_resources(id,native_id,name,kind,app,active,seen_at) VALUES('Workers:'||?1,?1,?1,'Workers',?2,?3,'2026-12-22')").bind(worker, group, active).run();
      expect(await appFor(db, worker), worker).toBe(app);
    }
  });
});

describe("webhook and inbox service", () => {
  let mf: Miniflare, token: string;
  const origin = "https://glimpse.test";
  const issuer = "https://test.cloudflareaccess.com";
  type Init = { method?: string; body?: string; headers?: Record<string, string> };
  const api = (path: string, init: Init = {}) =>
    mf.dispatchFetch(`${origin}${path}`, {
      ...init,
      headers: {
        "Cf-Access-Jwt-Assertion": token,
        Origin: origin,
        "Content-Type": "application/json",
        ...init.headers,
      },
    });
  const deliver = (id: string, secret: string | null, body: unknown) =>
    mf.dispatchFetch(`${origin}/hooks/${id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(secret === null ? {} : { "cf-webhook-auth": secret }) },
      body: JSON.stringify(body),
    });
  const scan = (occurrences: number, extra: Record<string, unknown> = {}) => ({
    name: "Issues",
    text: "Potential vulnerability scan · secret-files · low risk",
    data: { script_name: "openzcad", occurrences, ...extra },
    ts: Math.floor(Date.now() / 1000),
  });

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
    mf = new Miniflare(convertV4MiniflareOptions({ workers: [worker("glimpse", "db"), worker("pending", "pending-db")] }));
    await applyMigrations(await mf.getD1Database("DB", "glimpse"));
    await applyMigrations(
      await mf.getD1Database("DB", "pending"),
      // 0010 moves issues, so it is never applied without the inbox.
      MIGRATION_FILES.filter((f) => f !== "0006_issues.sql" && f !== "0010_openzcad_stable_app.sql"),
    );
  }, 30000);
  afterAll(() => mf?.dispose());

  it("keeps the inbox API behind Access", async () => {
    const res = await mf.dispatchFetch(`${origin}/api/issues`);
    expect(res.status).toBe(401);
  });

  it("creates a source, authenticates deliveries and groups repeats", async () => {
    const created = await api("/api/sources", {
      method: "POST",
      body: JSON.stringify({ kind: "cloudflare-issues", name: "Workers Issues" }),
    });
    expect(created.status).toBe(201);
    const { id, secret, url, header } = (await created.json()) as Record<string, string>;
    expect(url).toBe(`${origin}/hooks/${id}`);
    expect(header).toBe("cf-webhook-auth");

    // No Access token is needed, but the secret is.
    expect((await deliver(id, null, scan(1))).status).toBe(401);
    expect((await deliver(id, "wrong", scan(1))).status).toBe(401);
    expect((await deliver("src_unknown000", secret, scan(1))).status).toBe(401);
    expect((await deliver(id, secret, scan(12))).status).toBe(202);
    expect((await deliver(id, secret, scan(30))).status).toBe(202);

    const list = (await (await api("/api/issues")).json()) as {
      issues: { id: string; app: string; occurrences: number; deliveries: number; status: string; category: string }[];
      counts: Record<string, number>;
    };
    expect(list.issues).toHaveLength(1);
    expect(list.issues[0]).toMatchObject({ app: "openzcad", occurrences: 30, deliveries: 2, status: "open", category: "security" });
    expect(list.counts).toEqual({ open: 1, acknowledged: 0, resolved: 0, ignored: 0 });

    const sources = (await (await api("/api/sources")).json()) as { sources: Record<string, unknown>[] };
    expect(sources.sources[0]).toMatchObject({ id, received: 2, rejected: 2, last_status: "ok: 1 issue" });
    expect(JSON.stringify(sources)).not.toContain(secret);
    expect(sources.sources[0]).not.toHaveProperty("secret_hash");
  });

  it("lists Stable's issues under Stable, and moves an earlier one there when it happens again", async () => {
    const { id: source, secret } = (await (
      await api("/api/sources", { method: "POST", body: JSON.stringify({ kind: "cloudflare-issues", name: "Stable" }) })
    ).json()) as Record<string, string>;
    const crash = { text: "Stable crash", data: { issue: { id: "s1", script_name: "openzcad-stable" } } },
      titles = async (app: string) => ((await (await api(`/api/issues?app=${app}`)).json()) as { issues: { title: string }[] }).issues.map((i) => i.title);
    await deliver(source, secret, crash);
    expect(await titles("openzcad-stable")).toEqual(["Stable crash"]);
    expect(await titles("openzcad")).not.toContain("Stable crash");
    // As it was stored before the two were told apart.
    const db = await mf.getD1Database("DB", "glimpse");
    await db.prepare("UPDATE issues SET app='openzcad' WHERE service='openzcad-stable'").run();
    expect(await titles("openzcad-stable")).toEqual([]);
    await deliver(source, secret, crash);
    expect(await titles("openzcad-stable")).toEqual(["Stable crash"]);
    await db.exec("DELETE FROM issues WHERE service='openzcad-stable';");
  });

  it("reopens resolved issues on a new occurrence but keeps ignored ones ignored", async () => {
    const { id: source, secret } = (await (
      await api("/api/sources", { method: "POST", body: JSON.stringify({ kind: "cloudflare-issues", name: "Second" }) })
    ).json()) as Record<string, string>;
    await deliver(source, secret, { text: "Crash", data: { issue: { id: "i1", script_name: "openfea" } } });
    const issue = ((await (await api("/api/issues?app=openfea")).json()) as { issues: { id: string }[] }).issues[0]!;

    expect(
      (await api(`/api/issues/${issue.id}`, { method: "POST", body: JSON.stringify({ status: "resolved", note: "Fixed in #40" }) }))
        .status,
    ).toBe(204);
    await deliver(source, secret, { text: "Crash", data: { issue: { id: "i1", script_name: "openfea" } } });
    let detail = (await (await api(`/api/issues/${issue.id}`)).json()) as {
      status: string;
      note: string;
      activity: { kind: string }[];
    };
    expect(detail.status).toBe("open");
    expect(detail.note).toBe("Fixed in #40");
    expect(detail.activity.map((a) => a.kind)).toEqual(["reopened", "resolved by dashboard", "opened"]);

    await api(`/api/issues/${issue.id}`, { method: "POST", body: JSON.stringify({ status: "ignored" }) });
    await deliver(source, secret, { text: "Crash", data: { issue: { id: "i1", script_name: "openfea" } } });
    detail = (await (await api(`/api/issues/${issue.id}`)).json()) as typeof detail;
    expect(detail.status).toBe("ignored");
  });

  it("never stores a source's raw issue key", async () => {
    const { id, secret } = (await (
      await api("/api/sources", { method: "POST", body: JSON.stringify({ kind: "cloudflare-issues", name: "Keys" }) })
    ).json()) as Record<string, string>;
    await deliver(id, secret, { text: "Crash", data: { issue: { id: "alice@example.com", script_name: "openlattice3d" } } });
    const body = await (await api("/api/issues?app=openlattice3d")).text();
    expect(body).toContain("Crash");
    expect(body).not.toContain("alice");
  });

  it("redacts webhook credentials before insert and update, dashboard reads and MCP reads", async () => {
    const { id: source, secret } = (await (
      await api("/api/sources", { method: "POST", body: JSON.stringify({ kind: "cloudflare-issues", name: "Redaction regression" }) })
    ).json()) as Record<string, string>;
    const db = await mf.getD1Database("DB", "glimpse");
    for (const [value, credentials, redacted] of [
      ["first-example", JSON.stringify({ password: "first-example with spaces" }), "{[secret]}"],
      ["updated-example", JSON.stringify({ password: ["updated-example", "updated-example with spaces"] }), "{[secret]}"],
      ["encoded-example", JSON.stringify(JSON.stringify({ password: 'encoded-example with "quotes"' })), '"{[secret]}"'],
      ["escaped-example", 'password=\\"escaped-example with spaces\\"', "[secret]"],
    ]) {
      expect((await deliver(source, secret, {
        data: { issue: {
          id: "redaction-regression",
          title: `Failure ${credentials}`,
          script_name: `openfea ${credentials}`,
          error_type: `TypeError ${credentials}`,
          stack: `Error\n    at handler ${credentials} (src/main.ts:4:2)`,
        }, trigger: `delivery ${credentials}` },
      })).status).toBe(202);
      const stored = await db.prepare("SELECT * FROM issues WHERE source=?").bind(source).first<{ id: string; title: string; detail: string }>();
      expect(stored).not.toBeNull();
      expect(stored!.title).toBe(`Failure ${redacted}`);
      expect(JSON.parse(stored!.detail)).toEqual({
        errorType: `TypeError ${redacted}`,
        frames: [`handler ${redacted} (main.ts:4:2)`],
        trigger: `delivery ${redacted}`,
      });
      expect(JSON.stringify(stored)).not.toContain(value);
      for (const path of ["/api/issues", `/api/issues/${stored!.id}`]) {
        const response = await api(path);
        expect(response.status).toBe(200);
        const body = await response.text();
        const data = JSON.parse(body) as { issues?: { id: string; title: string }[]; title?: string };
        expect(data.issues ? data.issues.find((issue) => issue.id === stored!.id)?.title : data.title).toBe(`Failure ${redacted}`);
        expect(body).not.toContain(value);
      }
      for (const [name, args] of [["list_issues", {}], ["get_issue", { id: stored!.id }]] as const) {
        const response = await api("/mcp", {
          method: "POST",
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
        });
        expect(response.status).toBe(200);
        const body = await response.json() as { result: { content: { text: string }[]; isError?: boolean } };
        expect(body.result.isError).not.toBe(true);
        const data = JSON.parse(body.result.content[0]!.text) as { issues?: { id: string; title: string }[]; title?: string };
        expect(data.issues ? data.issues.find((issue) => issue.id === stored!.id)?.title : data.title).toBe(`Failure ${redacted}`);
        expect(JSON.stringify(body)).not.toContain(value);
      }
    }
  });

  it("repairs an unattributed delivery when the same issue is sent with its service and dates", async () => {
    const { id, secret } = (await (await api("/api/sources", {
      method: "POST", body: JSON.stringify({ kind: "cloudflare-issues", name: "Replay" }),
    })).json()) as Record<string, string>;
    const issue = { id: "retry", title: "Failure on beta" };
    await deliver(id, secret, { data: { issue } });
    const replay = { data: { issue: { ...issue, services: [{ name: "openzcad-beta" }], count: 3,
      first_observed: "2026-01-01T00:00:00Z", last_observed: "2026-01-04T00:00:00Z" } } };
    await deliver(id, secret, replay);
    await deliver(id, secret, replay);
    const db = await mf.getD1Database("DB", "glimpse");
    const rows = await db.prepare("SELECT app,service,first_seen,last_seen,occurrences FROM issues WHERE source=?").bind(id).all();
    expect(rows.results).toEqual([{ app: "openzcad", service: "openzcad-beta", occurrences: 3,
      first_seen: "2026-01-01T00:00:00.000Z", last_seen: "2026-01-04T00:00:00.000Z" }]);
  });

  it("uses resolution time for earlier deliveries and clears a shared issue’s single owner", async () => {
    const { id, secret } = (await (await api("/api/sources", {
      method: "POST", body: JSON.stringify({ kind: "cloudflare-issues", name: "Shared" }),
    })).json()) as Record<string, string>;
    const issue = { id: "old", title: "Shared failure" };
    await deliver(id, secret, { data: { issue, script_name: "openzcad-beta" }, ts: "2026-01-04T10:01:00Z" });
    await deliver(id, secret, { ts: "2026-01-04T10:02:00Z", data: { issue: {
      ...issue, status: "resolved", last_observed: "2026-01-04T10:00:00Z",
      services: [{ name: "openzcad-beta" }, { name: "openfea" }],
    } } });
    const db = await mf.getD1Database("DB", "glimpse");
    expect(await db.prepare("SELECT app,service,status FROM issues WHERE source=?").bind(id).first())
      .toEqual({ app: null, service: null, status: "resolved" });
  });

  it("scopes one shared alert to the affected apps, retaining membership on status-only deliveries", async () => {
    const { id, secret } = (await (await api("/api/sources", {
      method: "POST", body: JSON.stringify({ kind: "cloudflare-issues", name: "Multi" }),
    })).json()) as Record<string, string>;
    const issue = { id: "many", title: "Multi-service incident", risk: "critical" };
    const inbox = async (app: string) => (await (await api(`/api/issues?app=${app}&status=active&category=error`)).json()) as {
      issues: { title: string; detail: { affectedApps?: string[] } }[]; counts: { open: number };
    };
    const before = (await inbox("openfea")).counts.open;
    const services = ["openzcad-stable", "openfea", "openfea-api", "unknown"].map((name) => ({ name }));
    await deliver(id, secret, { data: { issue: { ...issue, services } } });
    await deliver(id, secret, { data: { issue } });
    for (const app of ["all", "openfea", "openzcad-stable"]) {
      const rows = (await inbox(app)).issues.filter((i) => i.title === issue.title);
      expect(rows.map((i) => i.detail.affectedApps)).toEqual([["openzcad-stable", "openfea"]]);
    }
    expect((await inbox("openfea")).counts.open).toBe(before + 1);
    expect((await inbox("openzcad")).issues.map((i) => i.title)).not.toContain(issue.title);
    await deliver(id, secret, { data: { issue: { ...issue, services: [{ name: "openzcad-stable" }] } } });
    expect((await inbox("openfea")).counts.open).toBe(before);
  });

  it("ignores replays and stale end events when choosing a status", async () => {
    const { id: source, secret } = (await (
      await api("/api/sources", { method: "POST", body: JSON.stringify({ kind: "cloudflare-issues", name: "Order" }) })
    ).json()) as Record<string, string>;
    const at = (s: number) => Math.floor(Date.now() / 1000) - s;
    const crash = (ts: number, extra: Record<string, unknown> = {}) => ({
      text: "Order crash",
      ts,
      data: { issue: { id: "order-1", script_name: "openzcad", occurrences: 3 } },
      ...extra,
    });
    await deliver(source, secret, crash(at(600)));
    const issue = ((await (await api("/api/issues?category=error&app=openzcad")).json()) as {
      issues: { id: string; title: string }[];
    }).issues.find((i) => i.title === "Order crash")!;
    const status = async () => ((await (await api(`/api/issues/${issue.id}`)).json()) as { status: string }).status;

    // An end event older than the latest occurrence does not resolve it.
    await deliver(source, secret, crash(at(900), { alert_event: "ALERT_STATE_EVENT_END" }));
    expect(await status()).toBe("open");

    await api(`/api/issues/${issue.id}`, { method: "POST", body: '{"status":"resolved"}' });
    // Replaying the same occurrence does not reopen it.
    await deliver(source, secret, crash(at(600)));
    expect(await status()).toBe("resolved");
    // A newer occurrence does.
    await deliver(source, secret, crash(at(0) + 1));
    expect(await status()).toBe("open");
    // A current end event resolves it, effective at the event's time: an occurrence after
    // that time reopens it even when the end event was delivered late.
    await deliver(source, secret, crash(at(0) - 120, { alert_event: "ALERT_STATE_EVENT_END" }));
    expect(await status()).toBe("open");
    await deliver(source, secret, crash(at(0) + 2, { alert_event: "ALERT_STATE_EVENT_END" }));
    expect(await status()).toBe("resolved");

    // A late-delivered end event (stamped 5 min ago) must not hide an occurrence after it.
    const late = (ts: number, extra: Record<string, unknown> = {}) => ({
      text: "Late crash",
      ts,
      data: { issue: { id: "order-2", script_name: "openzcad" } },
      ...extra,
    });
    await deliver(source, secret, late(at(600)));
    const second = ((await (await api("/api/issues?app=openzcad&category=error")).json()) as {
      issues: { id: string; title: string }[];
    }).issues.find((i) => i.title === "Late crash")!;
    const secondStatus = async () =>
      ((await (await api(`/api/issues/${second.id}`)).json()) as { status: string }).status;
    await deliver(source, secret, late(at(300), { alert_event: "ALERT_STATE_EVENT_END" }));
    expect(await secondStatus()).toBe("resolved");
    await deliver(source, secret, late(at(200)));
    expect(await secondStatus()).toBe("open");
  });

  it("validates writes and filters", async () => {
    expect((await api("/api/issues?status=everything")).status).toBe(400);
    expect((await api("/api/issues/iss_0000000000000000", { method: "POST", body: '{"status":"open"}' })).status).toBe(404);
    expect((await api("/api/issues/iss_0000000000000000", { method: "POST", body: '{"status":"gone"}' })).status).toBe(400);
    expect(
      (
        await api("/api/sources", {
          method: "POST",
          headers: { Origin: "https://evil.test" },
          body: JSON.stringify({ kind: "cloudflare-issues", name: "x" }),
        })
      ).status,
    ).toBe(403);
    expect((await api("/api/sources", { method: "POST", body: JSON.stringify({ kind: "nope", name: "x" }) })).status).toBe(400);
  });

  it("keeps the key paths of an unrecognised payload, never its values", async () => {
    const { id, secret } = (await (
      await api("/api/sources", { method: "POST", body: JSON.stringify({ kind: "cloudflare-issues", name: "Third" }) })
    ).json()) as Record<string, string>;
    expect((await deliver(id, secret, { data: { mystery: "jane@example.com" } })).status).toBe(202);
    const sources = (await (await api("/api/sources")).json()) as { sources: { id: string; shape: string; last_status: string }[] };
    const row = sources.sources.find((s) => s.id === id)!;
    expect(row.last_status).toBe("unrecognised payload");
    expect(JSON.parse(row.shape)).toEqual(["data", "data.mystery"]);
    expect(row.shape).not.toContain("jane");
  });

  it("rotates and deletes sources", async () => {
    const { id, secret } = (await (
      await api("/api/sources", { method: "POST", body: JSON.stringify({ kind: "cloudflare-issues", name: "Rotate" }) })
    ).json()) as Record<string, string>;
    const rotated = (await (await api(`/api/sources/${id}`, { method: "POST", body: '{"action":"rotate"}' })).json()) as {
      secret: string;
    };
    expect(rotated.secret).not.toBe(secret);
    expect((await deliver(id, secret, scan(1))).status).toBe(401);
    expect((await deliver(id, rotated.secret, scan(1))).status).toBe(202);
    expect((await api(`/api/sources/${id}`, { method: "POST", body: '{"action":"delete"}' })).status).toBe(204);
    expect((await deliver(id, rotated.secret, scan(1))).status).toBe(401);
  });

  it("answers 503 until migration 0006 is applied", async () => {
    // getWorker's typings describe a Request-like object; at runtime it is a Fetcher.
    const pending = (await mf.getWorker("pending")) as unknown as {
      fetch(url: string, init?: Init): Promise<Response>;
    };
    expect((await pending.fetch(`${origin}/hooks/src_abcdefgh`, { method: "POST", body: "{}" })).status).toBe(503);
    const res = await pending.fetch(`${origin}/api/issues`, { headers: { "Cf-Access-Jwt-Assertion": token } });
    expect(res.status).toBe(503);
    expect(((await res.json()) as { missingMigrations: string[] }).missingMigrations).toEqual(["0006_issues.sql"]);
  });
});
