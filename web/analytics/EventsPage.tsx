// Events: which custom events people fire, how many do, and (opted-in) with which properties.
import "./analytics.css";
import { useRef, useState, type Ref } from "react";
import { BREAKDOWN_MAX, previousPeriod, type Audience, type AppConfig, type Breakdown, type Query, type Report } from "../../src/analytics/contract";
import { number } from "../data";
import { useLoader } from "../hooks";
import { LevelBadge, Skeleton } from "../ui";
import { oneDecimal, plural, rangeLabel, share } from "./format";
import {
  EmptyState,
  failure,
  isDetailed,
  LiveNow,
  LoadError,
  measured,
  Metrics,
  mixesApps,
  searchRows,
  SetUp,
  Toolbar,
  uncompared,
  useFirstArrival,
  useLive,
  useQuery,
  useStatus,
  type Metric,
} from "./parts";
import type { AnalyticsPageProps } from "./props";
import { isPartial, unfinishedDay } from "./TrafficPage";
import { TrendChart } from "./TrendChart";

export function eventMetrics({ totals: now, previous }: Pick<Report, "totals" | "previous">, kinds: number, more: boolean, unfinished?: string): Metric[] {
  const per = (t: { events: number; visits: number }) => (t.visits ? t.events / t.visits : null);
  const metrics: Metric[] = [
    { id: "events", label: "Events", ...measured(now.events, previous?.events, number) },
    { id: "per", label: "Events per visit", ...measured(per(now), previous && per(previous), (n) => (n < 1 ? n.toFixed(2) : oneDecimal(n))) },
    { id: "kinds", label: "Different events", value: `${number(kinds)}${more ? "+" : ""}` },
  ];
  return unfinished ? uncompared(metrics, unfinished) : metrics;
}

