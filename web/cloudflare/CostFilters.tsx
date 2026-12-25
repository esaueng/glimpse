import type { AppConfig } from "../../src/analytics/contract";
import type { CloudflareData } from "../../src/cloudflare/model";
import { FilterBar, type FilterField } from "../filters";
import type { HistoryMode } from "../hooks";
import { appOfGroup, currencyOptions, fromActive, productOptions, toActive, visibilityLabels, type Filters } from "./filters";

/** The fields that change something for what is shown. `group`: a single app's or cost group's costs. */
export function costFields(data: CloudflareData, apps: AppConfig[], app: string, group: string | null): FilterField[] {
  const own = app === "all" ? data.apps.filter((g) => !appOfGroup(g.id, apps, data.apps)) : [],
    currencies = currencyOptions(data);
  return [
    ...(own.length
      ? [
          {
            id: "app",
            label: "Cost group",
            single: true,
            options: own.map((g) => ({ value: g.id, label: g.name })),
            note: "Costs that belong to no app. Choose an app at the top.",
          },
        ]
      : []),
    ...(group === null
      ? [{ id: "visibility", label: "Visibility", options: Object.entries(visibilityLabels).map(([value, label]) => ({ value, label })) }]
      : []),
    { id: "product", label: "Product", options: productOptions(data).map((value) => ({ value, label: value })) },
    ...(currencies.length > 1
      ? [{ id: "currency", label: "Currency", single: true, options: currencies.map((value) => ({ value, label: value })) }]
      : []),
  ];
}

export const CostFilters = ({
  filters,
  onChange,
  ...scope
}: {
  data: CloudflareData;
  apps: AppConfig[];
  app: string;
  group: string | null;
  filters: Filters;
  onChange: (next: Filters, mode: HistoryMode) => void;
}) => (
  <FilterBar
    fields={costFields(scope.data, scope.apps, scope.app, scope.group)}
    active={toActive(filters)}
    onChange={(next, mode) => onChange({ ...filters, ...fromActive(next) }, mode)}
  />
);
