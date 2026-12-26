// Client for the app registry and analytics API behind Cloudflare Access.
import { queryParams, type AppAction, type AppConfig, type Dimension, type Setup } from "../../src/analytics/contract";
import { responseError } from "../api";
import type { AnalyticsClient } from "./client";

async function read<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(path, { cache: "no-store", signal });
  if (!res.ok)
    throw await responseError(
      res,
      res.status === 401 ? "Sign in through Cloudflare Access." : "Analytics unavailable. Try Refresh.",
    );
  // An expired Access session answers with its HTML sign-in page.
  if (!(res.headers.get("Content-Type") ?? "").includes("application/json"))
    throw new Error("Protected analytics API unavailable.");
  return res.json() as Promise<T>;
}
async function write(path: string, body: unknown): Promise<Response> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw await responseError(res, "Change not saved");
  return res;
}
const act = async (id: string, action: AppAction): Promise<AppConfig> =>
  (await write(`/api/apps/${encodeURIComponent(id)}`, action)).json();

export const liveAnalytics: AnalyticsClient = {
  // Read on use: this module is also imported by tests that have no page.
  get origin() {
    return location.origin;
  },
  apps: async (signal) => (await read<{ apps: AppConfig[] }>("/api/apps", signal)).apps,
  setup: async (signal) => (await read<{ setup: Setup }>("/api/apps", signal)).setup,
  createApp: async (app) => (await write("/api/apps", app)).json(),
  updateApp: (id, patch) => act(id, { action: "update", ...patch }),
  savePolicy: (id, change) => act(id, { action: "policy", ...change }),
  decideEvents: (id, decision) => act(id, { action: "events", ...decision }),
  rotateKey: (id) => act(id, { action: "rotate-key" }),
  deleteApp: async (id) => {
    await write(`/api/apps/${encodeURIComponent(id)}`, { action: "delete", confirm: id } satisfies AppAction);
  },
  overview: (range, signal) => read(`/api/analytics/overview?${new URLSearchParams(range)}`, signal),
  report: (query, signal) => read(`/api/analytics/report?${queryParams(query)}`, signal),
  breakdown: (query, dim: Dimension, limit, signal) => {
    const params = queryParams(query);
    params.set("dim", dim);
    params.set("limit", String(limit));
    return read(`/api/analytics/breakdown?${params}`, signal);
  },
  event: (query, name, signal) => {
    const params = queryParams(query);
    params.set("name", name);
    return read(`/api/analytics/event?${params}`, signal);
  },
  live: (app, signal) => read(`/api/analytics/live?${new URLSearchParams({ app })}`, signal),
};
