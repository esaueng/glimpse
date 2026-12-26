import { describe, expect, it, vi } from "vitest";
import { readJsonConfig } from "./json-config";
import demoWorker from "../src/demo";
import { demoStats } from "../web/demo-data";
import {
  ACTIVITY_FIELDS,
  ACTIVITY_MIN_COUNT,
  census,
  CENSUS_FIELDS,
  thresholdActivity,
} from "../src/expanded";
import { BUILTIN_APPS, metric, productOf } from "../src/contract";
const now = new Date("2026-10-15T12:00:00Z");
const range = {
  app: "all",
  level: "optional",
  from: "2026-10-01",
  to: "2026-10-15",
};
describe("synthetic demo", () => {
  it("generates deterministic valid aggregate rows and snapshots for all apps", () => {
    const data = demoStats(range, now);
    expect(data).toEqual(demoStats(range, now));
    expect(new Set(data.rows.map((r) => r.app))).toEqual(new Set(BUILTIN_APPS));
    expect(data.rows.length).toBeGreaterThan(100);
    for (const { app, level, event, bucket, count } of data.rows) {
      expect(metric({ level, event, bucket }, productOf(app))).not.toBeNull();
      expect(count).toBeGreaterThan(0);
    }
    for (const app of ["openzcad", "openzcad-stable"])
      expect(data.census.filter((row) => row.app === app)).toHaveLength(15);
    expect(data.census).toHaveLength(30);
    for (const row of data.census) {
      expect(
        census(
          Object.fromEntries(
            ["generation", ...CENSUS_FIELDS, ...ACTIVITY_FIELDS].map((k) => [
              k,
              row[k as keyof typeof row],
            ]),
          ),
          "openzcad",
        ),
      ).not.toBeNull();
      // Demo activity passes the same k-threshold: the three idle accounts are withheld.
      expect(row.idle90d).toBeNull();
      expect(row.active7d).toBeGreaterThanOrEqual(ACTIVITY_MIN_COUNT);
      expect(thresholdActivity(row)).toEqual(row);
    }
    const appsSending = (event: string) =>
      [...new Set(data.rows.filter((r) => r.event === event).map((r) => r.app))].sort();
    // Every new diagnostic code appears for every app (OpenLattice3D since ADR 0001).
    for (const event of ["error_unresponsive", "error_gpu_lost", "error_out_of_memory", "error_worker"])
      expect(appsSending(event)).toEqual([...BUILTIN_APPS].sort());
    // OpenLattice3D's subset is in the demo, and nothing outside it.
    for (const event of ["export_latency", "project_size", "feature_category", "error_render"])
      expect(appsSending(event)).toContain("openlattice3d");
    expect(appsSending("lattice_cells")).toEqual(["openlattice3d"]);
    for (const event of ["error_mesh", "error_feature", "part_count", "save_latency", "transfer_upload"])
      expect(appsSending(event)).not.toContain("openlattice3d");
    expect(
      new Set(
        data.rows
          .filter((r) => r.app === "openlattice3d" && r.event === "feature_category")
          .map((r) => r.bucket),
      ),
    ).toEqual(new Set(["create", "import", "export", "measure", "other"]));
  });
  it("filters by app, collection and dates without inventing unsupported metrics", () => {
    for (const app of BUILTIN_APPS)
      for (const level of ["basic", "optional"]) {
        const data = demoStats({ ...range, app, level, from: range.to }, now);
        expect(data.rows.length).toBeGreaterThan(0);
        expect(
          data.rows.every(
            (r) => r.app === app && r.level === level && r.day === range.to,
          ),
        ).toBe(true);
        const snapshot = productOf(app) === "openzcad" ? [app] : [];
        expect(data.census.map((row) => row.app)).toEqual(level === "optional" ? snapshot : []);
        expect((data.adoption ?? []).map((row) => row.app)).toEqual(level === "basic" ? snapshot : []);
      }
    expect(() => demoStats({ ...range, from: "2026-01-01" }, now)).toThrow();
    expect(() => demoStats({ ...range, app: "unknown" }, now)).toThrow();
  });
  it("gives an app the same figures alone and among all apps", () => {
    for (const level of ["basic", "optional"]) {
      const all = demoStats({ ...range, level }, now);
      for (const app of BUILTIN_APPS) {
        const one = demoStats({ ...range, app, level }, now);
        expect(one.rows).toEqual(all.rows.filter((r) => r.app === app));
        expect(one.census).toEqual(all.census.filter((r) => r.app === app));
        expect(one.adoption ?? []).toEqual((all.adoption ?? []).filter((r) => r.app === app));
      }
    }
  });
  it("has no database, service binding, cron, or public workers.dev endpoint", () => {
    const config = readJsonConfig("wrangler.demo.jsonc");
    expect(config.name).toBe("glimpse-demo");
    expect(config.routes).toEqual([
      { pattern: "glimpse.esau.app/demo*", zone_name: "esau.app" },
    ]);
    for (const key of [
      "d1_databases",
      "services",
      "kv_namespaces",
      "r2_buckets",
      "triggers",
      "vars",
      "durable_objects",
    ])
      expect(config[key]).toBeUndefined();
    expect(config.workers_dev).toBe(false);
    expect(config.preview_urls).toBe(false);
    expect(config.assets.run_worker_first).toBe(true);
  });
  it("serves only demo entry/assets, strips credentials, and blocks browser API access", async () => {
    const fetch = vi.fn(
      async (request: Request) => new Response(new URL(request.url).pathname),
    );
    const env = { ASSETS: { fetch } } as unknown as Pick<Env, "ASSETS">;
    for (const path of [
      "/demo",
      "/demo/",
      "/demo/assets/index-test.js",
      "/demo/brand/mark.svg",
    ]) {
      const response = await demoWorker.fetch(
        new Request(`https://glimpse.esau.app${path}`, {
          headers: {
            Cookie: "private-session",
            "Cf-Access-Jwt-Assertion": "private-jwt",
          },
        }),
        env,
      );
      expect(response.status).toBe(200);
      expect(response.headers.get("Content-Security-Policy")).toContain(
        "connect-src 'none'",
      );
      const forwarded = fetch.mock.calls.at(-1)![0];
      expect(forwarded.headers.get("Cookie")).toBeNull();
      expect(forwarded.headers.get("Cf-Access-Jwt-Assertion")).toBeNull();
      expect(await response.text()).toBe(
        path === "/demo" || path === "/demo/" ? "/index.html" : path.slice(5),
      );
    }
    fetch.mockClear();
    for (const path of [
      "/",
      "/api/stats",
      "/demo/api/stats",
      "/demo/api/ingest",
      "/demolition",
      "/demo/private",
      "/demo/%2e%2e/api/stats",
      "/demo//api/stats",
    ])
      expect(
        (
          await demoWorker.fetch(
            new Request(`https://glimpse.esau.app${path}`),
            env,
          )
        ).status,
      ).toBe(404);
    expect(
      (
        await demoWorker.fetch(
          new Request("https://glimpse.esau.app/demo", { method: "POST" }),
          env,
        )
      ).status,
    ).toBe(405);
    expect(fetch).not.toHaveBeenCalled();
  });
});
