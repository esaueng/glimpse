// Client for the app registry and analytics API. The demo supplies an in-memory version
// (web/analytics/demo.ts), so pages depend only on this interface.
import type {
  AppConfig,
  AppPatch,
  Breakdown,
  Dimension,
  EventReport,
  LinkDecision,
  Live,
  NewApp,
  Overview,
  PolicyChange,
  Query,
  Report,
  Setup,
} from "../../src/analytics/contract";

export type AnalyticsClient = {
  /** Origin that serves the tracker, for the install snippet. */
  origin: string;
  apps(signal?: AbortSignal): Promise<AppConfig[]>;
  setup(signal?: AbortSignal): Promise<Setup>;
  createApp(app: NewApp): Promise<AppConfig>;
  updateApp(id: string, patch: AppPatch): Promise<AppConfig>;
  /** Saves what the site sends. Rejects when someone else saved in between. */
  savePolicy(id: string, change: PolicyChange): Promise<AppConfig>;
  /** Decides about what the app itself sends. Rejects with status 409 when its list is no longer the one that was shown. */
  decideEvents(id: string, decision: LinkDecision): Promise<AppConfig>;
  rotateKey(id: string): Promise<AppConfig>;
  deleteApp(id: string): Promise<void>;
  overview(range: { from: string; to: string }, signal?: AbortSignal): Promise<Overview>;
  report(query: Query, signal?: AbortSignal): Promise<Report>;
  breakdown(query: Query, dim: Dimension, limit: number, signal?: AbortSignal): Promise<Breakdown>;
  event(query: Query, name: string, signal?: AbortSignal): Promise<EventReport>;
  live(app: string, signal?: AbortSignal): Promise<Live>;
};
