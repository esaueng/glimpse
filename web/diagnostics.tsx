// App diagnostics: server errors from all users, and the coarse failure codes that opted-in
// users' apps report. The two are never added up.
import type { BuiltinApp, Row } from "../src/contract";
import { EXPANDED } from "../src/expanded";
import { LineChart, TableScroll } from "./charts";
import { appName, dailyTotals, errorCodes, grouped, isErrorCode, isUnfinished, number, percent, total, type Loaded, type Stats } from "./data";
import { cloudStatusLabels, diagnosticHints, diagnosticLabel, label } from "./labels";
import { ReportInspector } from "./ReportInspector";
import { senders } from "./scope";
import { appTone } from "./shell/tones";
import { SortHeader, sortRows, useLocalSort, type Sortable } from "./table";
import { LevelBadge, Panel, Tile } from "./ui";

/** Work that ends in one of two events. `of` is how much of it there was. */
type Outcome = { label: string; failed: number; of: number | null };
export type AppFailures = {
  app: BuiltinApp;
  /** Null when no requests arrived, which is not the same as no errors. */
  errors: number | null;
  rate: number | null;
  /** Null when nothing arrived from opted-in users. */
  codes: number | null;
  exports: Outcome | null;
  /** What only this kind of app does: solver runs, generations or cloud requests. */
  own: Outcome | null;
};

const reports = (app: BuiltinApp, event: string) => senders(event).includes(app);

/** One app's failures. Only what the app can report is there at all. */
export function appFailures({ basic, optional }: Loaded, app: BuiltinApp): AppFailures {
  const mine = basic.rows.filter((r) => r.app === app),
    rows = optional.rows.filter((r) => r.app === app),
    requests = total(mine, "api_request"),
    outcome = (label: string, work: string): Outcome => {
      const failed = total(rows, `${work}_failed`);
      return { label, failed, of: failed + total(rows, `${work}_completed`) };
    },
    errors = requests ? total(mine, "api_error") : null;
  return {
    app,
    errors,
    rate: errors === null ? null : errors / requests,
    codes: rows.length ? rows.reduce((n, r) => n + (isErrorCode(r) ? r.count : 0), 0) : null,
    exports: rows.length ? outcome("exports", "export") : null,
    own: !rows.length
      ? null
      : reports(app, "solver_failed")
        ? outcome("solver runs", "solver")
        : reports(app, "generation_failed")
          ? outcome("generations", "generation")
          : reports(app, "cloud_status")
            ? { label: "cloud requests", failed: total(rows, "cloud_status"), of: null }
            : null,
  };
}

const none = "—";
const count = (value: number | null) => (value === null ? none : number(value));
/** "2.6% of 2,283", or that there was nothing to fail. */
const share = ({ failed, of, label }: Outcome) => (of === null ? "" : of ? `${percent(failed, of)} of ${number(of)}` : `No ${label}`);

function AppTiles({ of: { app, errors, rate, codes, exports, own } }: { of: AppFailures }) {
  const failures = [exports, own].filter((o) => o !== null);
  return (
    <section className="strip" aria-label={`Failures, ${appName(app)}`}>
      <Tile label="Server errors" value={count(errors)}>
        {rate === null ? "No requests received" : `${percent(rate, 1, 2)} of requests`}, all users
      </Tile>
      <Tile label="Diagnostic codes" value={count(codes)}>
        {codes === null ? "Nothing received from opted-in users" : "Opted-in users"}
      </Tile>
      {failures.map((o) => (
        <Tile key={o.label} label={`Failed ${o.label}`} value={o.of === 0 ? none : number(o.failed)}>
          {[share(o), "opted-in users"].filter(Boolean).join(", ").replace(/^o/, "O")}
        </Tile>
      ))}
    </section>
  );
}

