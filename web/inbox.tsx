// The Issues page: the inbox of grouped problems from connected sources, with triage actions, and
// the apps' own diagnostics under it.
import "./inbox.css";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { BUILTIN_APPS, isBuiltinApp } from "../src/contract";
import type { Category, Severity } from "../src/sources/model";
import { appName, number, type Loaded } from "./data";
import { Diagnostics } from "./diagnostics";
import { FilterBar, focusFilters, type ActiveFilter, type FilterField, type FilterOption } from "./filters";
import { useLoader, useQueryParam, useUrlState, writeSearch, type HistoryMode } from "./hooks";
import { issueApps, type Issue, type IssueFilter, type IssueList, type IssuesClient, type IssueStatus } from "./issues-api";
import { capitalize, label } from "./labels";
import { inScope } from "./scope";
import { SortHeader, sortRows, useUrlSort, type Sort, type Sortable } from "./table";
import { HeaderControls, Skeleton } from "./ui";

type Tab = IssueFilter["status"];
const tabs = [
  ["active", "Active"],
  ["resolved", "Resolved"],
  ["ignored", "Ignored"],
] as const satisfies readonly [Tab, string][];
const severityLabel: Record<Severity, string> = { critical: "Critical", warning: "Warning", info: "Info" };
const categoryLabel: Record<Category, string> = {
  error: "Errors",
  security: "Security",
  deploy: "Deploys",
  availability: "Availability",
  other: "Other",
};
const statusLabel: Record<IssueStatus, string> = {
  open: "Reopened",
  acknowledged: "Acknowledged",
  resolved: "Resolved",
  ignored: "Ignored",
};
const actionLabel: Record<IssueStatus, string> = {
  open: "Reopen",
  acknowledged: "Acknowledge",
  resolved: "Resolve",
  ignored: "Ignore",
};
const actions: Record<IssueStatus, IssueStatus[]> = {
  open: ["acknowledged", "resolved", "ignored"],
  acknowledged: ["resolved", "ignored", "open"],
  resolved: ["open"],
  ignored: ["open"],
};
/** The actions that finish a row without opening it. */
const quickActions = (status: IssueStatus) => (actions[status].includes("resolved") ? (["resolved", "ignored"] as const) : (["open"] as const));

