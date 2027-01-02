// Performance, and the fallback for Overview: monitoring pages built on the daily aggregates.
import { BUCKETS, isBuiltinApp, type BuiltinApp } from "../src/contract";
import { Columns, RangeBars, timingLabels } from "./charts";
import {
  appName,
  bucketCounts,
  dailyShare,
  dailyTotals,
  isUnfinished,
  number,
  percent,
  total,
  utcDays,
  type Loaded,
} from "./data";
import { appHealth, attention, statusLabel, type AppHealth, type Attention } from "./health";
import { useLoader } from "./hooks";
import { ago } from "./inbox";
import type { IssuesClient } from "./issues-api";
import { AppsChart, CompareTable, FigureChart, PageLevel, type Figure, type OpenApp } from "./product";
import { inScope, timingTones } from "./scope";
import { Panel } from "./ui";
import { SlowOperations } from "./views";

export type Navigate = (view: string, app?: string) => void;

export function StatusPill({ status, title }: { status: AppHealth["status"]; title?: string }) {
  return (
    <span className={`status-pill ${status}`} title={title || undefined}>
      <i aria-hidden="true" />
      {statusLabel[status]}
    </span>
  );
}

const severityLabel: Record<Attention["severity"], string> = {
  critical: "Critical",
  warning: "Warning",
  info: "Info",
};

