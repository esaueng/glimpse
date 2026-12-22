// The seam between the shell (web/Dashboard.tsx) and the analytics pages.
import type { AppConfig, Filter } from "../../src/analytics/contract";
import type { AnalyticsClient } from "./client";

export type AnalyticsPageProps = {
  client: AnalyticsClient;
  /** Registered apps, already loaded by the shell. */
  apps: AppConfig[];
  /** Selected app id, or "all". */
  app: string;
  from: string;
  to: string;
  filters: Filter[];
  /** Writes `f=` parameters to the URL; the shell passes the new value back. */
  setFilters: (filters: Filter[]) => void;
  /** Opens a page, optionally switching app and/or filters. */
  navigate: (view: string, app?: string, filters?: Filter[]) => void;
  /** Increments when the shell's Refresh is pressed; include it in loader deps. */
  revision: number;
  /** Reports loading state and the last receivedAt to the shell's status line. */
  onStatus: (status: { loading: boolean; error: string; receivedAt: string | null }) => void;
  demo: boolean;
};
