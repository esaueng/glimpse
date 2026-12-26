import { BUCKETS, BUILTIN_APPS, dateRange, metric, productOf, type AdoptionRow, type BuiltinApp, type Row } from "../src/contract";
import {
  CELLS,
  EXPANDED,
  SIZES,
  PARTS,
  TIMINGS,
  thresholdActivity,
  type CensusRow,
} from "../src/expanded";
import type { Range, Stats } from "./data";

const diagnosticBase: Record<string, number> = {
  error_import: 4,
  error_unresponsive: 3,
  error_gpu_lost: 1,
  error_out_of_memory: 1,
};
// Large lattices are generated in the browser, so memory and GPU failures lead for OpenLattice3D.
const latticeDiagnosticBase: Record<string, number> = {
  error_out_of_memory: 6,
  error_gpu_lost: 5,
  error_worker: 3,
  error_import: 2,
};

const scales: Record<BuiltinApp, number> = { openzcad: 1, "openzcad-stable": 1.6, openfea: 0.62, openlattice3d: 0.38 };
// The apps differ, so comparing and sorting them shows something: errors and timings per 2,400 requests.
const service: Record<BuiltinApp, { errors: number; latency: number[] }> = {
  openzcad: { errors: 14, latency: [1610, 640, 128, 19, 3] },
  "openzcad-stable": { errors: 5, latency: [1815, 508, 68, 8, 1] },
  openfea: { errors: 9, latency: [1340, 850, 178, 27, 5] },
  openlattice3d: { errors: 3, latency: [2070, 296, 31, 3, 0] },
};
// How long each kind of work takes, fastest range first, and what each app is mostly used for.
const durations: Record<string, number[]> = {
  operation_latency: [420, 96, 14, 2, 1],
  mesh_latency: [13, 45, 56, 18, 4],
  solver_latency: [3, 16, 37, 21, 8],
  save_latency: [45, 64, 16, 2, 1],
  export_latency: [19, 38, 15, 3, 1],
};
const work: Record<BuiltinApp, Record<string, number>> = {
  openzcad: { create: 64, edit: 118, import: 22, export: 31, mesh: 4, solve: 3, measure: 38, other: 9 },
  "openzcad-stable": { create: 82, edit: 97, import: 27, export: 44, mesh: 3, solve: 2, measure: 29, other: 7 },
  openfea: { create: 21, edit: 34, import: 58, export: 26, mesh: 92, solve: 71, measure: 45, other: 8 },
  openlattice3d: { create: 128, import: 36, export: 81, measure: 12, other: 6 },
};
/** Accounts and projects grow by a steady number a day from here on. */
const GROWTH_START = Date.UTC(2026, 6, 1) / 86400000;

