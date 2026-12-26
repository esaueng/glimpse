// Traffic: how many people visit, where they come from and what they look at.
import "./analytics.css";
import { previousPeriod, type Dimension, type Point, type Report } from "../../src/analytics/contract";
import { isoDay } from "../../src/dates";
import { number } from "../data";
import { useLoader, useQueryParam } from "../hooks";
import { Skeleton } from "../ui";
import { comparedWith, dimLabel, duration, nameList, oneDecimal, precise, rangeLabel } from "./format";
import {
  collected,
  countsOf,
  coverage,
  failure,
  inScope,
  leftOut,
  LiveNow,
  LoadError,
  measured,
  Metrics,
  Note,
  mixesApps,
  RankCard,
  SAME_PATHS,
  SetUp,
  TooFew,
  uncompared,
  useCompare,
  useFirstArrival,
  useLive,
  useQuery,
  useStatus,
  type Compare,
  type Counts,
  type Metric,
  type Tab,
} from "./parts";
import type { AnalyticsPageProps } from "./props";
import { TrendChart } from "./TrendChart";

const ratio = (a: number, b: number) => (b ? a / b : null);
/** Measures the daily series can show. Bounce rate and time in view exist only as totals. */
export const charted = {
  visitors: { label: "Visitors", of: (p: Point) => p.visitors, format: number, whole: true },
  visits: { label: "Visits", of: (p: Point) => p.visits, format: number, whole: true },
  pageviews: { label: "Pageviews", of: (p: Point) => p.pageviews, format: number, whole: true },
  depth: { label: "Views per visit", of: (p: Point) => ratio(p.pageviews, p.visits), format: oneDecimal, whole: false },
} as const;
export type Charted = keyof typeof charted;

/** The measures that mean something, and the one to chart: the chosen one where it is among them. */
export function measuresFor(counts: Counts, chosen: string): { metric: Charted; known: Charted[] } {
  const known = (Object.keys(charted) as Charted[]).filter((id) => id === "pageviews" || (id === "depth" ? counts.perVisit : counts.visits));
  return { known, metric: known.find((id) => id === chosen) ?? known[0]! };
}

/**
 * Headline numbers with their change; what is not counted is left out. A day that is still running
 * is not compared with a whole one, which would always look like a fall: `unfinished` names that
 * earlier day instead.
 */
export function trafficMetrics({ totals: now, previous }: Pick<Report, "totals" | "previous">, counts: Counts, unfinished?: string): Metric[] {
  const count = (key: "visitors" | "visits" | "pageviews"): Metric => ({ id: key, label: charted[key].label, charted: true, ...measured(now[key], previous?.[key], number) }),
    metrics: (Metric | false)[] = [
      counts.visits && count("visitors"),
      counts.visits && count("visits"),
      count("pageviews"),
      counts.perVisit && {
        id: "depth",
        label: charted.depth.label,
        charted: true,
        ...measured(ratio(now.pageviews, now.visits), previous && ratio(previous.pageviews, previous.visits), oneDecimal),
      },
      counts.visits && { id: "bounce", label: "Bounce rate", ...measured(now.bounceRate, previous?.bounceRate, precise, { points: true, better: "down" }) },
      // Where time is not counted there is no figure, and so no tile.
      counts.visits && now.timeInView !== null && { id: "time", label: "Time in view", ...measured(now.timeInView, previous?.timeInView, duration) },
    ],
    shown = metrics.filter((m) => m !== false);
  return unfinished ? uncompared(shown, unfinished) : shown;
}
/** The earlier day's name while a single-day range is still running. */
export const unfinishedDay = (range: { from: string; to: string }, now: Date) =>
  range.from === range.to && range.to === isoDay(now) ? rangeLabel(previousPeriod(range)) : undefined;

const lists: { title: string; tabs: Tab[] }[] = [
  {
    title: "Sources",
    tabs: [
      { dim: "source", label: "Source" },
      { dim: "channel", label: "Channel" },
      { dim: "campaign", label: "Campaign" },
    ],
  },
  {
    title: "Pages",
    tabs: [
      { dim: "page", label: "Top" },
      { dim: "entry", label: "Entry" },
    ],
  },
  { title: "Countries", tabs: [{ dim: "country", label: "Country" }] },
  {
    title: "Devices",
    tabs: [
      { dim: "browser", label: "Browser" },
      { dim: "os", label: "System" },
      { dim: "device", label: "Device" },
    ],
  },
];

/** Whether the last point of a series is still being counted at `now`. */
export const isPartial = (series: Pick<Point, "at">[], now = new Date()) => {
  const last = series.at(-1)?.at;
  return !!last && now.toISOString().startsWith(last);
};

