// Audience: people who opted in to detailed data. Nothing here covers anyone else.
import "./analytics.css";
import { useState } from "react";
import { DETAILED_RETENTION_DAYS, type AppConfig, type Audience, type Journey } from "../../src/analytics/contract";
import { DAY, isoDay } from "../../src/dates";
import { number } from "../data";
import { focusFilters } from "../filters";
import { useLoader } from "../hooks";
import { SortHeader, sortRows, useLocalSort } from "../table";
import { AppSwatch, Skeleton } from "../ui";
import { countryName, duration, oneDecimal, plural, pointLabel, share } from "./format";
import { EmptyState, failure, isDetailed, PageInfo, LoadError, Metrics, mixesApps, RankCard, SetUp, useFirstArrival, useLive, useQuery, useStatus } from "./parts";
import type { AnalyticsPageProps } from "./props";
import { inScope } from "./EventsPage";

/** Strength of a retention cell, 0..1 of the strongest week after the first. */
export const heat = (people: number, size: number, most: number) => (size && most ? Math.min(1, people / size / most) : 0);

/** Monday of the UTC week that contains a day; 1 January 1970 was a Thursday. */
const monday = (day: string) => {
  const n = Date.parse(day) / DAY;
  return n - ((n + 3) % 7);
};

export function Retention({ cohorts, from, to, now }: { cohorts: Audience["retention"]; from: string; to: string; /** When the data was read. */ now: Date }) {
  // The last day counted in full: today is still running.
  const whole = Math.min(Date.parse(to), Date.parse(isoDay(now)) - DAY) / DAY,
    ended = (week: string, later: number) => Date.parse(week) / DAY + later * 7 + 6 <= whole,
    partly = to >= isoDay(now) ? "so far" : "part of the week",
    length = Math.max(0, ...cohorts.map((c) => c.weeks.length)),
    most = Math.max(0, ...cohorts.flatMap((c) => c.weeks.map((n, i) => (i && c.size && ended(c.week, i) ? n / c.size : 0)))),
    running = cohorts.some((c) => !ended(c.week, c.weeks.length - 1));
  if (length < 2)
    return (
      <p className="empty">
        {monday(from) === monday(to)
          ? "Retention needs at least two calendar weeks. Choose a longer range."
          : "Nobody came for the first time early enough in this range to have a later week. A longer range may show more."}
      </p>
    );
  return (
    <>
      <div className="an-retention-scroll" tabIndex={0} role="region" aria-label="Weekly retention">
        <table className="an-retention">
          <thead>
            <tr>
              <th scope="col">First week</th>
              <th scope="col" className="numeric">
                People
              </th>
              {Array.from({ length: length - 1 }, (_, i) => (
                <th key={i} scope="col" className="numeric">
                  <span className="sr-only">Back after week </span>
                  <span aria-hidden="true">+</span>
                  {i + 1}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {cohorts.map((c) => (
              <tr key={c.week}>
                <th scope="row">
                  {pointLabel(c.week)}
                  {!ended(c.week, 0) && <span className="muted">, {partly}</span>}
                </th>
                <td className="numeric">{number(c.size)}</td>
                {Array.from({ length: length - 1 }, (_, i) => {
                  const people = c.weeks[i + 1],
                    soFar = !ended(c.week, i + 1);
                  return people === undefined ? (
                    <td key={i} className="none" />
                  ) : (
                    <td
                      key={i}
                      className={soFar ? "numeric cell so-far" : "numeric cell"}
                      title={`${plural(people, "person", "people")} of ${number(c.size)}${soFar ? `, ${partly}` : ""}`}
                    >
                      {/* The tint repeats the number; it never carries more than the text does. */}
                      <span style={{ "--heat": heat(people, c.size, most) } as React.CSSProperties}>{share(people, c.size)}
                        {soFar && <span className="sr-only"> {partly}</span>}
                      </span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {running && <p className="an-note">Outlined figures cover only part of a week.</p>}
    </>
  );
}

const time = (iso: string) => iso.slice(11, 19),
  dayTime = (iso: string) => `${pointLabel(iso.slice(0, 10))}, ${iso.slice(11, 16)}`;
/** Seconds since the visit started, as "+1m 05s". */
const offset = (from: string, at: string) => `+${duration(Math.max(0, (Date.parse(at) - Date.parse(from)) / 1000))}`;

const entryOf = (j: Journey) => j.steps.find((s) => s.path)?.path ?? null;

function JourneyRow({ journey: j, app }: { journey: Journey; /** Given where visits of several apps are listed. */ app?: AppConfig }) {
  const pages = j.steps.filter((s) => s.name === "pageview").length,
    events = j.steps.length - pages;
  return (
    <li>
      <details>
        <summary>
          <svg className="an-chevron" viewBox="0 0 24 24" aria-hidden="true">
            <path d="m9 6 6 6-6 6" />
          </svg>
          <span className="an-journey-who">
            {app && (
              <span className="an-app-name small">
                <AppSwatch app={app} />
                {app.name}
              </span>
            )}
            <span className="an-journey-path">{entryOf(j) ?? "No pages"}</span>
          </span>
          <span className="an-journey-what muted">
            {[duration(j.duration), plural(pages, "page"), events > 0 && plural(events, "event")].filter(Boolean).join(" · ")}
          </span>
          <span className="an-journey-from muted">
            {[j.source, j.country && countryName(j.country)].filter(Boolean).join(" · ")}
          </span>
          <time className="numeric muted" dateTime={j.started}>
            {dayTime(j.started)}
          </time>
        </summary>
        <div className="an-journey">
          <p className="muted small">
            {[j.person, j.device, j.browser, j.version && `version ${j.version}`, `started ${time(j.started)} UTC`].filter(Boolean).join(" · ")}
          </p>
          <ol>
            {j.steps.map((s, i) => (
              <li key={i} className={s.name === "pageview" ? undefined : "event"}>
                <span className="numeric muted">{offset(j.started, s.at)}</span>
                <span className="an-step">
                  {s.name === "pageview" ? (
                    <span>{s.path ?? "Page"}</span>
                  ) : (
                    <>
                      <strong>{s.name}</strong>
                      {s.props &&
                        Object.entries(s.props).map(([key, value]) => (
                          <span key={key} className="an-prop">
                            <span className="muted">{key}</span> {String(value)}
                          </span>
                        ))}
                    </>
                  )}
                </span>
              </li>
            ))}
          </ol>
        </div>
      </details>
    </li>
  );
}

const SHOWN = 10;
/** The newest opted-in visits, step by step. */
function Journeys({ journeys, apps, mixed }: { journeys: Journey[]; apps: AppConfig[]; /** Visits of several apps. */ mixed: boolean }) {
  const [all, setAll] = useState(false),
    [sort, setSort] = useLocalSort({ key: "started", dir: "desc" }),
    appOf = (j: Journey) => (mixed ? apps.find((a) => a.id === j.app) : undefined),
    rows = sortRows(journeys, sort, {
      entry: (j) => [appOf(j)?.name, entryOf(j)].filter(Boolean).join(" ") || null,
      length: (j) => j.duration,
      source: (j) => j.source,
      started: (j) => Date.parse(j.started),
    }),
    column = { as: "span" as const, sort, onSort: setSort };
  return (
    <section className="panel an-card">
      <div className="an-card-head">
        <h2>Recent visits</h2>
        {journeys.length > 0 && <span className="muted small">The newest {number(journeys.length)}, times in UTC</span>}
      </div>
      {journeys.length ? (
        <>
          <div className="an-journeys-head" role="group" aria-label="Order of the visits">
            <SortHeader id="entry" {...column}>
              {mixed ? "App and first page" : "First page"}
            </SortHeader>
            <SortHeader id="length" {...column} first="desc">
              Length
            </SortHeader>
            <SortHeader id="source" {...column}>
              Source
            </SortHeader>
            <SortHeader id="started" {...column} numeric>
              Started
            </SortHeader>
          </div>
          <ul className="an-journeys">
            {rows.slice(0, all ? undefined : SHOWN).map((j) => (
              <JourneyRow key={`${j.app}${j.person}${j.started}`} journey={j} app={appOf(j)} />
            ))}
          </ul>
        </>
      ) : (
        <p className="empty">None in this selection.</p>
      )}
      {journeys.length > SHOWN && (
        <div className="an-card-foot">
          <button type="button" className="link-button" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? "Show fewer" : `Show ${journeys.length - SHOWN} more`}
          </button>
        </div>
      )}
    </section>
  );
}

export function AudienceReport({
  data,
  ...props
}: { data: Audience } & Pick<AnalyticsPageProps, "client" | "apps" | "app" | "filters" | "setFilters">) {
  // Before the first kept day nothing tells new people from returning ones.
  const known = data.returningKnown !== false,
    most = Math.max(1, ...data.frequency.map((f) => f.people)),
    lists: [string, keyof Audience["breakdowns"]][] = [
      ["Languages", "language"],
      ["Regions", "region"],
      ["Screens", "screen"],
      ["App versions", "version"],
    ];
  return (
    <>
      <section className="panel an-summary" aria-label="Opted-in visitors">
        <Metrics
          className="small"
          items={[
            { id: "people", label: "People", value: number(data.people), note: "Browsers that opted in" },
            {
              id: "returning",
              label: "Returning",
              value: known ? share(data.returning, data.people) : "—",
              note: known ? `${number(data.returning)} came before this range` : "Choose a shorter range",
            },
            { id: "per", label: "Visits per person", value: oneDecimal(data.people ? data.visits / data.people : null), note: plural(data.visits, "visit") },
            // A filter on opted-in details leaves no other visits to have a share of.
            ...(props.filters.some((f) => isDetailed(f.dim))
              ? []
              : [{ id: "share", label: "Share of all visits", value: share(data.visits, data.allVisits), note: `of ${plural(data.allVisits, "visit")}` }]),
          ]}
        />
      </section>
      <div className="an-split uneven">
        <section className="panel an-card plain">
          <div className="an-card-head">
            <h2>How often people visit</h2>
          </div>
          <div className="an-row an-row-head" aria-hidden="true">
            <span>In this range</span>
            <span>People</span>
            <span>Share</span>
          </div>
          <ol className="an-rows plain">
            {data.frequency.map((f) => (
              <li key={f.label} className="an-row">
                <span className="an-row-main">
                  {f.people > 0 && <i className="an-bar" style={{ width: `${(f.people / most) * 100}%` }} />}
                  <span className="an-row-label">{f.label === "1" ? "1 visit" : `${f.label} visits`}</span>
                </span>
                <span className="numeric">{number(f.people)}</span>
                <span className="numeric muted">{share(f.people, data.people)}</span>
              </li>
            ))}
          </ol>
        </section>
        <section className="panel an-card">
          <div className="an-card-head">
            <h2>Weekly retention</h2>
            <span className="muted small">Who came back 1, 2, 3 … weeks later</span>
          </div>
          <Retention cohorts={data.retention} from={data.query.from} to={data.query.to} now={new Date(data.receivedAt)} />
        </section>
      </div>
      <div className="an-cards four">
        {lists.map(([title, dim]) => (
          <RankCard
            key={dim}
            title={title}
            tabs={[{ dim, label: title }]}
            rows={() => data.breakdowns[dim]}
            measure="visits"
            total={data.visits}
            query={data.query}
            client={props.client}
            filters={props.filters}
            setFilters={props.setFilters}
            apps={props.apps}
          />
        ))}
      </div>
      <Journeys journeys={data.journeys} apps={props.apps} mixed={props.app === "all"} />
    </>
  );
}

export function AudiencePage(props: AnalyticsPageProps) {
  const { client, apps, app, filters, setFilters, refreshApps, navigate, revision, onStatus } = props,
    query = useQuery(props),
    live = useLive(client, app, revision),
    loader = useLoader((signal) => client.audience(query, signal), [client, query, revision], { errorMessage: failure });
  useStatus(onStatus, loader);
  const data = loader.data?.query.app === app ? loader.data : null,
    scope = inScope(apps, app),
    one = app === "all" ? undefined : scope[0],
    off = !scope.some((a) => a.detailed),
    waiting = !!data && !data.allVisits && !filters.length && !scope.some((a) => a.lastSeen);
  useFirstArrival(waiting, live, () => {
    // Whether anyone ever came is in the registry, not in this answer.
    refreshApps();
    loader.refresh();
  });
  // An empty range says nothing about other days, so look at everything that is still stored.
  const empty = !!data && !data.visits && !filters.length && !waiting && !off,
    ever = useLoader(
      (signal) => {
        const now = Date.now();
        return client.report({ app, from: isoDay(new Date(now - (DETAILED_RETENTION_DAYS - 1) * DAY)), to: isoDay(new Date(now)), filters: [] }, signal);
      },
      [client, app, revision],
      { enabled: empty, errorMessage: () => "" },
    ),
    optedInEver = ever.data?.query.app === app ? ever.data.detailedVisits > 0 : null;
  const openApps = (text: string) => (
    <button type="button" className="primary" onClick={() => navigate("apps", app)}>
      {text}
    </button>
  );
  let body;
  if (!data) body = !loader.error && <Skeleton label="Loading audience" />;
  else if (data.visits)
    body = (
      <div className={loader.loading ? "an-content is-stale" : "an-content"} aria-busy={loader.loading}>
        <AudienceReport data={data} {...props} />
      </div>
    );
  else if (filters.length)
    body = (
      <EmptyState
        title="No opted-in visits match these filters"
        action={
          <button
            type="button"
            onClick={() => {
              setFilters([]);
              focusFilters();
            }}
          >
            Clear filters
          </button>
        }
      />
    );
  else if (waiting) return <div className="an"><SetUp apps={apps} app={app} navigate={navigate} /></div>;
  else if (off)
    body = (
      <EmptyState title={one ? `Detailed collection is off for ${one.name}` : "Detailed collection is off"} action={openApps("Open Apps")}>
        <p>
          When it is on, visitors who opt in also share returning visits, journeys, language, screen size, app version and region. Everyone else stays
          basic.
        </p>
      </EmptyState>
    );
  else if (ever.loading) body = <Skeleton label="Loading audience" />;
  else if (optedInEver !== false)
    body = (
      <EmptyState title="No opted-in visits in this range">
        <p>{data.allVisits > 0 && `All ${plural(data.allVisits, "visit")} in it are basic. `}Choose a longer range to see visitors who opted in on other days.</p>
      </EmptyState>
    );
  else
    body = (
      <EmptyState title="No one has opted in yet" action={openApps("See how to ask")}>
        <p>
          {data.allVisits > 0 && `All ${plural(data.allVisits, "visit")} in this range are basic. `}Ask visitors in your app, and call this when they agree:
        </p>
        <pre className="an-code" tabIndex={0} aria-label="Example call">
          <code>glimpse.optIn()</code>
        </pre>
      </EmptyState>
    );
  return (
    <div className="an">
      <PageInfo live={live} count={null} mixed={mixesApps(apps, app)} level="detailed" />
      <LoadError error={loader.error} stale={!!data} retry={loader.refresh} />
      {body}
    </div>
  );
}