function AttentionList({ items, navigate, app }: { items: Attention[]; navigate: Navigate; app: string }) {
  if (!items.length)
    return (
      <p className="all-clear">
        <span aria-hidden="true">✓</span> All clear
      </p>
    );
  return (
    <ul className="attention">
      {items.map((item) => (
        <li key={item.id} className={item.severity}>
          <span className={`severity ${item.severity}`}>{severityLabel[item.severity]}</span>
          <div>
            <strong>{item.title}</strong>
            <span className="muted small">{item.detail}</span>
          </div>
          <button
            type="button"
            className="icon-link"
            title={item.view === "sources" ? "Connections" : item.view === "performance" ? "Performance" : "Issues"}
            onClick={() => navigate(item.view, item.app ?? app)}
          >
            <span aria-hidden="true">→</span>
            <span className="sr-only">Open {item.view} for {item.title}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Active inbox issues as attention items: each open error, and one line for open scans. */
export function issueAttention(list: Awaited<ReturnType<IssuesClient["list"]>> | null): Attention[] {
  if (!list) return [];
  const open = list.issues.filter((i) => i.status === "open");
  const items: Attention[] = open
    .filter((i) => i.severity !== "info")
    .slice(0, 5)
    .map((i) => ({
      id: `issue:${i.id}`,
      severity: i.severity === "critical" ? "critical" : "warning",
      app: isBuiltinApp(i.app) ? i.app : undefined,
      title: i.title,
      detail: `${[i.service, `${number(i.occurrences)} occurrences`, `${ago(i.last_seen)} ago`].filter(Boolean).join(" · ")}`,
      view: "issues",
    }));
  const quiet = open.filter((i) => i.severity === "info");
  if (quiet.length)
    items.push({
      id: "issue:low",
      severity: "info",
      title: `${quiet.length} low-risk issue${quiet.length > 1 ? "s" : ""} open`,
      detail: quiet.some((i) => i.category === "security") ? "Mostly vulnerability scans" : "Low severity",
      view: "issues",
    });
  return items;
}

const statuses: AppHealth["status"][] = ["idle", "unrated", "active", "healthy", "degraded", "failing"];
/** Stands in for Overview while the app registry cannot be read: health, and what needs a look. */
export function Home({
  data,
  app,
  navigate,
  issues,
}: {
  data: Loaded;
  app: string;
  navigate: Navigate;
  issues?: IssuesClient;
}) {
  const inbox = useLoader(
    (signal) => (issues ? issues.list({ status: "active", app, category: "" }, signal) : Promise.resolve(null)),
    [issues, app],
    // The inbox is optional on Home: without it the aggregate signals still show.
    { enabled: !!issues, errorMessage: () => "" },
  );
  const rank = { critical: 0, warning: 1, info: 2 };
  const apps = inScope(app),
    // An open critical issue from a source marks a healthy app degraded.
    critical = new Set(
      (inbox.data?.issues ?? []).filter((i) => i.status === "open" && i.severity === "critical").map((i) => i.app),
    ),
    health = Object.fromEntries(
      apps.map((a) => {
        const h = appHealth(data, a);
        return [a, (h.status === "healthy" || h.status === "active" || h.status === "unrated") && critical.has(a) ? { ...h, status: "degraded" } : h];
      }),
    ) as Record<BuiltinApp, AppHealth>,
    items = [...issueAttention(inbox.data), ...attention(data, app)].sort((a, b) => rank[a.severity] - rank[b.severity]);
  return (
    <>
      <PageLevel level="basic" />
      <CompareTable
        label="App health"
        apps={apps}
        columns={[
          {
            id: "status",
            label: "Health",
            of: (a) => statuses.indexOf(health[a].status),
            format: (_, a) => <StatusPill status={health[a].status} />,
          },
          { id: "requests", label: "API requests", of: (a) => health[a].requests },
          { id: "trend", label: "Trend", trend: (a) => health[a].dailyRequests },
          { id: "errors", label: "Error rate", of: (a) => health[a].errorRate, format: (v) => percent(v, 1, 2) },
          { id: "slow", label: "1 s or more", of: (a) => health[a].slowShare, format: (v) => percent(v, 1) },
        ]}
        initial={{ key: "status", dir: "desc" }}
        onApp={(id) => navigate("performance", id)}
      />
      <Panel title="Needs attention">
        <AttentionList items={items} navigate={navigate} app={app} />
      </Panel>
    </>
  );
}

const ranges = timingLabels.map((name, i) => ({ name, tone: timingTones[i]! })),
  timing = (data: Loaded, app: BuiltinApp) => bucketCounts(data.basic.rows, "api_latency", BUCKETS, app),
  portion = (values: number[], from: number, to?: number) => {
    const all = values.reduce((n, v) => n + v, 0);
    return all ? values.slice(from, to).reduce((n, v) => n + v, 0) / all : null;
  };
/** The four measures of Performance for one app, over the range and per day. */
function measuresOf(data: Loaded, app: BuiltinApp) {
  const requests = total(data.basic.rows, "api_request", app),
    errors = total(data.basic.rows, "api_error", app),
    values = timing(data, app),
    timed = (buckets: readonly string[]) =>
      dailyShare(
        data.basic,
        (r) => r.app === app && r.event === "api_latency" && buckets.includes(r.bucket),
        (r) => r.app === app && r.event === "api_latency",
      );
  return {
    requests: { value: requests, days: () => dailyTotals(data.basic, "api_request", app) },
    errors: {
      value: requests ? errors / requests : null,
      count: errors,
      days: () =>
        dailyShare(
          data.basic,
          (r) => r.app === app && r.event === "api_error",
          (r) => r.app === app && r.event === "api_request",
        ),
    },
    fast: { value: portion(values, 0, 1), days: () => timed(BUCKETS.slice(0, 1)) },
    slow: { value: portion(values, 2), days: () => timed(BUCKETS.slice(2)) },
  };
}
/** What the charts say when there is nothing to draw: no errors is not the same as no requests. */
const nothing = (requests: boolean) =>
  requests
    ? {
        errors: "No server errors in this range.",
        fast: "No request took under 100 ms in this range.",
        slow: "No request took 1 s or more in this range.",
      }
    : { errors: "No requests in this range.", fast: "No requests in this range.", slow: "No requests in this range." };
const rate = (value: number) => percent(value, 1, 2),
  share = (value: number) => percent(value, 1);

export function Performance({ data, app, onApp }: { data: Loaded; app: string; /** Opens the same page for one app. */ onApp?: OpenApp }) {
  return isBuiltinApp(app) ? <AppPerformance data={data} app={app} /> : <AllPerformance data={data} onApp={onApp} />;
}

function AllPerformance({ data, onApp }: { data: Loaded; onApp?: OpenApp }) {
  const all = Object.fromEntries(inScope("all").map((a) => [a, measuresOf(data, a)])) as Record<BuiltinApp, ReturnType<typeof measuresOf>>,
    empty = nothing(inScope("all").some((a) => all[a].requests.value > 0)),
    // An app without requests has no line, rather than one at zero.
    daily = (id: keyof ReturnType<typeof measuresOf>) => (a: BuiltinApp) =>
      all[a].requests.value ? all[a][id].days().map((d) => d.value) : null;
  return (
    <>
      <PageLevel level="basic" />
      <CompareTable
        label="Performance by app"
        columns={[
          { id: "requests", label: "API requests", of: (a) => all[a].requests.value },
          { id: "trend", label: "Trend", trend: (a) => all[a].requests.days().map((d) => d.value) },
          { id: "failed", label: "Server errors", of: (a) => all[a].errors.count },
          { id: "errors", label: "Error rate", of: (a) => all[a].errors.value, format: rate },
          { id: "fast", label: "Under 100 ms", of: (a) => all[a].fast.value, format: share },
          { id: "slow", label: "1 s or more", of: (a) => all[a].slow.value, format: share },
        ]}
        initial={{ key: "requests", dir: "desc" }}
        onApp={onApp}
      />
      <AppsChart
        days={utcDays(data.basic.range)}
        partial={isUnfinished(data.basic)}
        measures={[
          { id: "requests", label: "API requests", of: daily("requests") },
          { id: "errors", label: "Error rate", of: daily("errors"), format: rate, unit: 0.01, empty: empty.errors },
          { id: "fast", label: "Under 100 ms", of: daily("fast"), format: share, unit: 0.01, empty: empty.fast },
          { id: "slow", label: "1 s or more", of: daily("slow"), format: share, unit: 0.01, empty: empty.slow },
        ]}
      />
      <div className="split">
        <Panel title="API response times" className="narrow">
          <RangeBars
            label="API response times"
            column="App"
            ranges={ranges}
            above={{ from: 2, text: "1 s or more" }}
            rows={inScope("all").map((a) => ({ key: a, app: a, name: appName(a), values: timing(data, a) }))}
          />
        </Panel>
        <SlowOperations data={data} app="all" />
      </div>
    </>
  );
}

function AppPerformance({ data, app }: { data: Loaded; app: BuiltinApp }) {
  const { requests, errors, fast, slow } = measuresOf(data, app),
    values = timing(data, app),
    days = utcDays(data.basic.range).length,
    partial = isUnfinished(data.basic),
    empty = nothing(requests.value > 0),
    portionOf = (value: number | null, digits?: number) => (value === null ? "—" : percent(value, 1, digits));
  const figures: Figure[] = [
    {
      id: "requests",
      label: "API requests",
      value: number(requests.value),
      note: days > 1 ? `${number(Math.round(requests.value / days))} per day` : "",
      days: requests.days(),
      partial,
    },
    {
      id: "errors",
      label: "Error rate",
      value: portionOf(errors.value, 2),
      note: `${number(errors.count)} server errors (5xx)`,
      days: errors.days(),
      unit: 0.01,
      format: rate,
      partial,
      empty: empty.errors,
    },
    { id: "fast", label: "Under 100 ms", value: portionOf(fast.value), note: "Of timed requests", days: fast.days(), unit: 0.01, format: share, partial, empty: empty.fast },
    { id: "slow", label: "1 s or more", value: portionOf(slow.value), note: "Of timed requests", days: slow.days(), unit: 0.01, format: share, partial, empty: empty.slow },
  ];
  return (
    <>
      <FigureChart label="Performance over time" groups={[{ level: "basic", figures }]} />
      <div className="pd-panels">
        <Panel title="API response times">
          <Columns show="share" items={timingLabels.map((text, i) => ({ label: text, value: values[i]!, tone: timingTones[i] }))} />
        </Panel>
        <SlowOperations data={data} app={app} />
      </div>
    </>
  );
}
