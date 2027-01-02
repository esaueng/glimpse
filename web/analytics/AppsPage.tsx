// The app registry: what is measured, whether data arrives, and how to add another app.
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import type { AppConfig, Setup } from "../../src/analytics/contract";
import { isBuiltinApp } from "../../src/contract";
import { withBuiltins } from "../shell/nav";
import { SortHeader, sortRows, useUrlSort } from "../table";
import { AppSwatch, HeaderActions, Panel } from "../ui";
import { AddApp } from "./apps/AddApp";
import { AppEvents, linkNote } from "./apps/AppEvents";
import "./apps/apps.css";
import "../settings.css";
import { AppSettings } from "./apps/AppSettings";
import { Install } from "./apps/Install";
import { MissingSecret, NotCounted, refusedCount, UnknownHost } from "./apps/NotCounted";
import { PolicyEditor } from "./apps/PolicyEditor";
import { unsavedOf } from "./apps/draft";
import { appState, lastSeen, stateLabel, toApprove } from "./apps/status";
import { sends } from "./apps/words";
import { number } from "../data";
import type { AnalyticsPageProps } from "./props";

const collects = (app: AppConfig) => app.collecting && app.hosts.length > 0;
const columns = {
  name: (a: AppConfig) => a.name,
  host: (a: AppConfig) => a.hosts[0],
  level: (a: AppConfig) => (collects(a) ? sends(a.policy).rank : null),
  seen: (a: AppConfig) => (a.lastSeen ? Date.parse(a.lastSeen) : null),
};

/** What stands under "Last counted": when it was, or why there is none. */
function LastVisit({ app }: { app: AppConfig }) {
  const state = appState(app);
  if (!app.lastSeen && state !== "waiting") return <span className="muted">—</span>;
  return (
    <span className={`source-state ${state}`}>
      <i aria-hidden="true" />
      {state === "waiting" ? stateLabel.waiting : lastSeen(app)}
    </span>
  );
}

/** One part of an open app that shows its heading until it is wanted. */
function Part({ title, note, open, children }: { title: string; note?: string; open?: boolean; children: ReactNode }) {
  return (
    <details className="app-part" open={open}>
      <summary>
        <h3>{title}</h3>
        {note && <span className="muted small">{note}</span>}
      </summary>
      {children}
    </details>
  );
}

function AppDetail({
  app,
  notice,
  install,
  policy,
  link,
  settings,
}: {
  app: AppConfig;
  notice: ReactNode;
  install?: ReactNode;
  policy: ReactNode;
  /** What the app itself sends, for an app that has told what. */
  link?: ReactNode;
  settings: ReactNode;
}) {
  // What is needed first comes first and open. It then stays as it is, so that nothing jumps when
  // the hostname is saved or the first visit arrives.
  const [first] = useState((): "link" | "policy" | "install" | "settings" => (toApprove(app) || app.link?.unseen ? "link" : !app.hosts.length ? "settings" : appState(app) === "waiting" ? "install" : "policy")),
    refused = refusedCount(app);
  const parts = {
    install: install && (
      <Part title="Install" note={isBuiltinApp(app.id) ? "Count visits and the public notice" : "The code for your site, and what to tell visitors"} open={first === "install"}>
        {install}
      </Part>
    ),
    policy,
    link: link && app.link && (
      <Part title="From the app itself" note={linkNote(app.link)} open={first === "link"}>
        {link}
      </Part>
    ),
    refusals: app.hosts.length > 0 && (
      <Part
        title="Not counted"
        note={refused ? `${number(refused)} ${refused === 1 ? "message" : "messages"} in the last 7 days` : "Nothing in the last 7 days"}
      >
        <NotCounted app={app} />
      </Part>
    ),
    settings: (
      <Part title="Settings" note={`Hostnames, name, pause, key${app.builtin ? "" : " and deletion"}`} open={first === "settings"}>
        {settings}
      </Part>
    ),
  };
  const order = [first, ...(["policy", "link", "install", "refusals", "settings"] as const).filter((p) => p !== first)];
  return (
    <div className="app-detail">
      {notice}
      {order.map((part) => (
        <Fragment key={part}>{parts[part]}</Fragment>
      ))}
      {app.builtin && (
        <p className="muted small">
          {app.link
            ? `What the server of ${app.name} counts, such as requests and errors, arrives separately and does not depend on anything on this page.`
            : `Product and health data from ${app.name} arrives separately and does not depend on these settings.`}
        </p>
      )}
    </div>
  );
}

