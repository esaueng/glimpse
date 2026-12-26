// Wording and number formats for the analytics pages. Pure, so they are tested directly.
import type { AppConfig, Comparison, Dimension, Report } from "../../src/analytics/contract";
import { number } from "../data";

/** Singular, sentence-case dimension names; used for tabs and table headings. */
export const dimLabel: Record<Dimension, string> = {
  app: "App",
  channel: "Channel",
  source: "Source",
  campaign: "Campaign",
  page: "Page",
  entry: "Entry page",
  country: "Country",
  browser: "Browser",
  os: "System",
  device: "Device",
  event: "Event",
};
/**
 * Whether a list counts arrivals. Without visits, a source or campaign is counted on the one page
 * that someone came to with it: direct arrivals and further pages have no row.
 */
export const countsArrivals = (dim: Dimension, basis: Report["basis"]) =>
  basis === "pageviews" && (dim === "source" || dim === "channel" || dim === "campaign");
/** What BreakdownRow.count holds for a dimension. */
export const countLabel = (dim: Dimension, basis: Report["basis"]) =>
  countsArrivals(dim, basis) ? "Arrivals" : dim === "event" ? "Total" : dim === "page" ? "Pageviews" : dim === "entry" || basis === "visits" ? "Visits" : "Pageviews";

const regions = (() => {
  try {
    return new Intl.DisplayNames(undefined, { type: "region", fallback: "code" });
  } catch {
    return null;
  }
})();
/** "Germany" for DE; Cloudflare's T1 (Tor) and XX (unknown) are not ISO regions. */
export function countryName(code: string): string {
  if (code === "T1") return "Tor network";
  if (code === "XX") return "Unknown";
  try {
    return regions?.of(code) ?? code;
  } catch {
    return code;
  }
}
/** The text shown for a stored value. */
export const valueLabel = (dim: Dimension, value: string, apps: AppConfig[] = []): string =>
  dim === "app" ? (apps.find((a) => a.id === value)?.name ?? value) : dim === "country" ? countryName(value) : value;

/** "42s", "3m 05s", "1h 04m"; an em dash without visits. */
export function duration(seconds: number | null): string {
  if (seconds === null) return "—";
  const s = Math.round(seconds);
  if (s < 60) return `${s}s`;
  const pad = (n: number) => String(n).padStart(2, "0");
  return s < 3600 ? `${Math.floor(s / 60)}m ${pad(s % 60)}s` : `${Math.floor(s / 3600)}h ${pad(Math.floor((s % 3600) / 60))}m`;
}
/** A 0..1 share: whole percents from 10% up, one decimal below, "<0.1%" for traces. */
export function share(part: number, whole: number): string {
  if (!whole) return "—";
  const p = (part / whole) * 100;
  if (p > 0 && p < 0.05) return "<0.1%";
  return `${p >= 9.95 || p === 0 ? Math.round(p) : p.toFixed(1)}%`;
}
const fixed1 = new Intl.NumberFormat(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const oneDecimal = (n: number | null) => (n === null ? "—" : fixed1.format(n));
/** A headline rate, always with one decimal so a small change is visible in it. */
export const precise = (n: number) => `${fixed1.format(n * 100)}%`;

export type Change = {
  direction: "up" | "down" | "same";
  /** "12%", "3 pts" or "About the same". */
  text: string;
  /** Whether the move is an improvement; null when neither. */
  good: boolean | null;
};
/** A change between two figures that read the same would contradict them. */
export const sameFigure: Change = { direction: "same", text: "About the same", good: null };
/**
 * Change against the previous period, or null when there is nothing to compare with.
 * Rates change in percentage points, everything else in percent. `better` says which
 * direction is an improvement: a rising bounce rate is not.
 */
export function change(
  now: number | null,
  before: number | null | undefined,
  { points = false, better = "up" }: { points?: boolean; better?: "up" | "down" } = {},
): Change | null {
  if (now === null || before === null || before === undefined) return null;
  if (!points && !before) return null;
  const delta = points ? (now - before) * 100 : (now / before - 1) * 100,
    size = Math.abs(delta),
    shown = size >= 9.95 ? Math.round(size) : Math.round(size * 10) / 10;
  // Smaller moves are noise, and rounding would hide them in the figures beside it.
  if (shown < (points ? 0.5 : 1)) return sameFigure;
  const direction = delta > 0 ? "up" : "down";
  return {
    direction,
    text: points ? `${number(shown)} ${shown === 1 ? "pt" : "pts"}` : `${number(shown)}%`,
    good: direction === better,
  };
}

const day = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", timeZone: "UTC" }),
  weekday = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const at = (iso: string) => new Date(iso.length === 13 ? `${iso}:00:00Z` : `${iso}T00:00:00Z`);
/** Axis text for a series point: "Dec 22", or "09:00" for an hour. */
export const pointLabel = (iso: string) => (iso.length === 13 ? `${iso.slice(11)}:00` : day.format(at(iso)));
/** Readout heading: "Tue, Dec 22", or "Dec 22, 09:00–10:00". */
export function pointTitle(iso: string): string {
  if (iso.length !== 13) return weekday.format(at(iso));
  const hour = Number(iso.slice(11));
  return `${day.format(at(iso))}, ${iso.slice(11)}:00–${String(hour + 1).padStart(2, "0")}:00`;
}
export const rangeLabel = (r: { from: string; to: string }) =>
  r.from === r.to ? day.format(at(r.from)) : `${day.format(at(r.from))} – ${day.format(at(r.to))}`;

export const plural = (n: number, one: string, many = `${one}s`) => `${number(n)} ${n === 1 ? one : many}`;

/** Which earlier dates a change is measured from. */
export const comparedWith = ({ from, to, until }: Comparison) =>
  `Compared with ${rangeLabel({ from, to })}${until ? `, up to ${until} UTC` : ""}.`;

/** "Shop", "Shop and Docs" or "Shop, Docs and Blog". */
export const nameList = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : (names[0] ?? ""));
/** How often per 100 visits; null without visits. */
export const perHundred = (count: number, visits: number) => (visits ? (count / visits) * 100 : null);
