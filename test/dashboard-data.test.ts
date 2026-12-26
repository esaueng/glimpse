import { describe, expect, it } from "vitest";
import {
  activityValue,
  bucketCounts,
  bytes,
  byteUnit,
  censusHistory,
  dailyShare,
  dailyTotals,
  diagnosticCount,
  errorCodes,
  isUnfinished,
  latestAdoption,
  latestCensus,
  percent,
  total,
  type Stats,
} from "../web/data";
import { covers, inScope, senders } from "../web/scope";
import { cloudStatusLabels, diagnosticLabels, operationLabels } from "../web/labels";
import { CAD_OPERATIONS, DIAGNOSTICS, EXPANDED, type CensusRow } from "../src/expanded";
import type { AdoptionRow, Row } from "../src/contract";
const row = (r: Partial<Row>): Row => ({
  day: "2026-10-15",
  app: "openzcad",
  level: "optional",
  event: "error_import",
  bucket: "none",
  count: 1,
  ...r,
});
describe("redesigned dashboard aggregates", () => {
  it("separates diagnostic codes from failed outcomes and keeps per-app sources", () => {
    const rows = [
      row({ event: "error_import", count: 3 }),
      row({ event: "error_import", app: "openfea", count: 2 }),
      row({ event: "error_mesh", app: "openfea", count: 1 }),
      row({ event: "export_failed", count: 9 }),
    ];
    expect(errorCodes(rows)).toEqual([
      { event: "error_import", count: 5, apps: ["openzcad", "openfea"] },
      { event: "error_mesh", count: 1, apps: ["openfea"] },
    ]);
    // The older combined count still includes failed outcomes for compatibility.
    expect(diagnosticCount(rows)).toBe(15);
  });
  it("counts buckets in the declared order and fills empty days with zero", () => {
    const rows = [
      row({ event: "save_latency", bucket: "gte_60s", count: 2 }),
      row({ event: "save_latency", bucket: "lt_100ms", count: 5, app: "openfea" }),
      row({ event: "api_error", level: "basic", day: "2026-10-14", count: 4 }),
    ];
    expect(bucketCounts(rows, "save_latency", ["lt_100ms", "100ms_1s", "gte_60s"])).toEqual([5, 0, 2]);
    expect(bucketCounts(rows, "save_latency", ["lt_100ms"], "openzcad")).toEqual([0]);
    expect(
      dailyTotals(
        {
          range: { app: "all", level: "basic", from: "2026-10-13", to: "2026-10-14" },
          rows,
          census: [],
          receivedAt: "",
        },
        "api_error",
      ),
    ).toEqual([
      { day: "2026-10-13", value: 0 },
      { day: "2026-10-14", value: 4 },
    ]);
  });
  it("orders snapshot history by day and keeps only the latest generation per day", () => {
    const a = { day: "2026-10-15", app: "openzcad", generation: 1, accounts: 1 } as CensusRow,
      b = { day: "2026-10-15", app: "openzcad", generation: 3, accounts: 2 } as CensusRow,
      c = { day: "2026-10-14", app: "openzcad", generation: 2, accounts: 5 } as CensusRow;
    expect(censusHistory([a, b, c], "openzcad")).toEqual([c, b]);
  });
  it("keeps activity values, withheld counts and not-collected fields distinct", () => {
    const base = { day: "2026-10-15", generation: 1, accounts: 60 } as CensusRow;
    expect(activityValue(base, "active7d")).toEqual({ state: "not-collected" });
    expect(activityValue({ ...base, active7d: null }, "active7d")).toEqual({ state: "withheld" });
    expect(activityValue({ ...base, active7d: 4 }, "active7d")).toEqual({ state: "withheld" });
    expect(activityValue({ ...base, active7d: 57 }, "active7d")).toEqual({ state: "withheld" });
    expect(activityValue({ ...base, active7d: 21 }, "active7d")).toEqual({ state: "value", value: 21 });
  });
  it("formats shares without dividing by zero", () => {
    expect(percent(1, 4)).toBe("25.0%");
    expect(percent(1, 0)).toBe("—");
  });
  it("has a display label for every allowlisted operation, diagnostic and cloud status", () => {
    expect(Object.keys(operationLabels).sort()).toEqual([...CAD_OPERATIONS].sort());
    expect(Object.keys(diagnosticLabels).sort()).toEqual([...DIAGNOSTICS].sort());
    expect(Object.keys(cloudStatusLabels).sort()).toEqual([...EXPANDED.cloud_status!].sort());
  });
});
describe("dashboard measurement semantics", () => {
  it("does not add latency observations into activity or diagnostic counts", () => {
    const rows = [
      {
        day: "2026-10-15",
        app: "openfea" as const,
        level: "optional" as const,
        event: "workspace_opened",
        bucket: "none",
        count: 4,
      },
      {
        day: "2026-10-15",
        app: "openfea" as const,
        level: "optional" as const,
        event: "solver_latency",
        bucket: "gte_60s",
        count: 10,
      },
      {
        day: "2026-10-15",
        app: "openfea" as const,
        level: "optional" as const,
        event: "error_solver",
        bucket: "none",
        count: 2,
      },
    ];
    expect(total(rows, "workspace_opened")).toBe(4);
    expect(diagnosticCount(rows)).toBe(2);
    expect(diagnosticCount(rows, "openzcad")).toBe(0);
    const data: Stats = {
      range: { app: "all", level: "optional", from: "2026-10-14", to: "2026-10-15" },
      rows,
      census: [],
      receivedAt: "",
    };
    expect(dailyTotals(data, "workspace_opened", "openfea").map((d) => d.value)).toEqual([0, 4]);
    expect(dailyTotals(data, "workspace_opened", "openzcad").map((d) => d.value)).toEqual([0, 0]);
  });
  it("uses the latest snapshot without summing account or storage stocks across days", () => {
    const old = { day: "2026-10-14", app: "openzcad", generation: 1, accounts: 10 } as CensusRow;
    const current = {
      day: "2026-10-15",
      app: "openzcad",
      generation: 2,
      accounts: 7,
    } as CensusRow;
    expect(latestCensus([old, current], "openzcad")).toBe(current);
    expect(latestCensus([], "openzcad")).toBeUndefined();
    expect(bytes(0)).toBe("0 B");
    expect(bytes(1048576)).toBe("1.0 MiB");
  });
  it("gives a daily share only on days with something to share", () => {
    const data: Stats = {
      range: { app: "openfea", level: "basic", from: "2026-10-13", to: "2026-10-15" },
      rows: [
        row({ app: "openfea", level: "basic", event: "api_request", day: "2026-10-13", count: 200 }),
        row({ app: "openfea", level: "basic", event: "api_error", day: "2026-10-13", count: 5 }),
        row({ app: "openfea", level: "basic", event: "api_request", day: "2026-10-15", count: 100 }),
      ],
      census: [],
      receivedAt: "2026-10-15T09:00:00Z",
    };
    expect(
      dailyShare(
        data,
        (r) => r.event === "api_error",
        (r) => r.event === "api_request",
      ).map((d) => d.value),
    ).toEqual([0.025, null, 0]);
    expect(isUnfinished(data)).toBe(true);
    expect(isUnfinished({ ...data, receivedAt: "2026-10-16T00:00:00Z" })).toBe(false);
  });
  it("steps byte charts in the largest unit that fits", () => {
    expect(byteUnit(0)).toBe(1);
    expect(byteUnit(-Infinity)).toBe(1);
    expect(byteUnit(1023)).toBe(1);
    expect(byteUnit(1024)).toBe(1024);
    expect(byteUnit(9 * 2 ** 30)).toBe(2 ** 30);
  });
});
describe("OpenZCAD Beta and Stable", () => {
  const beta = row({ event: "workspace_opened", count: 5 }),
    stable = row({ event: "workspace_opened", app: "openzcad-stable", count: 9 });
  it("have their own rows", () => {
    const data: Stats = {
      range: { app: "all", level: "optional", from: "2026-10-15", to: "2026-10-15" },
      rows: [beta, stable],
      census: [],
      receivedAt: "",
    };
    expect(total([beta, stable], "workspace_opened", "openzcad")).toBe(5);
    expect(total([beta, stable], "workspace_opened", "openzcad-stable")).toBe(9);
    expect(dailyTotals(data, "workspace_opened", "openzcad-stable")).toEqual([{ day: "2026-10-15", value: 9 }]);
    expect(errorCodes([row({}), row({ app: "openzcad-stable" })])).toEqual([
      { event: "error_import", count: 2, apps: ["openzcad", "openzcad-stable"] },
    ]);
  });
  it("have their own snapshots, also of the same day and generation", () => {
    const census = (["openzcad", "openzcad-stable"] as const).map((app, i) => ({ day: "2026-10-15", app, generation: 7, accounts: 10 + i }) as CensusRow),
      adoption = (["openzcad", "openzcad-stable"] as const).map(
        (app, i): AdoptionRow => ({ day: "2026-10-15", app, accounts: 100 + i, signedInAccounts: 1, signInSessions: 1 }),
      );
    expect(censusHistory(census, "openzcad")).toEqual([census[0]]);
    expect(latestCensus(census, "openzcad-stable")).toBe(census[1]);
    const data: Stats = { range: { app: "all", level: "basic", from: "", to: "" }, rows: [], census: [], adoption, receivedAt: "" };
    expect(latestAdoption(data, "openzcad")).toBe(adoption[0]);
    expect(latestAdoption(data, "openzcad-stable")).toBe(adoption[1]);
    expect(latestAdoption({ ...data, adoption: [adoption[0]!] }, "openzcad-stable")).toBeUndefined();
  });
  it("are two apps of one product", () => {
    expect(inScope("all")).toEqual(["openzcad", "openzcad-stable", "openfea", "openlattice3d"]);
    expect(inScope("openzcad")).toEqual(["openzcad"]);
    expect(covers("openzcad-stable", ["openzcad"])).toBe(true);
    expect(covers("openfea", ["openzcad"])).toBe(false);
    expect(senders("feature_operation")).toEqual(["openzcad", "openzcad-stable"]);
    // Events of the first contract are looked up the same way as the later ones.
    expect(senders("solver_completed")).toEqual(["openfea"]);
    expect(senders("generation_completed")).toEqual(["openlattice3d"]);
    expect(senders("workspace_opened")).toEqual(inScope("all"));
    expect(senders("unknown")).toEqual([]);
  });
});
