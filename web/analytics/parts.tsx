// Pieces shared by the analytics pages: loading, filters, headline numbers, ranked lists.
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import {
  BREAKDOWN_LIMIT,
  BREAKDOWN_MAX,
  DETAILED_DIMENSIONS,
  type AppConfig,
  type Breakdown,
  type BreakdownRow,
  type Dimension,
  type Filter,
  type Live,
  type Query,
} from "../../src/analytics/contract";
import { number } from "../data";
import { useLoader, usePopover, useQueryParam, type HistoryMode, type Loader } from "../hooks";
import { SortHeader, sortRows, useLocalSort } from "../table";
import { AppSwatch, HeaderControls, LevelBadge } from "../ui";
import { appState, firstVisit } from "./apps/status";
import type { AnalyticsClient } from "./client";
import { filterNote } from "./filtering";
import {
  change,
  countLabel,
  dimLabel,
  isFilteredTo,
  isFull,
  plural,
  rate,
  regionParts,
  sameFigure,
  share,
  switched,
  toggleFilter,
  valueLabel,
  withValues,
  type Change,
} from "./format";
import type { AnalyticsPageProps } from "./props";

export const failure = (e: unknown) => (e instanceof Error ? e.message : "Analytics unavailable. Try Refresh.");
export const isDetailed = (dim: Dimension) => (DETAILED_DIMENSIONS as readonly string[]).includes(dim);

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
export function useQuery({ app, from, to, filters }: Pick<AnalyticsPageProps, "app" | "from" | "to" | "filters">): Query {
  const key = JSON.stringify([app, from, to, filters]);
  return useMemo(() => ({ app, from, to, filters }), [key]);
}

/** Whether charts draw the earlier period: one choice, kept in the URL. */
export function useCompare(): Compare {
  const [value, set] = useQueryParam("compare", "on");
  return { on: value !== "off", set: (on) => set(on ? "on" : "off") };
}
export type Compare = { on: boolean; set: (on: boolean) => void };

/** A box that says whether something is switched on; crossed where that leaves it out. */
export const Tick = ({ on, not = false }: { on: boolean; not?: boolean }) => (
  <svg className={["tick", on && "on", on && not && "not"].filter(Boolean).join(" ")} viewBox="0 0 16 16" aria-hidden="true">
    <rect x="1.5" y="1.5" width="13" height="13" rx="3.5" />
    {on && <path d={not ? "m5.2 5.2 5.6 5.6m0-5.6-5.6 5.6" : "m4.6 8.3 2.3 2.3 4.6-5"} />}
  </svg>
);

export const LIVE_POLL = 30_000;
/** Who is online, refreshed every 30 s while the tab is visible. Failures keep the last answer. */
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

/** Loads again once somebody is online: the first visit then shows without asking. */
export function useFirstArrival(waiting: boolean, live: Live | null, load: () => void) {
  useEffect(() => {
    if (waiting && live?.visitors) load();
  }, [waiting, live]);
}

function LiveList({ title, rows, name, most = 3 }: { title: string; rows: Live["pages"]; name: (value: string) => string; most?: number }) {
  return rows.length ? (
    <section>
      <h3>{title}</h3>
      <ul>
        {rows.slice(0, most).map((r) => (
          <li key={r.value}>
            <span title={name(r.value)}>{name(r.value)}</span>
            <span className="numeric">{number(r.visitors)}</span>
          </li>
        ))}
      </ul>
    </section>
  ) : null;
}

/** Said wherever pages of several apps share a list: "/" is every app's home page. */
export const SAME_PATHS = "The same path in different apps counts as one page. Choose an app to see only its own.";
export const mixesApps = (apps: AppConfig[], app: string) => app === "all" && apps.filter((a) => a.lastSeen).length > 1;