const failureColumns: Record<string, (f: AppFailures) => Sortable> = {
  app: (f) => appName(f.app),
  errors: (f) => f.errors,
  rate: (f) => f.rate,
  codes: (f) => f.codes,
  exports: (f) => (f.exports?.of ? f.exports.failed : null),
  own: (f) => f.own?.failed,
};
function ByApp({ rows, onApp }: { rows: AppFailures[]; onApp: (app: string) => void }) {
  const [sort, setSort] = useLocalSort({ key: "errors", dir: "desc" }),
    header = { sort, onSort: setSort },
    outcome = (o: Outcome | null, named = false) =>
      !o || o.of === 0 ? (
        none
      ) : (
        <>
          {number(o.failed)}
          <span className="cell-note">{[named && o.label, share(o)].filter(Boolean).join(", ")}</span>
        </>
      );
  return (
    <Panel title="Failures by app" note="Server errors: all users. The rest: opted-in users.">
      <TableScroll label="Failures by app" className="wide">
        <table className="failure-table">
          <thead>
            <tr>
              <SortHeader id="app" {...header}>
                App
              </SortHeader>
              <SortHeader id="errors" numeric {...header}>
                Server errors
              </SortHeader>
              <SortHeader id="rate" numeric title="Server errors, of all requests" {...header}>
                Error rate
              </SortHeader>
              <SortHeader id="codes" numeric {...header}>
                Diagnostic codes
              </SortHeader>
              <SortHeader id="exports" numeric {...header}>
                Failed exports
              </SortHeader>
              <SortHeader id="own" numeric {...header}>
                Other failures
              </SortHeader>
            </tr>
          </thead>
          <tbody>
            {sortRows(rows, sort, failureColumns).map((f) => (
              <tr key={f.app}>
                <td>
                  <button type="button" className="app-link" onClick={() => onApp(f.app)}>
                    <i className={`swatch ${f.app}`} aria-hidden="true" />
                    {appName(f.app)}
                  </button>
                </td>
                <td className="numeric">{count(f.errors)}</td>
                <td className="numeric">{f.rate === null ? none : percent(f.rate, 1, 2)}</td>
                <td className="numeric">{count(f.codes)}</td>
                <td className="numeric">{outcome(f.exports)}</td>
                <td className="numeric">{outcome(f.own, true)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
    </Panel>
  );
}

/** One line per app; a single app keeps the colour of what is counted. */
function PerDay({ title, who, empty, data, event, apps, tone }: { title: string; who: string; /** Said when there are none. */ empty: string; data: Stats; event: string | ((row: Row) => boolean); apps: BuiltinApp[]; tone: "error" | "warn" }) {
  const daily = apps.map((app) => dailyTotals(data, event, app));
  return (
    <div>
      <div className="chart-title">
        <span>
          {title} · {who}
        </span>
      </div>
      <LineChart
        label={`${title} per day, ${who}`}
        days={daily[0]?.map((d) => d.day) ?? []}
        series={apps.map((app, i) => ({
          name: apps.length > 1 ? appName(app) : title,
          values: daily[i]!.map((d) => d.value),
          tone: apps.length > 1 ? appTone[app] : tone,
        }))}
        height={150}
        empty={empty}
        peak={apps.length === 1}
        partial={isUnfinished(data)}
      />
    </div>
  );
}

type Counted = { id: string; label: string; hint?: string; total: number; by: (number | null)[] };
/** A failure kind per row: one app with its share, several apps side by side. */
function KindTable({ title, kind, rows, apps }: { title: string; kind: string; rows: Counted[]; apps: BuiltinApp[] }) {
  const [sort, setSort] = useLocalSort({ key: "total", dir: "desc" }),
    header = { sort, onSort: setSort },
    several = apps.length > 1,
    all = rows.reduce((n, r) => n + r.total, 0),
    most = Math.max(1, ...rows.map((r) => r.total)),
    // The apps shown can change while a table is sorted by one of them.
    order = sortRows(rows, sort, {
      label: (r) => r.label,
      total: (r) => r.total,
      ...Object.fromEntries(apps.map((app, i) => [app, (r: Counted) => r.by[i]])),
    });
  return (
    <TableScroll label={title} className={several ? "wide" : ""}>
      <table className="failure-table">
        <thead>
          <tr>
            <SortHeader id="label" {...header}>
              {kind}
            </SortHeader>
            {several &&
              apps.map((app) => (
                <SortHeader key={app} id={app} numeric {...header}>
                  {appName(app)}
                </SortHeader>
              ))}
            <SortHeader id="total" numeric {...header}>
              {several ? "Total" : "Count"}
            </SortHeader>
            {!several && <th className="share-col">Share</th>}
          </tr>
        </thead>
        <tbody>
          {order.map((r) => (
            <tr key={r.id}>
              <td title={r.hint}>{r.label}</td>
              {several &&
                r.by.map((n, i) => (
                  <td key={apps[i]} className="numeric" title={n === null ? `${appName(apps[i]!)} does not report this` : undefined}>
                    {count(n)}
                  </td>
                ))}
              <td className="numeric">{number(r.total)}</td>
              {!several && (
                <td>
                  <span className="share-cell">
                    <span className="track" aria-hidden="true">
                      <i style={{ width: `${(r.total / most) * 100}%`, background: "var(--warn)" }} />
                    </span>
                    <span className="numeric muted">{percent(r.total, all)}</span>
                  </span>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}
/** Null for an app that cannot send it. An app that lists its own events can send more than the fixed list says. */
const perApp = (rows: Row[], apps: BuiltinApp[], event: string, bucket?: string) =>
  apps.map((app) => {
    const mine = rows.filter((r) => r.app === app && r.event === event && (bucket === undefined || r.bucket === bucket));
    return mine.length || reports(app, event) ? mine.reduce((n, r) => n + r.count, 0) : null;
  });
/** Diagnostic codes received from these apps. */
export const codeRows = (rows: Row[], apps: BuiltinApp[]): Counted[] =>
  errorCodes(rows).map((c) => ({
    id: c.event,
    label: diagnosticLabel(c.event),
    hint: diagnosticHints[c.event as keyof typeof diagnosticHints] ?? c.event,
    total: c.count,
    by: perApp(rows, apps, c.event),
  }));
/** Failed cloud requests by status, without the statuses that did not occur. */
export const cloudRows = (rows: Row[], apps: BuiltinApp[]): Counted[] =>
  EXPANDED.cloud_status!.map((status) => {
    const by = perApp(rows, apps, "cloud_status", status);
    return { id: status, label: label(cloudStatusLabels, status), total: by.reduce<number>((n, c) => n + (c ?? 0), 0), by };
  }).filter((r) => r.total > 0);

function EventTable({ rows, named }: { rows: Row[]; named: boolean }) {
  const [sort, setSort] = useLocalSort({ key: "count", dir: "desc" }),
    header = { sort, onSort: setSort },
    values = sortRows(
      grouped(rows, () => true),
      sort,
      { event: (r) => r.event, app: (r) => appName(r.app), bucket: (r) => r.bucket, count: (r) => r.count },
    );
  if (!values.length) return <p className="empty">No events received in this range.</p>;
  return (
    <TableScroll label="All opt-in event buckets" className="tall">
      <table className="failure-table">
        <thead>
          <tr>
            <SortHeader id="event" {...header}>
              Event
            </SortHeader>
            {named && (
              <SortHeader id="app" {...header}>
                App
              </SortHeader>
            )}
            <SortHeader id="bucket" {...header}>
              Bucket
            </SortHeader>
            <SortHeader id="count" numeric {...header}>
              Count
            </SortHeader>
          </tr>
        </thead>
        <tbody>
          {values.map((r) => (
            <tr key={`${r.app}:${r.event}:${r.bucket}`}>
              <td>
                <code>{r.event}</code>
              </td>
              {named && <td>{appName(r.app)}</td>}
              <td>{r.bucket}</td>
              <td className="numeric">{number(r.count)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}

export function Diagnostics({
  data,
  apps,
  demo,
  onApp,
}: {
  data: Loaded;
  /** The apps the page is about: the selected one, or those the App filter leaves. */
  apps: BuiltinApp[];
  demo: boolean;
  onApp: (app: string) => void;
}) {
  const inScope = (r: Row) => apps.includes(r.app),
    rows = data.optional.rows.filter(inScope),
    failures = apps.map((app) => appFailures(data, app)),
    codes = codeRows(rows, apps),
    clouds = apps.filter((a) => reports(a, "cloud_status")),
    cloud = cloudRows(rows, clouds),
    [one, ...more] = failures;
  return (
    <>
      <div className="section-heading">
        <h2 className="section-title">App diagnostics</h2>
        <span className="muted small">In the chosen timeframe</span>
      </div>
      {one && (more.length ? <ByApp rows={failures} onApp={onApp} /> : <AppTiles of={one} />)}
      {failures.some((f) => f.errors || f.codes) && (
        <section className="panel grid-2 charts" aria-label="Failures per day">
          <PerDay
            title="Server errors"
            who="all users"
            empty={failures.some((f) => f.errors !== null) ? "No server errors in this range." : "No requests in this range."}
            data={data.basic}
            event="api_error"
            apps={apps}
            tone="error"
          />
          <PerDay
            title="Diagnostic codes"
            who="opted-in users"
            empty={failures.some((f) => f.codes !== null) ? "No diagnostic codes in this range." : "Nothing received from opted-in users."}
            data={data.optional}
            event={isErrorCode}
            apps={apps}
            tone="warn"
          />
        </section>
      )}
      {(codes.length > 0 || cloud.length > 0) && (
        <div className="split">
          {codes.length > 0 && (
            <Panel title="Diagnostic codes" note={<LevelBadge level="detailed" />} className={more.length ? "wide by-app" : "wide"}>
              <KindTable title="Diagnostic codes" kind="Where it failed" rows={codes} apps={apps} />
            </Panel>
          )}
          {cloud.length > 0 && (
            <Panel title="Failed cloud requests" note={<LevelBadge level="detailed" />} className={clouds.length > 1 ? "narrow by-app" : "narrow"}>
              <KindTable title="Failed cloud requests" kind="Status" rows={cloud} apps={clouds} />
            </Panel>
          )}
        </div>
      )}
      <details className="panel more-panel issues-more">
        <summary>All opt-in event buckets</summary>
        <EventTable rows={rows} named={more.length > 0} />
      </details>
      <ReportInspector demo={demo} app={one && !more.length ? one.app : "all"} />
    </>
  );
}
