// Pieces shared by the analytics pages: loading, headline numbers, ranked lists, empty states.
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import {
  BREAKDOWN_LIMIT,
  BREAKDOWN_MAX,
  OTHER,
  SMALL_GROUP,
  type AppConfig,
  type BreakdownRow,
  type Dimension,
  type Live,
  type Query,
  type Report,
} from "../../src/analytics/contract";
import { FIELDS, sendsAnything, type Field, type Policy } from "../../src/analytics/policy";
import { visitSetting } from "../../src/analytics/notice";
import { isBuiltinApp } from "../../src/contract";
import { number } from "../data";
import { useLoader, useQueryParam, type Loader } from "../hooks";
import { SortHeader, sortRows, useLocalSort } from "../table";
import { AppSwatch, HeaderControls } from "../ui";
import { appState, firstVisit } from "./apps/status";
import type { AnalyticsClient } from "./client";
import { change, countLabel, countsArrivals, dimLabel, nameList, plural, sameFigure, share, valueLabel, type Change } from "./format";
import type { AnalyticsPageProps } from "./props";

export const failure = (e: unknown) => (e instanceof Error ? e.message : "Analytics unavailable. Try Refresh.");

/** Passes a page's loading state to the shell's status line. */
export function useStatus(
  onStatus: AnalyticsPageProps["onStatus"],
  { loading, error, data }: Pick<Loader<{ receivedAt: string }>, "loading" | "error" | "data">,
) {
  const report = useRef(onStatus);
  report.current = onStatus;
  const receivedAt = data?.receivedAt ?? null;
  useEffect(() => report.current({ loading, error, receivedAt }), [loading, error, receivedAt]);
}

/** The query for a page's scope; the same object until something in it changes. */
export const useQuery = ({ app, from, to }: Query): Query => useMemo(() => ({ app, from, to }), [app, from, to]);

/** Whether charts draw the earlier period: one choice, kept in the URL. */
export function useCompare(): Compare {
  const [value, set] = useQueryParam("compare", "on");
  return { on: value !== "off", set: (on) => set(on ? "on" : "off") };
}
export type Compare = { on: boolean; set: (on: boolean) => void };

/** A box that says whether something is switched on. */
export const Tick = ({ on }: { on: boolean }) => (
  <svg className={on ? "tick on" : "tick"} viewBox="0 0 16 16" aria-hidden="true">
    <rect x="1.5" y="1.5" width="13" height="13" rx="3.5" />
    {on && <path d="m4.6 8.3 2.3 2.3 4.6-5" />}
  </svg>
);

export const LIVE_POLL = 30_000;
/** How many are here now, refreshed every 30 s while the tab is visible. Failures keep the last answer. */
export function useLive(client: AnalyticsClient, app: string, revision: number): Live | null {
  const [state, setState] = useState<{ app: string; live: Live } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      clearTimeout(timer);
      if (document.visibilityState !== "visible") return;
      try {
        const live = await client.live(app, controller.signal);
        if (!controller.signal.aborted) setState({ app, live });
      } catch {
        // The report shows errors; this number simply stops moving.
      }
      if (!controller.signal.aborted) {
        clearTimeout(timer);
        timer = setTimeout(poll, LIVE_POLL);
      }
    };
    void poll();
    document.addEventListener("visibilitychange", poll);
    return () => {
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [client, app, revision]);
  return state?.app === app ? state.live : null;
}

/**
 * Loads again while nothing was ever counted: at once when somebody is here, and with every answer
 * about now where visitors are not counted, because that answer cannot tell. The first count then
 * shows without asking.
 */
export function useFirstArrival(waiting: boolean, live: Live | null, load: () => void) {
  useEffect(() => {
    if (waiting && live && live.visitors !== 0) load();
  }, [waiting, live]);
}

/** Said wherever pages of several apps share a list: "/" is every app's home page. */
export const SAME_PATHS = "The same path in different apps counts as one page. Choose an app to see only its own.";
export const mixesApps = (apps: AppConfig[], app: string) => app === "all" && apps.filter((a) => a.lastSeen).length > 1;