/** "12 online", with the pages they are on behind it. */
export function LiveNow({ live, count, mixed = false }: { live: Live | null; count: number | null; /** Pages of several apps are added up. */ mixed?: boolean }) {
  const [open, setOpen] = useState(false),
    root = useRef<HTMLDivElement>(null),
    trigger = useRef<HTMLButtonElement>(null),
    id = useId();
  const visitors = live?.visitors ?? count;
  usePopover(open, root, (escape) => {
    setOpen(false);
    if (escape) trigger.current?.focus();
  });
  if (visitors === null) return <span className="an-live" />;
  const text = (
    <>
      <i className={visitors ? "on" : undefined} aria-hidden="true" />
      <span>
        <strong>{number(visitors)}</strong> online
      </span>
    </>
  );
  // Nobody online: nothing to open.
  if (!visitors || !live) return <span className="an-live">{text}</span>;
  return (
    <div className="an-live-root" ref={root}>
      <button
        ref={trigger}
        type="button"
        className="an-live"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        {text}
        <svg className="an-chevron" viewBox="0 0 24 24" aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {open && (
        <div className="an-pop" id={id} role="region" aria-label="Online now">
          <LiveList title="Pages" rows={live.pages} most={5} name={(v) => v} />
          <LiveList title="Sources" rows={live.sources} name={(v) => v} />
          <LiveList title="Countries" rows={live.countries} name={(v) => valueLabel("country", v)} />
          <p className="muted small">Active in the last 5 minutes. Filters do not apply.{mixed && ` ${SAME_PATHS}`}</p>
        </div>
      )}
    </div>
  );
}