// Entirely fictional, deterministic counts. No network, storage, or production imports.
export function demoStats(range: Range, now = new Date()): Stats {
  const parsed = dateRange(new URLSearchParams(range), now);
  if (!parsed) throw new Error("Choose a valid UTC range of at most 90 days.");
  const rows: Row[] = [],
    census: CensusRow[] = [],
    adoption: AdoptionRow[] = [];
  const releases = (["openzcad", "openzcad-stable"] as const).filter((app) => parsed.app === "all" || parsed.app === app);
  for (
    let time = Date.parse(parsed.from);
    time <= Date.parse(parsed.to);
    time += 86400000
  ) {
    const day = new Date(time).toISOString().slice(0, 10);
    const dayIndex = Math.floor(time / 86400000);
    for (const app of parsed.level === "basic" ? releases : []) {
      const growth = Math.max(0, dayIndex - GROWTH_START),
        stable = app === "openzcad-stable";
      adoption.push({
        day,
        app,
        accounts: (stable ? 808 : 210) + growth,
        signedInAccounts: (stable ? 163 : 41) + Math.floor(growth / 5),
        signInSessions: (stable ? 249 : 74) + Math.floor(growth / 3),
      });
    }
    for (const [index, app] of BUILTIN_APPS.entries()) {
      if (parsed.app !== "all" && parsed.app !== app) continue;
      const scale = scales[app];
      const wave =
        1 +
        0.22 * Math.sin(dayIndex * 0.7 + index) +
        0.12 * Math.cos(dayIndex * 0.23);
      function add(event: string, bucket: string, base: number) {
        if (!metric({ level: parsed!.level, event, bucket }, productOf(app))) return;
        rows.push({
          day,
          app,
          level: parsed!.level,
          event,
          bucket,
          count: Math.max(1, Math.round(base * scale * wave)),
        });
      }
      if (parsed.level === "basic") {
        add("workspace_session", "none", 390);
        add("api_request", "none", 2400);
        add("api_error", "none", service[app].errors);
        BUCKETS.forEach((bucket, i) =>
          add("api_latency", bucket, service[app].latency[i]!),
        );
        continue;
      }
      for (const [event, base] of Object.entries({
        workspace_opened: 186,
        export_completed: 74,
        export_failed: 2,
        solver_completed: 82,
        solver_failed: 3,
        generation_completed: 218,
        generation_failed: 4,
        workflow_model: 158,
        workflow_mesh: 136,
        workflow_setup: 121,
        workflow_run: 96,
        workflow_results: 81,
        feature_used: Object.values(work[app]).reduce((n, count) => n + count, 0),
      }))
        add(event, "none", base);
      for (const [event, counts] of Object.entries(durations)) TIMINGS.forEach((bucket, i) => add(event, bucket, counts[i]!));
      for (const [bucket, count] of Object.entries(work[app])) add("feature_category", bucket, count);
      for (const [event, share] of [
        ["project_size", 1],
        ["transfer_upload", 0.8],
        ["transfer_download", 1.4],
      ] as const)
        SIZES.forEach((bucket, i) => add(event, bucket, [64, 43, 18, 3][i]! * share));
      PARTS.forEach((bucket, i) =>
        add("part_count", bucket, [4, 35, 62, 22, 5][i]),
      );
      CELLS.forEach((bucket, i) =>
        add("lattice_cells", bucket, [56, 104, 42, 8][i]),
      );
      EXPANDED.solver_backend!.forEach((bucket, i) => add("solver_backend", bucket, [30, 51, 4][i]!));
      for (const [event, buckets] of Object.entries(EXPANDED)) {
        if (event.startsWith("error_"))
          add(
            event,
            "none",
            (app === "openlattice3d" ? latticeDiagnosticBase[event] : undefined) ??
              diagnosticBase[event] ??
              2,
          );
        if (["feature_operation", "cloud_status"].includes(event))
          buckets.forEach((bucket, i) =>
            add(event, bucket, Math.max(2, 52 - i * 3)),
          );
      }
    }
    for (const app of parsed.level === "optional" ? releases : []) {
      const growth = Math.max(0, dayIndex - GROWTH_START) + (app === "openzcad-stable" ? 160 : 0);
      const lt1mib = 238 + growth,
        mib1to10 = 164 + growth,
        mib10to100 = 57,
        gte100mib = 12;
      // Activity counts pass through the same k-threshold as live data, so the demo's
      // three idle accounts show as withheld rather than as a small number.
      census.push(
        thresholdActivity({
          day,
          app,
          generation: time,
          accounts: 84 + Math.floor(growth / 3),
          projects: lt1mib + mib1to10 + mib10to100 + gte100mib,
          revisions: 2400 + growth * 12,
          storedBytes: 8_300_000_000 + growth * 18_000_000,
          logicalBytes: 6_700_000_000 + growth * 12_000_000,
          unknownArtifacts: 3,
          lt1mib,
          mib1to10,
          mib10to100,
          gte100mib,
          active7d: 27 + Math.floor(growth / 6),
          active30d: 49 + Math.floor(growth / 4),
          idle90d: 3,
        }),
      );
    }
  }
  return {
    range: parsed,
    rows,
    census: census.reverse(),
    ...(adoption.length ? { adoption } : {}),
    receivedAt: now.toISOString(),
  };
}

export async function loadDemoStats(range: Range): Promise<Stats> {
  return demoStats(range);
}