/** "12 visitors in the last few minutes", in the header. Nothing where visitors are not counted. */
export function LiveNow({ live, count }: { live: Live | null; /** From the report, until the first own answer. */ count: number | null }) {
  const visitors = live ? live.visitors : count;
  if (visitors === null) return null;
  return (
    <HeaderControls>
      <span className="an-live">
        <i className={visitors ? "on" : undefined} aria-hidden="true" />
        <span>
          <strong>{number(visitors)}</strong> {visitors === 1 ? "visitor" : "visitors"} in the last few minutes
        </span>
      </span>
    </HeaderControls>
  );
}

// ---- What is counted --------------------------------------------------------------------

/** The registered apps a page covers. */
export const inScope = (apps: AppConfig[], app: string) => apps.filter((a) => app === "all" || a.id === app);
/** The part of a policy behind a list. Events have rules of their own. */
const fieldOf: Partial<Record<Dimension, Field>> = {
  page: "page",
  entry: "page",
  source: "source",
  channel: "source",
  campaign: "campaign",
  country: "country",
  browser: "client",
  os: "client",
  device: "client",
};
/** Whether some app in scope counts what a list is about now. */
export const collected = (scope: AppConfig[], dim: Dimension) => {
  const field = fieldOf[dim];
  return !field || !scope.length || scope.some((a) => a.policy.fields[field] !== "off");
};
/**
 * Whether everything an app counts belongs to a counted visit. Where visits need a yes but pages or
 * events do not, "per visit" would divide everyone's pages by some people's visits.
 */
export const allInVisits = ({ fields, events }: Policy) =>
  fields.visitor === "all" ||
  (fields.visitor === "ask" && !FIELDS.some((f) => fields[f] === "all") && !Object.values(events).some((e) => e.who === "all"));

/** Which figures mean something in a scope. */
export type Counts = {
  /** Visits are known; otherwise there are only pageviews. */
  visits: boolean;
  /** Pageviews and events can be given per visit. */
  perVisit: boolean;
};
export function countsOf({ basis, totals }: Pick<Report, "basis" | "totals">, apps: AppConfig[], app: string): Counts {
  const scope = inScope(apps, app),
    // Nothing at all in the range says nothing about what is counted, but the settings do.
    visits = basis === "visits" || (!totals.pageviews && scope.some((a) => a.policy.fields.visitor !== "off"));
  return { visits, perVisit: visits && scope.every((a) => a.lastSeen === null || allInVisits(a.policy)) };
}
/** Visits of earlier days are still in the range, so the lists count visits and leave out every day since. */
const NO_LONGER =
  "Visitors and visits are no longer counted here. The lists of sources, countries and devices cover only the days when they were; choose a later range for the rest.";
/** What the figures leave out because of what the apps count, in a sentence or two, or "". */
export function coverage({ visits }: Counts, apps: AppConfig[], app: string): string {
  const scope = inScope(apps, app).filter((a) => a.lastSeen !== null),
    names = (who: "ask" | "off") => scope.filter((a) => a.policy.fields.visitor === who).map((a) => a.name),
    off = names("off"),
    ask = names("ask");
  if (!visits) return off.length === scope.length ? "Visitors and visits are not counted here." : "No visits were counted in this range, only pageviews.";
  if (app !== "all") return off.length ? NO_LONGER : ask.length ? "Visitors and visits are counted only with a yes." : "";
  return [
    off.length > 0 && `${nameList(off)} ${off.length === 1 ? "counts" : "count"} pageviews but no visits.`,
    ask.length > 0 && `${nameList(ask)} ${ask.length === 1 ? "counts" : "count"} visits only with a yes.`,
  ]
    .filter(Boolean)
    .join(" ");
}

// ---- Headline numbers -----------------------------------------------------------------

export type Metric = {
  id: string;
  label: string;
  value: string;
  change?: Change | null;
  /** The previous period's value, already formatted. */
  before?: string;
  note?: ReactNode;
  /** The chart can show it. */
  charted?: boolean;
};

/** Headline numbers for a day still running: the earlier day's figure, without a change. */
export const uncompared = (metrics: Metric[], day: string): Metric[] =>
  metrics.map(({ change: _, before, ...m }) => ({ ...m, note: before === undefined ? m.note : `${before} on ${day}` }));

export function ChangeText({ change: c, before }: { change: Change; before?: string }) {
  return (
    <span className="an-change">
      {c.direction === "same" ? (
        c.text
      ) : (
        <>
          <span className={c.good === null ? undefined : c.good ? "good" : "bad"}>
            <span aria-hidden="true">{c.direction === "up" ? "↑" : "↓"}</span>
            <span className="sr-only">{c.direction === "up" ? "Up" : "Down"}</span> {c.text}
            {c.good === false && <span className="sr-only"> (worse)</span>}
          </span>
          {before !== undefined && <span> from {before}</span>}
        </>
      )}
    </span>
  );
}

