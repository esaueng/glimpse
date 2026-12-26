// Events: which custom events people fire, how many do, and (opted-in) with which properties.
import "./analytics.css";
import { useRef, useState, type Ref } from "react";
import { BREAKDOWN_MAX, previousPeriod, type Audience, type AppConfig, type Breakdown, type Query, type Report } from "../../src/analytics/contract";
import { number } from "../data";
import { focusFilters, shortList } from "../filters";
import { useLoader } from "../hooks";
import { SortHeader, sortRows, useUrlSort, type Sort } from "../table";
import { LevelBadge, Skeleton } from "../ui";
import { fits, oneDecimal, rangeLabel, share, withValues } from "./format";
import {
  EmptyState,
  failure,
  isDetailed,
  LoadError,
  measured,
  Metrics,
  mixesApps,
  PageInfo,
  searchRows,
  SetUp,
  uncompared,
  useCompare,
  useFirstArrival,
  useLive,
  useQuery,
  useStatus,
  type Compare,
  type Metric,
} from "./parts";
import type { AnalyticsPageProps } from "./props";
import { isPartial, unfinishedDay } from "./TrafficPage";
import { TrendChart } from "./TrendChart";

type Counts = Pick<Report, "totals" | "previous">;
export function eventMetrics({ totals: now, previous }: Counts, unfinished?: string): Metric[] {
  const per = (t: { events: number; visits: number }) => (t.visits ? t.events / t.visits : null);
  const metrics: Metric[] = [
    { id: "events", label: "Events", ...measured(now.events, previous?.events, number) },
    { id: "per", label: "Events per visit", ...measured(per(now), previous && per(previous), (n) => (n < 1 ? n.toFixed(2) : oneDecimal(n))) },
  ];
  return unfinished ? uncompared(metrics, unfinished) : metrics;
}
/** One event's own numbers. Its conversion rate is its visitors out of those of `all`. */
export function detailMetrics(event: Counts, all: Counts, unfinished?: string): Metric[] {
  const rate = (one: Counts["previous"], of: Counts["previous"]) => (one && of?.visitors ? one.visitors / of.visitors : null),
    { totals: now, previous } = event;
  const metrics: Metric[] = [
    { id: "visitors", label: "Visitors", ...measured(now.visitors, previous?.visitors, number) },
    { id: "total", label: "Total", ...measured(now.events, previous?.events, number) },
    { id: "conversion", label: "Conversion", ...measured(rate(now, all.totals), rate(previous, all.previous), (n) => share(n, 1), { points: true }) },
  ];
  return unfinished ? uncompared(metrics, unfinished) : metrics;
}

