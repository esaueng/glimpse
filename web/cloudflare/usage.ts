import {
  allocate,
  alerts,
  type App,
  type Charge,
  type CloudflareData,
  type MonitorAlert,
  type Resource,
} from "../../src/cloudflare/model";
import { shortList } from "../filters";
import { currentPeriod } from "./filters";

/** Whether a resource belongs to any of these products; none chosen means all of them. */
export const matchesProduct = (kind: string, products: string[]) =>
  !products.length || products.includes(kind) || (kind === "KV" && products.includes("Workers KV"));

/**
 * Charges reduced to the part these cost groups caused. Every charge is allocated on its own, so
 * the parts of all groups add up to what Cloudflare reported.
 */
export function shareOfCharges(
  groups: ReadonlySet<string>,
  charges: Charge[],
  usage: CloudflareData["usage"],
  resources: Resource[],
): Charge[] {
  const byDay = new Map<string, CloudflareData["usage"]>();
  for (const u of usage) {
    const day = byDay.get(u.day);
    if (day) day.push(u);
    else byDay.set(u.day, [u]);
  }
  return charges.flatMap((charge) => {
    const from = charge.start.slice(0, 10),
      to = charge.end.slice(0, 10),
      during = [...byDay].flatMap(([day, rows]) => (day >= from && day < to ? rows : []));
    let cost = 0;
    for (const [group, part] of allocate([charge], during, resources)) if (groups.has(group)) cost += part;
    return cost ? [{ ...charge, cost }] : [];
  });
}
export const totalCost = (charges: Pick<Charge, "cost">[]) => charges.reduce((sum, c) => sum + c.cost, 0);

/** What counts against each budget: all USD usage of the current billing period, whatever is shown. */
export function budgetSpend(data: CloudflareData, now = new Date()) {
  const period = currentPeriod(data, now);
  if (!period) return null;
  const charges = data.charges.filter((c) => c.periodStart === period.start && c.currency === "USD");
  return { account: totalCost(charges), groups: allocate(charges, data.usage, data.resources) };
}

/** Current plans as one monthly amount. */
export const monthlySubscriptions = (data: Pick<CloudflareData, "subscriptions">, currency: string) =>
  data.subscriptions
    .filter((s) => s.currency === currency)
    .reduce(
      (sum, { amount, frequency }) =>
        sum + (amount === null ? 0 : frequency === "monthly" ? amount : frequency === "yearly" || frequency === "annual" ? amount / 12 : 0),
      0,
    );

/** Added-up usage of one metric per cost group. A group that sent none of it is not in the result. */
export function usageByGroup(metric: string, usage: CloudflareData["usage"], resources: Resource[]) {
  const owners = new Map(resources.map((r) => [r.id, r.app])),
    result = new Map<string, number>();
  for (const u of usage)
    if (u.metric === metric && u.aggregation === "sum") {
      const group = owners.get(u.resource) ?? "unassigned";
      result.set(group, (result.get(group) ?? 0) + u.value);
    }
  return result;
}

/** Per-resource metric totals: sums add up, peaks keep the maximum. */
export function resourceMetrics(
  resource: string,
  usage: CloudflareData["usage"],
) {
  const values = new Map<string, { value: number; unit: string }>();
  for (const u of usage)
    if (u.resource === resource) {
      const prior = values.get(u.metric);
      values.set(u.metric, {
        unit: u.unit,
        value: prior
          ? u.aggregation === "sum"
            ? prior.value + u.value
            : Math.max(prior.value, u.value)
          : u.value,
      });
    }
  return values;
}

/**
 * The alerts for what is shown. Budgets of cost groups that are not shown are left out, and
 * several failing sources become one line, because a stopped collector would fill the page.
 */
export function shownAlerts(
  data: CloudflareData,
  group: string | null,
  now = new Date(),
): { alerts: MonitorAlert[]; collection: MonitorAlert | null } {
  const all = alerts(data, now),
    start = currentPeriod(data, now)?.start,
    hidden = group === null ? [] : data.apps.filter((a) => a.id !== group).map((a) => `budget:${start}:${a.id}:`),
    failing = data.coverage.filter((c) => all.some((a) => a.id.startsWith(`source:${c.source}:`))),
    sources = all.filter((a) => a.id.startsWith("source:"));
  return {
    alerts: all.filter((a) => !sources.includes(a) && !hidden.some((id) => a.id.startsWith(id))),
    collection:
      failing.length > 1
        ? {
            id: "collection",
            message: `${failing.length} data sources have problems, so figures can be incomplete: ${shortList(failing.map((c) => c.source))}.`,
            severity: "warning",
          }
        : (sources[0] ?? null),
  };
}

/** Demo mode keeps settings in memory, mirroring what the settings API stores. */
export function applyDemoSetting(
  current: CloudflareData,
  value: Record<string, unknown>,
): CloudflareData {
  if ("resource" in value)
    return {
      ...current,
      resources: current.resources.map((r) =>
        r.id === value.resource ? { ...r, app: String(value.app) } : r,
      ),
    };
  if ("id" in value) {
    const app: App = {
      id: String(value.id),
      name: String(value.name),
      visibility: value.visibility as App["visibility"],
      budget: value.budget as number | null,
    };
    return current.apps.some((a) => a.id === app.id)
      ? {
          ...current,
          apps: current.apps.map((a) => (a.id === app.id ? { ...a, ...app } : a)),
        }
      : { ...current, apps: [...current.apps, app] };
  }
  return { ...current, budget: value.budget as number | null };
}