export function Metrics({
  items,
  selected,
  onSelect,
  label = "Headline numbers",
  className = "",
}: {
  items: Metric[];
  selected?: string;
  onSelect?: (id: string) => void;
  label?: string;
  className?: string;
}) {
  // One measure alone is always the charted one, so there is nothing to choose.
  const choice = items.filter((m) => m.charted).length > 1;
  return (
    <div className={`an-metrics of-${items.length} ${className}`.trim()} role="group" aria-label={label}>
      {items.map((m) => {
        const body = (
          <>
            <span className="an-metric-label">{m.label}</span>
            <strong className="an-metric-value">{m.value}</strong>
            {m.change ? (
              <ChangeText change={m.change} before={m.before} />
            ) : (
              <span className="an-change">{m.note ?? "\u00a0"}</span>
            )}
          </>
        );
        return m.charted && onSelect && choice ? (
          <button key={m.id} type="button" className="an-metric" aria-pressed={selected === m.id} title={`Chart ${m.label.toLowerCase()}`} onClick={() => onSelect(m.id)}>
            {body}
          </button>
        ) : (
          <div key={m.id} className="an-metric">
            {body}
          </div>
        );
      })}
    </div>
  );
}

// ---- Ranked lists ---------------------------------------------------------------------

/** One list: a name, how often, and the share of the whole. The rows are there to be read, not pressed. */
export function RankRows({
  dim,
  rows,
  total,
  apps = [],
  heading,
  unit,
}: {
  dim: Dimension;
  rows: Pick<BreakdownRow, "value" | "count">[];
  /** The measure for the whole range, for the share. Null where the rows are no part of a known whole. */
  total: number | null;
  apps?: AppConfig[];
  heading: string;
  /** What `count` counts, as a column heading. */
  unit: string;
}) {
  const most = Math.max(1, ...rows.map((r) => r.count));
  return (
    <>
      <div className="an-row an-row-head" aria-hidden="true">
        <span>{heading}</span>
        <span>{unit}</span>
        {total !== null && <span>Share</span>}
      </div>
      <ol className="an-rows">
        {rows.map((r) => {
          const text = valueLabel(dim, r.value, apps),
            app = dim === "app" ? apps.find((a) => a.id === r.value) : undefined;
          return (
            <li key={r.value} className="an-row">
              <span className="an-row-main" title={text}>
                <i className="an-bar" style={{ width: `${(r.count / most) * 100}%` }} />
                {app && <AppSwatch app={app} />}
                <span className="an-row-label">{text}</span>
              </span>
              <span className="numeric">
                <span className="sr-only">: </span>
                {number(r.count)}
                <span className="sr-only">
                  {" "}
                  {unit.toLowerCase()}
                  {total !== null && ", "}
                </span>
              </span>
              {total !== null && <span className="numeric muted">{share(r.count, total)}</span>}
            </li>
          );
        })}
      </ol>
    </>
  );
}

export type Tab = { dim: Dimension; label: string };

function Tabs({ tabs, dim, onPick, label }: { tabs: Tab[]; dim: Dimension; onPick: (dim: Dimension) => void; label: string }) {
  return tabs.length > 1 ? (
    <div className="an-tabs" role="group" aria-label={label}>
      {tabs.map((t) => (
        <button key={t.dim} type="button" aria-pressed={t.dim === dim} onClick={() => onPick(t.dim)}>
          {t.label}
        </button>
      ))}
    </div>
  ) : null;
}

const emptyText: Partial<Record<Dimension, string>> = {
  source: "No referring sites were counted in this range.",
  campaign: "No campaigns. Add ?utm_campaign=name to links you share.",
};
const RARE = `${OTHER} adds up what stayed under ${SMALL_GROUP} in a whole month. Which values those were is not kept.`;
/** What to know about a list of arrivals; nothing for the others. */
export const arrivalsNote = (dim: Dimension, basis: Report["basis"]) =>
  countsArrivals(dim, basis) ? "Arrivals from another site or through a campaign link. Direct arrivals and further pages are not listed." : undefined;
