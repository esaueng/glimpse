// Overview: what needs a look, and every app side by side; for one app, its own numbers. Works
// from web visits, from the built-in apps' request health, or from both.
import "./analytics.css";
import "./overview.css";
import { useState, type ReactNode } from "react";
import { previousPeriod, type AppConfig, type Overview, type OverviewApp, type Point, type Report, type Totals } from "../../src/analytics/contract";
import { visitSetting } from "../../src/analytics/notice";
import { isBuiltinApp } from "../../src/contract";
import { isoDay } from "../../src/dates";
import { TableScroll } from "../charts";
import { number, percent, type Loaded } from "../data";
import { appHealth, attention, statusReason, type AppHealth, type Attention } from "../health";
import { useLoader, useQueryParam } from "../hooks";
import { criticalApps, type IssueList, type IssuesClient } from "../issues-api";
import { issueAttention, StatusPill } from "../pages";
import { SortHeader, sortRows, useUrlSort, type Sortable } from "../table";
import { AppSwatch, Skeleton } from "../ui";
import { appState, firstVisit } from "./apps/status";
import { change, comparedWith, countLabel, dimLabel, plural, rangeLabel } from "./format";
import {
  ChangeText,
  countsOf,
  coverage,
  EmptyState,
  failure,
  LiveNow,
  LoadError,
  Metrics,
  Note,
  RankRows,
  SetUp,
  TooFew,
  useCompare,
  useFirstArrival,
  useLive,
  useQuery,
  useStatus,
  wholeOf,
  arrivalsNote,
} from "./parts";
import type { AnalyticsPageProps } from "./props";
import { charted, isPartial, measuresFor, trafficMetrics, unfinishedDay } from "./TrafficPage";
import { MiniTrend, TrendChart } from "./TrendChart";

type Navigate = AnalyticsPageProps["navigate"];
export type OverviewProps = AnalyticsPageProps & {
  health?: Loaded | null;
  issues?: IssuesClient;
};

const NOTHING: Totals = { visitors: 0, visits: 0, pageviews: 0, events: 0, bounceRate: null, timeInView: null };
/** Combined totals, with rates weighted by the visits of the apps that have them. */
export function combine(list: (Totals | null)[]): Totals | null {
  const known = list.filter((t) => t !== null);
  if (!known.length) return null;
  const sum = (of: (t: Totals) => number) => known.reduce((n, t) => n + of(t), 0),
    mean = (key: "bounceRate" | "timeInView") => {
      const having = known.filter((t) => t[key] !== null && t.visits),
        visits = having.reduce((n, t) => n + t.visits, 0);
      return visits ? having.reduce((n, t) => n + t[key]! * t.visits, 0) / visits : null;
    };
  return {
    visitors: sum((t) => t.visitors),
    visits: sum((t) => t.visits),
    pageviews: sum((t) => t.pageviews),
    events: sum((t) => t.events),
    bounceRate: mean("bounceRate"),
    timeInView: mean("timeInView"),
  };
}
/**
 * The earlier period of every app together, or null when an app with counts has none: they would
 * otherwise count as growth.
 */
export const combinePrevious = (apps: OverviewApp[]) =>
  apps.some((a) => !a.previous && a.totals.pageviews + a.totals.events > 0) ? null : combine(apps.map((a) => a.previous));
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
/** A built-in app's health; an open critical issue makes a healthy one degraded. */
function healthOf(health: Loaded | null | undefined, id: string, critical: ReadonlySet<string | null>): AppHealth | null {
  if (!health || !isBuiltinApp(id)) return null;
  const h = appHealth(health, id);
  return (h.status === "healthy" || h.status === "active" || h.status === "unrated") && critical.has(id) ? { ...h, status: "degraded" } : h;
}
/** Whether an app's visits are known in this range; otherwise it has only pageviews. */
const hasVisits = ({ app, web }: Pick<Row, "app" | "web">) =>
  !!web && (web.totals.visits > 0 || (web.totals.pageviews === 0 && app.policy.fields.visitor !== "off"));
