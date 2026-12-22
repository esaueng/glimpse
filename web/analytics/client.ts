// Client for the app registry and analytics API. The demo supplies an in-memory version
// (web/analytics/demo.ts), so pages depend only on this interface.
import type {
  AppConfig,
  AppPatch,
  Audience,
  Breakdown,
  Dimension,
  Live,
  NewApp,
  Overview,
  Query,
  Report,
} from "../../src/analytics/contract";

export type AnalyticsClient = {
  /** Origin that serves the tracker, for the install snippet. */
  origin: string;
  apps(signal?: AbortSignal): Promise<AppConfig[]>;
  createApp(app: NewApp): Promise<AppConfig>;
  updateApp(id: string, patch: AppPatch): Promise<AppConfig>;
  rotateKey(id: string): Promise<AppConfig>;
  deleteApp(id: string): Promise<void>;
  overview(range: { from: string; to: string }, signal?: AbortSignal): Promise<Overview>;
  report(query: Query, signal?: AbortSignal): Promise<Report>;
  breakdown(query: Query, dim: Dimension, limit: number, signal?: AbortSignal): Promise<Breakdown>;
  audience(query: Query, signal?: AbortSignal): Promise<Audience>;
  live(app: string, signal?: AbortSignal): Promise<Live>;
};
