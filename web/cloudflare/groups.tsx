import { useState } from "react";
import type { AppConfig } from "../../src/analytics/contract";
import type { App, CloudflareData, Resource } from "../../src/cloudflare/model";
import { number, percent } from "../data";
import { useUrlSort, type Sort } from "../table";
import { AppSwatch } from "../ui";
import { appOfGroup, visibilityLabels } from "./filters";
import { formatMoney, formatUsage, metricNames } from "./format";
import { LocalTable, SortedTable, type Column } from "./table";
import type { SettingsWriter } from "./types";
import { resourceMetrics, usageByGroup } from "./usage";

/** Collected into, never edited: the API reserves them. */
export const isFixed = (group: string) => group === "shared" || group === "unassigned";

const share = (part: number, whole: number) => (whole > 0 ? Math.max(0, part / whole) : null);

/** Every app and cost group with its part of the bill. */
export function GroupsTable({
  groups,
  data,
  apps,
  allocation,
  account,
  spend,
  usage,
  currency,
  onChoose,
  onEdit,
}: {
  groups: App[];
  data: CloudflareData;
  apps: AppConfig[];
  /** Estimated cost per group, or null when no billing was received. */
  allocation: Map<string, number> | null;
  /** What Cloudflare billed for the same dates and products. */
  account: number;
  /** Per group, what counts against its budget. Absent when the page shows something else. */
  spend: Map<string, number> | undefined;
  usage: CloudflareData["usage"];
  currency: string;
  onChoose: (group: string) => void;
  onEdit: (group: App, invoker: HTMLElement) => void;
}) {
  const requests = usageByGroup("workerRequests", usage, data.resources),
    rowsWritten = usageByGroup("rowsWritten", usage, data.resources),
    cost = (g: App) => (allocation ? (allocation.get(g.id) ?? 0) : null),
    used = (g: App) => (g.budget && spend ? (spend.get(g.id) ?? 0) / g.budget : null),
    count = (id: string, label: string, of: Map<string, number>): Column<App> => ({
      id,
      label,
      numeric: true,
      by: (g) => of.get(g.id),
      cell: (g) => (of.has(g.id) ? number(of.get(g.id)!) : "—"),
    });
  const columns: Column<App>[] = [
    {
      id: "name",
      label: "App or group",
      by: (g) => g.name,
      cell: (g) => {
        const app = appOfGroup(g.id, apps, data.apps);
        return (
          <div className="cf-group">
            {app ? <AppSwatch app={app} /> : <span className="cf-no-swatch" aria-hidden="true" />}
            <span>
              <button type="button" className="link-button" title={`Show only ${g.name}`} onClick={() => onChoose(g.id)}>
                {g.name}
              </button>
              {/* The group and the app can be named differently: say which app it opens. */}
              {app && app.name !== g.name && <span className="cell-hint">{app.name}</span>}
            </span>
          </div>
        );
      },
    },
    { id: "cost", label: "Estimated cost", numeric: true, by: cost, cell: (g) => (allocation ? formatMoney(cost(g)!, currency) : "—") },
    {
      id: "share",
      label: "Share",
      numeric: true,
      by: (g) => share(cost(g) ?? 0, account),
      className: () => "cf-share",
      cell: (g) => {
        const part = share(cost(g) ?? 0, account);
        return part === null ? (
          "—"
        ) : (
          <>
            <i aria-hidden="true">
              <b style={{ width: `${Math.min(100, part * 100)}%` }} />
            </i>
            <span>{percent(part, 1, 0)}</span>
          </>
        );
      },
    },
    {
      id: "budget",
      label: spend ? "Budget used" : "Budget",
      numeric: true,
      by: spend ? used : (g) => g.budget,
      className: (g) => ((used(g) ?? 0) >= 0.8 ? "warn-text" : undefined),
      cell: (g) => (g.budget ? `${spend ? `${percent(used(g)!, 1, 0)} of ` : ""}${formatMoney(g.budget)}` : "—"),
    },
    count("requests", "Requests", requests),
    count("rows", "Rows written", rowsWritten),
    { id: "visibility", label: "Visibility", by: (g) => visibilityLabels[g.visibility], cell: (g) => visibilityLabels[g.visibility], className: () => "cf-nowrap" },
    {
      id: "edit",
      label: "Settings",
      cell: (g) =>
        !isFixed(g.id) && (
          <button type="button" className="link-button" onClick={(e) => onEdit(g, e.currentTarget)}>
            Edit<span className="sr-only"> {g.name}</span>
          </button>
        ),
    },
  ];
  const [sort, setSort] = useUrlSort(sortKeys, bySize);
  return <SortedTable label="Cost by app and cost group" className="cf-wide" columns={columns} rows={groups} rowKey={(g) => g.id} sort={sort} onSort={setSort} />;
}
export const sortKeys = ["name", "cost", "share", "budget", "requests", "rows", "visibility"] as const;
const bySize: Sort = { key: "cost", dir: "desc" };

/** What was measured per resource, and which cost group each one counts towards. */
export function ResourceTable({
  resources,
  groups,
  usage,
  save,
}: {
  resources: Resource[];
  groups: App[];
  usage: CloudflareData["usage"];
  save: SettingsWriter;
}) {
  if (!resources.length) return <p className="empty">No resources match.</p>;
  return (
    <LocalTable
      label="Resources"
      className="wide"
      initial={{ key: "name", dir: "asc" }}
      rows={resources}
      rowKey={(r) => r.id}
      columns={[
        {
          id: "name",
          label: "Resource",
          by: (r) => r.name,
          cell: (r) => (
            <>
              {r.dashboardUrl ? (
                <a href={r.dashboardUrl} target="_blank" rel="noreferrer">
                  {r.name} <span aria-hidden="true">↗</span>
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
              ) : (
                r.name
              )}
              {!r.active && <span className="cell-hint">No longer in the account</span>}
            </>
          ),
        },
        { id: "product", label: "Product", by: (r) => r.kind, cell: (r) => r.kind },
        {
          id: "usage",
          label: "Usage",
          cell: (r) => <Metrics values={resourceMetrics(r.id, usage)} />,
        },
        {
          id: "group",
          label: "Cost group",
          by: (r) => groups.find((g) => g.id === r.app)?.name,
          cell: (r) => <Assignment resource={r} groups={groups} save={save} />,
        },
      ]}
    />
  );
}

const Metrics = ({ values }: { values: ReturnType<typeof resourceMetrics> }) =>
  values.size ? (
    <ul className="cf-metrics">
      {[...values].map(([metric, u]) => (
        <li key={metric}>
          <span>{metricNames[metric] ?? metric}</span>
          <span className="numeric">{formatUsage(u.value, u.unit)}</span>
        </li>
      ))}
    </ul>
  ) : (
    <span className="muted">None received</span>
  );

function Assignment({ resource, groups, save }: { resource: Resource; groups: App[]; save: SettingsWriter }) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  return (
    <>
      <span className="app-select">
        <select
          aria-label={`Cost group of ${resource.name}`}
          value={resource.app}
          aria-disabled={busy || undefined}
          onChange={async (e) => {
            if (busy) return;
            const app = e.target.value;
            setBusy(true);
            setError("");
            try {
              await save({ resource: resource.id, app });
            } catch {
              setError("Not saved. Try again.");
            } finally {
              setBusy(false);
            }
          }}
        >
          {groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
      </span>
      {error && (
        <p role="alert" className="error-message">
          {error}
        </p>
      )}
    </>
  );
}