/** The chosen event: its own numbers, trend and properties. */
export function EventDetail({
  name,
  report,
  all,
  compare,
  leftOut = [],
  audience,
  collectsDetail,
  storesDetail = false,
  openApps,
  openDay,
  openTraffic,
  headingRef,
}: {
  name: string;
  /** The report for visits with this event; null while loading. */
  report: Report | null;
  /** The numbers of the whole selection, with or without the event. */
  all: Counts;
  compare?: Compare;
  /** Events whose visits the page's filter leaves out, which this event's numbers still include. */
  leftOut?: string[];
  audience: Audience | null;
  /** Some app in scope collects detailed data. */
  collectsDetail: boolean;
  /** Opted-in visits are stored for this range, whether or not more are being collected. */
  storesDetail?: boolean;
  openApps: () => void;
  openDay?: (day: string) => void;
  /** Shows the visitors with this event in Traffic. */
  openTraffic?: () => void;
  headingRef?: Ref<HTMLHeadingElement>;
}) {
  const props = audience?.properties.filter((p) => p.event === name) ?? [];
  return (
    <section className="panel an-event" aria-label={`Event: ${name}`}>
      <div className="an-card-head">
        <h2 className="an-event-name" ref={headingRef} tabIndex={-1}>
          {name}
        </h2>
        {openTraffic && (
          <button type="button" className="link-button" onClick={openTraffic}>
            Show these visitors in Traffic
          </button>
        )}
      </div>
      {report ? (
        <>
          <Metrics
            className="small"
            label={`Numbers for ${name}`}
            items={detailMetrics(report, all, unfinishedDay(report.query, new Date(report.receivedAt)))}
          />
          <TrendChart
            label={`Visitors with ${name}`}
            current={report.series.map((p) => ({ at: p.at, value: p.visitors }))}
            previous={report.previousSeries?.map((p) => ({ at: p.at, value: p.visitors }))}
            compare={compare}
            names={{ current: rangeLabel(report.query), previous: rangeLabel(previousPeriod(report.query)) }}
            partial={isPartial(report.series, new Date(report.receivedAt))}
            height={160}
            onPick={openDay}
            empty={`No ${name} in this range.`}
          />
          {leftOut.length > 0 && (
            <p className="an-note">This also counts visits with {shortList(leftOut)}, which the filter leaves out of the list.</p>
          )}
        </>
      ) : (
        <div className="an-event-wait" role="status">
          Loading…
        </div>
      )}
      <div className="an-props">
        <div className="an-card-head">
          <h3>Properties</h3>
          <LevelBadge level="detailed" />
        </div>
        {props.length > 0 && !collectsDetail && (
          <p className="muted small">
            Detailed collection is off, so nothing new is added. These are from visits before that.
          </p>
        )}
        {props.length ? (
          <div className="an-prop-grid">
            {props.map((p) => {
              const shown = p.values.reduce((n, v) => n + v.count, 0),
                // Shares are of every value; only the most frequent ones are listed.
                sum = p.total ?? shown,
                most = Math.max(1, ...p.values.map((v) => v.count));
              return (
                <section key={p.key} aria-label={`Property ${p.key}`}>
                  <div className="an-row an-row-head" aria-hidden="true">
                    <span>{p.key}</span>
                    <span>Total</span>
                    <span>Share</span>
                  </div>
                  <ol className="an-rows">
                    {p.values.map((v) => (
                      <li key={v.value} className="an-row">
                        <span className="an-row-main">
                          <i className="an-bar" style={{ width: `${(v.count / most) * 100}%` }} />
                          <span className="an-row-label" title={v.value}>
                            {v.value}
                          </span>
                        </span>
                        <span className="numeric">{number(v.count)}</span>
                        <span className="numeric muted">{share(v.count, sum)}</span>
                      </li>
                    ))}
                    {sum > shown && (
                      <li className="an-row">
                        <span className="an-row-main">
                          <span className="an-row-label muted">Other values</span>
                        </span>
                        <span className="numeric">{number(sum - shown)}</span>
                        <span className="numeric muted">{share(sum - shown, sum)}</span>
                      </li>
                    )}
                  </ol>
                </section>
              );
            })}
          </div>
        ) : storesDetail && !audience ? null : !collectsDetail ? (
          <p className="empty">
            Properties need detailed collection, which is off.{" "}
            <button type="button" className="link-button inline" onClick={openApps}>
              Open Apps
            </button>
          </p>
        ) : audience ? (
          <p className="empty">
            None from opted-in visits. Add them to the call: <code>{`glimpse('${name}', { plan: 'pro' })`}</code>
          </p>
        ) : null}
      </div>
    </section>
  );
}

const COLUMNS = ["name", "visitors", "count", "conversion"] as const,
  FIRST: Sort = { key: "visitors", dir: "desc" };

