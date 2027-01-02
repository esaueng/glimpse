import { describe, expect, it } from "vitest";
import { BUILTIN_APPS, type BuiltinApp, type Row } from "../src/contract";
import type { Loaded } from "../web/data";
import { appHealth, attention, statusReason, type AppHealth } from "../web/health";

const from = "2026-11-01",
  to = "2026-11-07";
const row = (day: string, app: BuiltinApp, event: string, count: number, bucket = "none"): Row => ({
  day,
  app,
  level: event.startsWith("api_") ? "basic" : "optional",
  event,
  bucket,
  count,
});
const days = ["01", "02", "03", "04", "05", "06", "07"].map((d) => `2026-11-${d}`);
function loaded(basic: Row[], optional: Row[] = []): Loaded {
  const stats = (rows: Row[], level: string) => ({
    range: { app: "all", level, from, to },
    rows,
    census: [],
    receivedAt: "2026-11-07T12:00:00Z",
  });
  return { basic: stats(basic, "basic"), optional: stats(optional, "optional") };
}
/** 1,000 requests a day, all under 100 ms, with the given errors per day. */
const traffic = (app: BuiltinApp, errors: number[] = days.map(() => 0)) =>
  days.flatMap((day, i) => [
    row(day, app, "api_request", 1000),
    row(day, app, "api_latency", 1000, "lt_100ms"),
    ...(errors[i] ? [row(day, app, "api_error", errors[i]!)] : []),
  ]);

describe("appHealth", () => {
  it("is idle without requests and healthy with a low error rate", () => {
    expect(appHealth(loaded([]), "openzcad").status).toBe("idle");
    const h = appHealth(loaded(traffic("openzcad", [5, 5, 5, 5, 5, 5, 5])), "openzcad");
    expect(h.status).toBe("healthy");
    expect(h.errorRate).toBeCloseTo(0.005);
    expect(h.dailyRequests).toEqual(days.map(() => 1000));
    expect(h.lastDay).toBe("2026-11-07");
  });
  it("distinguishes app starts and voluntary reports from backend health", () => {
    const starts = { ...row(to, "openfea", "workspace_session", 39), level: "basic" as const };
    const data = loaded([starts]);
    expect(appHealth(data, "openfea")).toMatchObject({ status: "active", requests: 0, dailyStarts: [0, 0, 0, 0, 0, 0, 39] });
    expect(attention(data, "openfea")).toEqual([]);
    for (const app of ["openzcad", "openzcad-stable"] as const) {
      expect(attention(loaded([{ ...starts, app }], [row(to, app, "export_failed", 1)]), app))
        .toContainEqual(expect.objectContaining({ id: app + ":idle" }));
    }
    const lattice = loaded(traffic("openlattice3d"), [row(to, "openlattice3d", "generation_completed", 1)]);
    expect(appHealth(lattice, "openlattice3d").status).toBe("active");
    expect(appHealth(loaded(traffic("openlattice3d")), "openlattice3d").status).toBe("unrated");
  });
  it("is degraded at 1% server errors and failing at 5%", () => {
    expect(appHealth(loaded(traffic("openfea", days.map(() => 10))), "openfea").status).toBe("degraded");
    expect(appHealth(loaded(traffic("openfea", days.map(() => 50))), "openfea").status).toBe("failing");
  });
  it("is degraded when 10% of timed requests take 1 s or more", () => {
    const rows = [...traffic("openlattice3d"), row(to, "openlattice3d", "api_latency", 800, "1s_10s")];
    const h = appHealth(loaded(rows), "openlattice3d");
    expect(h.slowShare).toBeCloseTo(800 / 7800);
    expect(h.status).toBe("degraded");
  });
  it("says why an app is not healthy, with the limit it crossed", () => {
    const reason = (h: Partial<AppHealth>) => statusReason({ errorRate: 0, slowShare: 0, ...h } as AppHealth);
    expect(reason({ status: "healthy" })).toBe("");
    expect(reason({ status: "idle", errorRate: null, slowShare: null })).toBe("No API requests in this range.");
    expect(reason({ status: "failing", errorRate: 0.07 })).toBe("5% or more of requests failed.");
    expect(reason({ status: "degraded", errorRate: 0.02, slowShare: 0.3 })).toBe("1% or more of requests failed.");
    expect(reason({ status: "degraded", slowShare: 0.3 })).toBe("10% or more of requests took over 1 s.");
    // Within both limits only an open critical issue makes an app degraded.
    expect(reason({ status: "degraded", errorRate: 0.001 })).toBe("A critical issue is open.");
  });
  it("counts only the requested app", () => {
    const data = loaded([...traffic("openzcad", days.map(() => 100)), ...traffic("openfea")]);
    expect(appHealth(data, "openfea").status).toBe("healthy");
    expect(appHealth(data, "openzcad").status).toBe("failing");
    // The stable release is not the beta.
    expect(appHealth(data, "openzcad-stable").status).toBe("idle");
  });
});

describe("attention", () => {
  it("is empty for healthy traffic", () => {
    expect(attention(loaded(traffic("openzcad")), "openzcad")).toEqual([]);
  });
  it("flags a failing error rate as critical before other signals", () => {
    const items = attention(
      loaded(traffic("openzcad", days.map(() => 60)), [row(to, "openzcad", "error_import", 4)]),
      "openzcad",
    );
    expect(items[0]).toMatchObject({ id: "openzcad:error-rate", severity: "critical", view: "issues" });
    expect(items.at(-1)).toMatchObject({ severity: "info", title: "Diagnostic · Import" });
  });
  it("flags a one-day error spike against the median day", () => {
    const items = attention(loaded(traffic("openzcad", [1, 2, 1, 40, 1, 2, 1])), "openzcad");
    expect(items.map((i) => i.id)).toContain("openzcad:spike");
    // Fewer than five errors on the worst day is noise.
    expect(attention(loaded(traffic("openzcad", [0, 0, 0, 4, 0, 0, 0])), "openzcad")).toEqual([]);
  });
  it("flags failure rates only with enough attempts", () => {
    const fails = (failed: number, completed: number) =>
      attention(
        loaded(traffic("openzcad"), [
          row(to, "openzcad", "export_failed", failed),
          row(to, "openzcad", "export_completed", completed),
        ]),
        "openzcad",
      ).map((i) => i.id);
    expect(fails(2, 8)).toContain("openzcad:export_failed");
    expect(fails(2, 2)).toEqual([]);
    expect(fails(1, 99)).toEqual([]);
  });
  it("names the apps behind a diagnostic only where that says something", () => {
    const rows = BUILTIN_APPS.map((app) => row(to, app, "error_import", 4)),
      detail = (from: typeof rows, scope: string) => attention(loaded([], from), scope).find((i) => i.id === "code:error_import")!.detail;
    expect(detail(rows, "all")).toBe("16 reports · all apps · opted-in users");
    expect(detail(rows.slice(0, 2), "all")).toBe("8 reports · OpenZCAD Beta, OpenZCAD Stable · opted-in users");
    expect(detail(rows, "openfea")).toBe("4 reports · opted-in users");
  });
  it("notes apps with no requests and ignores apps outside the scope", () => {
    const data = loaded(traffic("openzcad"));
    expect(attention(data, "all").map((i) => i.id)).toEqual([
      "openzcad-stable:idle",
      "openfea:idle",
      "openlattice3d:idle",
    ]);
    expect(attention(data, "openzcad")).toEqual([]);
  });
});