export function AppsPage({
  client,
  apps,
  navigate,
  onStatus,
  demo,
  selected,
  adding,
  setAdding,
  onApps,
}: Pick<AnalyticsPageProps, "client" | "apps" | "navigate" | "onStatus" | "demo"> & {
  /** App chosen in the switcher; its row starts open. */
  selected: string;
  adding: boolean;
  setAdding: (adding: boolean) => void;
  onApps: (apps: AppConfig[]) => void;
}) {
  const [open, setOpen] = useState<string | null>(selected === "all" ? null : selected),
    [added, setAdded] = useState<string | null>(null),
    [message, setMessage] = useState(""),
    [setup, setSetup] = useState<Setup | null>(null),
    [sort, setSort] = useUrlSort(Object.keys(columns), { key: "name", dir: "asc" });
  const addButton = useRef<HTMLButtonElement>(null),
    installHeading = useRef<HTMLHeadingElement>(null),
    // Forms and rows close with the button that was pressed in them; this is where focus goes on.
    next = useRef<"add" | "install" | null>(null);
  useEffect(() => {
    const target = next.current === "add" ? addButton.current : next.current === "install" ? installHeading.current : null;
    if (!target) return;
    next.current = null;
    target.focus();
  });
  useEffect(() => {
    // The shell read the registry when it started; bring "last seen" up to date.
    const controller = new AbortController();
    client.apps(controller.signal).then(
      (next) => {
        onApps(next);
        onStatus({ loading: false, error: "", receivedAt: new Date().toISOString() });
      },
      () => {},
    );
    client.setup(controller.signal).then(setSetup, () => {});
    return () => controller.abort();
  }, [client]);
  useEffect(() => {
    if (!adding) return;
    setAdded(null);
    setMessage("");
  }, [adding]);
  const fresh = apps.find((a) => a.id === added),
    replace = (app: AppConfig) => onApps(apps.map((a) => (a.id === app.id ? app : a))),
    unknownHost = (app: AppConfig) => <UnknownHost client={client} app={app} onChanged={replace} />,
    // Named as in the app switcher. What that lists beyond the registry cannot be set up yet.
    listed = withBuiltins(apps),
    registered = (app: AppConfig) => apps.some((a) => a.id === app.id),
    missing = listed.filter((a) => !registered(a)),
    // An entry made by hand before the migration that marks it as built in counts as one already.
    rows = listed.filter(registered).map((a) => ({ ...a, builtin: a.builtin || isBuiltinApp(a.id) })),
    header = (id: keyof typeof columns, label: string, first?: "desc") => (
      <SortHeader as="span" id={id} sort={sort} onSort={setSort} first={first} className={`col-${id}`}>
        {label}
      </SortHeader>
    );
  return (
    <>
      <HeaderActions>
        {!adding && (
          <button ref={addButton} type="button" className="primary" onClick={() => setAdding(true)}>
            Add app
          </button>
        )}
      </HeaderActions>
      {/* Outside the forms and rows, so it outlives the one it is about. */}
      <p className="apps-message" role="status">
        {message}
      </p>
      {setup && !setup.visitorSecret && <MissingSecret />}
      {adding && (
        <AddApp
          client={client}
          onCancel={() => {
            next.current = "add";
            setAdding(false);
          }}
          onAdded={(app) => {
            onApps([...apps, app]);
            setAdding(false);
            setAdded(app.id);
            setOpen(null);
            setMessage(`${app.name} was added. Next: add the code to your site.`);
            next.current = "install";
          }}
        />
      )}
      {fresh && (
        <Panel
          title={`Install Glimpse on ${fresh.name}`}
          className="add-app"
          headingRef={installHeading}
          note={
            <button
              type="button"
              className="quiet"
              onClick={() => {
                next.current = "add";
                setAdded(null);
                setMessage("");
              }}
            >
              Done
            </button>
          }
        >
          {unknownHost(fresh)}
          <Install
            client={client}
            app={fresh}
            onApps={onApps}
            onTraffic={() => navigate("traffic", fresh.id)}
            demo={demo}
          />
        </Panel>
      )}
      <section className="panel set-panel apps" aria-label="Apps">
        {!adding && !fresh && !apps.some((a) => a.hosts.length) && (
          <p className="set-note">
            <strong>Start with one website.</strong> Open an app and enter its hostname, or add an app.
            Built-in apps use their own Count visits switch. Other sites use a script.
          </p>
        )}
        <div className="set-row set-head">
          {header("name", "App")}
          {header("host", "Hostname")}
          {header("level", "Sends", "desc")}
          {header("seen", "Last counted", "desc")}
        </div>
        <ul className="set-list">
          {sortRows(rows, sort, columns).map((app) => {
            const expanded = open === app.id,
              // The form that would say so is closed.
              unsaved = !expanded && unsavedOf(client).has(app.id),
              approve = toApprove(app);
            return (
              <li key={app.id}>
                <h2>
                  <button
                    type="button"
                    className="set-row"
                    aria-expanded={expanded}
                    onClick={() => setOpen(expanded ? null : app.id)}
                  >
                    <span className="set-name">
                      <AppSwatch app={app} />
                      <strong>{app.name}</strong>
                    </span>
                    <span className="col-host">
                      {app.hosts.length > 1
                        ? `${app.hosts[0]} and ${app.hosts.length - 1} more`
                        : (app.hosts[0] ?? stateLabel.unset)}
                    </span>
                    <span className="col-level">
                      <span className="sr-only">Sends: </span>
                      {collects(app) ? (
                        <>
                          <span className="badge">{sends(app.policy).name}</span>
                          {/* A phone has room for two of these. What waits for a person matters more. */}
                          {app.pending && !unsaved && !approve && <span className="badge">Planned</span>}
                        </>
                      ) : (
                        <span className="muted small">{app.hosts.length ? stateLabel.paused : "Nothing yet"}</span>
                      )}
                      {approve && <span className="badge">{approve}</span>}
                      {unsaved && <span className="badge">Not saved</span>}
                    </span>
                    <span className="col-seen">
                      <span className="sr-only">Last counted: </span>
                      <LastVisit app={app} />
                    </span>
                    <svg className="chevron" viewBox="0 0 24 24" aria-hidden="true">
                      <path d="m6 9 6 6 6-6" />
                    </svg>
                  </button>
                </h2>
                {expanded && (
                  <AppDetail
                    app={app}
                    notice={app.id !== added && unknownHost(app)}
                    policy={
                      <PolicyEditor
                        client={client}
                        app={app}
                        secret={setup?.visitorSecret ?? true}
                        onChanged={replace}
                        onApps={onApps}
                      />
                    }
                    link={app.link && <AppEvents client={client} app={app} link={app.link} onChanged={replace} onApps={onApps} />}
                    install={
                      app.hosts.length > 0 &&
                      app.id !== added && (
                        <Install
                          client={client}
                          app={app}
                          onApps={onApps}
                          onTraffic={() => navigate("traffic", app.id)}
                          demo={demo}
                        />
                      )
                    }
                    settings={
                      <AppSettings
                        client={client}
                        app={app}
                        onChanged={replace}
                        onDeleted={() => {
                          unsavedOf(client).delete(app.id);
                          setOpen(null);
                          if (selected === app.id) navigate("apps", "all");
                          onApps(apps.filter((a) => a.id !== app.id));
                          if (added === app.id) setAdded(null);
                          setMessage(`${app.name} and its totals were deleted.`);
                          next.current = "add";
                        }}
                      />
                    }
                  />
                )}
              </li>
            );
          })}
        </ul>
        {missing.length > 0 && (
          <p className="set-note muted small">
            {missing.map((a) => a.name).join(", ")} can collect website visits once the migration{" "}
            <code>0010_openzcad_stable_app.sql</code> is applied. Its service data already works.
          </p>
        )}
      </section>
    </>
  );
}