/**
 * Apps that have counted something, built-in apps known only by their requests, those that wait for their
 * first visit, and those still to set up. One that is paused on purpose, or told to count nothing,
 * is neither.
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
      web: web && (app.lastSeen !== null || web.totals.pageviews + web.totals.events > 0) ? web : null,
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
const useMetric = () => useQueryParam("metric", "visitors");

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
  concern = { failing: 3, degraded: 2, idle: 1, unrated: 1, active: 0, healthy: 0 } as const;
const given = <T,>(value: T | null | undefined, show: (value: T) => ReactNode) => (value === null || value === undefined ? none : show(value));

/**
 * The figures the apps have: visits, pageviews, requests or a mix. An app without a figure keeps
 * "—" in its column, and the line drawn for it says what it counts instead.
 */
function columnsFor(rows: Row[], now: Date, compare: boolean): Column[] {
  const web = rows.some((r) => r.web),
    visits = rows.some(hasVisits),
    live = rows.some((r) => r.web && r.web.live !== null),
    main = visits ? "visitors" : "pageviews",
    visited = (r: Row) => (hasVisits(r) ? r.web : null),
    requests = rows.some((r) => r.health),
    moved = (r: Row) => (compare && r.web && (!visits || visited(r)) ? change(r.web.totals[main], r.web.previous?.[main]) : null),
    allUsers = "From every user’s API requests";
  const columns: (Column | false)[] = [
    visits && {
      id: "visitors",
      label: "Visitors",
      by: (r) => visited(r)?.totals.visitors,
      cell: (r) => given(visited(r), (w) => <strong>{number(w.totals.visitors)}</strong>),
    },
    rows.some(moved) && {
      id: "change",
      label: "Change",
      by: (r) => (moved(r) ? r.web!.totals[main] / r.web!.previous![main] : null),
      cell: (r) => given(moved(r), (c) => <ChangeText change={c} />),
      title: `Change in ${main}`,
    },
    !web && { id: "requests", label: "API requests", by: (r) => r.health?.requests, cell: (r) => given(r.health, (h) => <strong>{number(h.requests)}</strong>), title: allUsers },
    {
      id: "trend",
      label: "Trend",
      className: "ov-trend",
      cell: ({ app, web: w, health }) => {
        const of = hasVisits({ app, web: w }) ? "visitors" : "pageviews",
          // Said only where the line is not of what the first column counts.
          starts = !w && health?.dailyStarts.some(Boolean) && (!health.requests || health.app === "openlattice3d"),
          note = starts ? "starts" : !web ? "" : w ? (of === main ? "" : of) : health?.requests ? "requests" : "";
        return (
          <span>
            {w ? (
              <MiniTrend values={settled(w.series, now).map((p) => p[of])} tone={`app-${app.color}`} label={`${app.name} ${of} over the range`} />
            ) : (
              health && <MiniTrend values={starts ? health.dailyStarts : health.dailyRequests} tone={`app-${app.color}`} label={`${app.name} ${starts ? "starts" : "API requests"} per day`} />
            )}
            {note && <span className="ov-trend-note">{note}</span>}
          </span>
        );
      },
    },
    web && { id: "pageviews", label: "Pageviews", by: (r) => r.web?.totals.pageviews, cell: (r) => given(r.web, (w) => number(w.totals.pageviews)) },
    live && {
      id: "online",
      label: "Now",
      by: (r) => r.web?.live,
      cell: (r) => given(r.web?.live, (n) => <span className={n ? undefined : "muted"}>{number(n)}</span>),
      title: "Visitors in the last few minutes",
    },
    web && requests && { id: "requests", label: "API requests", by: (r) => r.health?.requests, cell: (r) => given(r.health, (h) => number(h.requests)), title: allUsers },
    !web && {
      id: "errors",
      label: "Server errors",
      by: (r) => r.health?.errorRate,
      cell: (r) => given(r.health?.errorRate, (v) => percent(v, 1, 2)),
      title: allUsers,
    },
    !web && { id: "slow", label: "Over 1 s", by: (r) => r.health?.slowShare, cell: (r) => given(r.health?.slowShare, (v) => percent(v, 1)), title: allUsers },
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
  const [id, setMetric] = useQueryParam("metric", ""),
    starts = list.length === 1 && list[0]!.dailyStarts.some(Boolean),
    preferStarts = starts && (!list[0]!.requests || list[0]!.app === "openlattice3d"),
    metric = id === "errors" ? "errors" : id === "requests" ? "requests" : (starts && id === "starts") || preferStarts ? "starts" : "requests",
    sum = (of: (h: AppHealth) => number) => list.reduce((n, h) => n + of(h), 0),
    requests = sum((h) => h.requests),
    errors = sum((h) => h.errors),
    start = Date.parse(range.from),
    points = (list[0]?.dailyRequests ?? []).map((_, i) => ({
      at: isoDay(new Date(start + i * 86400_000)),
      value: sum((h) => (metric === "starts" ? h.dailyStarts : metric === "errors" ? h.dailyErrors : h.dailyRequests)[i] ?? 0),
    })),
    slow = list.length === 1 ? list[0]!.slowShare : null;
  return (
    <section className="panel an-main" aria-label="API requests">
      {head}
      <Metrics
        items={[
          ...(starts ? [{ id: "starts", label: "App starts", value: number(sum((h) => h.dailyStarts.reduce((a, b) => a + b, 0))), charted: true, note: "Includes reloads" }] : []),
          { id: "requests", label: "API requests", value: number(requests), charted: true, note: list.length > 1 ? `All users of ${plural(list.length, "app")}` : "All users" },
          { id: "errors", label: "Server errors", value: percent(errors, requests, 2), charted: true, note: plural(errors, "error") },
          ...(slow === null ? [] : [{ id: "slow", label: "Over 1 s", value: percent(slow, 1) }]),
        ]}
        selected={metric}
        onSelect={setMetric}
      />
      <TrendChart
        label={metric === "starts" ? "App starts" : metric === "errors" ? "Server errors" : "API requests"}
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

/** The first rows of a list on Traffic. */
function TopList({ title, dim, report, navigate }: { title: string; dim: "source" | "page"; report: Report; navigate: Navigate }) {
  const rows = report.breakdowns[dim]?.slice(0, 5) ?? [],
    arrivals = arrivalsNote(dim, report.basis);
  return (
    <section className="panel an-card ov-list">
      <div className="an-card-head">
        <h2>{title}</h2>
        <button type="button" className="link-button" onClick={() => navigate("traffic", report.query.app)}>
          Open Traffic<span className="sr-only">: {title.toLowerCase()}</span>
        </button>
      </div>
      {rows.length ? (
        <RankRows dim={dim} rows={rows} total={wholeOf(dim, report)} heading={dimLabel[dim]} unit={countLabel(dim, report.basis)} />
      ) : (
        <p className="empty">None in this range.</p>
      )}
      {arrivals && rows.length > 0 && <p className="an-note">{arrivals}</p>}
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
  const [chosen, setMetric] = useMetric(),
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
    counting = web.map((r) => r.app),
    counts = countsOf({ basis: web.some(hasVisits) ? "visits" : "pageviews", totals: totals ?? NOTHING }, counting, "all"),
    { metric } = measuresFor(counts, chosen),
    chart = charted[metric],
    // Lines and columns of a measure only for the apps that have it.
    counted = web.filter((r) => metric === "pageviews" || hasVisits(r)),
    known = service.flatMap((r) => r.health ?? []),
    compared = !unfinished && !!overview && sources.some((a) => a.previous);
  return (
    <>
      {(totals || known.length > 0 || side) && (
        <div className={side ? "ov-top has-side" : "ov-top"}>
          {totals ? (
            <section className="panel an-main" aria-label="All apps together">
              <Metrics
                items={trafficMetrics({ totals, previous: combinePrevious(sources) }, counts, unfinished).filter((m) => m.charted)}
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
                  counted.length > 1 && (
                    <span className="an-tip-split">
                      {counted.slice(0, 6).map(({ app, web: w }) => (
                        <span key={app.id} className="an-tip-row">
                          <AppSwatch app={app} />
                          <strong>{w!.series[i] ? chart.format(chart.of(w!.series[i]) ?? 0) : "—"}</strong>
                          <span>{app.name}</span>
                        </span>
                      ))}
                    </span>
                  )
                }
                columns={metric === "depth" ? [] : counted.map(({ app, web: w }) => ({ name: app.name, values: w!.series.map((p) => p[metric]) }))}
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
      <Note
        parts={[
          compared && comparedWith(overview.comparison),
          web.length > 0 && coverage(counts, counting, "all"),
          health && web.length > 0 && "API requests and health count every user of a built-in app, not only web visitors.",
        ]}
      />
      {web.length === 0 && waiting.length === 0 && overview ? (
        <SetUpLine action="Open settings" onOpen={() => navigate("apps", "all")}>
          No app counts web visitors yet. Check the hostname and visit settings. Built-in apps need a visitor to enable Count visits.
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
const nextStep = (app: AppConfig) => {
  if (!app.hosts.length) return { text: `No website is connected. Add the hostname of ${app.name}.`, action: "Add hostname" };
  if (!app.collecting || appState(app) === "off") return { text: `Web visits of ${app.name} are not counted. Check collection and visit settings.`, action: "Open settings" };
  const waiting = `Waiting for the first web visit from ${app.hosts[0]}.`;
  return isBuiltinApp(app.id)
    ? { text: `${waiting} Visitors can opt in at ${visitSetting[app.id]}.`, action: "View visit settings" }
    : { text: waiting, action: "Get the install snippet" };
};

/** One app: its own numbers, what needs attention there, and where its visitors come from. */
export function OneApp({ report, app, apps, health, inbox, navigate, openDay }: ContentProps & { report: Report | null; app: AppConfig }) {
  const [chosen, setMetric] = useMetric(),
    compare = useCompare(),
    h = healthOf(health, app.id, criticalApps(inbox.list)),
    signals = signalsOf(inbox, health, app.id),
    needsAttention = (signals.length > 0 || inbox.pending) && <NeedsAttention items={signals} inbox={inbox} app={app.id} navigate={navigate} />,
    // Visits were counted at some time, though perhaps not in this range.
    visits = report && report.firstDay !== null ? report : null;
  if (report && !visits && !h?.lastDay && (h || !app.builtin))
    return (
      <>
        <SetUp apps={apps} app={app.id} navigate={navigate} />
        {needsAttention}
      </>
    );
  const step = nextStep(app),
    counts = countsOf(report ?? { basis: "visits", totals: NOTHING }, [app], app.id),
    { metric } = measuresFor(counts, chosen),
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
          <section className="panel an-main" aria-label={counts.visits ? "Visits over time" : "Pageviews over time"}>
            <Metrics items={trafficMetrics(visits, counts, unfinished).filter((m) => m.charted)} selected={metric} onSelect={setMetric} />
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
              empty={counts.visits ? undefined : "No pageviews in this range."}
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
        {visits && (visits.breakdowns.source || visits.breakdowns.page) && visits.totals.pageviews > 0 && (
          <div className="ov-lists">
            <TopList title="Top sources" dim="source" report={visits} navigate={navigate} />
            <TopList title="Top pages" dim="page" report={visits} navigate={navigate} />
          </div>
        )}
      </div>
      {!side && calm}
      {visits && !visits.breakdowns.page && !visits.breakdowns.source && <TooFew report={visits} />}
      {visits && (
        <Note parts={[visits.previous && !unfinished && comparedWith(visits.comparison), coverage(counts, [app], app.id)]} />
      )}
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
    lives = overview?.apps.flatMap((a) => a.live ?? []) ?? [];
  useStatus(onStatus, loader);
  return (
    <Frame loader={loader} usable={!!health}>
      <LiveNow live={live} count={lives.length ? lives.reduce((n, l) => n + l, 0) : null} />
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
      {report?.firstDay && <LiveNow live={live} count={report.live} />}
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
