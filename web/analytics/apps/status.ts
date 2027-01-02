// What an app's registry entry says about its collection, in words. The registry knows the hour of
// the last counted page and nothing finer, so no text here says "now" or "live".
import type { AppConfig } from "../../../src/analytics/contract";
import { acceptsAppView } from "../../../src/analytics/notice";
import { isBuiltinApp } from "../../../src/contract";
import { FIELDS, type Policy } from "../../../src/analytics/policy";
import { number } from "../../data";

/** live: counted a page in this UTC hour or the one before. off: its settings let no page be counted. */
export type AppState = "live" | "receiving" | "quiet" | "waiting" | "paused" | "unset" | "off";
const HOUR = 3600_000,
  QUIET_AFTER = 48;

/** Whether any page can be counted. Time in view and events alone leave no "last page". */
export const countsPages = (policy: Policy) => FIELDS.some((f) => f !== "time" && policy.fields[f] !== "off");
const hoursSince = (iso: string, now: number) => Math.max(0, Math.floor(now / HOUR) - Math.floor(Date.parse(iso) / HOUR));

export function appState(app: AppConfig, now = Date.now()): AppState {
  if (!app.hosts.length) return "unset";
  if (!app.collecting) return "paused";
  if (isBuiltinApp(app.id) ? !acceptsAppView(app.policy) : !countsPages(app.policy)) return "off";
  if (!app.lastSeen) return "waiting";
  const hours = hoursSince(app.lastSeen, now);
  return hours <= 1 ? "live" : hours < QUIET_AFTER ? "receiving" : "quiet";
}
export const stateLabel: Record<AppState, string> = {
  live: "Receiving",
  receiving: "Receiving",
  quiet: "No recent visits",
  waiting: "Waiting for first visit",
  paused: "Paused",
  unset: "No hostname yet",
  off: "Counts no pages",
};
/** For apps that are set up and have had no visit yet. */
export const firstVisit = (apps: AppConfig[]) =>
  `Waiting for the first visit to ${apps.length === 1 ? apps[0]!.name : `${number(apps.length)} apps`}`;
/** "This hour", "Last hour", "5 h ago" or "3 d ago". */
export const lastSeen = (app: AppConfig, now = Date.now()) => (app.lastSeen ? hourWords(app.lastSeen, now) : "Never");
export const hourWords = (iso: string, now = Date.now()) => {
  const hours = hoursSince(iso, now);
  return hours === 0 ? "This hour" : hours === 1 ? "Last hour" : hours < 48 ? `${hours} h ago` : `${Math.floor(hours / 24)} d ago`;
};
/** What the app itself sends and nobody has decided about, one entry an event. */
export const waitingEvents = (app: Pick<AppConfig, "link">) => app.link?.events.filter((e) => e.values.some((v) => v.state === "waiting")) ?? [];
/** "3 to approve", or nothing. */
export const toApprove = (app: Pick<AppConfig, "link">) => {
  const events = waitingEvents(app).length;
  return events ? `${number(events)} to approve` : "";
};
/** One or two words for the app switcher. */
export function appHint(app: AppConfig, now = Date.now()): string {
  const state = appState(app, now);
  return state === "live" || state === "receiving" || state === "quiet"
    ? lastSeen(app, now)
    : { waiting: "Waiting", paused: "Paused", unset: "No website yet", off: "Off" }[state];
}
