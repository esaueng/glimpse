// Wording and number formats for the analytics pages. Pure, so they are tested directly.
import { MAX_FILTER_VALUES, MAX_FILTERS, type AppConfig, type Comparison, type Dimension, type Filter } from "../../src/analytics/contract";
import { number } from "../data";

/** Singular, sentence-case dimension names; used for tabs, chips and table headings. */
export const dimLabel: Record<Dimension, string> = {
  app: "App",
  channel: "Channel",
  source: "Source",
  referrer: "Referrer",
  medium: "Medium",
  campaign: "Campaign",
  page: "Page",
  entry: "Entry page",
  exit: "Exit page",
  country: "Country",
  browser: "Browser",
  os: "System",
  device: "Device",
  event: "Event",
  language: "Language",
  screen: "Screen",
  version: "Version",
  region: "Region",
};
/** What BreakdownRow.count holds for a dimension. */
export const countLabel = (dim: Dimension) => (dim === "page" ? "Pageviews" : dim === "event" ? "Total" : "Visits");

const names = (type: "region" | "language") => {
  try {
    return new Intl.DisplayNames(undefined, { type, fallback: "code" });
  } catch {
    return null;
  }
};
const regions = names("region"),
  languages = names("language");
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
export function languageName(tag: string): string {
  try {
    return languages?.of(tag) ?? tag;
  } catch {
    return tag;
  }
}
/** Viewport classes, as the tracker cuts them. */
const screens: Record<string, string> = {
  xs: "Under 480 px",
  sm: "480–767 px",
  md: "768–1023 px",
  lg: "1024–1439 px",
  xl: "1440 px and wider",
};
/** The text shown for a stored value. The raw value stays in filters and URLs. */
export function valueLabel(dim: Dimension, value: string, apps: AppConfig[] = []): string {
  switch (dim) {
    case "app":
      return apps.find((a) => a.id === value)?.name ?? value;
    case "country":
      return countryName(value);
    case "language":
      return languageName(value);
    case "screen":
      return screens[value] ?? value;
    case "region":
      // ISO 3166-2, e.g. "US-CA": browsers name the country but not its subdivisions.
      return /^[A-Z]{2}-/.test(value) ? `${countryName(value.slice(0, 2))} · ${value.slice(3)}` : value;
    default:
      return value;
  }
}

/** A region label in two parts, so that the code stays when the country's name is cut short. */
export function regionParts(label: string): [country: string, code: string] | null {
  const at = label.lastIndexOf(" · ");
  return at < 0 ? null : [label.slice(0, at), label.slice(at)];
}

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
export const rate = (value: number | null | undefined) => (value === null || value === undefined ? "—" : share(value, 1));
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

/** Whether a row is one of the values that visits are filtered to. */
export const isFilteredTo = (filters: Filter[], dim: Dimension, value: string) =>
  filters.some((f) => f.dim === dim && !f.not && f.values.includes(value));
export const switched = (values: string[], value: string) => (values.includes(value) ? values.filter((v) => v !== value) : [...values, value]);
/** The filters with exactly these values for one field. Without values the field's filter is gone. */
export function withValues(filters: Filter[], dim: Dimension, values: string[], not = false): Filter[] {
  const next: Filter = { dim, values, ...(not && { not: true as const }) };
  if (!values.length) return filters.filter((f) => f.dim !== dim);
  return filters.some((f) => f.dim === dim) ? filters.map((f) => (f.dim === dim ? next : f)) : [...filters, next];
}
/**
 * What pressing a row of a card does. It switches its value on or off; a second row of the same
 * list joins the first, so two countries are two presses. Where the filter says "is not", the row
 * takes over: pressing it asks to see it.
 */
export function toggleFilter(filters: Filter[], dim: Dimension, value: string): Filter[] {
  const now = filters.find((f) => f.dim === dim);
  return withValues(filters, dim, now && !now.not ? switched(now.values, value) : [value]);
}
const valueCount = (filters: Filter[]) => filters.reduce((n, f) => n + f.values.length, 0);
/** Whether a query can hold these filters. */
export const fits = (filters: Filter[]) => filters.length <= MAX_FILTERS && valueCount(filters) <= MAX_FILTER_VALUES;
/** Whether one more value of a field is more than a query can hold. */
export const isFull = (filters: Filter[], dim: Dimension) =>
  valueCount(filters) >= MAX_FILTER_VALUES ||
  (filters.length >= MAX_FILTERS && !filters.some((f) => f.dim === dim));
export const plural = (n: number, one: string, many = `${one}s`) => `${number(n)} ${n === 1 ? one : many}`;

/** Which earlier dates a change is measured from. */
export const comparedWith = ({ from, to, until }: Comparison) =>
  `Compared with ${rangeLabel({ from, to })}${until ? `, up to ${until} UTC` : ""}.`;
