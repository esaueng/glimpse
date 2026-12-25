// Overview: what needs a look, and every app side by side; for one app, its own numbers. Works
// from web visits, from the built-in apps' request health, or from both.
import "./analytics.css";
import "./overview.css";
import { useState, type ReactNode } from "react";
import { previousPeriod, type AppConfig, type Overview, type OverviewApp, type Point, type Report, type Totals } from "../../src/analytics/contract";
import { isBuiltinApp } from "../../src/contract";
import { isoDay } from "../../src/dates";
import { TableScroll } from "../charts";
import { number, percent, type Loaded } from "../data";
import { appHealth, attention, statusReason, type AppHealth, type Attention } from "../health";
import { useLoader, useQueryParam } from "../hooks";
import type { IssueList, IssuesClient } from "../issues-api";
import { issueAttention, StatusPill } from "../pages";
import { SortHeader, sortRows, useUrlSort, type Sortable } from "../table";
import { AppSwatch, Skeleton } from "../ui";
import { appState, firstVisit } from "./apps/status";
import { change, comparedWith, dimLabel, plural, rangeLabel, share } from "./format";
import {
  ChangeText,
  EmptyState,
  failure,
  LoadError,
  Metrics,
  mixesApps,
  PageInfo,
  SetUp,
  useCompare,
  useFirstArrival,
  useLive,
  useQuery,
  useStatus,
} from "./parts";
import type { AnalyticsPageProps } from "./props";
import { charted, isPartial, trafficMetrics, unfinishedDay, type Charted } from "./TrafficPage";
import { MiniTrend, TrendChart } from "./TrendChart";

type Navigate = AnalyticsPageProps["navigate"];
export type OverviewProps = AnalyticsPageProps & {
  health?: Loaded | null;
  issues?: IssuesClient;
};

/** Combined totals, with rates weighted by visits. */
export function combine(list: (Totals | null)[]): Totals | null {
  const known = list.filter((t) => t !== null);
  if (!known.length) return null;
  const sum = (of: (t: Totals) => number) => known.reduce((n, t) => n + of(t), 0),
    visits = sum((t) => t.visits),
    mean = (key: "bounceRate" | "duration") => (visits ? sum((t) => (t[key] ?? 0) * t.visits) / visits : null);
  return {
    visitors: sum((t) => t.visitors),
    visits,
    pageviews: sum((t) => t.pageviews),
    events: sum((t) => t.events),
    bounceRate: mean("bounceRate"),
    duration: mean("duration"),
  };
}
/**
 * The earlier period of every app together, or null when an app with visits has none: its visits
 * would otherwise count as growth.
 */
export const combinePrevious = (apps: OverviewApp[]) =>
  apps.some((a) => !a.previous && a.totals.visits > 0) ? null : combine(apps.map((a) => a.previous));
export function combineSeries(apps: OverviewApp[]): Point[] {
  const longest = apps.reduce<Point[]>((best, a) => (a.series.length > best.length ? a.series : best), []);
  return longest.map(({ at }, i) => {
    const point = { at, visitors: 0, visits: 0, pageviews: 0 };
    for (const { series } of apps) {
      point.visitors += series[i]?.visitors ?? 0;
      point.visits += series[i]?.visits ?? 0;
      point.pageviews += series[i]?.pageviews ?? 0;
    }
    return point;
  });
}

export type Row = { app: AppConfig; web: OverviewApp | null; health: AppHealth | null };
/** Apps with an open critical issue. */
const criticalApps = (inbox: IssueList | null): ReadonlySet<string | null> =>
  new Set(inbox?.issues.filter((i) => i.status === "open" && i.severity === "critical").map((i) => i.app));
/** A built-in app's health; an open critical issue makes a healthy one degraded. */
function healthOf(health: Loaded | null | undefined, id: string, critical: ReadonlySet<string | null>): AppHealth | null {
  if (!health || !isBuiltinApp(id)) return null;
  const h = appHealth(health, id);
  return h.status === "healthy" && critical.has(id) ? { ...h, status: "degraded" } : h;
}
/**
 * Apps that have had visits, built-in apps known only by their requests, those that wait for their
 * first visit, and those still to set up. One that is paused on purpose is neither.
 */
