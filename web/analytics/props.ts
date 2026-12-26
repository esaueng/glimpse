// The seam between the shell (web/Dashboard.tsx) and the analytics pages.
import type { AppConfig, Filter } from "../../src/analytics/contract";
import type { HistoryMode } from "../hooks";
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
  setFilters: (filters: Filter[], mode?: HistoryMode) => void;
  /** The event being looked at on Events (`event=` in the URL). It filters nothing elsewhere. */
  event: string | null;
  setEvent: (name: string) => void;
  /** Narrows the range to one UTC day; Back restores the range. */
  openDay: (day: string) => void;
  /** Reads the registry again, e.g. once an app has its first visit. */
  refreshApps: () => void;
  /** Opens a page, optionally switching app and/or filters. */
  navigate: (view: string, app?: string, filters?: Filter[]) => void;
  /** Increments when the shell's Refresh is pressed; include it in loader deps. */
  revision: number;
  /** Reports loading state and the last receivedAt to the shell's status line. */
  onStatus: (status: { loading: boolean; error: string; receivedAt: string | null }) => void;
  demo: boolean;
};
