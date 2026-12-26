// What an app's registry entry says about its collection, in words.
import { LIVE_SECONDS, type AppConfig } from "../../../src/analytics/contract";
import { number } from "../../data";
import { ago } from "../../inbox";

export type AppState = "live" | "receiving" | "quiet" | "waiting" | "paused" | "unset";
const QUIET_AFTER = 2 * 86400_000;

export function appState(app: AppConfig, now = Date.now()): AppState {
  if (!app.hosts.length) return "unset";
  if (!app.collecting) return "paused";
  if (!app.lastSeen) return "waiting";
  const age = now - Date.parse(app.lastSeen);
  return age < LIVE_SECONDS * 1000 ? "live" : age < QUIET_AFTER ? "receiving" : "quiet";
}
export const stateLabel: Record<AppState, string> = {
  live: "Receiving",
  receiving: "Receiving",
  quiet: "No recent visits",
  waiting: "Waiting for first visit",
  paused: "Paused",
  unset: "No hostname yet",
};
/** For apps that are set up and have had no visit yet. */
export const firstVisit = (apps: AppConfig[]) =>
  `Waiting for the first visit to ${apps.length === 1 ? apps[0]!.name : `${number(apps.length)} apps`}`;
export const lastSeen = (app: AppConfig, now = Date.now()) => {
  if (!app.lastSeen) return "Never";
  const text = ago(app.lastSeen, now);
  return text === "now" ? "Just now" : `${text} ago`;
};
/** One or two words for the app switcher. */
export function appHint(app: AppConfig, now = Date.now()): string {
  const state = appState(app, now);
  return state === "live"
    ? "Live"
    : state === "receiving" || state === "quiet"
      ? lastSeen(app, now)
      : { waiting: "Waiting", paused: "Paused", unset: "No website yet" }[state];
}
