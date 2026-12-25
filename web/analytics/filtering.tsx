// The filters of the web analytics pages: which fields there are and where their values come from.
import { BREAKDOWN_MAX, DETAILED_DIMENSIONS, MAX_FILTER_VALUES, MAX_FILTERS, type AppConfig, type Dimension, type Filter, type Query } from "../../src/analytics/contract";
import { FilterBar, type ActiveFilter, type FilterField } from "../filters";
import type { HistoryMode } from "../hooks";
import { AppSwatch } from "../ui";
import type { AnalyticsClient } from "./client";
import { dimLabel, isFull, valueLabel, withValues } from "./format";

const groups: [name: string, dims: Dimension[]][] = [
  ["Where they come from", ["source", "channel", "referrer", "campaign", "medium"]],
  ["What they do", ["page", "entry", "exit", "event"]],
  ["Who they are", ["country", "device", "browser", "os"]],
  ["Opted-in visits only", ["language", "region", "screen", "version"]],
];
export const filterNote = (dim: Dimension) =>
  (DETAILED_DIMENSIONS as readonly Dimension[]).includes(dim)
    ? "Known only for visitors who opted in, so this leaves everyone else out."
    : dim === "page" || dim === "event"
      ? `“Is not” leaves out every visit with such ${dim === "page" ? "a page" : "an event"}.`
      : undefined;

export function analyticsFields(client: AnalyticsClient, query: Query, apps: AppConfig[]): FilterField[] {
  const field = (dim: Dimension, group?: string): FilterField => ({
    id: dim,
    label: dimLabel[dim],
    group,
    negatable: true,
    note: filterNote(dim),
    full: isFull(query.filters, dim) ? `At most ${MAX_FILTERS} fields and ${MAX_FILTER_VALUES} values can be filtered at once.` : undefined,
    most: BREAKDOWN_MAX,
    valueLabel: (value) => valueLabel(dim, value, apps),
    // Counted under the other filters: what choosing a value would leave.
    options: async (signal) =>
      (await client.breakdown({ ...query, filters: withValues(query.filters, dim, []) }, dim, BREAKDOWN_MAX, signal)).rows.map((r) => {
        const app = dim === "app" ? apps.find((a) => a.id === r.value) : undefined;
        return { value: r.value, label: valueLabel(dim, r.value, apps), count: r.visitors, mark: app && <AppSwatch app={app} /> };
      }),
  });
  return [...(query.app === "all" ? [field("app")] : []), ...groups.flatMap(([name, dims]) => dims.map((dim) => field(dim, name)))];
}
const toActive = (filters: Filter[]): ActiveFilter[] => filters.map(({ dim, values, not }) => ({ field: dim, values, ...(not && { not }) }));
const toFilters = (active: ActiveFilter[]): Filter[] =>
  active.map(({ field, values, not }) => ({ dim: field as Dimension, values, ...(not && { not: true as const }) }));

export const AnalyticsFilters = ({
  client,
  query,
  apps,
  setFilters,
}: {
  client: AnalyticsClient;
  query: Query;
  apps: AppConfig[];
  setFilters: (filters: Filter[], mode: HistoryMode) => void;
}) => (
  <FilterBar
    fields={analyticsFields(client, query, apps)}
    active={toActive(query.filters)}
    onChange={(next, mode) => setFilters(toFilters(next), mode)}
  />
);
