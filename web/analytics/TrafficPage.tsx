// Traffic: how many people visit, where they come from and what they look at. All visitors.
import "./analytics.css";
import { useState } from "react";
import { previousPeriod, type Point, type Report } from "../../src/analytics/contract";
import { isoDay } from "../../src/dates";
import { number } from "../data";
import { useLoader } from "../hooks";
import { Skeleton } from "../ui";
import { comparedWith, duration, oneDecimal, plural, precise, rangeLabel, share } from "./format";
import {
  failure,
  isDetailed,
  LiveNow,
  LoadError,
  measured,
  Metrics,
  mixesApps,
  RankCard,
  SAME_PATHS,
  SetUp,
  Toolbar,
  uncompared,
  useFirstArrival,
  useLive,
  useQuery,
  useStatus,
  type Metric,
  type Tab,
} from "./parts";
import type { AnalyticsPageProps } from "./props";
import { TrendChart } from "./TrendChart";

const ratio = (a: number, b: number) => (b ? a / b : null);
/** Measures the daily series can show. Bounce rate and duration exist only as totals. */
export const charted = {
  visitors: { label: "Visitors", of: (p: Point) => p.visitors, format: number, whole: true },
  visits: { label: "Visits", of: (p: Point) => p.visits, format: number, whole: true },
  pageviews: { label: "Pageviews", of: (p: Point) => p.pageviews, format: number, whole: true },
  depth: { label: "Views per visit", of: (p: Point) => ratio(p.pageviews, p.visits), format: oneDecimal, whole: false },
} as const;
export type Charted = keyof typeof charted;

/**
 * Headline numbers with their change. A day that is still running is not compared with a whole
 * one, which would always look like a fall: `unfinished` names that earlier day instead.
 */
export function trafficMetrics({ totals: now, previous }: Pick<Report, "totals" | "previous">, unfinished?: string): Metric[] {
  const count = (key: "visitors" | "visits" | "pageviews") => measured(now[key], previous?.[key], number);
  const metrics: Metric[] = [
    { id: "visitors", label: "Visitors", charted: true, ...count("visitors") },
    { id: "visits", label: "Visits", charted: true, ...count("visits") },
    { id: "pageviews", label: "Pageviews", charted: true, ...count("pageviews") },
    {
      id: "depth",
      label: "Views per visit",
      charted: true,
      ...measured(ratio(now.pageviews, now.visits), previous && ratio(previous.pageviews, previous.visits), oneDecimal),
    },
    { id: "bounce", label: "Bounce rate", ...measured(now.bounceRate, previous?.bounceRate, precise, { points: true, better: "down" }) },
    { id: "duration", label: "Visit duration", ...measured(now.duration, previous?.duration, duration) },
  ];
  return unfinished ? uncompared(metrics, unfinished) : metrics;
}
/** The earlier day's name while a single-day range is still running. */
export const unfinishedDay = (range: { from: string; to: string }, now: Date) =>
  range.from === range.to && range.to === isoDay(now) ? rangeLabel(previousPeriod(range)) : undefined;

const sources: Tab[] = [
    { dim: "source", label: "Source" },
    { dim: "channel", label: "Channel" },
    { dim: "referrer", label: "Referrer" },
    { dim: "campaign", label: "Campaign" },
  ],
  pages: Tab[] = [
    { dim: "page", label: "Top" },
    { dim: "entry", label: "Entry" },
    { dim: "exit", label: "Exit" },
  ],
  devices: Tab[] = [
    { dim: "browser", label: "Browser" },
    { dim: "os", label: "System" },
    { dim: "device", label: "Device" },
  ];

/** Whether the last point of a series is still being counted at `now`. */
export const isPartial = (series: Point[], now = new Date()) => {
  const last = series.at(-1)?.at;
  return !!last && now.toISOString().startsWith(last);
};

