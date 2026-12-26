// Events: how often each declared event was counted, by day, and with which of its listed values.
import "./analytics.css";
import { useRef, useState, type Ref } from "react";
import {
  BREAKDOWN_MAX,
  OTHER,
  previousPeriod,
  SMALL_GROUP,
  type AppConfig,
  type Breakdown,
  type EventReport,
  type Report,
} from "../../src/analytics/contract";
import type { EventRule } from "../../src/analytics/policy";
import { isoDay } from "../../src/dates";
import { number } from "../data";
import { useLoader } from "../hooks";
import { SortHeader, sortRows, useUrlSort, type Sort } from "../table";
import { Skeleton } from "../ui";
import { comparedWith, nameList, oneDecimal, perHundred, rangeLabel } from "./format";
import {
  countsOf,
  EmptyState,
  failure,
  inScope,
  leftOut,
  LiveNow,
  LoadError,
  measured,
  Metrics,
  Note,
  RankRows,
  searchRows,
  SetUp,
  TooFew,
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

/** Visits of a range and of the one before, both in whole days, because events have no hour. */
export type Visits = { now: number; before: number | null };
const PER = "Per 100 visits";
export const visitsOf = ({ totals, previousSeries }: Pick<Report, "totals" | "previousSeries">): Visits => ({
  now: totals.visits,
  before: previousSeries && previousSeries.reduce((n, p) => n + p.visits, 0),
});
/**
 * Several days of which today is the last. The earlier days are complete, and events have no hour
 * to cut them at, so how often they happened cannot be compared: it would nearly always have fallen.
 */
export const runsToday = (range: { from: string; to: string }, now: Date) => range.from !== range.to && range.to === isoDay(now);
/**
 * How often in all, and per 100 visits where every event belongs to a counted visit. `unfinished`
 * names the day before a single day that is still running, `running` is for several days. The rate
 * keeps its change then, because its visits stop at the same moment as its events.
 */
export function eventMetrics(label: string, now: number, before: number | null | undefined, visits: Visits | null, unfinished?: string, running = false): Metric[] {
  const { change, ...count } = measured(now, before, number),
    metrics: Metric[] = [
      running
        ? { id: "count", label, value: count.value, note: count.before === undefined ? undefined : `${count.before} in the period before` }
        : { id: "count", label, change, ...count },
    ];
  if (visits)
    metrics.push({ id: "per", label: PER, ...measured(perHundred(now, visits.now), before != null && visits.before ? perHundred(before, visits.before) : null, oneDecimal) });
  return unfinished ? uncompared(metrics, unfinished) : metrics;
}

/** What the apps in scope say about an event: the sentence visitors read, once per wording. */
export const rulesOf = (scope: AppConfig[], name: string): EventRule[] =>
  scope.flatMap((a) => (Object.hasOwn(a.policy.events, name) ? a.policy.events[name]! : [])).filter((r, i, all) => all.findIndex((o) => o.says === r.says) === i);

/** Events that were added but never happened. An app too small for the lists may have counted its own. */
export const silentEvents = (scope: AppConfig[], names: string[], tooSmall: string[]): string[] => [
  ...new Set(scope.filter((a) => !tooSmall.includes(a.id)).flatMap((a) => Object.keys(a.policy.events).filter((n) => !names.includes(n)))),
];

/** The chosen event: its own numbers, days and values. */
export function EventDetail({
  name,
  event,
  visits,
  rules,
  compare,
  openDay,
  headingRef,
}: {
  name: string;
  /** Null while loading. */
  event: EventReport | null;
  /** Those of the same range, or null where "per visit" means nothing. */
  visits: Visits | null;
  rules: EventRule[];
  compare?: Compare;
  openDay?: (day: string) => void;
  headingRef?: Ref<HTMLHeadingElement>;
}) {
  const now = event && new Date(event.receivedAt),
    points = (list: EventReport["series"]) => list.map((p) => ({ at: p.at, value: p.count })),
    days = !!event && event.query.from !== event.query.to;
  return (
    <section className="panel an-event" aria-label={`Event: ${name}`}>
      <div>
        <h2 className="an-event-name" ref={headingRef} tabIndex={-1}>
          {name}
        </h2>
        {rules.length > 0 && <p className="muted small">{rules.map((r) => r.says).join(" · ")}</p>}
      </div>
      {event && event.count === null ? (
        <p className="an-note">Fewer than {SMALL_GROUP} visits or pageviews in this range, so this event is not shown on its own.</p>
      ) : event ? (
        <>
          <Metrics className="small" label={`Numbers for ${name}`} items={eventMetrics("Total", event.count!, event.previous, visits, unfinishedDay(event.query, now!), runsToday(event.query, now!))} />
          {days ? (
            <TrendChart
              label={name}
              current={points(event.series)}
              previous={event.previousSeries && points(event.previousSeries)}
              compare={compare}
              names={{ current: rangeLabel(event.query), previous: rangeLabel(previousPeriod(event.query)) }}
              partial={isPartial(event.series, now!)}
              height={160}
              onPick={openDay}
              empty={`No ${name} in this range.`}
            />
          ) : (
            <p className="an-note">Events are counted by the day, not by the hour.</p>
          )}
          {!!event.values?.length && (
            <div className="an-values">
              <h3>Values</h3>
              <RankRows dim="event" rows={event.values} total={event.values.reduce((n, v) => n + v.count, 0)} heading="Value" unit="Total" />
            </div>
          )}
        </>
      ) : (
        <div className="an-event-wait" role="status">
          Loading…
        </div>
      )}
    </section>
  );
}

const COLUMNS = ["name", "count"] as const,
  FIRST: Sort = { key: "count", dir: "desc" };

/** Every event. Pressing one shows it beside the list. */
export function EventList({
  rows: all,
  truncated = false,
  visits,
  chosen,
  onPick,
  sort,
  onSort,
}: {
  rows: NonNullable<Breakdown["rows"]>;
  truncated?: boolean;
  /** For "per 100 visits"; null where that means nothing. */
  visits: number | null;
  chosen: string | null;
  onPick: (name: string) => void;
  sort: Sort;
  onSort: (sort: Sort) => void;
}) {
  const [text, setText] = useState(""),
    rows = sortRows(searchRows(all, "event", text), sort, { name: (r) => r.value, count: (r) => r.count }),
    most = Math.max(1, ...all.map((r) => r.count));
  return (
    <section className="panel an-card an-event-list">
      <div className="an-card-head">
        <h2>
          All events{" "}
          <span className="an-count">
            {number(all.length)}
            {truncated && "+"}
          </span>
        </h2>
        {/* A short list needs no search, but one in use must stay to be cleared. */}
        {(all.length > 10 || text !== "") && (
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
              <SortHeader id="count" sort={sort} onSort={onSort} numeric>
                Total
              </SortHeader>
              {/* Every row is divided by the same visits, so its order is that of the totals. */}
              {visits !== null && (
                <th scope="col" className="numeric">
                  {PER}
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const name = (
                <>
                  <i className="an-bar" style={{ width: `${(r.count / most) * 100}%` }} />
                  <span className="an-row-label">{r.value}</span>
                </>
              );
              return (
                // The whole row can be pressed; the button in it is for the keyboard and screen readers.
                <tr key={r.value} className={r.value === chosen ? "is-chosen" : undefined} onClick={r.value === OTHER ? undefined : () => onPick(r.value)}>
                  <td>
                    {/* What was too rare to keep has no name to look at. */}
                    {r.value === OTHER ? (
                      <span className="an-cell-button">{name}</span>
                    ) : (
                      <button type="button" className="an-cell-button" aria-pressed={r.value === chosen} title={r.value}>
                        {name}
                      </button>
                    )}
                  </td>
                  <td className="numeric">{number(r.count)}</td>
                  {visits !== null && <td className="numeric muted">{oneDecimal(perHundred(r.count, visits))}</td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : (
        <p className="empty">Nothing matches “{text}”.</p>
      )}
      {truncated && <p className="an-note">The {number(all.length)} most frequent events.</p>}
    </section>
  );
}

const call = (name: string, rule?: EventRule) => `glimpse.count('${name}'${rule?.values ? `, '${rule.values[0]}'` : ""})`;
/** Nothing was counted: how to begin, or that what was added did not happen. */
export function NoEvents({ scope, app, navigate }: { scope: AppConfig[] } & Pick<AnalyticsPageProps, "app" | "navigate">) {
  const added = scope.flatMap((a) => Object.entries(a.policy.events)),
    [name, rule] = added[0] ?? ["signup"];
  return (
    <EmptyState
      title={added.length ? "No events in this range" : "No events yet"}
      action={
        <button type="button" className={added.length ? undefined : "primary"} onClick={() => navigate("apps", app)}>
          {added.length ? "Open Apps" : "Add an event"}
        </button>
      }
    >
      <p>
        {added.length
          ? `Your apps may send ${nameList(added.map(([n]) => n).slice(0, 5))}${added.length > 5 ? " and more" : ""}. Call this in the page’s code when it happens.`
          : "An event is first added under Apps, with a name and a sentence for visitors. Then the page’s code sends it when it happens."}
      </p>
      <pre className="an-code" tabIndex={0} aria-label="Example call">
        <code>{call(name, rule)}</code>
      </pre>
    </EmptyState>
  );
}

export function EventsPage(props: AnalyticsPageProps) {
  const { client, apps, app, event, setEvent, openDay, navigate, revision, onStatus } = props,
    query = useQuery(props),
    heading = useRef<HTMLHeadingElement>(null),
    live = useLive(client, app, revision),
    compare = useCompare(),
    [sort, setSort] = useUrlSort(COLUMNS, FIRST),
    scope = inScope(apps, app);
  const loader = useLoader(
      (signal) =>
        Promise.all([client.report(query, signal), client.breakdown(query, "event", BREAKDOWN_MAX, signal)]).then(([report, list]) => ({
          report,
          list,
          receivedAt: report.receivedAt,
        })),
      [client, query, revision],
      { errorMessage: failure },
    ),
    loaded = loader.data?.report.query.app === app ? loader.data : null,
    waiting = !!loaded && loaded.report.firstDay === null,
    rows = loaded?.list.rows ?? null,
    names = rows?.filter((r) => r.value !== OTHER).map((r) => r.value) ?? [],
    // The one in the link, also before it was ever counted; otherwise the most frequent.
    chosen = event !== null && (names.includes(event) || rulesOf(scope, event).length) ? event : (names[0] ?? null);
  const detail = useLoader((signal) => client.event(query, chosen!, signal), [client, query, chosen, revision], {
    enabled: chosen !== null && !!rows?.length,
    errorMessage: failure,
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
  const shown = detail.data?.query.app === app && detail.data.name === chosen ? detail.data : null;
  let content = null;
  if (loaded) {
    const { report, list } = loaded,
      { totals } = report,
      now = new Date(report.receivedAt),
      running = runsToday(query, now),
      { perVisit } = countsOf(report, apps, app),
      visits = perVisit && totals.visits ? visitsOf(report) : null,
      silent = list.truncated ? [] : silentEvents(scope, names, report.tooSmall);
    content = !totals.events ? (
      <NoEvents scope={scope} app={app} navigate={navigate} />
    ) : (
      <>
        <Metrics className="line" label="Events in this range" items={eventMetrics("Events", totals.events, report.previous?.events, visits, unfinishedDay(query, now), running)} />
        {rows?.length ? (
          <div className="an-split">
            <EventList rows={rows} truncated={list.truncated} visits={visits && visits.now} chosen={chosen} onPick={pick} sort={sort} onSort={setSort} />
            {chosen && <EventDetail name={chosen} event={shown} visits={visits} rules={rulesOf(scope, chosen)} compare={compare} openDay={openDay} headingRef={heading} />}
          </div>
        ) : (
          <TooFew report={report} />
        )}
        <Note
          parts={[
            silent.length > 0 && rows && `Added but not counted in this range: ${nameList(silent)}.`,
            rows && leftOut(apps, report.tooSmall),
            report.previous &&
              query.from !== query.to &&
              (running
                ? `The period before is ${rangeLabel(report.comparison)}. Today is not over and events have no hour, so their number is not compared.`
                : comparedWith({ ...report.comparison, until: null })),
          ]}
        />
      </>
    );
  }
  return (
    <div className="an">
      <LiveNow live={live} count={loaded?.report.live ?? null} />
      <LoadError error={loader.error || detail.error} stale={!!loaded} retry={loader.error ? loader.refresh : detail.refresh} />
      {content ? (
        <div className={loader.loading ? "an-content is-stale" : "an-content"} aria-busy={loader.loading}>
          {content}
        </div>
      ) : (
        !loader.error && <Skeleton label="Loading events" />
      )}
    </div>
  );
}