/** The chosen event: its own numbers, trend and properties. */
export function EventDetail({
  name,
  report,
  total,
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
  /** Visitors in the selection, with or without the event. */
  total: number;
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
  const row = report?.breakdowns.event.find((r) => r.value === name),
    props = audience?.properties.filter((p) => p.event === name) ?? [];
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
          <dl className="an-facts">
            <div>
              <dt>Visitors</dt>
              <dd>{number(row?.visitors ?? 0)}</dd>
            </div>
            <div>
              <dt>Total</dt>
              <dd>{number(row?.count ?? 0)}</dd>
            </div>
            <div>
              <dt>Conversion rate</dt>
              <dd>{share(row?.visitors ?? 0, total)}</dd>
            </div>
          </dl>
          <TrendChart
            label={`Visitors with ${name}`}
            current={report.series.map((p) => ({ at: p.at, value: p.visitors }))}
            previous={report.previousSeries?.map((p) => ({ at: p.at, value: p.visitors }))}
            names={{ current: rangeLabel(report.query), previous: rangeLabel(previousPeriod(report.query)) }}
            partial={isPartial(report.series, new Date(report.receivedAt))}
            height={170}
            onPick={openDay}
            empty={`No ${name} in this range.`}
          />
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

/** Every event, most visitors first. Selecting one shows it; it does not filter. */
export function EventList({
  list,
  total,
  chosen,
  onPick,
}: {
  list: Breakdown;
  total: number;
  chosen: string | null;
  onPick: (name: string) => void;
}) {
  const [text, setText] = useState(""),
    rows = searchRows(list.rows, "event", text),
    most = Math.max(1, ...list.rows.map((r) => r.visitors));
  return (
    <section className="panel an-card an-event-list">
      <div className="an-card-head">
        <h2>All events</h2>
        {list.rows.length > 10 && (
          <input type="search" value={text} placeholder="Search events" aria-label="Search events" onChange={(e) => setText(e.target.value)} />
        )}
      </div>
      <div className="an-row an-row-head four" aria-hidden="true">
        <span>Event</span>
        <span>Visitors</span>
        <span>Total</span>
        <span title="Visitors who fired it, of all visitors">Conversion</span>
      </div>
      <ol className="an-rows">
        {rows.map((r) => (
          <li key={r.value}>
            <button
              type="button"
              className={r.value === chosen ? "an-row four is-chosen" : "an-row four"}
              aria-pressed={r.value === chosen}
              aria-label={`${r.value}: ${plural(r.visitors, "visitor")}, ${number(r.count)} in total, conversion rate ${share(r.visitors, total)}`}
              title={r.value}
              onClick={() => onPick(r.value)}
            >
              <span className="an-row-main">
                <i className="an-bar" style={{ width: `${(r.visitors / most) * 100}%` }} />
                <span className="an-row-label">{r.value}</span>
              </span>
              <span className="numeric">{number(r.visitors)}</span>
              <span className="numeric">{number(r.count)}</span>
              <span className="numeric muted">{share(r.visitors, total)}</span>
            </button>
          </li>
        ))}
      </ol>
      {!rows.length && <p className="empty">Nothing matches “{text}”.</p>}
      {list.truncated && <p className="muted small">The first {number(list.rows.length)} events by visitors.</p>}
    </section>
  );
}

export const inScope = (apps: AppConfig[], app: string) => apps.filter((a) => app === "all" || a.id === app);

export function EventsPage(props: AnalyticsPageProps) {
  const { client, apps, app, filters, setFilters, event, setEvent, openDay, navigate, revision, onStatus } = props,
    // The list always covers every event; only the detail is about the chosen one.
    base = useQuery(props),
    heading = useRef<HTMLHeadingElement>(null),
    live = useLive(client, app, revision),
    detailedScope = inScope(apps, app).some((a) => a.detailed);
  const loader = useLoader(
      (signal) =>
        Promise.all([client.report(base, signal), client.breakdown(base, "event", BREAKDOWN_MAX, signal)]).then(([report, list]) => ({
          report,
          list,
          receivedAt: report.receivedAt,
        })),
      [client, base, revision],
      { errorMessage: failure },
    ),
    loaded = loader.data?.report.query.app === app ? loader.data : null,
    waiting = !!loaded && loaded.report.firstDay === null,
    chosen = event ?? loaded?.list.rows[0]?.value ?? null,
    query = useQuery({ ...base, filters: chosen ? [...base.filters, { dim: "event", value: chosen }] : base.filters });
  const detail = useLoader((signal) => client.report(query, signal), [client, query, revision], {
      enabled: !!chosen && !!loaded,
      errorMessage: failure,
    }),
    // What was collected before detailed collection was switched off is still there to see.
    storesDetail = !!loaded && loaded.report.detailedVisits > 0,
    // Asked per event: over all events only the most used properties are returned.
    audience = useLoader((signal) => client.audience(query, signal), [client, query, revision], {
      enabled: (detailedScope || storesDetail) && !!chosen && !!loaded,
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
    data?.query.app === app && data.query.filters.some((f) => f.dim === "event" && f.value === chosen) ? data : null;
  return (
    <div className="an">
      <Toolbar
        filters={filters}
        setFilters={setFilters}
        apps={apps}
        level={filters.some((f) => isDetailed(f.dim)) ? "detailed" : "basic"}
        hint={loaded?.list.rows.length ? "Select an event to see its trend." : undefined}
        result={loaded ? plural(loaded.report.totals.visitors, "visitor") : undefined}
      >
        <LiveNow live={live} count={loaded?.report.live ?? null} mixed={mixesApps(apps, app)} />
      </Toolbar>
      <LoadError error={loader.error || detail.error} stale={!!loaded} retry={loader.error ? loader.refresh : detail.refresh} />
      {!loaded ? (
        !loader.error && <Skeleton label="Loading events" />
      ) : !loaded.list.rows.length ? (
        <EmptyState
          title={base.filters.length ? "No events match these filters" : "No events in this range"}
          action={
            base.filters.length ? (
              <button type="button" onClick={() => setFilters([])}>
                Clear filters
              </button>
            ) : undefined
          }
        >
          {!base.filters.length && (
            <>
              <p>Call this in your site’s code when something worth counting happens, such as a sign-up.</p>
              <pre className="an-code" tabIndex={0} aria-label="Example call">
                <code>glimpse('Signup')</code>
              </pre>
            </>
          )}
        </EmptyState>
      ) : (
        <div className={loader.loading ? "an-content is-stale" : "an-content"} aria-busy={loader.loading}>
          <section className="panel an-main compact" aria-label="Events in this range">
            <Metrics items={eventMetrics(loaded.report, loaded.list.rows.length, loaded.list.truncated, unfinishedDay(base, new Date(loaded.receivedAt)))} />
          </section>
          <div className="an-split">
            <EventList
              list={loaded.list}
              total={loaded.report.totals.visitors}
              chosen={chosen}
              onPick={pick}
            />
            {chosen && (
              <EventDetail
                name={chosen}
                report={ofChosen(detail.data)}
                total={loaded.report.totals.visitors}
                audience={ofChosen(audience.data)}
                collectsDetail={detailedScope}
                storesDetail={storesDetail}
                openApps={() => navigate("apps", app)}
                openDay={openDay}
                openTraffic={() => navigate("traffic", app, [...filters, { dim: "event", value: chosen }])}
                headingRef={heading}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