/** Every event. Selecting one shows it; it does not filter. */
export function EventList({
  list,
  total,
  chosen,
  onPick,
  sort,
  onSort,
}: {
  list: Breakdown;
  /** Visitors in the selection, for the conversion rate. */
  total: number;
  chosen: string | null;
  onPick: (name: string) => void;
  sort: Sort;
  onSort: (sort: Sort) => void;
}) {
  const [text, setText] = useState(""),
    // Conversion divides every row by the same total, so its order is that of the visitors.
    rows = sortRows(searchRows(list.rows, "event", text), sort, {
      name: (r) => r.value,
      visitors: (r) => r.visitors,
      count: (r) => r.count,
      conversion: (r) => r.visitors,
    }),
    most = Math.max(1, ...list.rows.map((r) => r.visitors)),
    column = { sort, onSort, numeric: true };
  return (
    <section className="panel an-card an-event-list">
      <div className="an-card-head">
        <h2>
          All events{" "}
          <span className="an-count">
            {number(list.rows.length)}
            {list.truncated && "+"}
          </span>
        </h2>
        {/* A short list needs no search, but one in use must stay to be cleared. */}
        {(list.rows.length > 10 || text !== "") && (
          <input type="search" value={text} placeholder="Search events" aria-label="Search events" onChange={(e) => setText(e.target.value)} />
        )}
      </div>
      {rows.length ? (
        <table className="an-table">
          <thead>
            <tr>
              <SortHeader id="name" sort={sort} onSort={onSort}>
                Event
              </SortHeader>
              <SortHeader id="visitors" {...column}>
                Visitors
              </SortHeader>
              <SortHeader id="count" {...column} className="an-narrow-off">
                Total
              </SortHeader>
              <SortHeader id="conversion" {...column} title="Visitors with the event, of all visitors">
                Conversion
              </SortHeader>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              // The whole row can be pressed; the button in it is for the keyboard and screen readers.
              <tr key={r.value} className={r.value === chosen ? "is-chosen" : undefined} onClick={() => onPick(r.value)}>
                <td>
                  <button type="button" className="an-cell-button" aria-pressed={r.value === chosen} title={r.value}>
                    <i className="an-bar" style={{ width: `${(r.visitors / most) * 100}%` }} />
                    <span className="an-row-label">{r.value}</span>
                  </button>
                </td>
                <td className="numeric">{number(r.visitors)}</td>
                <td className="numeric an-narrow-off">{number(r.count)}</td>
                <td className="numeric muted">{share(r.visitors, total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="empty">Nothing matches “{text}”.</p>
      )}
      {list.truncated && <p className="an-note">The first {number(list.rows.length)} events by visitors.</p>}
    </section>
  );
}

export const inScope = (apps: AppConfig[], app: string) => apps.filter((a) => app === "all" || a.id === app);

export function EventsPage(props: AnalyticsPageProps) {
  const { client, apps, app, filters, setFilters, event, setEvent, openDay, navigate, revision, onStatus } = props,
    // The list always covers every event; only the detail is about the chosen one.
    base = useQuery(props),
    // Events filtered by their own name: the list then has only some, and so do the visitors.
    own = base.filters.find((f) => f.dim === "event"),
    everyone = useQuery({ ...base, filters: withValues(base.filters, "event", []) }),
    heading = useRef<HTMLHeadingElement>(null),
    live = useLive(client, app, revision),
    compare = useCompare(),
    [sort, setSort] = useUrlSort(COLUMNS, FIRST),
    detailedScope = inScope(apps, app).some((a) => a.detailed);
  const loader = useLoader(
      (signal) =>
        Promise.all([
          client.report(base, signal),
          client.breakdown(base, "event", BREAKDOWN_MAX, signal),
          own ? client.report(everyone, signal) : null,
        ]).then(([report, list, all]) => ({
          report,
          list,
          // One event's conversion is out of every visitor of the selection, with or without an event.
          all: all ?? report,
          // The list leaves out visits with an excluded event, so its rates are out of the others.
          outOf: (all && !own?.not ? all : report).totals.visitors,
          receivedAt: report.receivedAt,
        })),
      [client, base, revision],
      { errorMessage: failure },
    ),
    loaded = loader.data?.report.query.app === app ? loader.data : null,
    waiting = !!loaded && loaded.report.firstDay === null,
    // Only the events in the list can be looked at.
    listed = event !== null && (!own || own.values.includes(event) !== !!own.not),
    chosen = (listed ? event : loaded?.list.rows[0]?.value) ?? null,
    // A field has one filter, so the chosen event stands in for that one.
    only = chosen === null ? base.filters : withValues(base.filters, "event", [chosen]),
    query = useQuery({ ...base, filters: only }),
    // The event counts as one more filter.
    room = fits(only);
  const detail = useLoader((signal) => client.report(query, signal), [client, query, revision], {
      enabled: !!chosen && !!loaded && room,
      errorMessage: failure,
    }),
    // What was collected before detailed collection was switched off is still there to see.
    storesDetail = !!loaded && loaded.report.detailedVisits > 0,
    // Asked per event: over all events only the most used properties are returned.
    audience = useLoader((signal) => client.audience(query, signal), [client, query, revision], {
      enabled: (detailedScope || storesDetail) && !!chosen && !!loaded && room,
      // Properties are an addition: the page stands without them.
      errorMessage: () => "",
    });
  useStatus(onStatus, { ...loader, loading: loader.loading || detail.loading, error: loader.error || detail.error });

  useFirstArrival(waiting, live, loader.refresh);
  const pick = (name: string) => {
    if (name !== event) setEvent(name);
    // Where the detail is below the list, or scrolled away, go to it: the choice changed it there.
    const title = heading.current,
      // The part of the window under the sticky header.
      head = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0,
      top = title?.getBoundingClientRect().top ?? 0;
    if (!title || (top >= head && top < innerHeight - 200)) return;
    title.focus({ preventScroll: true });
    title.scrollIntoView();
  };

  if (waiting)
    return (
      <div className="an">
        <SetUp apps={apps} app={app} navigate={navigate} />
      </div>
    );
  const ofChosen = <T extends { query: Query }>(data: T | null) =>
    data?.query.app === app && data.query.filters.some((f) => f.dim === "event" && !!chosen && f.values.includes(chosen)) ? data : null;
  return (
    <div className="an">
      <PageInfo live={live} count={loaded?.report.live ?? null} mixed={mixesApps(apps, app)} level={filters.some((f) => isDetailed(f.dim)) ? "detailed" : "basic"} />
      <LoadError error={loader.error || detail.error} stale={!!loaded} retry={loader.error ? loader.refresh : detail.refresh} />
      {!loaded ? (
        !loader.error && <Skeleton label="Loading events" />
      ) : !loaded.list.rows.length ? (
        <EmptyState
          title={base.filters.length ? "No events match these filters" : "No events in this range"}
          action={
            base.filters.length ? (
              <button
                type="button"
                onClick={() => {
                  setFilters([]);
                  focusFilters();
                }}
              >
                Clear filters
              </button>
            ) : undefined
          }
        >
          {!base.filters.length && (
            <>
              <p>Call this in your app’s code when something worth counting happens, such as a sign-up.</p>
              <pre className="an-code" tabIndex={0} aria-label="Example call">
                <code>glimpse('Signup')</code>
              </pre>
            </>
          )}
        </EmptyState>
      ) : (
        <div className={loader.loading ? "an-content is-stale" : "an-content"} aria-busy={loader.loading}>
          <Metrics className="line" label="Events in this range" items={eventMetrics(loaded.report, unfinishedDay(base, new Date(loaded.receivedAt)))} />
          <div className="an-split">
            <EventList
              list={loaded.list}
              total={loaded.outOf}
              chosen={chosen}
              onPick={pick}
              sort={sort}
              onSort={setSort}
            />
            {chosen && !room && <p className="notice">Remove a filter to see {chosen} on its own.</p>}
            {chosen && room && (
              <EventDetail
                name={chosen}
                report={ofChosen(detail.data)}
                all={loaded.all}
                compare={compare}
                leftOut={own?.not && own.values}
                audience={ofChosen(audience.data)}
                collectsDetail={detailedScope}
                storesDetail={storesDetail}
                openApps={() => navigate("apps", app)}
                openDay={openDay}
                openTraffic={() => navigate("traffic", app, only)}
                headingRef={heading}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
