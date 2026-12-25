// Connections: where data comes from, and when each source last sent some.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { BUILTIN_APPS, type BuiltinApp } from "../src/contract";
import { shortDay } from "./charts";
import { appName, latestCensus, number, type Loaded } from "./data";
import { useLoader } from "./hooks";
import { ago } from "./inbox";
import type { IssuesClient, NewSecret, SourceRow } from "./issues-api";
import type { Navigate } from "./pages";
import "./settings.css";
import { SortHeader, sortRows, useUrlSort } from "./table";
import { Copy, HeaderActions, Panel } from "./ui";

type Connection = {
  id: string;
  name: string;
  /** What arrives, and how. */
  data: string;
  state: "live" | "idle" | "quiet" | "waiting" | "elsewhere";
  last: string;
  /** When the last data arrived, for sorting; null when that is unknown. */
  at: number | null;
  actions: ReactNode;
  /** A second line: something to know, or to change. */
  more?: ReactNode;
};
const columns = {
  name: (c: Connection) => c.name,
  last: (c: Connection) => c.at,
};

const planned = [
  ["Worker performance", "requests, errors and CPU time of each Worker"],
  ["Deployments", "deploy markers and failed Workers Builds"],
  ["GitHub", "failed Actions and Dependabot alerts"],
  ["Uptime checks", "regular requests to health endpoints"],
  ["Custom source", "any service, through a webhook with its own secret"],
] as const;

/** Daily data: the day it last arrived. Today and yesterday are as fresh as a daily total gets. */
function lastDay(day: string | undefined, today: string): Pick<Connection, "state" | "last" | "at"> {
  if (!day) return { state: "quiet", last: "None in 30 days", at: null };
  const at = Date.parse(day),
    age = (Date.parse(today) - at) / 86400_000;
  return { state: age <= 1 ? "live" : "idle", last: age <= 0 ? "Today" : age === 1 ? "Yesterday" : shortDay(day), at };
}

function Setup({ secret, onDone }: { secret: NewSecret; onDone: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), [secret]);
  return (
    <Panel
      title="Finish in Cloudflare"
      headingRef={heading}
      className="setup"
      note={
        <button type="button" className="quiet" onClick={onDone}>
          Done
        </button>
      }
    >
      <dl>
        <div>
          <dt>Webhook URL</dt>
          <dd>
            <Copy value={secret.url} label="webhook URL" />
          </dd>
        </div>
        <div>
          <dt>Secret, shown only now</dt>
          <dd>
            <Copy value={secret.secret} label="secret" />
          </dd>
        </div>
      </dl>
      <ol>
        <li>
          Open each Worker → <b>Issues</b> → <b>Automations</b> → <b>Add automation</b>, and choose a{" "}
          <b>Generic webhook</b> destination with this URL and secret.
        </li>
        <li>
          In Zero Trust → Access → Applications → Glimpse, add a <b>Bypass</b> policy for the path <code>/hooks/</code>.
          Glimpse checks the secret itself.
        </li>
        <li>
          Keep <code>observability.issues.enabled: true</code> in each Worker's Wrangler config.
        </li>
      </ol>
    </Panel>
  );
}

/** To the page that shows a connection's data. */
function PageLink({ page, of, onClick }: { page: string; of: string; onClick: () => void }) {
  return (
    <button type="button" className="link-button" onClick={onClick}>
      {page}
      <span className="sr-only"> of {of}</span>
    </button>
  );
}