/** Everything below the toolbar, drawn from one report. */
export function TrafficReport({
  report,
  metric,
  setMetric,
  ...props
}: { report: Report; metric: Charted; setMetric: (metric: Charted) => void } & Pick<
  AnalyticsPageProps,
  "client" | "apps" | "app" | "filters" | "setFilters" | "navigate" | "openDay"
>) {
  const { query, totals, breakdowns } = report,
    chart = charted[metric],
    values = (series: Point[]) => series.map((p) => ({ at: p.at, value: chart.of(p) })),
    others = (Object.keys(charted) as Charted[]).filter((id) => id !== metric && id !== "depth"),
    card = {
      rows: (dim: keyof Report["breakdowns"]) => breakdowns[dim],
      total: totals.visitors,
      query,
      client: props.client,
      filters: props.filters,
      setFilters: props.setFilters,
      apps: props.apps,
    } as Omit<Parameters<typeof RankCard>[0], "title" | "tabs">;
  return (
    <>
      <section className="panel an-main" aria-label="Visits over time">
        <Metrics items={trafficMetrics(report, unfinishedDay(query, new Date(report.receivedAt)))} selected={metric} onSelect={(id) => setMetric(id as Charted)} />
        <TrendChart
          label={chart.label}
          current={values(report.series)}
          previous={report.previousSeries && values(report.previousSeries)}
          names={{ current: rangeLabel(query), previous: rangeLabel(previousPeriod(query)) }}
          format={chart.format}
          whole={chart.whole}
          partial={isPartial(report.series, new Date(report.receivedAt))}
          empty={props.filters.length ? "No visits match these filters." : "No visits in this range."}
          onPick={props.openDay}
          columns={others.map((id) => ({ name: charted[id].label, values: report.series.map(charted[id].of) }))}
        />
      </section>
      <div className={props.app === "all" ? "an-cards three" : "an-cards"}>
        {props.app === "all" && <RankCard title="Apps" tabs={[{ dim: "app", label: "App" }]} {...card} />}
        <RankCard title="Sources" tabs={sources} {...card} />
        <RankCard title="Pages" tabs={pages} {...card} note={mixesApps(props.apps, props.app) ? SAME_PATHS : undefined} />
        <RankCard title="Countries" tabs={[{ dim: "country", label: "Country" }]} {...card} />
        <RankCard title="Devices" tabs={devices} {...card} />
        <RankCard
          title="Events"
          tabs={[{ dim: "event", label: "Event" }]}
          {...card}
          action={
            <button type="button" className="link-button" onClick={() => props.navigate("events")}>
              Open Events
            </button>
          }
        />
      </div>
      <p className="an-note">
        {report.previous && report.comparison && query.from !== query.to && `${comparedWith(report.comparison)} `}
        Visitors are counted once per day, so someone who comes on two days counts twice.{" "}
        {report.detailedVisits > 0 && (
          <>
            {share(report.detailedVisits, totals.visits)} of these visits opted in to detailed data.{" "}
            <button type="button" className="link-button inline" onClick={() => props.navigate("audience")}>
              Open Audience
            </button>
          </>
        )}
      </p>
    </>
  );
}

export function TrafficPage(props: AnalyticsPageProps) {
  const { client, apps, app, filters, setFilters, navigate, revision, onStatus } = props,
    query = useQuery(props),
    [metric, setMetric] = useState<Charted>("visitors"),
    live = useLive(client, app, revision),
    loader = useLoader((signal) => client.report(query, signal), [client, query, revision], { errorMessage: failure });
  useStatus(onStatus, loader);
  // Another app's numbers are never shown under this app's name, not even while loading.
  const report = loader.data?.query.app === app ? loader.data : null,
    waiting = !!report && report.firstDay === null;
  useFirstArrival(waiting, live, loader.refresh);
  if (waiting)
    return (
      <div className="an">
        <SetUp apps={apps} app={app} navigate={navigate} />
      </div>
    );
  return (
    <div className="an">
      <Toolbar
        filters={filters}
        setFilters={setFilters}
        apps={apps}
        level={filters.some((f) => isDetailed(f.dim)) ? "detailed" : "basic"}
        hint={report ? "Select any row below to filter by it." : undefined}
        result={report ? plural(report.totals.visitors, "visitor") : undefined}
      >
        <LiveNow live={live} count={report?.live ?? null} mixed={mixesApps(apps, app)} />
      </Toolbar>
      <p className="sr-only" role="status">
        {report && !loader.loading && filters.length ? `${number(report.totals.visitors)} visitors match the filters` : ""}
      </p>
      <LoadError error={loader.error} stale={!!report} retry={loader.refresh} />
      {report ? (
        <div className={loader.loading ? "an-content is-stale" : "an-content"} aria-busy={loader.loading}>
          <TrafficReport report={report} metric={metric} setMetric={setMetric} {...props} />
        </div>
      ) : (
        !loader.error && <Skeleton label="Loading traffic" />
      )}
    </div>
  );
}