export function arrange(
  apps: AppConfig[],
  overview: Overview | null,
  health: Loaded | null | undefined,
  critical: ReadonlySet<string | null> = new Set(),
) {
  const rows = apps.map((app): Row => {
    const web = overview?.apps.find((o) => o.id === app.id);
    return {
      app,
      web: web && (app.lastSeen !== null || web.totals.visits > 0) ? web : null,
      health: healthOf(health, app.id, critical),
    };
  });
  const none = rows.filter((r) => !r.web),
    state = (r: Row) => appState(r.app);
  return {
    web: rows.filter((r) => r.web),
    service: none.filter((r) => r.app.builtin),
    waiting: none.filter((r) => state(r) === "waiting").map((r) => r.app),
    unset: none.filter((r) => !r.app.builtin && state(r) === "unset").map((r) => r.app),
  };
}

const settled = (points: Point[], now: Date) => (points.length > 2 && isPartial(points, now) ? points.slice(0, -1) : points);
const useMetric = (): [Charted, (id: string) => void] => {
  const [id, set] = useQueryParam("metric", "visitors");
  return [Object.hasOwn(charted, id) ? (id as Charted) : "visitors", set];
};

// ---- Table of apps ----------------------------------------------------------------------

type Column = {
  id: string;
  label: string;
  /** Without it the column does not sort. */
  by?: (row: Row) => Sortable;
  cell: (row: Row) => ReactNode;
  className?: string;
  title?: string;
};
const none = <span className="muted">—</span>,
  /** Worst first. */
  concern = { failing: 3, degraded: 2, idle: 1, healthy: 0 } as const;
const given = <T,>(value: T | null | undefined, show: (value: T) => ReactNode) => (value === null || value === undefined ? none : show(value));

/**
 * The figures the apps have: visits, requests or both. An app without visits keeps "—" in their
 * columns, and the line drawn for it says that it counts requests.
 */
function columnsFor(rows: Row[], now: Date, compare: boolean): Column[] {
  const visits = rows.some((r) => r.web),
    requests = rows.some((r) => r.health),
    moved = ({ web }: Row) => (compare && web ? change(web.totals.visitors, web.previous?.visitors) : null),
    allUsers = "From every user’s API requests";
  const columns: (Column | false)[] = [
    visits && {
      id: "visitors",
      label: "Visitors",
      by: (r) => r.web?.totals.visitors,
      cell: (r) => given(r.web, (w) => <strong>{number(w.totals.visitors)}</strong>),
    },
    rows.some(moved) && {
      id: "change",
      label: "Change",
      by: (r) => (moved(r) ? r.web!.totals.visitors / r.web!.previous!.visitors : null),
      cell: (r) => given(moved(r), (c) => <ChangeText change={c} />),
      title: "Change in visitors",
    },
    !visits && { id: "requests", label: "API requests", by: (r) => r.health?.requests, cell: (r) => given(r.health, (h) => <strong>{number(h.requests)}</strong>), title: allUsers },
    {
      id: "trend",
      label: "Trend",
      className: "ov-trend",
      cell: ({ app, web, health }) => (
        <span>
          {web ? (
            <MiniTrend values={settled(web.series, now).map((p) => p.visitors)} tone={`app-${app.color}`} label={`${app.name} visitors over the range`} />
          ) : (
            health && <MiniTrend values={health.dailyRequests} tone={`app-${app.color}`} label={`${app.name} API requests per day`} />
          )}
          {visits && !web && !!health?.requests && <span className="ov-trend-note">requests</span>}
        </span>
      ),
    },
    visits && { id: "pageviews", label: "Pageviews", by: (r) => r.web?.totals.pageviews, cell: (r) => given(r.web, (w) => number(w.totals.pageviews)) },
    visits && {
      id: "online",
      label: "Online",
      by: (r) => r.web?.live,
      cell: (r) => given(r.web, (w) => <span className={w.live ? undefined : "muted"}>{number(w.live)}</span>),
      title: "Active in the last 5 minutes",
    },
    visits && requests && { id: "requests", label: "API requests", by: (r) => r.health?.requests, cell: (r) => given(r.health, (h) => number(h.requests)), title: allUsers },
    !visits && {
      id: "errors",
      label: "Server errors",
      by: (r) => r.health?.errorRate,
      cell: (r) => given(r.health?.errorRate, (v) => percent(v, 1, 2)),
      title: allUsers,
    },
    !visits && { id: "slow", label: "Over 1 s", by: (r) => r.health?.slowShare, cell: (r) => given(r.health?.slowShare, (v) => percent(v, 1)), title: allUsers },
    requests && {
      id: "health",
      label: "Health",
      by: (r) => r.health && concern[r.health.status],
      cell: (r) => given(r.health, (h) => <StatusPill status={h.status} title={statusReason(h)} />),
      title: allUsers,
    },
  ];
  return columns.filter((c) => c !== false);
}