/** The whole that a row is a share of. Null for arrivals: nobody knows how many came directly. */
export const wholeOf = (dim: Dimension, { totals, basis }: Pick<Report, "totals" | "basis">): number | null =>
  countsArrivals(dim, basis) ? null : dim === "event" ? totals.events : dim === "page" ? totals.pageviews : dim === "entry" || basis === "visits" ? totals.visits : totals.pageviews;

export function RankCard({
  title,
  tabs,
  report,
  client,
  apps,
  action,
  note,
}: {
  title: string;
  tabs: Tab[];
  report: Report;
  client: AnalyticsClient;
  apps: AppConfig[];
  /** Opposite "View all": a link to the page about this list. */
  action?: ReactNode;
  /** What to know before reading the list; also shown in its dialog. */
  note?: string;
}) {
  const [picked, setDim] = useState(tabs[0]!.dim),
    dim = tabs.some((t) => t.dim === picked) ? picked : tabs[0]!.dim,
    [open, setOpen] = useState(false),
    opener = useRef<HTMLButtonElement>(null),
    // An app without visits is not one with zero of them; the note below the lists names it.
    rows = (report.breakdowns[dim] ?? []).filter((r) => r.count > 0),
    more = rows.length >= BREAKDOWN_LIMIT,
    arrivals = arrivalsNote(dim, report.basis);
  return (
    <section className="panel an-card">
      <div className="an-card-head">
        <h2>{title}</h2>
        <Tabs tabs={tabs} dim={dim} onPick={setDim} label={`${title} by`} />
      </div>
      {rows.length ? (
        <RankRows dim={dim} rows={rows} total={wholeOf(dim, report)} apps={apps} heading={dimLabel[dim]} unit={countLabel(dim, report.basis)} />
      ) : (
        <p className="empty an-card-empty">{emptyText[dim] ?? "None in this range."}</p>
      )}
      {note && rows.length > 0 && <p className="an-note">{note}</p>}
      {arrivals && rows.length > 0 && <p className="an-note">{arrivals}</p>}
      {rows.some((r) => r.value === OTHER) && <p className="an-note">{RARE}</p>}
      {(more || action) && (
        <div className="an-card-foot">
          {more && (
            <button ref={opener} type="button" className="link-button" onClick={() => setOpen(true)}>
              View all<span className="sr-only">: {title.toLowerCase()}</span>
            </button>
          )}
          {action}
        </div>
      )}
      {open && (
        <DetailDialog
          {...{ title, tabs, report, client, apps, note }}
          initial={dim}
          onClose={() => {
            setOpen(false);
            opener.current?.focus({ preventScroll: true });
          }}
        />
      )}
    </section>
  );
}

/** Rows whose label or stored value contains the text. */
export const searchRows = (rows: BreakdownRow[], dim: Dimension, text: string, apps: AppConfig[] = []) => {
  const find = text.trim().toLowerCase();
  return find
    ? rows.filter((r) => r.value.toLowerCase().includes(find) || valueLabel(dim, r.value, apps).toLowerCase().includes(find))
    : rows;
};