/** Beside the filters: who is online now, and which visitors the page covers. */
export const PageInfo = ({ level, ...live }: Parameters<typeof LiveNow>[0] & { level?: "basic" | "detailed" }) => (
  <HeaderControls>
    <LiveNow {...live} />
    {level && <LevelBadge level={level} />}
  </HeaderControls>
);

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
        return m.charted && onSelect ? (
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

/** What a list ranks and shares by. Opted-in lists count visits, because their total is known. */
export type Measure = "visitors" | "visits";
const amount = (row: BreakdownRow, measure: Measure) => (measure === "visits" ? row.count : row.visitors);

export function RankRows({
  dim,
  rows,
  total,
  filters,
  onFilter,
  apps,
  measure = "visitors",
  children,
}: {
  dim: Dimension;
  rows: BreakdownRow[];
  /** The measure for the whole selection, for the share. */
  total: number;
  filters: Filter[];
  onFilter: (value: string) => void;
  apps: AppConfig[];
  measure?: Measure;
  /** A last item, under the rows. */
  children?: ReactNode;
}) {
  const most = Math.max(1, ...rows.map((r) => amount(r, measure))),
    full = isFull(filters, dim);
  return (
    <ol className="an-rows">
      {rows.map((r) => {
        const active = isFilteredTo(filters, dim, r.value),
          n = amount(r, measure),
          text = valueLabel(dim, r.value, apps),
          region = dim === "region" ? regionParts(text) : null,
          app = dim === "app" ? apps.find((a) => a.id === r.value) : undefined;
        return (
          <li key={r.value}>
            <button
              type="button"
              className="an-row"
              aria-pressed={active}
              disabled={full && !active}
              aria-label={`${text}: ${plural(n, measure.slice(0, -1))}, ${share(n, total)} of ${measure}. ${active ? "Remove filter" : "Filter by this"}`}
              title={text}
              onClick={() => onFilter(r.value)}
            >
              <span className="an-row-main">
                <i className="an-bar" style={{ width: `${(n / most) * 100}%` }} />
                {app && <AppSwatch app={app} />}
                {region ? (
                  <>
                    <span className="an-row-label">{region[0]}</span>
                    <span className="an-row-code">{region[1]}</span>
                  </>
                ) : (
                  <span className="an-row-label">{text}</span>
                )}
              </span>
              <span className="numeric">{number(n)}</span>
              <span className="numeric muted">{share(n, total)}</span>
            </button>
          </li>
        );
      })}
      {children && <li>{children}</li>}
    </ol>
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
  campaign: "No campaigns yet. Add ?utm_campaign=name to links you share.",
  referrer: "No referring sites. These visits came directly.",
  event: "No events yet. Send one with glimpse('Signup').",
  version: "No versions yet. Set data-version on the script tag.",
};

export function RankCard({
  title,
  tabs,
  rows,
  total,
  query,
  client,
  filters,
  setFilters,
  apps,
  action,
  note,
  measure = "visitors",
}: {
  title: string;
  tabs: Tab[];
  rows: (dim: Dimension) => BreakdownRow[];
  total: number;
  /** What the rows and the total were counted under. */
  query: Query;
  client: AnalyticsClient;
  /** The filters as they are now: ahead of `query` while an answer is on its way. */
  filters: Filter[];
  setFilters: (filters: Filter[], mode?: HistoryMode) => void;
  apps: AppConfig[];
  /** Opposite "View all": a link to the page about this list. */
  action?: ReactNode;
  /** What to know before reading the list; also shown in its dialog. */
  note?: string;
  measure?: Measure;
}) {
  const [picked, setDim] = useState(tabs[0]!.dim),
    dim = tabs.some((t) => t.dim === picked) ? picked : tabs[0]!.dim,
    [open, setOpen] = useState(false),
    opener = useRef<HTMLButtonElement>(null),
    own = filters.find((f) => f.dim === dim),
    // The server ranks by visitors; a list of visits is put in its own order.
    list = measure === "visits" ? [...rows(dim)].sort((a, b) => b.count - a.count) : rows(dim);
  // A filtered list holds only what was chosen, so the way to the rest stands right below it.
  const more = own && (
    <button ref={opener} type="button" className="link-button an-add" onClick={() => setOpen(true)}>
      {own.not ? "Leave out" : "Add"} another {dimLabel[dim].toLowerCase()}
    </button>
  );
  return (
    <section className="panel an-card">
      <div className="an-card-head">
        <h2>{title}</h2>
        <Tabs tabs={tabs} dim={dim} onPick={setDim} label={`${title} by`} />
      </div>
      {list.length ? (
        <>
          <div className="an-row an-row-head" aria-hidden="true">
            <span>{dimLabel[dim]}</span>
            <span>{measure === "visits" ? "Visits" : "Visitors"}</span>
            <span>Share</span>
          </div>
          <RankRows
            dim={dim}
            rows={list}
            total={total}
            filters={filters}
            onFilter={(value) => setFilters(toggleFilter(filters, dim, value))}
            apps={apps}
            measure={measure}
          >
            {more}
          </RankRows>
        </>
      ) : (
        <div className="empty an-card-empty">
          <p>{(!filters.length && emptyText[dim]) || "Nothing in this selection."}</p>
          {more}
        </div>
      )}
      {note && list.length > 0 && <p className="an-note">{note}</p>}
      <div className="an-card-foot">
        {list.length > 0 && !own && (
          <button ref={opener} type="button" className="link-button" onClick={() => setOpen(true)}>
            {/* A short list is already complete; behind it are only further measures. */}
            {list.length < BREAKDOWN_LIMIT ? "Details" : "View all"}
            <span className="sr-only">: {title.toLowerCase()}</span>
          </button>
        )}
        {action}
      </div>
      {open && (
        <DetailDialog
          title={title}
          tabs={tabs}
          initial={dim}
          total={total}
          measure={measure}
          note={note}
          query={query}
          client={client}
          filters={filters}
          setFilters={setFilters}
          apps={apps}
          onClose={() => {
            setOpen(false);
            // The button that opened it may have given way to another one.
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
/**
 * The rows to choose from. Values in use that nothing in this selection has are listed too, with
 * their zero, so that they can be switched off. In a list that was cut they may just be further down.
 */
export const choices = ({ dim, rows, truncated }: Breakdown, chosen: string[]): BreakdownRow[] =>
  truncated
    ? rows
    : [
        ...chosen
          .filter((value) => !rows.some((r) => r.value === value))
          .map((value) => ({ value, visitors: 0, count: 0, ...(dim !== "page" && dim !== "event" && { bounceRate: null }) })),
        ...rows,
      ];

/**
 * Every row of a list with the list's own filter left out: what choosing another one would add.
 * Under that filter the card's total covers only the rows it chose, so theirs is asked for too.
 */
export async function everyRow(
  client: AnalyticsClient,
  query: Query,
  dim: Dimension,
  { total, measure }: { total: number; measure: Measure },
  signal?: AbortSignal,
): Promise<{ data: Breakdown; total: number }> {
  const open = { ...query, filters: withValues(query.filters, dim, []) },
    filtered = open.filters.length < query.filters.length;
  const [data, whole] = await Promise.all([client.breakdown(open, dim, BREAKDOWN_MAX, signal), filtered ? client.report(open, signal) : null]);
  return { data, total: !whole ? total : measure === "visits" ? whole.detailedVisits : whole.totals.visitors };
}

export function DetailTable({
  dim,
  rows: unsorted,
  total,
  measure = "visitors",
  apps,
  filters,
  onPick,
}: {
  dim: Dimension;
  rows: BreakdownRow[];
  total: number;
  measure?: Measure;
  apps: AppConfig[];
  filters: Filter[];
  onPick: (value: string) => void;
}) {
  const own = filters.find((f) => f.dim === dim),
    full = isFull(filters, dim),
    bounce = dim !== "page" && dim !== "event",
    byVisits = measure === "visits",
    // The measure behind the share stands beside it and gives the first order, as on the card.
    [first, last] = byVisits ? (["count", "visitors"] as const) : (["visitors", "count"] as const),
    heading = { visitors: "Visitors", count: countLabel(dim) },
    [sort, setSort] = useLocalSort({ key: first, dir: "desc" }),
    rows = sortRows(unsorted, sort, {
      name: (r) => valueLabel(dim, r.value, apps),
      visitors: (r) => r.visitors,
      count: (r) => r.count,
      bounce: (r) => r.bounceRate,
    }),
    column = { sort, onSort: setSort, numeric: true };
  return (
    <table className="an-table">
      <thead>
        <tr>
          <SortHeader id="name" sort={sort} onSort={setSort}>
            {dimLabel[dim]}
          </SortHeader>
          <SortHeader id={first} {...column}>
            {heading[first]}
          </SortHeader>
          <th scope="col" className="numeric">
            {dim === "event" ? "Conversion" : "Share"}
          </th>
          <SortHeader id={last} {...column} className="an-optional">
            {heading[last]}
          </SortHeader>
          {bounce && (
            <SortHeader id="bounce" {...column} className="an-optional">
              Bounce rate
            </SortHeader>
          )}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const app = dim === "app" ? apps.find((a) => a.id === r.value) : undefined,
            on = !!own?.values.includes(r.value),
            out = on && !!own?.not,
            locked = full && !on;
          return (
            // The whole row can be pressed; the button in it is for the keyboard and screen readers.
            <tr key={r.value} className={[out ? "is-left-out" : on && "is-chosen", locked && "is-locked"].filter(Boolean).join(" ") || undefined} onClick={locked ? undefined : () => onPick(r.value)}>
              <td>
                <button type="button" className="an-cell-button" aria-pressed={on} disabled={locked}>
                  <Tick on={on} not={out} />
                  {app && <AppSwatch app={app} />}
                  <span className="an-cell-label">{valueLabel(dim, r.value, apps)}</span>
                  {out && <span className="an-out">Left out</span>}
                </button>
              </td>
              <td className="numeric">{number(amount(r, measure))}</td>
              <td className="numeric muted">{share(amount(r, measure), total)}</td>
              <td className="numeric an-optional">{number(byVisits ? r.visitors : r.count)}</td>
              {bounce && <td className="numeric an-optional">{rate(r.bounceRate)}</td>}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** Every row of a card, to look up and to choose several from. A choice applies at once. */
function DetailDialog({
  title,
  tabs,
  initial,
  total,
  measure,
  note,
  query,
  client,
  filters,
  setFilters,
  apps,
  onClose,
}: {
  title: string;
  tabs: Tab[];
  initial: Dimension;
  total: number;
  measure: Measure;
  onClose: () => void;
} & Pick<Parameters<typeof RankCard>[0], "note" | "query" | "client" | "filters" | "setFilters" | "apps">) {
  const dialog = useRef<HTMLDialogElement>(null),
    heading = useRef<HTMLHeadingElement>(null),
    search = useRef<HTMLInputElement>(null),
    wrote = useRef<string | null>(null),
    [dim, setDim] = useState(initial),
    [text, setText] = useState(""),
    // "is not" can be chosen before there is a value to leave out.
    [leaving, setLeaving] = useState(false),
    id = useId();
  const own = filters.find((f) => f.dim === dim),
    chosen = own?.values ?? [],
    not = own ? !!own.not : leaving,
    // Choosing rows of this list does not change what is in it.
    open = useQuery({ ...query, filters: withValues(query.filters, dim, []) });
  const list = useLoader((signal) => everyRow(client, query, dim, { total, measure }, signal), [client, open, dim], { errorMessage: failure }),
    loaded = list.data?.data.dim === dim ? list.data : null,
    rows = loaded ? choices(loaded.data, chosen) : [],
    found = searchRows(rows, dim, text, apps);
  // Typing should search; on touch screens the keyboard would cover the list, so the heading takes
  // focus there.
  const start = () => (matchMedia("(pointer: coarse)").matches ? heading : search).current?.focus();
  useEffect(() => {
    // showModal traps focus, marks the page inert and closes on Escape. It focuses the first
    // control, a tab or Close.
    dialog.current?.showModal();
    start();
  }, []);
  const close = useCallback(() => dialog.current?.close(), []);
  // One opening is one step back in the browser, however many rows it changes. After such a step
  // the entry is another one, which must not be overwritten.
  const choose = (values: string[], leave = not) => {
    setFilters(withValues(filters, dim, values, leave), wrote.current === location.search ? "replace" : "push");
    wrote.current = location.search;
  };
  const turn = (leave: boolean) => {
    setLeaving(leave);
    if (own && leave !== not) choose(chosen, leave);
  };
  const name = dimLabel[dim],
    footnote = not && (dim === "page" || dim === "event") ? filterNote(dim) : note;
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
              setLeaving(false);
            }}
          />
          <button type="button" className="icon-link an-close" onClick={close}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
            <span className="sr-only">Close</span>
          </button>
        </div>
        <div className="an-dialog-find">
          <input
            ref={search}
            type="search"
            value={text}
            placeholder={`Search ${name.toLowerCase()}`}
            aria-label={`Search ${name.toLowerCase()}`}
            onChange={(e) => setText(e.target.value)}
          />
          <span className="an-condition">
            {name}
            <span className="segmented" role="group" aria-label="Condition">
              <button type="button" aria-pressed={!not} onClick={() => turn(false)}>
                is
              </button>
              <button type="button" aria-pressed={not} onClick={() => turn(true)}>
                is not
              </button>
            </span>
          </span>
        </div>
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
            <DetailTable
              dim={dim}
              rows={found}
              total={loaded.total}
              measure={measure}
              apps={apps}
              filters={filters}
              onPick={(value) => choose(switched(chosen, value))}
            />
          ) : (
            <p className="empty">{text ? `Nothing matches “${text}”.` : "Nothing in this selection."}</p>
          )}
        </div>
        {footnote && <p className="muted small">{footnote}</p>}
        <div className="an-dialog-foot">
          <p role="status">
            {chosen.length > 0 && (
              <strong>
                {number(chosen.length)} {not ? "left out" : "chosen"}
              </strong>
            )}{" "}
            <span className="muted small">
              {isFull(filters, dim)
                ? "That is as many as filters can hold."
                : loaded &&
                  (text
                    ? `${plural(found.length, "match", "matches")} in ${plural(rows.length, "row")}`
                    : loaded.data.truncated
                      ? `The first ${number(rows.length)} rows by visitors`
                      : plural(rows.length, "row"))}
            </span>
          </p>
          {chosen.length > 0 && (
            <button
              type="button"
              className="quiet"
              onClick={() => {
                choose([]);
                start();
              }}
            >
              Clear
            </button>
          )}
          <button type="button" className="primary" onClick={close}>
            Done
          </button>
        </div>
      </div>
    </dialog>
  );
}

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

/** For a scope that has never received a visit: what is missing, and where to do it. */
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
        <p>Paste each app’s script tag into its pages, then open one of them. This page updates by itself.</p>
      </EmptyState>
    );
  if (!one)
    return (
      <EmptyState title="No visits yet" action={open(apps.length ? "Set up an app" : "Add an app")}>
        <p>Add your app’s hostname, then paste one script tag into its pages.</p>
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
