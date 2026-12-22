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
import { useLoader, usePopover, type Loader } from "../hooks";
import { AppSwatch, LevelBadge } from "../ui";
import type { AnalyticsClient } from "./client";
import {
  change,
  countLabel,
  dimLabel,
  plural,
  rate,
  regionParts,
  sameFigure,
  share,
  toggleFilter,
  valueLabel,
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

/** "12 online now", with the pages they are on behind it. */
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
        <strong>{number(visitors)}</strong> online now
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

/**
 * The row above every analytics page: who is online, the active filters and which visitors the
 * page covers. It is always there, so adding a filter never moves the page. While something is
 * filtered it stays in view, so a click far down the page shows what it did and how to undo it.
 */
export function Toolbar({
  children,
  filters,
  setFilters,
  apps,
  level,
  hint,
  result,
}: {
  children?: ReactNode;
  filters: Filter[];
  setFilters: (filters: Filter[]) => void;
  apps: AppConfig[];
  level?: "basic" | "detailed";
  /** Shown while nothing is filtered. */
  hint?: string;
  /** What the filters leave, e.g. "388 visitors". */
  result?: string;
}) {
  const row = useRef<HTMLDivElement>(null),
    remove = (next: Filter[]) => {
      setFilters(next);
      // The pressed button disappears; keep the keyboard's place.
      row.current?.focus({ preventScroll: true });
    };
  return (
    <div className={filters.length ? "an-toolbar is-filtered" : "an-toolbar"}>
      <div className="an-toolbar-lead">
        {children}
        {level && <LevelBadge level={level} />}
      </div>
      <div className="an-filters" ref={row} tabIndex={-1} role="group" aria-label="Filters">
        {filters.length > 0 && result && <strong className="an-filters-result">{result}</strong>}
        {filters.map((f) => (
          <button
            key={f.dim}
            type="button"
            className="an-chip"
            aria-label={`Remove filter: ${dimLabel[f.dim]} is ${valueLabel(f.dim, f.value, apps)}`}
            title={valueLabel(f.dim, f.value, apps)}
            onClick={() => remove(filters.filter((o) => o !== f))}
          >
            <span className="an-chip-dim">{dimLabel[f.dim]}</span>
            <span className="an-chip-value">{valueLabel(f.dim, f.value, apps)}</span>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M7 7l10 10M17 7 7 17" />
            </svg>
          </button>
        ))}
        {filters.length > 1 && (
          <button type="button" className="link-button" onClick={() => remove([])}>
            Clear all
          </button>
        )}
        {!filters.length && hint && <span className="an-hint">{hint}</span>}
      </div>
    </div>
  );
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
}: {
  items: Metric[];
  selected?: string;
  onSelect?: (id: string) => void;
  label?: string;
}) {
  return (
    <div className={`an-metrics of-${items.length}`} role="group" aria-label={label}>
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
}: {
  dim: Dimension;
  rows: BreakdownRow[];
  /** The measure for the whole selection, for the share. */
  total: number;
  filters: Filter[];
  onFilter: (filter: Filter) => void;
  apps: AppConfig[];
  measure?: Measure;
}) {
  const most = Math.max(1, ...rows.map((r) => amount(r, measure)));
  return (
    <ol className="an-rows">
      {rows.map((r) => {
        const active = filters.some((f) => f.dim === dim && f.value === r.value),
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
              aria-label={`${text}: ${plural(n, measure.slice(0, -1))}, ${share(n, total)} of ${measure}. ${active ? "Remove filter" : "Filter by this"}`}
              title={text}
              onClick={() => onFilter({ dim, value: r.value })}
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
  query: Query;
  client: AnalyticsClient;
  filters: Filter[];
  setFilters: (filters: Filter[]) => void;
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
    // The server ranks by visitors; a list of visits is put in its own order.
    list = measure === "visits" ? [...rows(dim)].sort((a, b) => b.count - a.count) : rows(dim);
  const filter = (f: Filter) => setFilters(toggleFilter(filters, f));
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
          <RankRows dim={dim} rows={list} total={total} filters={filters} onFilter={filter} apps={apps} measure={measure} />
        </>
      ) : (
        <p className="empty an-card-empty">{(!filters.length && emptyText[dim]) || "Nothing in this selection."}</p>
      )}
      {note && list.length > 0 && <p className="an-note">{note}</p>}
      <div className="an-card-foot">
        {list.length > 0 && (
          <button type="button" className="link-button" onClick={() => setOpen(true)}>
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
          apps={apps}
          onClose={() => setOpen(false)}
          onFilter={filter}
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
  data,
  total,
  measure = "visitors",
  apps,
  filters,
  onPick,
}: {
  data: Breakdown;
  total: number;
  measure?: Measure;
  apps: AppConfig[];
  filters: Filter[];
  onPick: (filter: Filter) => void;
}) {
  const { dim } = data,
    bounce = dim !== "page" && dim !== "event",
    byVisits = measure === "visits",
    // The measure behind the share stands beside it and gives the order, as on the card.
    rows = byVisits ? [...data.rows].sort((a, b) => b.count - a.count) : data.rows,
    [first, last] = byVisits ? [countLabel(dim), "Visitors"] : ["Visitors", countLabel(dim)];
  return (
    <table className="an-table">
      <thead>
        <tr>
          <th scope="col">{dimLabel[dim]}</th>
          <th scope="col" className="numeric">
            {first}
          </th>
          <th scope="col" className="numeric">
            {dim === "event" ? "Conversion" : "Share"}
          </th>
          <th scope="col" className="numeric">
            {last}
          </th>
          {bounce && (
            <th scope="col" className="numeric an-optional">
              Bounce rate
            </th>
          )}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const app = dim === "app" ? apps.find((a) => a.id === r.value) : undefined;
          return (
            <tr key={r.value}>
              <td>
                <button
                  type="button"
                  className="an-cell-button"
                  aria-pressed={filters.some((f) => f.dim === dim && f.value === r.value)}
                  title="Filter by this"
                  onClick={() => onPick({ dim, value: r.value })}
                >
                  {app && <AppSwatch app={app} />}
                  {valueLabel(dim, r.value, apps)}
                </button>
              </td>
              <td className="numeric">{number(amount(r, measure))}</td>
              <td className="numeric muted">{share(amount(r, measure), total)}</td>
              <td className="numeric">{number(byVisits ? r.visitors : r.count)}</td>
              {bounce && <td className="numeric an-optional">{rate(r.bounceRate)}</td>}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function DetailDialog({
  title,
  tabs,
  initial,
  total,
  measure,
  note,
  query,
  client,
  apps,
  onClose,
  onFilter,
}: {
  title: string;
  tabs: Tab[];
  initial: Dimension;
  total: number;
  measure: Measure;
  note?: string;
  query: Query;
  client: AnalyticsClient;
  apps: AppConfig[];
  onClose: () => void;
  onFilter: (filter: Filter) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    heading = useRef<HTMLHeadingElement>(null),
    search = useRef<HTMLInputElement>(null),
    [dim, setDim] = useState(initial),
    [text, setText] = useState(""),
    id = useId();
  const list = useLoader((signal) => client.breakdown(query, dim, BREAKDOWN_MAX, signal), [client, query, dim], {
      errorMessage: failure,
    }),
    data = list.data?.dim === dim ? list.data : null,
    found = data ? searchRows(data.rows, dim, text, apps) : [];
  useEffect(() => {
    // showModal traps focus, marks the page inert and closes on Escape.
    dialog.current?.showModal();
    // It focuses the first control, a tab or Close. Typing should search; on touch screens the
    // keyboard would cover the list, so the heading takes focus there.
    (matchMedia("(pointer: coarse)").matches ? heading : search).current?.focus();
  }, []);
  const close = useCallback(() => dialog.current?.close(), []);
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
        <input
          ref={search}
          type="search"
          value={text}
          placeholder={`Search ${dimLabel[dim].toLowerCase()}`}
          aria-label={`Search ${dimLabel[dim].toLowerCase()}`}
          onChange={(e) => setText(e.target.value)}
        />
        <div className="an-dialog-list" tabIndex={0} role="region" aria-label={`${title}: all rows`}>
          {list.error ? (
            <p className="error-message" role="alert">
              {list.error}
            </p>
          ) : !data ? (
            <p className="empty" role="status">
              Loading…
            </p>
          ) : found.length ? (
            <DetailTable
              data={{ ...data, rows: found }}
              total={total}
              measure={measure}
              apps={apps}
              filters={query.filters}
              onPick={(f) => {
                onFilter(f);
                close();
              }}
            />
          ) : (
            <p className="empty">{text ? `Nothing matches “${text}”.` : "Nothing in this selection."}</p>
          )}
        </div>
        {note && <p className="muted small">{note}</p>}
        <p className="muted small" role="status">
          {data &&
            (text
              ? `${plural(found.length, "match", "matches")} in ${plural(data.rows.length, "row")}`
              : data.truncated
                ? `The first ${number(data.rows.length)} rows by visitors`
                : plural(data.rows.length, "row"))}
        </p>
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
  if (!one)
    return (
      <EmptyState title="No visits yet" action={open(apps.length ? "Set up an app" : "Add an app")}>
        <p>Add your site’s hostname, then paste one script tag into its pages.</p>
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
        Paste the script tag into the pages of {one.hosts[0]}, then open the site once. This page updates by itself.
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