export function DetailTable({
  dim,
  rows: unsorted,
  total,
  basis,
  apps,
}: {
  dim: Dimension;
  rows: BreakdownRow[];
  total: number | null;
  basis: Report["basis"];
  apps: AppConfig[];
}) {
  const [sort, setSort] = useLocalSort({ key: "count", dir: "desc" }),
    // Visitors are known only where a list counts visits.
    visitors = basis === "visits" && unsorted.some((r) => r.visitors),
    rows = sortRows(unsorted, sort, {
      name: (r) => valueLabel(dim, r.value, apps),
      count: (r) => r.count,
      visitors: (r) => r.visitors,
    }),
    column = { sort, onSort: setSort, numeric: true };
  return (
    <table className="an-table">
      <thead>
        <tr>
          <SortHeader id="name" sort={sort} onSort={setSort}>
            {dimLabel[dim]}
          </SortHeader>
          <SortHeader id="count" {...column}>
            {countLabel(dim, basis)}
          </SortHeader>
          {total !== null && (
            <th scope="col" className="numeric">
              Share
            </th>
          )}
          {visitors && (
            <SortHeader id="visitors" {...column} className="an-optional">
              Visitors
            </SortHeader>
          )}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const app = dim === "app" ? apps.find((a) => a.id === r.value) : undefined;
          return (
            <tr key={r.value}>
              <th scope="row">
                <span className="an-cell">
                  {app && <AppSwatch app={app} />}
                  {valueLabel(dim, r.value, apps)}
                </span>
              </th>
              <td className="numeric">{number(r.count)}</td>
              {total !== null && <td className="numeric muted">{share(r.count, total)}</td>}
              {visitors && <td className="numeric an-optional">{r.visitors === undefined ? "—" : number(r.visitors)}</td>}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** Every row of a card, to look something up. */
function DetailDialog({
  title,
  tabs,
  initial,
  report,
  client,
  apps,
  note,
  onClose,
}: Pick<Parameters<typeof RankCard>[0], "title" | "tabs" | "report" | "client" | "apps" | "note"> & { initial: Dimension; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null),
    heading = useRef<HTMLHeadingElement>(null),
    search = useRef<HTMLInputElement>(null),
    [dim, setDim] = useState(initial),
    [text, setText] = useState(""),
    id = useId();
  const list = useLoader((signal) => client.breakdown(report.query, dim, BREAKDOWN_MAX, signal), [client, report.query, dim], { errorMessage: failure }),
    loaded = list.data?.dim === dim ? list.data : null,
    rows = loaded?.rows ?? [],
    found = searchRows(rows, dim, text, apps);
  useEffect(() => {
    // showModal traps focus, marks the page inert and closes on Escape. It focuses the first
    // control, a tab or Close. Typing should search; on touch screens the keyboard would cover the
    // list, so the heading takes focus there.
    dialog.current?.showModal();
    (matchMedia("(pointer: coarse)").matches ? heading : search).current?.focus();
  }, []);
  const close = useCallback(() => dialog.current?.close(), []),
    name = dimLabel[dim].toLowerCase();
  return (
    <dialog
      ref={dialog}
      className="an-dialog"
      aria-labelledby={id}
      onClose={onClose}
      onClick={(e) => {
        // The dialog's own box is its backdrop; everything visible sits in the inner element.
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="an-dialog-body">
        <div className="an-card-head">
          <h2 id={id} ref={heading} tabIndex={-1}>
            {title}
          </h2>
          <Tabs
            tabs={tabs}
            dim={dim}
            label={`${title} by`}
            onPick={(next) => {
              setDim(next);
              setText("");
            }}
          />
          <button type="button" className="icon-link an-close" onClick={close}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
            <span className="sr-only">Close</span>
          </button>
        </div>
        <input ref={search} type="search" value={text} placeholder={`Search ${name}`} aria-label={`Search ${name}`} onChange={(e) => setText(e.target.value)} />
        <div className="an-dialog-list" tabIndex={0} role="region" aria-label={`${title}: all rows`}>
          {list.error ? (
            <p className="error-message" role="alert">
              {list.error}
            </p>
          ) : !loaded ? (
            <p className="empty" role="status">
              Loading…
            </p>
          ) : found.length ? (
            <DetailTable key={dim} dim={dim} rows={found} total={wholeOf(dim, { ...report, basis: loaded.basis })} basis={loaded.basis} apps={apps} />
          ) : (
            <p className="empty">{text ? `Nothing matches “${text}”.` : "None in this range."}</p>
          )}
        </div>
        {note && <p className="muted small">{note}</p>}
        {loaded && rows.length > 0 && arrivalsNote(dim, loaded.basis) && <p className="muted small">{arrivalsNote(dim, loaded.basis)}</p>}
        <p className="muted small" role="status">
          {loaded &&
            (text
              ? `${plural(found.length, "match", "matches")} in ${plural(rows.length, "row")}`
              : loaded.truncated
                ? `The first ${number(rows.length)} rows`
                : plural(rows.length, "row"))}
        </p>
      </div>
    </dialog>
  );
}

/** Sentences under the numbers; nothing where none applies. */
export function Note({ parts }: { parts: (string | false | null | undefined)[] }) {
  const text = parts.filter(Boolean).join(" ");
  return text ? <p className="an-note">{text}</p> : null;
}
/** In place of the lists when so few came that a list would describe single people. */
export const TooFew = ({ report: { totals, basis } }: { report: Pick<Report, "totals" | "basis"> }) =>
  totals[basis] || totals.events ? (
    <p className="an-few">
      Fewer than {SMALL_GROUP} {basis} in this range, so only totals are shown: lists this short could point to one person.
    </p>
  ) : null;
/** Which apps the lists of "all apps" leave out for that reason, or "". */
export const leftOut = (apps: AppConfig[], tooSmall: string[]) =>
  tooSmall.length
    ? `${nameList(tooSmall.map((id) => valueLabel("app", id, apps)))} ${tooSmall.length === 1 ? "is" : "are"} not in the lists: fewer than ${SMALL_GROUP} visits or pageviews${tooSmall.length === 1 ? "" : " each"} in this range.`
    : "";

// ---- Empty states ---------------------------------------------------------------------

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <section className="panel an-empty">
      <h2>{title}</h2>
      {children && <div className="an-empty-text">{children}</div>}
      {action}
    </section>
  );
}

/** A failed load: beside the last numbers when there are some, otherwise in their place. */
export function LoadError({ error, stale, retry }: { error: string; stale: boolean; retry: () => void }) {
  if (!error) return null;
  return stale ? (
    <p className="an-error error-message" role="alert">
      {error} Showing the last numbers that loaded.
    </p>
  ) : (
    <section className="panel an-empty" role="alert">
      <h2>These numbers could not be loaded</h2>
      <p className="an-empty-text">{error}</p>
      <button type="button" onClick={retry}>
        Try again
      </button>
    </section>
  );
}

/** For a scope where nothing was ever counted: what is missing, and where to do it. */
export function SetUp({ apps, app, navigate }: Pick<AnalyticsPageProps, "apps" | "app" | "navigate">) {
  const one = apps.find((a) => a.id === app),
    open = (text: string) => (
      <button type="button" className="primary" onClick={() => navigate("apps", app)}>
        {text}
      </button>
    );
  const first = apps.filter((a) => appState(a) === "waiting");
  if (!one && first.length)
    return (
      <EmptyState title={firstVisit(first)} action={open("Open settings")}>
        {first.some((a) => isBuiltinApp(a.id)) && <p>Built-in apps send visits only when someone turns on Count visits in the app.</p>}
        {first.some((a) => !isBuiltinApp(a.id)) && <p>For a website, paste its script tag into its pages, then open one of them.</p>}
      </EmptyState>
    );
  if (!one)
    return (
      <EmptyState title="No visits yet" action={open(apps.length ? "Set up an app" : "Add an app")}>
        <p>Check the hostname and collection settings. Built-in apps also require someone to enable Count visits in the app.</p>
      </EmptyState>
    );
  if (!one.hosts.length)
    return (
      <EmptyState title={`Add a hostname to ${one.name}`} action={open("Add hostname")}>
        <p>Glimpse counts visits only from hostnames you list. {one.name} has none yet.</p>
      </EmptyState>
    );
  if (!one.collecting)
    return (
      <EmptyState title={`Collection is off for ${one.name}`} action={open("Open Apps")}>
        <p>Turn it on to start counting visits.</p>
      </EmptyState>
    );
  if (isBuiltinApp(one.id))
    return appState(one) === "off" ? (
      <EmptyState title={`${one.name} counts no app pageviews`} action={open("Choose what to count")}>
        <p>Check the visit policy and page rules. Ask first blocks even opted-in views.</p>
      </EmptyState>
    ) : (
      <EmptyState title="Waiting for the first visit" action={open("View visit settings")}>
        <p>Visits from {one.hosts[0]} require someone to opt in at {visitSetting[one.id]}. This page updates by itself.</p>
      </EmptyState>
    );
  if (!sendsAnything(one.policy))
    return (
      <EmptyState title={`${one.name} counts nothing yet`} action={open("Choose what to count")}>
        <p>Everything is switched off for this app. Choose what its website may send.</p>
      </EmptyState>
    );
  return (
    <EmptyState title="Waiting for the first visit" action={open("Get the install snippet")}>
      <p>
        Paste the script tag into the pages of {one.hosts[0]}, then open it once. This page updates by itself.
      </p>
    </EmptyState>
  );
}

export const measured = (now: number | null, before: number | null | undefined, format: (v: number) => string, options?: Parameters<typeof change>[2]) => {
  const value = now === null ? "—" : format(now),
    earlier = before === null || before === undefined ? undefined : format(before),
    moved = change(now, before, options);
  return { value, change: moved && value === earlier ? sameFigure : moved, before: earlier };
};