/** Expects data for all apps and 30 days: the shell ignores the selected app and timeframe on this page. */
export function Sources({
  data,
  navigate,
  issues,
  demo = false,
}: {
  data: Loaded;
  navigate: Navigate;
  issues?: IssuesClient;
  demo?: boolean;
}) {
  const [sort, setSort] = useUrlSort(Object.keys(columns), { key: "name", dir: "asc" }),
    [secret, setSecret] = useState<NewSecret | null>(null),
    [managed, setManaged] = useState(""),
    [busy, setBusy] = useState(false),
    [failed, setFailed] = useState("");
  // Loaded again with the rest of the page.
  const webhooks = useLoader(async (signal) => (await issues?.sources(signal)) ?? null, [issues, data], {
      errorMessage: (e) => (e instanceof Error ? e.message : "Webhooks unavailable"),
    }),
    hooks = webhooks.data?.sources ?? [];
  const run = async (work: () => Promise<NewSecret | null>) => {
    setBusy(true);
    setFailed("");
    try {
      const made = await work();
      if (made) setSecret(made);
      setManaged("");
      webhooks.refresh();
    } catch (e) {
      setFailed(e instanceof Error ? e.message : "Change not saved");
    } finally {
      setBusy(false);
    }
  };

  const today = data.basic.range.to,
    webhook = (s: SourceRow): Connection => {
      const open = managed === s.id,
        unread = s.last_status === "unrecognised payload" && s.shape;
      return {
        id: s.id,
        name: s.name,
        data: `Worker errors and scans, by webhook · ${number(s.received)} received${s.rejected ? `, ${number(s.rejected)} rejected` : ""}`,
        state: !s.last_received ? "waiting" : s.last_status && !/^(ok|test)/.test(s.last_status) ? "quiet" : "live",
        last: s.last_received ? (ago(s.last_received) === "now" ? "Just now" : `${ago(s.last_received)} ago`) : "Waiting",
        at: s.last_received ? Date.parse(s.last_received) : null,
        actions: (
          <>
            <PageLink page="Issues" of={s.name} onClick={() => navigate("issues", "all")} />
            {!demo && (
              <button type="button" className="link-button" aria-expanded={open} onClick={() => setManaged(open ? "" : s.id)}>
                Manage<span className="sr-only"> {s.name}</span>
              </button>
            )}
          </>
        ),
        more: (open || unread) && (
          <>
            {s.last_status && (
              <p className="set-text">
                Last delivery: {s.last_status}
                {unread && (
                  <>
                    {" "}
                    with the keys <code>{(JSON.parse(unread) as string[]).slice(0, 12).join(", ")}</code>
                  </>
                )}
              </p>
            )}
            {open && (
              <div className="actions">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    if (confirm(`Replace the secret of ${s.name}? Deliveries are refused until Cloudflare has the new one.`))
                      void run(() => issues!.sourceAction(s.id, "rotate"));
                  }}
                >
                  New secret
                </button>
                <button
                  type="button"
                  className="danger"
                  disabled={busy}
                  onClick={() => {
                    if (confirm(`Remove ${s.name}? Deliveries stop being accepted; its issues stay.`))
                      void run(() => issues!.sourceAction(s.id, "delete"));
                  }}
                >
                  Remove
                </button>
              </div>
            )}
          </>
        ),
      };
    };
  const latest = (app: BuiltinApp) =>
      [...data.basic.rows, ...data.optional.rows].filter((r) => r.app === app).map((r) => r.day).sort().at(-1),
    connections: Connection[] = [
      ...BUILTIN_APPS.map((app): Connection => ({
        id: app,
        name: appName(app),
        data: "API totals and opted-in usage, by service binding",
        ...lastDay(latest(app), today),
        actions: <PageLink page="Usage" of={appName(app)} onClick={() => navigate("usage", app)} />,
      })),
      ...(["openzcad", "openzcad-stable"] as const).map((app): Connection => ({
        id: `${app}:cloud`,
        name: `${appName(app)} cloud`,
        data: "Account and storage totals, by service binding every hour",
        ...lastDay(latestCensus(data.optional.census, app)?.day, today),
        actions: <PageLink page="Storage" of={appName(app)} onClick={() => navigate("storage", app)} />,
      })),
      {
        id: "cloudflare",
        name: "Cloudflare",
        data: "Resource usage and billing, fetched every hour",
        state: "elsewhere",
        last: "See Costs",
        at: null,
        actions: <PageLink page="Costs" of="Cloudflare" onClick={() => navigate("costs", "all")} />,
      },
      ...hooks.map(webhook),
    ];
  return (
    <>
      {issues && !demo && (
        <HeaderActions>
          <button
            type="button"
            className={webhooks.data && !hooks.length ? "primary" : undefined}
            disabled={busy || !!webhooks.error}
            onClick={() => run(() => issues.createSource("cloudflare-issues", "Workers Issues"))}
          >
            {hooks.length ? "Add webhook" : "Connect Workers Issues"}
          </button>
        </HeaderActions>
      )}
      {secret && <Setup secret={secret} onDone={() => setSecret(null)} />}
      {failed && (
        <p className="error-message small" role="alert">
          {failed}
        </p>
      )}
      <section className="panel set-panel connections" aria-label="Connections">
        <div className="set-row set-head">
          <SortHeader as="span" id="name" sort={sort} onSort={setSort}>
            Connection
          </SortHeader>
          <span className="col-data">Data</span>
          <SortHeader as="span" id="last" sort={sort} onSort={setSort} first="desc">
            Last received
          </SortHeader>
        </div>
        <ul className="set-list">
          {sortRows(connections, sort, columns).map((c) => (
            <li key={c.id}>
              <div className="set-row">
                <strong className="set-name">{c.name}</strong>
                <span className="set-text col-data">{c.data}</span>
                <span className={`source-state ${c.state}`}>
                  <i aria-hidden="true" />
                  {c.last}
                </span>
                <span className="set-actions">{c.actions}</span>
              </div>
              {c.more && <div className="set-more">{c.more}</div>}
            </li>
          ))}
        </ul>
        {webhooks.error ? (
          <p className="set-note error-message small">Webhooks: {webhooks.error}</p>
        ) : (
          issues &&
          webhooks.data &&
          !hooks.length && (
            <p className="set-note muted small">Workers Issues is not connected, so the issue inbox stays empty.</p>
          )
        )}
      </section>
      <Panel
        title="Agent access"
        className="agents"
        note={<Copy value={demo ? "https://glimpse.esau.app/mcp" : `${location.origin}/mcp`} label="MCP URL" />}
      >
        <p className="muted small">
          MCP over Streamable HTTP, with sign-in through Cloudflare Access. Agents read traffic, health and issues, and can
          set an issue's status and note. They never get journeys or other opted-in visit details.
        </p>
      </Panel>
      <details className="panel more-panel planned">
        <summary>Planned connections</summary>
        <ul className="plain-list small">
          {(issues ? planned : [["Workers Issues", "grouped Worker errors and scans"] as const, ...planned]).map(([name, text]) => (
            <li key={name}>
              <b>{name}</b>: {text}
            </li>
          ))}
        </ul>
      </details>
    </>
  );
}