/** "now", "40 min", "5 h" or "3 d" since an ISO time. */
export function ago(iso: string, now = Date.now()): string {
  const minutes = Math.max(0, (now - Date.parse(iso)) / 60000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${Math.floor(minutes)} min`;
  if (minutes < 48 * 60) return `${Math.floor(minutes / 60)} h`;
  return `${Math.floor(minutes / 1440)} d`;
}
const utc = (iso: string) => `${iso.slice(0, 16).replace("T", " ")} UTC`;

// Filters. Each field is one key in the URL with its values separated by commas.
const valueOf: Record<string, (issue: Issue) => string | null> = {
  severity: (i) => i.severity,
  category: (i) => i.category,
  service: (i) => i.service,
};
function valuesOf(field: string, issue: Issue): string[] {
  if (field === "apps") return issueApps(issue);
  const value = valueOf[field]?.(issue);
  return value ? [value] : [];
}
const allowed: Record<string, (value: string) => boolean> = {
  apps: isBuiltinApp,
  severity: (v) => Object.hasOwn(severityLabel, v),
  category: (v) => Object.hasOwn(categoryLabel, v),
  // A Worker's name, or whatever a source calls itself.
  service: (v) => v !== "" && v.length <= 100,
};
const unescaped = (value: string) => value.replace(/%2C/gi, ",").replace(/%25/g, "%");

/** The filters in a query string, in its order. Values that no issue can have are left out. */
export function readIssueFilters(search: string): ActiveFilter[] {
  const found: ActiveFilter[] = [];
  for (const [field, text] of new URLSearchParams(search)) {
    if (!Object.hasOwn(allowed, field) || found.some((f) => f.field === field)) continue;
    const values = [...new Set(text.split(",").map(unescaped))].filter(allowed[field]!);
    if (values.length) found.push({ field, values });
  }
  return found;
}
/** The query string with these filters in place of the ones it had. */
export function issueFiltersSearch(filters: ActiveFilter[], search: string): string {
  const query = new URLSearchParams(search);
  for (const field of Object.keys(allowed)) query.delete(field);
  for (const { field, values } of filters) query.set(field, values.map((v) => v.replace(/%/g, "%25").replace(/,/g, "%2C")).join(","));
  return `?${query}`;
}
export const readTab = (text: string): Tab => tabs.find(([id]) => id === text)?.[0] ?? "active";

/** Issues that pass every filter and have every word in their title, service or error type. */
export function findIssues(issues: Issue[], filters: ActiveFilter[], text = ""): Issue[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  return issues.filter((issue) => {
    const said = [issue.title, issue.service, issue.detail.errorType].map((t) => t?.toLowerCase() ?? "");
    return (
      filters.every((f) => valuesOf(f.field, issue).some((v) => f.values.includes(v))) &&
      words.every((word) => said.some((t) => t.includes(word)))
    );
  });
}
/** How many issues have each value of a field, most first. */
export function countIssues(issues: Issue[], field: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const issue of issues) {
    for (const value of valuesOf(field, issue)) counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return new Map([...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])));
}

const weight: Record<string, number> = { critical: 3, warning: 2, info: 1 };
const columns: Record<string, (issue: Issue) => Sortable> = {
  severity: (i) => weight[i.severity],
  issue: (i) => i.title,
  occurrences: (i) => i.occurrences,
  seen: (i) => Date.parse(i.last_seen),
};
const worstFirst: Sort = { key: "severity", dir: "desc" };
/** The server lists the worst first, then the latest, and equal rows keep that order. */
export const sortIssues = (issues: Issue[], sort: Sort = worstFirst) => sortRows(issues, sort, columns);

const inTab = (tab: Tab, status: IssueStatus) => (tab === "active" ? status === "open" || status === "acknowledged" : status === tab);
const tabCount = (counts: IssueList["counts"], tab: Tab) => (tab === "active" ? counts.open + counts.acknowledged : counts[tab]);
/** The list after a status change: the issue stays only in a tab it still belongs to. */
export function moved({ issues, counts }: IssueList, tab: Tab, id: string, status: IssueStatus): IssueList {
  const issue = issues.find((i) => i.id === id);
  if (!issue || issue.status === status) return { issues, counts };
  return {
    counts: { ...counts, [issue.status]: counts[issue.status] - 1, [status]: counts[status] + 1 },
    issues: inTab(tab, status) ? issues.map((i) => (i === issue ? { ...i, status } : i)) : issues.filter((i) => i !== issue),
  };
}

const paths: Partial<Record<IssueStatus, string>> = {
  resolved: "m5 12.5 4.5 4.5L19 7.5",
  ignored: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16M6.4 6.4l11.2 11.2",
  open: "M9 5 4.5 9.5 9 14M4.5 9.5H14a5 5 0 0 1 0 10h-3",
};

function Detail({
  client,
  issue,
  id,
  busy,
  onAct,
}: {
  client: IssuesClient;
  issue: Issue;
  id: string;
  busy: boolean;
  onAct: (status: IssueStatus, note?: string) => void;
}) {
  const [note, setNote] = useState("");
  const { data, error } = useLoader((signal) => client.get(issue.id, signal), [issue.id, issue.status, issue.occurrences, client], {
    errorMessage: (e) => (e instanceof Error ? e.message : "Activity unavailable"),
  });
  return (
    <div className="issue-detail" id={id}>
      <div className="issue-facts">
        <dl>
          {issue.detail.errorType && (
            <div>
              <dt>Error</dt>
              <dd>{issue.detail.errorType}</dd>
            </div>
          )}
          <div>
            <dt>First seen</dt>
            <dd>{utc(issue.first_seen)}</dd>
          </div>
          <div>
            <dt>Last seen</dt>
            <dd>{utc(issue.last_seen)}</dd>
          </div>
        </dl>
        {issue.detail.frames?.length ? (
          <ol className="frames" aria-label="Stack frames">
            {issue.detail.frames.map((f, i) => (
              <li key={i}>
                <code>{f}</code>
              </li>
            ))}
          </ol>
        ) : null}
        {issue.note && (
          <p className="issue-note">
            <span className="muted">Note: </span>
            {issue.note}
          </p>
        )}
      </div>
      <div className="issue-side">
        <div className="issue-actions">
          {actions[issue.status].map((status) => (
            <button key={status} type="button" aria-disabled={busy || undefined} onClick={() => onAct(status, note.trim() || undefined)}>
              {actionLabel[status]}
            </button>
          ))}
          {issue.url && (
            <a className="button-link" href={issue.url} target="_blank" rel="noreferrer">
              Cloudflare <span aria-hidden="true">↗</span>
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          )}
        </div>
        <input
          className="note-input"
          aria-label="Note, saved with the action"
          placeholder="Add a note to the action"
          maxLength={500}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        {error ? (
          <p className="error-message small">{error}</p>
        ) : (
          <ol className="activity" aria-label="Activity">
            {data?.activity.slice(0, 5).map((a, i) => (
              <li key={i}>
                <span>{capitalize(a.kind)}</span>
                <time className="muted" dateTime={a.at} title={utc(a.at)}>
                  {ago(a.at)}
                </time>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}

function Row({
  client,
  issue,
  named,
  open,
  busy,
  onToggle,
  onAct,
}: {
  client: IssuesClient;
  issue: Issue;
  /** Say which app it is about. */
  named: boolean;
  open: boolean;
  busy: boolean;
  onToggle: () => void;
  onAct: (status: IssueStatus, note?: string) => void;
}) {
  const age = ago(issue.last_seen),
    detail = `detail-${issue.id}`;
  return (
    <li className={open ? "is-open" : undefined}>
      <div className="issue-line">
        <button type="button" className="issue-row" data-issue={issue.id} aria-expanded={open} aria-controls={open ? detail : undefined} onClick={onToggle}>
          <span className={`severity ${issue.severity}`}>{label(severityLabel, issue.severity)}</span>
          <span className="issue-title">
            <strong title={issue.title}>{issue.title}</strong>
            <span className="issue-where">
              {issue.status === "acknowledged" && <span className="badge">Acknowledged</span>}
              {named && issue.app && (
                <span className="issue-app">
                  <i className={`swatch ${issue.app}`} aria-hidden="true" />
                  {appName(issue.app)}
                </span>
              )}
              {issue.detail.affectedApps && (
                <span>{["Shared across Workers", ...issueApps(issue).map(appName)].join(" · ")}</span>
              )}
              {issue.service && <span>{issue.service}</span>}
              {issue.category !== "error" && <span>{label(categoryLabel, issue.category)}</span>}
            </span>
          </span>
          <span className="issue-count numeric">
            {number(issue.occurrences)}
            <span className="issue-unit">{issue.occurrences === 1 ? " time" : " times"}</span>
          </span>
          <span className="issue-age numeric">
            {age}
            {age !== "now" && <span className="issue-unit"> ago</span>}
          </span>
        </button>
        <span className="issue-quick">
          {!open &&
            quickActions(issue.status).map((status) => (
              <button
                key={status}
                type="button"
                title={actionLabel[status]}
                aria-label={`${actionLabel[status]}: ${issue.title}`}
                aria-disabled={busy || undefined}
                onClick={() => onAct(status)}
              >
                <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
                  <path d={paths[status]} />
                </svg>
              </button>
            ))}
        </span>
      </div>
      {open && <Detail client={client} issue={issue} id={detail} busy={busy} onAct={onAct} />}
    </li>
  );
}

/** Rows shown before "Show all". A few more than this are shown at once instead of hidden. */
const FIRST_ROWS = 12;

export function Inbox({
  client,
  app,
  filters,
  setFilters,
  revision = 0,
  onConnect,
}: {
  client: IssuesClient;
  app: string;
  filters: ActiveFilter[];
  setFilters: (filters: ActiveFilter[], mode: HistoryMode) => void;
  /** Changes when the page's Refresh is pressed. */
  revision?: number;
  onConnect: () => void;
}) {
  const [statusText, setStatus] = useQueryParam("status", "active"),
    status = readTab(statusText),
    [text, setText] = useQueryParam("q", ""),
    [sort, setSort] = useUrlSort(Object.keys(columns), worstFirst),
    [open, setOpen] = useState<string | null>(null),
    [all, setAll] = useState(false),
    // The issues that are being saved.
    [busy, setBusy] = useState<ReadonlySet<string>>(new Set()),
    // The last change, which can be undone, or why it was not saved.
    [notice, setNotice] = useState<{ issue: Issue; to: IssueStatus } | { failed: string } | null>(null),
    root = useRef<HTMLElement>(null),
    returning = useRef("");

  /** The server takes one app and one category; everything else is narrowed here. */
  const request = (by: ActiveFilter[]): IssueFilter => {
      const only = (field: string) => {
        const values = by.find((f) => f.field === field)?.values;
        return values?.length === 1 ? values[0] : undefined;
      };
      return { status, app: app === "all" ? (only("apps") ?? "all") : app, category: only("category") ?? "" };
    },
    asked = JSON.stringify(request(filters));
  const list = useLoader(
      (signal) =>
        Promise.all([client.list(request(filters), signal), client.sources(signal)]).then(([l, s]) => ({
          ...l,
          asked,
          tab: status,
          connected: s.sources.length > 0,
        })),
      [client, asked, revision],
      { errorMessage: (e) => (e instanceof Error ? e.message : "Issues unavailable") },
    ),
    data = list.data,
    rows = data ? sortIssues(findIssues(data.issues, filters, text), sort) : [],
    shown = all || rows.length <= FIRST_ROWS + 3 ? rows : rows.slice(0, FIRST_ROWS),
    narrowed = filters.length > 0 || text.trim() !== "",
    total = data ? tabCount(data.counts, data.tab) : 0,
    // The server stops at its limit, the least severe and oldest left out.
    cut = !!data && data.issues.length < total,
    quiet = !!data && !rows.length && !narrowed,
    // The chosen tab could not be loaded, so what there is belongs to another one.
    unread = !!list.error && !!data && data.tab !== status;

  const fields: FilterField[] = [
    ...(app === "all" ? [{ id: "apps", label: "App", valueLabel: appName }] : []),
    { id: "severity", label: "Severity", valueLabel: (v: string) => label(severityLabel, v) },
    { id: "category", label: "Category", valueLabel: (v: string) => label(categoryLabel, v) },
    { id: "service", label: "Service" },
  ].map((field) => ({
    ...field,
    note: cut ? "Counts cover only the issues that are loaded." : undefined,
    // Counted under the other filters: what choosing a value would leave.
    options: async (signal) => {
      const others = filters.filter((f) => f.field !== field.id),
        counts = countIssues(findIssues((await client.list(request(others), signal)).issues, others, text), field.id),
        // Apps and severities are few and known, so those without an issue are offered as well.
        values = field.id === "apps" ? BUILTIN_APPS : field.id === "severity" ? Object.keys(severityLabel) : counts.keys();
      return [...values].map(
        (value): FilterOption => ({
          value,
          label: field.valueLabel?.(value) ?? value,
          count: counts.get(value) ?? 0,
          mark: field.id === "apps" && <i className={`swatch ${value}`} aria-hidden="true" />,
        }),
      );
    },
  }));

  const rowButtons = () => [...root.current!.querySelectorAll<HTMLElement>(".issue-row")],
    rowButton = (id: string) => rowButtons().find((b) => b.dataset.issue === id);
  const save = async (id: string, to: IssueStatus, note?: string) => {
    setBusy((now) => new Set(now).add(id));
    setNotice(null);
    try {
      await client.update(id, to, note);
      return true;
    } catch (e) {
      setNotice({ failed: `The change was not saved. ${e instanceof Error ? e.message : ""}`.trim() });
      return false;
    } finally {
      setBusy((now) => new Set([...now].filter((b) => b !== id)));
    }
  };
  const act = async (issue: Issue, to: IssueStatus, note?: string) => {
    if (busy.has(issue.id) || !data || !(await save(issue.id, to, note))) return;
    const leaves = !inTab(data.tab, to),
      buttons = rowButtons(),
      row = rowButton(issue.id),
      at = row ? buttons.indexOf(row) : -1;
    // The row, or the button that was pressed, is about to go. Focus moves on to the next issue
    // first, unless it is already somewhere else.
    if (row?.closest("li")!.contains(document.activeElement))
      (leaves ? (buttons[at + 1] ?? buttons[at - 1] ?? root.current!.querySelector<HTMLElement>("[aria-pressed=true]")) : row)?.focus();
    if (leaves) setOpen((now) => (now === issue.id ? null : now));
    list.setData((now) => now && { ...now, ...moved(now, now.tab, issue.id, to) });
    // Several can be saved at once: a failure stays when another one succeeds after it.
    setNotice((now) => (now && "failed" in now ? now : { issue, to }));
    list.refresh();
  };
  const undo = async (issue: Issue) => {
    if (busy.has(issue.id) || !(await save(issue.id, issue.status))) return;
    returning.current = issue.id;
    list.setData((now) => now && { ...now, ...moved(now, now.tab, issue.id, issue.status) });
    list.refresh();
  };
  // An issue brought back takes the focus that its Undo button had.
  useEffect(() => {
    const row = returning.current && rowButton(returning.current);
    if (!row) return;
    returning.current = "";
    if (document.activeElement === document.body) row.focus();
  }, [data]);

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape" && open) {
      rowButton(open)?.focus();
      setOpen(null);
      return;
    }
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key],
      buttons = rowButtons(),
      at = buttons.indexOf(e.target as HTMLElement);
    if (!step || at < 0) return;
    e.preventDefault();
    buttons[at + step]?.focus();
  };
  const clear = () => {
    // The new history entry comes first: Back then brings the search back with the filters.
    setFilters([], "push");
    setText("");
    focusFilters();
  };
  const some = !!data && rows.length < data.issues.length,
    found = data && narrowed && !list.loading ? `${number(rows.length)}${some ? ` of ${number(data.issues.length)}` : ""} match` : "";
  return (
    <section className="panel inbox-panel" aria-labelledby="inbox-title" ref={root}>
      {/* With one app and nothing in the list there is nothing to filter. */}
      {(app === "all" || filters.length > 0 || !quiet) && (
        <HeaderControls>
          <FilterBar fields={fields} active={filters} onChange={setFilters} />
        </HeaderControls>
      )}
      <div className="inbox-head">
        <h2 id="inbox-title">Inbox</h2>
        <span className="muted small inbox-dates">All dates</span>
        <span className="segmented" role="group" aria-label="Status">
          {tabs.map(([id, name]) => (
            <button
              key={id}
              type="button"
              aria-pressed={status === id}
              onClick={() => {
                setStatus(id);
                setOpen(null);
                setNotice(null);
              }}
            >
              {name}
              {data && <span className="count">{number(tabCount(data.counts, id))}</span>}
            </button>
          ))}
        </span>
        {/* When every loaded issue matches, the count of the tab says so already. */}
        <span className={some ? "muted small" : "sr-only"} role="status">
          {found}
        </span>
        {quiet
          ? data.connected &&
            !unread && (
              <p className={data.tab === "active" ? "inbox-quiet all-clear" : "inbox-quiet muted"}>
                {data.tab === "active" ? (
                  <>
                    <span aria-hidden="true">✓</span> No open issues
                  </>
                ) : (
                  `Nothing ${data.tab}`
                )}
              </p>
            )
          : data && <input type="search" className="inbox-search" aria-label="Search issues" placeholder="Search issues" value={text} onChange={(e) => setText(e.target.value)} />}
      </div>
      {list.error && (
        <p className="error-message" role="alert">
          {list.error}
        </p>
      )}
      {!data && !list.error && <p className="muted small">Loading…</p>}
      {cut && !unread && (
        <p className="muted small">
          {number(total)} issues, of which the {number(data.issues.length)} most severe are loaded. Search, filters and order cover only those.
        </p>
      )}
      {quiet && !data.connected && !unread && (
        <div className="inbox-empty">
          <p className="muted">No issue source is connected yet.</p>
          <button type="button" className="primary" onClick={onConnect}>
            Connect Workers Issues
          </button>
        </div>
      )}
      {data && !rows.length && narrowed && !unread && (
        <p className="empty">
          No {data.tab} issues match.{" "}
          <button type="button" className="link-button inline" onClick={clear}>
            Clear filters and search
          </button>
        </p>
      )}
      {rows.length > 0 && !unread && (
        <div className={data?.asked === asked ? "inbox" : "inbox is-loading"}>
          <div className="issue-head">
            <div className="issue-columns" role="group" aria-label="Sort issues">
              <SortHeader as="span" id="severity" first="desc" sort={sort} onSort={setSort}>
                Severity
              </SortHeader>
              <SortHeader as="span" id="issue" sort={sort} onSort={setSort}>
                Issue
              </SortHeader>
              <SortHeader as="span" id="occurrences" numeric sort={sort} onSort={setSort}>
                Occurrences
              </SortHeader>
              <SortHeader as="span" id="seen" numeric sort={sort} onSort={setSort}>
                Last seen
              </SortHeader>
            </div>
            <span className="issue-quick" />
          </div>
          <ul onKeyDown={onKey}>
            {shown.map((issue) => (
              <Row
                key={issue.id}
                client={client}
                issue={issue}
                named={app === "all"}
                open={open === issue.id}
                busy={busy.has(issue.id)}
                onToggle={() => {
                  setOpen(open === issue.id ? null : issue.id);
                  setNotice(null);
                }}
                onAct={(to, note) => void act(issue, to, note)}
              />
            ))}
          </ul>
          {shown.length < rows.length && (
            <button
              type="button"
              className="link-button inbox-more"
              onClick={() => {
                // The button goes; the last row before the new ones keeps the place.
                rowButtons().at(-1)?.focus();
                setAll(true);
              }}
            >
              Show all {number(rows.length)}
            </button>
          )}
        </div>
      )}
      <div className="inbox-notice" role="status">
        {notice &&
          ("failed" in notice ? (
            <p className="error-message" role="alert">
              {notice.failed}
            </p>
          ) : (
            <>
              <p>
                {statusLabel[notice.to]}: <strong>{notice.issue.title}</strong>
              </p>
              <button type="button" className="link-button" onClick={() => void undo(notice.issue)}>
                Undo
              </button>
            </>
          ))}
      </div>
    </section>
  );
}

export function IssuesPage({
  client,
  data,
  loading,
  app,
  demo,
  revision,
  onConnect,
  onApp,
}: {
  /** Absent where the inbox is not available; the diagnostics do not depend on it. */
  client?: IssuesClient;
  data: Loaded | null;
  loading: boolean;
  app: string;
  demo: boolean;
  revision: number;
  onConnect: () => void;
  onApp: (app: string) => void;
}) {
  const [all, setAll] = useUrlState(() => readIssueFilters(location.search)),
    // Under one app a filter by another one would contradict it.
    filters = app === "all" ? all : all.filter((f) => f.field !== "apps"),
    chosen = filters.find((f) => f.field === "apps")?.values;
  return (
    <>
      {client && (
        <Inbox
          client={client}
          app={app}
          filters={filters}
          setFilters={(next, mode) => {
            setAll(next);
            writeSearch(issueFiltersSearch(next, location.search), mode);
          }}
          revision={revision}
          onConnect={onConnect}
        />
      )}
      {data ? (
        <Diagnostics data={data} apps={inScope(app).filter((a) => !chosen || chosen.includes(a))} demo={demo} onApp={onApp} />
      ) : (
        loading && <Skeleton label="Loading diagnostics…" />
      )}
    </>
  );
}
