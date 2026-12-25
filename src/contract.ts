import { isoDay, validDay } from "./dates";
import { expandedMetric, TIMINGS } from "./expanded";
// This vocabulary is the entire analytics schema. No free-text properties.
// Latency buckets are the same timing vocabulary used by expanded metrics.
export const BUCKETS = TIMINGS;
export const BASIC = ["api_request", "api_error", "api_latency"] as const;
export const OPTIONAL = [
  "workspace_opened",
  "export_completed",
  "export_failed",
  "solver_completed",
  "solver_failed",
  "generation_completed",
  "generation_failed",
  "workflow_model",
  "workflow_mesh",
  "workflow_setup",
  "workflow_run",
  "workflow_results",
  "feature_used",
  "operation_latency",
] as const;
export const APPS = ["openzcad", "openfea", "openlattice3d"] as const;
export const OPENZCAD_CHANNELS = ["beta", "stable"] as const;
export type OpenZCADChannel = (typeof OPENZCAD_CHANNELS)[number];
export interface AdoptionRow {
  day: string;
  app: BuiltinApp;
  accounts: number;
  signedInAccounts: number;
  signInSessions: number;
}
/** What an app Worker sends as: it decides which metrics the contract accepts. */
export type App = (typeof APPS)[number];
/**
 * The same data as it is read. OpenZCAD Beta and Stable report through separate entrypoints into
 * separate tables, so everywhere outside ingestion they are two apps. Beta keeps the id
 * `openzcad`, under which its history is stored.
 */
export const BUILTIN_APPS = ["openzcad", "openzcad-stable", "openfea", "openlattice3d"] as const;
export type BuiltinApp = (typeof BUILTIN_APPS)[number];
export const APP_NAMES: Record<BuiltinApp, string> = {
  openzcad: "OpenZCAD Beta",
  "openzcad-stable": "OpenZCAD Stable",
  openfea: "OpenFEA",
  openlattice3d: "OpenLattice3D",
};
export const isBuiltinApp = (app: unknown): app is BuiltinApp => (BUILTIN_APPS as readonly unknown[]).includes(app);
/** The contract a built-in app reports under. */
export const productOf = (app: BuiltinApp): App => (app === "openzcad-stable" ? "openzcad" : app);
const LATTICE_OPTIONAL = [
  "workspace_opened",
  "export_completed",
  "export_failed",
  "generation_completed",
  "generation_failed",
  "operation_latency",
];
export type Level = "basic" | "optional";
export interface Metric {
  level: Level;
  event: string;
  bucket: string;
}
export interface Row extends Metric {
  day: string;
  app: BuiltinApp;
  count: number;
}
export function metric(value: unknown, app: App): Metric | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (
    Object.keys(v).length !== 3 ||
    Object.keys(v).some((k) => !["level", "event", "bucket"].includes(k))
  )
    return null;
  if (typeof v.event !== "string" || typeof v.bucket !== "string") return null;
  const allowed: readonly string[] =
    v.level === "basic" ? BASIC : v.level === "optional" ? OPTIONAL : [];
  if (v.level === "basic" && v.event === "workspace_session")
    return app === "openzcad" && v.bucket === "none"
      ? { level: "basic", event: v.event, bucket: "none" }
      : null;
  if (!allowed.includes(v.event)) {
    return v.level === "optional" && expandedMetric(v.event, v.bucket, app)
      ? { level: "optional", event: v.event, bucket: v.bucket }
      : null;
  }
  if (
    (app === "openlattice3d" &&
      v.level === "optional" &&
      !LATTICE_OPTIONAL.includes(v.event)) ||
    (app !== "openlattice3d" && v.event.startsWith("generation_"))
  )
    return null;
  if (
    app === "openzcad" &&
    (v.event.startsWith("solver_") ||
      v.event === "workflow_mesh" ||
      v.event === "workflow_run" ||
      v.event === "workflow_results")
  )
    return null;
  if (
    v.event.endsWith("_latency")
      ? !(BUCKETS as readonly string[]).includes(v.bucket)
      : v.bucket !== "none"
  )
    return null;
  return { level: v.level as Level, event: v.event, bucket: v.bucket };
}
export function dateRange(
  params: URLSearchParams,
  today = new Date(),
): { from: string; to: string; app: BuiltinApp | "all"; level: Level } | null {
  if (
    [...params.keys()].some(
      (k) => !["from", "to", "app", "level"].includes(k),
    ) ||
    [...params.keys()].some((k) => params.getAll(k).length !== 1)
  )
    return null;
  const to = params.get("to") ?? isoDay(today);
  const from =
    params.get("from") ?? isoDay(new Date(today.getTime() - 29 * 86400000));
  const app = params.get("app") ?? "all",
    level = params.get("level") ?? "basic";
  if (
    !validDay(from) ||
    !validDay(to) ||
    from > to ||
    to > isoDay(today) ||
    (Date.parse(to) - Date.parse(from)) / 86400000 > 89 ||
    !(app === "all" || isBuiltinApp(app)) ||
    !["basic", "optional"].includes(level)
  )
    return null;
  return { from, to, app, level: level as Level };
}