/** The ranked lists. What an app does not count has no list, only a mention. */
function Lists({ report, client, apps, app, navigate }: { report: Report } & Pick<AnalyticsPageProps, "client" | "apps" | "app" | "navigate">) {
  const { breakdowns, basis } = report,
    scope = inScope(apps, app),
    // Something counted earlier is still shown after it was switched off.
    has = (dim: Dimension) => (breakdowns[dim]?.length ?? 0) > 0 || (collected(scope, dim) && (dim !== "entry" || basis === "visits")),
    cards = lists.map((l) => ({ ...l, tabs: l.tabs.filter((t) => has(t.dim)) })).filter((l) => l.tabs.length),
    missing = lists.filter((l) => !cards.some((c) => c.title === l.title)).map((l) => l.title.toLowerCase()),
    all = app === "all",
    shared = { report, client, apps },
    // The Events page says how to begin; without any there is nothing to list here.
    events = (breakdowns.event?.length ?? 0) > 0 || scope.some((a) => Object.keys(a.policy.events).length),
    count = cards.length + +all + +events;
  return (
    <>
      <div className={`an-cards of-${count}`}>
        {all && <RankCard title="Apps" tabs={[{ dim: "app", label: "App" }]} {...shared} />}
        {cards.map((c) => (
          <RankCard key={c.title} {...c} {...shared} note={c.title === "Pages" && mixesApps(apps, app) ? SAME_PATHS : undefined} />
        ))}
        {events && (
          <RankCard
            title="Events"
            tabs={[{ dim: "event", label: dimLabel.event }]}
            {...shared}
            action={
              <button type="button" className="link-button" onClick={() => navigate("events")}>
                Open Events
              </button>
            }
          />
        )}
      </div>
      {missing.length > 0 && (
        <p className="an-note">
          Not counted: {nameList(missing)}.{" "}
          <button type="button" className="link-button inline" onClick={() => navigate("apps", app)}>
            Change what is counted
          </button>
        </p>
      )}
    </>
  );
}

/** Everything below the header, drawn from one report. */
export function TrafficReport({
  report,
  metric: chosen,
  setMetric,
  compare,
  ...props
}: { report: Report; metric: string; setMetric: (metric: string) => void; compare: Compare } & Pick<
  AnalyticsPageProps,
  "client" | "apps" | "app" | "navigate" | "openDay"
>) {
  const { apps, app } = props,
    { query, breakdowns } = report,
    counts = countsOf(report, apps, app),
    { metric, known } = measuresFor(counts, chosen),
    chart = charted[metric],
    values = (series: Point[]) => series.map((p) => ({ at: p.at, value: chart.of(p) })),
    days = query.from !== query.to,
    mixed = mixesApps(apps, app),
    // The list of apps is made of totals, so it stands even where the others would say too much.
    small = (Object.keys(breakdowns) as Dimension[]).every((dim) => dim === "app" || breakdowns[dim] === null),
    now = new Date(report.receivedAt);
  return (
    <>
      <section className="panel an-main" aria-label={counts.visits ? "Visits over time" : "Pageviews over time"}>
        <Metrics items={trafficMetrics(report, counts, unfinishedDay(query, now))} selected={metric} onSelect={setMetric} />
        <TrendChart
          label={chart.label}
          current={values(report.series)}
          previous={report.previousSeries && values(report.previousSeries)}
          compare={compare}
          names={{ current: rangeLabel(query), previous: rangeLabel(previousPeriod(query)) }}
          format={chart.format}
          whole={chart.whole}
          partial={isPartial(report.series, now)}
          empty={counts.visits ? "No visits in this range." : "No pageviews in this range."}
          onPick={props.openDay}
          columns={known.filter((id) => id !== metric && id !== "depth").map((id) => ({ name: charted[id].label, values: report.series.map(charted[id].of) }))}
        />
      </section>
      {small ? <TooFew report={report} /> : <Lists report={report} {...props} />}
      <Note
        parts={[
          !small && leftOut(apps, report.tooSmall),
          coverage(counts, apps, app),
          report.previous && days && comparedWith(report.comparison),
          counts.visits &&
            (days
              ? `Someone who comes on two days${mixed ? " or to two apps" : ""} counts twice.`
              : `Each visitor counts once, in the hour of their first page.${mixed ? " Someone who comes to two apps counts twice." : ""}`),
        ]}
      />
    </>
  );
}

export function TrafficPage(props: AnalyticsPageProps) {
  const { client, apps, app, navigate, revision, onStatus } = props,
    query = useQuery(props),
    [metric, setMetric] = useQueryParam("metric", "visitors"),
    compare = useCompare(),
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
      <LiveNow live={live} count={report?.live ?? null} />
      <LoadError error={loader.error} stale={!!report} retry={loader.refresh} />
      {report ? (
        <div className={loader.loading ? "an-content is-stale" : "an-content"} aria-busy={loader.loading}>
          <TrafficReport report={report} metric={metric} setMetric={setMetric} compare={compare} {...props} />
        </div>
      ) : (
        !loader.error && <Skeleton label="Loading traffic" />
      )}
    </div>
  );
}
