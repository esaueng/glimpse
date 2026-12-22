// Overview: every app at a glance, and what needs a look. Works from web visits, from the
// built-in apps' request health, or from both.
import "./analytics.css";
import { useState, type ReactNode } from "react";
import type { AppConfig, Overview, OverviewApp, Point, Totals } from "../../src/analytics/contract";
import { APPS, type App } from "../../src/contract";
import { number, percent, type Loaded } from "../data";
import { appHealth, attention, type AppHealth, type Attention } from "../health";
import { useLoader } from "../hooks";
import type { IssuesClient } from "../issues-api";
import { issueAttention, StatusPill } from "../pages";
import { AppSwatch, Skeleton } from "../ui";
import { change, comparedWith, plural, rangeLabel } from "./format";
import { ChangeText, EmptyState, failure, LiveNow, LoadError, Metrics, mixesApps, Toolbar, useLive, useStatus } from "./parts";
import type { AnalyticsPageProps } from "./props";
import { charted, isPartial, trafficMetrics, unfinishedDay, type Charted } from "./TrafficPage";
import { MiniTrend, TrendChart } from "./TrendChart";

export type OverviewProps = AnalyticsPageProps & {
  health?: Loaded | null;
  issues?: IssuesClient;
  /** The OpenZCAD channel switch. It changes health only, so it stands with it. */
  channels?: ReactNode;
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
/** Apps with visits (most visitors first), built-in apps known only by their requests, and the rest. */
export function arrange(
  apps: AppConfig[],
  overview: Overview | null,
  health: Loaded | null | undefined,
  /** Apps with an open critical issue: a healthy one counts as degraded. */
  critical: ReadonlySet<string | null> = new Set(),
) {
  const healthOf = (id: string): AppHealth | null => {
    if (!health || !(APPS as readonly string[]).includes(id)) return null;
    const h = appHealth(health, id as App);
    return h.status === "healthy" && critical.has(id) ? { ...h, status: "degraded" } : h;
  };
  const rows = apps.map(
    (app): Row => ({ app, web: overview?.apps.find((o) => o.id === app.id) ?? null, health: healthOf(app.id) }),
  );
  const seen = (r: Row) => !!r.web && (r.app.lastSeen !== null || r.web.totals.visits > 0),
    rest = rows.filter((r) => !seen(r));
  return {
    web: rows.filter(seen).sort((a, b) => b.web!.totals.visitors - a.web!.totals.visitors || a.app.name.localeCompare(b.app.name)),
    service: rest.filter((r) => r.health).sort((a, b) => b.health!.requests - a.health!.requests),
    waiting: rest.filter((r) => !r.health),
  };
}

const settled = (points: Point[], now: Date) => (points.length > 2 && isPartial(points, now) ? points.slice(0, -1) : points);

function AppList({
  rows,
  now,
  compare,
  showHealth,
  open,
}: {
  rows: Row[];
  now: Date;
  compare: boolean;
  showHealth: boolean;
  open: (app: string) => void;
}) {
  return (
    <section className="panel an-apps-panel" aria-label="Apps">
      <div className={showHealth ? "an-app-row an-app-head with-health" : "an-app-row an-app-head"} aria-hidden="true">
        <span>App</span>
        <span>Visitors</span>
        <span>Trend</span>
        <span className="end">Pageviews</span>
        <span className="end">Online</span>
        {showHealth && <span className="end">Health</span>}
      </div>
      <ul className="an-app-list">
        {rows.map(({ app, web, health }) => {
          const { totals, previous, series, live } = web!,
            moved = compare ? change(totals.visitors, previous?.visitors) : null;
          return (
            <li key={app.id} className={showHealth ? "an-app-row with-health" : "an-app-row"}>
              <span className="an-app-name">
                <AppSwatch app={app} />
                <button type="button" onClick={() => open(app.id)}>
                  {app.name}
                  <span className="sr-only">: open traffic</span>
                </button>
              </span>
              <span className="an-app-main">
                <strong>{number(totals.visitors)}</strong>
                <span className="an-app-unit"> visitors</span>
                {moved && <ChangeText change={moved} />}
              </span>
              <MiniTrend values={settled(series, now).map((p) => p.visitors)} tone={`app-${app.color}`} label={`${app.name} visitors over the range`} />
              <span className="an-app-side end">
                {number(totals.pageviews)}
                <span className="an-app-unit"> pageviews</span>
              </span>
              <span className={live ? "an-app-side end" : "an-app-side end muted"}>
                {number(live)}
                <span className="an-app-unit"> online</span>
              </span>
              {showHealth && <span className="an-app-health end">{health && <StatusPill status={health.status} />}</span>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Built-in apps that send request counts but no visits yet. */
function ServiceList({ rows, title, navigate }: { rows: Row[]; title: boolean; navigate: AnalyticsPageProps["navigate"] }) {
  return (
    <section className="panel an-apps-panel" aria-label="Apps without web visits">
      {title && (
        <div className="an-card-head">
          <h2>No website connected</h2>
          <button type="button" className="link-button" onClick={() => navigate("apps", "all")}>
            Add hostnames
          </button>
        </div>
      )}
      <div className="an-app-row an-app-head with-health" aria-hidden="true">
        <span>App</span>
        <span>API requests</span>
        <span>Trend</span>
        <span className="end">Server errors</span>
        <span className="end">Over 1 s</span>
        <span className="end">Health</span>
      </div>
      <ul className="an-app-list">
        {rows.map(({ app, health: h }) => (
          <li key={app.id} className="an-app-row with-health">
            <span className="an-app-name">
              <AppSwatch app={app} />
              <button type="button" onClick={() => navigate("performance", app.id)}>
                {app.name}
                <span className="sr-only">: open performance</span>
              </button>
            </span>
            <span className="an-app-main">
              <strong>{number(h!.requests)}</strong>
              <span className="an-app-unit"> requests</span>
            </span>
            <MiniTrend values={h!.dailyRequests} tone={`app-${app.color}`} label={`${app.name} API requests per day`} />
            <span className="an-app-side end">
              {h!.errorRate === null ? "—" : percent(h!.errorRate, 1, 2)}
              <span className="an-app-unit"> errors</span>
            </span>
            <span className="an-app-side end">
              {h!.slowShare === null ? "—" : percent(h!.slowShare, 1)}
              <span className="an-app-unit"> over 1 s</span>
            </span>
            <span className="an-app-health end">
              <StatusPill status={h!.status} />
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

const nextStep = (app: AppConfig) =>
  !app.hosts.length
    ? { state: "No hostname yet", action: "Add hostname" }
    : !app.collecting
      ? { state: "Collection is off", action: "Open Apps" }
      : { state: `Waiting for the first visit from ${app.hosts[0]}`, action: "Install" };

function WaitingList({ rows, navigate }: { rows: Row[]; navigate: AnalyticsPageProps["navigate"] }) {
  return (
    <section className="panel an-waiting">
      <h2>Ready to set up</h2>
      <ul>
        {rows.map(({ app }) => {
          const step = nextStep(app);
          return (
            <li key={app.id}>
              <span className="an-app-name">
                <AppSwatch app={app} />
                {app.name}
              </span>
              <span className="muted small">{step.state}</span>
              <button type="button" className="link-button" onClick={() => navigate("apps", app.id)}>
                {step.action}
                <span className="sr-only"> for {app.name}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const severity = { critical: "Critical", warning: "Warning", info: "Info" } as const,
  SHOWN = 5;
function NeedsAttention({ items, navigate, channels }: { items: Attention[]; navigate: AnalyticsPageProps["navigate"]; channels?: ReactNode }) {
  const [all, setAll] = useState(false),
    shown = all ? items : items.slice(0, SHOWN);
  return (
    <section className="panel">
      <div className="panel-heading">
        <h2>Needs attention</h2>
        {channels}
      </div>
      {items.length ? (
        <ul className="attention">
          {shown.map((item) => (
            <li key={item.id} className={item.severity}>
              <span className={`severity ${item.severity}`}>{severity[item.severity]}</span>
              <div>
                <strong>{item.title}</strong>
                <span className="muted small">{item.detail}</span>
              </div>
              <button type="button" className="icon-link" onClick={() => navigate(item.view, item.app ?? "all")}>
                <span aria-hidden="true">→</span>
                <span className="sr-only">Open {item.view === "sources" ? "connections" : item.view} for: {item.title}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="empty">Nothing right now. Error rates, slow responses and open issues are all in their usual range.</p>
      )}
      {items.length > SHOWN && (
        <button type="button" className="link-button an-more" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show ${items.length - SHOWN} more`}
        </button>
      )}
    </section>
  );
}

/** The page's content once loaded; separate so it renders without a browser in tests. */
export function OverviewContent({
  overview,
  apps,
  health,
  inbox,
  metric,
  setMetric,
  navigate,
  openDay,
  channels,
  from,
  to,
}: {
  overview: Overview | null;
  apps: AppConfig[];
  health?: Loaded | null;
  inbox: Awaited<ReturnType<IssuesClient["list"]>> | null;
  metric: Charted;
  setMetric: (metric: Charted) => void;
  channels?: ReactNode;
} & Pick<AnalyticsPageProps, "navigate" | "from" | "to"> &
  Partial<Pick<AnalyticsPageProps, "openDay">>) {
  const { web, service, waiting } = arrange(
      apps,
      overview,
      health,
      new Set(inbox?.issues.filter((i) => i.status === "open" && i.severity === "critical").map((i) => i.app)),
    ),
    now = overview ? new Date(overview.receivedAt) : new Date(),
    unfinished = unfinishedDay({ from, to }, now),
    order = { critical: 0, warning: 1, info: 2 },
    signals = [...issueAttention(inbox), ...(health ? attention(health, "all") : [])].sort(
      (a, b) => order[a.severity] - order[b.severity],
    ),
    sources = web.map((r) => r.web!),
    totals = combine(sources.map((a) => a.totals)),
    chart = charted[metric];
  const series = combineSeries(sources),
    requests = service.reduce((n, r) => n + r.health!.requests, 0),
    errors = service.reduce((n, r) => n + r.health!.errors, 0),
    days = service[0]?.health?.dailyRequests.length ?? 0,
    start = Date.parse(from),
    daily = Array.from({ length: days }, (_, i) => ({
      at: new Date(start + i * 86400_000).toISOString().slice(0, 10),
      value: service.reduce((n, r) => n + (r.health!.dailyRequests[i] ?? 0), 0),
    })),
    dayIsPartial = daily.at(-1)?.at === new Date().toISOString().slice(0, 10);
  return (
    <>
      {web.length > 0 && totals && (
        <section className="panel an-main" aria-label="All apps together">
          <Metrics
            items={trafficMetrics({ totals, previous: combinePrevious(sources) }, unfinished).filter((m) => m.charted)}
            selected={metric}
            onSelect={(id) => setMetric(id as Charted)}
          />
          <TrendChart
            label={chart.label}
            current={series.map((p) => ({ at: p.at, value: chart.of(p) }))}
            names={{ current: rangeLabel({ from, to }) }}
            format={chart.format}
            whole={chart.whole}
            partial={isPartial(series, now)}
            height={200}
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
            columns={web.map(({ app, web: w }) => ({ name: app.name, values: w!.series.map((p) => p[metric === "depth" ? "pageviews" : metric]) })).filter(() => metric !== "depth")}
          />
        </section>
      )}
      {web.length === 0 && overview && (
        <EmptyState
          title={apps.length ? "Start counting visitors" : "Add your first app"}
          action={
            <button type="button" className="primary" onClick={() => navigate("apps", "all")}>
              {apps.length ? "Set up apps" : "Add an app"}
            </button>
          }
        >
          <p>
            {apps.length
              ? "Give an app its hostname and paste one script tag into its pages. Visits, sources and pages then appear here."
              : "Name it, enter its hostname and paste one script tag into its pages."}
          </p>
        </EmptyState>
      )}
      {web.length === 0 && service.length > 0 && (
        <section className="panel an-main" aria-label="Requests of the built-in apps">
          <Metrics
            items={[
              { id: "requests", label: "API requests", value: number(requests), note: plural(service.length, "app") },
              { id: "errors", label: "Server errors", value: requests ? percent(errors, requests, 2) : "—", note: plural(errors, "error") },
            ]}
          />
          <TrendChart label="API requests" current={daily} names={{ current: rangeLabel({ from, to }) }} partial={dayIsPartial} height={180} empty="No requests in this range." onPick={openDay} />
        </section>
      )}
      {web.length > 0 && <AppList rows={web} now={now} compare={!unfinished} showHealth={web.some((r) => r.health)} open={(app) => navigate("traffic", app, [])} />}
      {!unfinished && overview?.comparison && web.some((r) => r.web!.previous) && <p className="an-note">{comparedWith(overview.comparison)}</p>}
      {service.length > 0 && <ServiceList rows={service} title={web.length > 0} navigate={navigate} />}
      {waiting.length > 0 && <WaitingList rows={waiting} navigate={navigate} />}
      {(health || inbox) && <NeedsAttention items={signals} navigate={navigate} channels={health && channels} />}
    </>
  );
}

export function OverviewPage(props: OverviewProps) {
  const { client, apps, from, to, revision, navigate, openDay, onStatus, health, issues, channels } = props,
    [metric, setMetric] = useState<Charted>("visitors"),
    live = useLive(client, "all", revision),
    loader = useLoader((signal) => client.overview({ from, to }, signal), [client, from, to, revision, apps], {
      errorMessage: failure,
    }),
    inbox = useLoader(
      (signal) => (issues ? issues.list({ status: "active", app: "all", category: "" }, signal) : Promise.resolve(null)),
      [issues, revision],
      // The inbox is optional here: without it the other signals still show.
      { enabled: !!issues, errorMessage: () => "" },
    );
  useStatus(onStatus, loader);
  const overview = loader.data,
    counted = overview?.apps.some((a) => a.totals.visits > 0) || apps.some((a) => a.lastSeen !== null);
  // A failed web query still leaves the built-in apps' health to show.
  if (!overview && !(loader.error && health))
    return (
      <div className="an">
        {loader.error ? (
          <LoadError error={loader.error} stale={false} retry={loader.refresh} />
        ) : (
          <Skeleton label="Loading overview" />
        )}
      </div>
    );
  return (
    <div className="an">
      <LoadError error={loader.error} stale={!!overview} retry={loader.refresh} />
      {counted && (
        <Toolbar filters={[]} setFilters={() => {}} apps={apps} level="basic">
          <LiveNow live={live} count={overview?.apps.reduce((n, a) => n + a.live, 0) ?? null} mixed={mixesApps(apps, "all")} />
        </Toolbar>
      )}
      <div className={loader.loading ? "an-content is-stale" : "an-content"} aria-busy={loader.loading}>
        <OverviewContent
          overview={overview}
          apps={apps}
          health={health}
          inbox={inbox.data}
          metric={metric}
          setMetric={setMetric}
          navigate={navigate}
          openDay={openDay}
          channels={channels}
          from={from}
          to={to}
        />
      </div>
    </div>
  );
}