export function AppTable({ rows, now, compare, open }: { rows: Row[]; now: Date; compare: boolean; open: (app: string) => void }) {
  const columns = columnsFor(rows, now, compare),
    by: Record<string, (row: Row) => Sortable> = { app: (r) => r.app.name };
  for (const c of columns) if (c.by) by[c.id] = c.by;
  const [sort, setSort] = useUrlSort(Object.keys(by), { key: columns[0]!.id, dir: "desc" }),
    header = { sort, onSort: setSort };
  return (
    <section className="panel ov-apps">
      <TableScroll label="Apps">
        <table>
          <thead>
            <tr>
              <SortHeader id="app" {...header}>
                App
              </SortHeader>
              {columns.map((c) =>
                c.by ? (
                  <SortHeader key={c.id} id={c.id} {...header} numeric title={c.title}>
                    {c.label}
                  </SortHeader>
                ) : (
                  <th key={c.id} scope="col" className={c.className}>
                    {c.label}
                  </th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {sortRows(rows, sort, by).map((r) => (
              // A press anywhere in the row opens the app; one on its button arrives here too.
              <tr key={r.app.id} onClick={() => open(r.app.id)}>
                <th scope="row">
                  <span className="an-app-name">
                    <AppSwatch app={r.app} />
                    <button type="button" title={`Open ${r.app.name}`}>
                      {r.app.name}
                    </button>
                  </span>
                </th>
                {columns.map((c) => (
                  <td key={c.id} className={c.className ?? "numeric"}>
                    {c.cell(r)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
    </section>
  );
}

// ---- Needs attention --------------------------------------------------------------------

/** The issues of a scope. Only built-in apps have any, so nothing is asked for another app. */
type Inbox = { list: IssueList | null; pending: boolean; failed: boolean };
function useInbox(issues: IssuesClient | undefined, app: string, revision: number): Inbox {
  const asked = !!issues && (app === "all" || isBuiltinApp(app)),
    { data, loading, error } = useLoader((signal) => issues!.list({ status: "active", app, category: "" }, signal), [issues, app, revision], {
      enabled: asked,
      errorMessage: failure,
    });
  return { list: data, pending: asked && loading && !data, failed: !!error };
}

const rank = { critical: 0, warning: 1, info: 2 },
  severity = { critical: "Critical", warning: "Warning", info: "Info" } as const,
  pageName = { issues: "Issues", performance: "Performance", sources: "Connections" } as const,
  SHOWN = 3;
const signalsOf = (inbox: Inbox, health: Loaded | null | undefined, app: string): Attention[] =>
  [...issueAttention(inbox.list), ...(health ? attention(health, app) : [])].sort((a, b) => rank[a.severity] - rank[b.severity]);

const UNREAD = "Open issues could not be loaded.";
function NeedsAttention({ items, inbox, app, navigate }: { items: Attention[]; inbox: Inbox; app: string; navigate: Navigate }) {
  const [all, setAll] = useState(false),
    more = items.length - SHOWN;
  return (
    <section className="panel ov-attention">
      <h2>Needs attention</h2>
      <ul>
        {(all ? items : items.slice(0, SHOWN)).map((item) => (
          <li key={item.id}>
            <button type="button" title={`Open ${pageName[item.view]}`} onClick={() => navigate(item.view, item.app ?? app)}>
              <strong>{item.title}</strong>
              <span>
                <b className={item.severity}>{severity[item.severity]}</b> · {item.detail}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {more > 0 && (
        <button type="button" className="link-button ov-more" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show ${more} more`}
        </button>
      )}
      {(inbox.pending || inbox.failed) && <p className="an-note">{inbox.failed ? UNREAD : "Checking open issues…"}</p>}
    </section>
  );
}
/** Says what was looked at, so that nothing unread passes for fine. */
function Calm({ inbox, health }: { inbox: Inbox; health: boolean }) {
  const checked = [health && "error rates and response times", inbox.list && "open issues"].filter(Boolean).join(", ");
  return checked || inbox.failed ? (
    <p className="an-note">
      {checked && `Nothing needs attention. Checked: ${checked}. `}
      {inbox.failed && UNREAD}
    </p>
  ) : null;
}

// ---- Panels -----------------------------------------------------------------------------

/** Chart height that leaves the first screen room for what stands below. */
const LOW = 120;

/** Requests of built-in apps: the numbers there are before a website is connected. */
function Requests({ list, range, head, openDay }: { list: AppHealth[]; range: { from: string; to: string }; head?: ReactNode; openDay?: (day: string) => void }) {
  const [id, setMetric] = useQueryParam("metric", "requests"),
    metric = id === "errors" ? "errors" : "requests",
    sum = (of: (h: AppHealth) => number) => list.reduce((n, h) => n + of(h), 0),
    requests = sum((h) => h.requests),
    errors = sum((h) => h.errors),
    start = Date.parse(range.from),
    points = (list[0]?.dailyRequests ?? []).map((_, i) => ({
      at: isoDay(new Date(start + i * 86400_000)),
      value: sum((h) => (metric === "errors" ? h.dailyErrors : h.dailyRequests)[i] ?? 0),
    })),
    slow = list.length === 1 ? list[0]!.slowShare : null;
  return (
    <section className="panel an-main" aria-label="API requests">
      {head}
      <Metrics
        items={[
          { id: "requests", label: "API requests", value: number(requests), charted: true, note: list.length > 1 ? `All users of ${plural(list.length, "app")}` : "All users" },
          { id: "errors", label: "Server errors", value: percent(errors, requests, 2), charted: true, note: plural(errors, "error") },
          ...(slow === null ? [] : [{ id: "slow", label: "Over 1 s", value: percent(slow, 1) }]),
        ]}
        selected={metric}
        onSelect={setMetric}
      />
      <TrendChart
        label={metric === "errors" ? "Server errors" : "API requests"}
        current={points}
        names={{ current: rangeLabel(range) }}
        partial={points.at(-1)?.at === isoDay(new Date())}
        height={LOW}
        empty={metric === "errors" && requests ? "No server errors in this range." : "No requests in this range."}
        onPick={openDay}
      />
    </section>
  );
}

/** The health of an app that also counts visits; kept apart from them, because it counts everybody. */
function Health({ health, navigate }: { health: AppHealth; navigate: Navigate }) {
  return (
    <section className="panel ov-health">
      <div className="panel-heading">
        <h2>Health</h2>
        <StatusPill status={health.status} />
      </div>
      {health.status !== "healthy" && <p className="ov-reason">{statusReason(health)}</p>}
      <dl>
        <div>
          <dt>API requests</dt>
          <dd>{number(health.requests)}</dd>
        </div>
        <div>
          <dt>Server errors</dt>
          <dd>{health.errorRate === null ? "—" : percent(health.errorRate, 1, 2)}</dd>
        </div>
        <div>
          <dt>Over 1 s</dt>
          <dd>{health.slowShare === null ? "—" : percent(health.slowShare, 1)}</dd>
        </div>
      </dl>
      <p className="an-note">
        From all users’ API requests.{" "}
        <button type="button" className="link-button inline" onClick={() => navigate("performance", health.app)}>
          Open Performance
        </button>
      </p>
    </section>
  );
}

/** The first rows of a list on Traffic. A row opens Traffic filtered to it. */
function TopList({ title, dim, report, navigate }: { title: string; dim: "source" | "page"; report: Report; navigate: Navigate }) {
  const rows = report.breakdowns[dim].slice(0, 5),
    total = report.totals.visitors,
    app = report.query.app;
  return (
    <section className="panel an-card">
      <div className="an-card-head">
        <h2>{title}</h2>
        <button type="button" className="link-button" onClick={() => navigate("traffic", app)}>
          Open Traffic<span className="sr-only">: {title.toLowerCase()}</span>
        </button>
      </div>
      {rows.length ? (
        <>
          <div className="an-row an-row-head ov-row" aria-hidden="true">
            <span>{dimLabel[dim]}</span>
            <span>Visitors</span>
            <span>Share</span>
          </div>
          <ol className="an-rows plain">
            {rows.map((r) => (
              <li key={r.value}>
                <button
                  type="button"
                  className="an-row ov-row"
                  aria-label={`${r.value}: ${plural(r.visitors, "visitor")}, ${share(r.visitors, total)}. Open in Traffic`}
                  title={r.value}
                  onClick={() => navigate("traffic", app, [{ dim, values: [r.value] }])}
                >
                  <span className="an-row-main">
                    <i className="an-bar" style={{ width: `${(r.visitors / rows[0]!.visitors) * 100}%` }} />
                    <span className="an-row-label">{r.value}</span>
                  </span>
                  <span className="numeric">{number(r.visitors)}</span>
                  <span className="numeric muted">{share(r.visitors, total)}</span>
                </button>
              </li>
            ))}
          </ol>
        </>
      ) : (
        <p className="empty">None in this range.</p>
      )}
    </section>
  );
}

/** One quiet line about what is still to set up. */
const SetUpLine = ({ children, action, onOpen }: { children: ReactNode; action: string; onOpen: () => void }) => (
  <p className="an-note">
    {children}{" "}
    <button type="button" className="link-button inline" onClick={onOpen}>
      {action}
    </button>
  </p>
);

// ---- Pages ------------------------------------------------------------------------------

type ContentProps = {
  apps: AppConfig[];
  health?: Loaded | null;
  inbox: Inbox;
  navigate: Navigate;
  openDay?: (day: string) => void;
};

/** Every app: the combined numbers, what needs attention, and the apps side by side. */
export function AllApps({ overview, apps, health, inbox, navigate, openDay }: ContentProps & { overview: Overview | null }) {
  const [metric, setMetric] = useMetric(),
    { web, service, waiting, unset } = arrange(apps, overview, health, criticalApps(inbox.list)),
    rows = [...web, ...service.sort((a, b) => (b.health?.requests ?? 0) - (a.health?.requests ?? 0))];
  if (!rows.length)
    return apps.length ? (
      <SetUp apps={apps} app={apps.length === 1 ? apps[0]!.id : "all"} navigate={navigate} />
    ) : (
      <EmptyState
        title="Add your first app"
        action={
          <button type="button" className="primary" onClick={() => navigate("apps", "all")}>
            Add app
          </button>
        }
      >
        <p>Name it, enter its hostname and paste one script tag into its pages.</p>
      </EmptyState>
    );
  const pending = [...waiting, ...unset],
    todo = [
      waiting.length > 0 && `${firstVisit(waiting)}.`,
      unset.length > 0 && (unset.length === 1 ? `${unset[0]!.name} is not set up yet.` : `${number(unset.length)} apps are not set up yet.`),
    ].filter(Boolean);
  const now = overview ? new Date(overview.receivedAt) : new Date(),
    unfinished = overview ? unfinishedDay(overview, now) : undefined,
    signals = signalsOf(inbox, health, "all"),
    side = signals.length > 0 || inbox.pending,
    sources = web.map((r) => r.web!),
    totals = combine(sources.map((a) => a.totals)),
    series = combineSeries(sources),
    chart = charted[metric],
    known = service.flatMap((r) => r.health ?? []),
    compared = !unfinished && !!overview?.comparison && sources.some((a) => a.previous);
  return (
    <>
      {(totals || known.length > 0 || side) && (
        <div className={side ? "ov-top has-side" : "ov-top"}>
          {totals ? (
            <section className="panel an-main" aria-label="All apps together">
              <Metrics
                items={trafficMetrics({ totals, previous: combinePrevious(sources) }, unfinished).filter((m) => m.charted)}
                selected={metric}
                onSelect={setMetric}
              />
              <TrendChart
                label={chart.label}
                current={series.map((p) => ({ at: p.at, value: chart.of(p) }))}
                names={{ current: rangeLabel(overview!) }}
                format={chart.format}
                whole={chart.whole}
                partial={isPartial(series, now)}
                height={LOW}
                onPick={openDay}
                detail={(i) =>
                  web.length > 1 && (
                    <span className="an-tip-split">
                      {web.slice(0, 6).map(({ app, web: w }) => (
                        <span key={app.id} className="an-tip-row">
                          <AppSwatch app={app} />
                          <strong>{w!.series[i] ? chart.format(chart.of(w!.series[i]) ?? 0) : "—"}</strong>
                          <span>{app.name}</span>
                        </span>
                      ))}
                    </span>
                  )
                }
                columns={metric === "depth" ? [] : web.map(({ app, web: w }) => ({ name: app.name, values: w!.series.map((p) => p[metric]) }))}
              />
            </section>
          ) : (
            health && known.length > 0 && <Requests list={known} range={health.basic.range} openDay={openDay} />
          )}
          {side && <NeedsAttention items={signals} inbox={inbox} app="all" navigate={navigate} />}
        </div>
      )}
      {!side && <Calm inbox={inbox} health={!!health} />}
      {/* A new set of columns starts with its own order. */}
      <AppTable key={web.length ? "visits" : "requests"} rows={rows} now={now} compare={!unfinished} open={(id) => navigate("home", id)} />
      {(compared || (web.length > 0 && health)) && (
        <p className="an-note">
          {compared && `${comparedWith(overview!.comparison!)} `}
          {health && web.length > 0 && "API requests and health count every user of a built-in app, not only web visitors."}
        </p>
      )}
      {web.length === 0 && waiting.length === 0 && overview ? (
        <SetUpLine action="Open settings" onOpen={() => navigate("apps", "all")}>
          No app counts web visitors yet. Give one a hostname and paste one script tag into its pages.
        </SetUpLine>
      ) : (
        todo.length > 0 && (
          <SetUpLine action="Open settings" onOpen={() => navigate("apps", pending.length === 1 ? pending[0]!.id : "all")}>
            {todo.join(" ")}
          </SetUpLine>
        )
      )}
    </>
  );
}

/** What is missing before a built-in app counts web visitors. */
const nextStep = (app: AppConfig) =>
  !app.hosts.length
    ? { text: `No website is connected. Add the hostname of ${app.name} and paste one script tag into its pages to count visitors.`, action: "Add hostname" }
    : !app.collecting
      ? { text: `Web visits of ${app.name} are not collected.`, action: "Open settings" }
      : { text: `Waiting for the first web visit from ${app.hosts[0]}.`, action: "Get the install snippet" };

/** One app: its own numbers, what needs attention there, and where its visitors come from. */
export function OneApp({ report, app, apps, health, inbox, navigate, openDay }: ContentProps & { report: Report | null; app: AppConfig }) {
  const [metric, setMetric] = useMetric(),
    compare = useCompare(),
    h = healthOf(health, app.id, criticalApps(inbox.list)),
    signals = signalsOf(inbox, health, app.id),
    needsAttention = (signals.length > 0 || inbox.pending) && <NeedsAttention items={signals} inbox={inbox} app={app.id} navigate={navigate} />,
    // Visits were counted at some time, though perhaps not in this range.
    visits = report && report.firstDay !== null ? report : null;
  if (report && !visits && !h?.requests && (h || !app.builtin))
    return (
      <>
        <SetUp apps={apps} app={app.id} navigate={navigate} />
        {needsAttention}
      </>
    );
  const step = nextStep(app),
    chart = charted[metric],
    values = (series: Point[]) => series.map((p) => ({ at: p.at, value: chart.of(p) })),
    now = report ? new Date(report.receivedAt) : new Date(),
    unfinished = visits ? unfinishedDay(visits.query, now) : undefined,
    calm = !needsAttention && <Calm inbox={inbox} health={!!h} />,
    side = !!needsAttention || !!(visits && h);
  return (
    <>
      <div className={side ? "ov-top has-side" : "ov-top"}>
        {visits ? (
          <section className="panel an-main" aria-label="Visits over time">
            <Metrics items={trafficMetrics(visits, unfinished).filter((m) => m.charted)} selected={metric} onSelect={setMetric} />
            <TrendChart
              label={chart.label}
              current={values(visits.series)}
              previous={visits.previousSeries && values(visits.previousSeries)}
              names={{ current: rangeLabel(visits.query), previous: rangeLabel(previousPeriod(visits.query)) }}
              compare={compare}
              format={chart.format}
              whole={chart.whole}
              partial={isPartial(visits.series, now)}
              height={LOW}
              onPick={openDay}
            />
          </section>
        ) : (
          h && (
            <Requests
              list={[h]}
              range={health!.basic.range}
              openDay={openDay}
              head={
                <div className="ov-head">
                  <h2>Health</h2>
                  <StatusPill status={h.status} />
                  {h.status !== "healthy" && <p className="ov-reason">{statusReason(h)}</p>}
                  <button type="button" className="link-button" onClick={() => navigate("performance", app.id)}>
                    Open Performance
                  </button>
                </div>
              }
            />
          )
        )}
        {side && (
          <div className="ov-side">
            {needsAttention}
            {visits && h && <Health health={h} navigate={navigate} />}
            {calm}
          </div>
        )}
        {visits && visits.totals.visits > 0 && (
          <div className="ov-lists">
            <TopList title="Top sources" dim="source" report={visits} navigate={navigate} />
            <TopList title="Top pages" dim="page" report={visits} navigate={navigate} />
          </div>
        )}
      </div>
      {!side && calm}
      {visits?.previous && visits.comparison && !unfinished && <p className="an-note">{comparedWith(visits.comparison)}</p>}
      {report && !visits && (
        <SetUpLine action={step.action} onOpen={() => navigate("apps", app.id)}>
          {step.text}
        </SetUpLine>
      )}
    </>
  );
}

function AllAppsPage({ client, apps, from, to, revision, navigate, openDay, onStatus, health, issues }: OverviewProps) {
  const live = useLive(client, "all", revision),
    loader = useLoader((signal) => client.overview({ from, to }, signal), [client, from, to, revision, apps], { errorMessage: failure }),
    inbox = useInbox(issues, "all", revision),
    overview = loader.data,
    counted = overview?.apps.some((a) => a.totals.visits > 0) || apps.some((a) => a.lastSeen !== null);
  useStatus(onStatus, loader);
  return (
    <Frame loader={loader} usable={!!health}>
      {counted && <PageInfo live={live} count={overview?.apps.reduce((n, a) => n + a.live, 0) ?? null} mixed={mixesApps(apps, "all")} level="basic" />}
      <Reloading loading={loader.loading}>
        <AllApps overview={overview} apps={apps} health={health} inbox={inbox} navigate={navigate} openDay={openDay} />
      </Reloading>
    </Frame>
  );
}

function OneAppPage({ config, ...props }: OverviewProps & { config: AppConfig }) {
  const { client, apps, app, revision, navigate, openDay, onStatus, health, issues } = props,
    query = useQuery(props),
    live = useLive(client, app, revision),
    loader = useLoader((signal) => client.report(query, signal), [client, query, revision], { errorMessage: failure }),
    inbox = useInbox(issues, app, revision),
    report = loader.data;
  useStatus(onStatus, loader);
  useFirstArrival(report?.firstDay === null, live, loader.refresh);
  return (
    <Frame loader={loader} usable={!!health}>
      {report?.firstDay && <PageInfo live={live} count={report.live} level="basic" />}
      <Reloading loading={loader.loading}>
        <OneApp report={report} app={config} apps={apps} health={health} inbox={inbox} navigate={navigate} openDay={openDay} />
      </Reloading>
    </Frame>
  );
}

/** Loading and failure around the content. A failed web query still leaves health to show. */
function Frame({
  loader: { data, error, refresh },
  usable,
  children,
}: {
  loader: { data: unknown; error: string; refresh: () => void };
  usable: boolean;
  children: ReactNode;
}) {
  return (
    <div className="an">
      <LoadError error={error} stale={!!data} retry={refresh} />
      {data || (error && usable) ? children : !error && <Skeleton label="Loading overview" />}
    </div>
  );
}
const Reloading = ({ loading, children }: { loading: boolean; children: ReactNode }) => (
  <div className={loading ? "an-content is-stale" : "an-content"} aria-busy={loading}>
    {children}
  </div>
);

export function OverviewPage(props: OverviewProps) {
  const config = props.apps.find((a) => a.id === props.app);
  // Another app starts afresh, so no number of the last one is shown under its name.
  return config ? <OneAppPage key={config.id} config={config} {...props} /> : <AllAppsPage {...props} />;
}
