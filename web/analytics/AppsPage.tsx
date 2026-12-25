// The app registry: what is measured, whether data arrives, and how to add another app.
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { AppConfig } from "../../src/analytics/contract";
import { isBuiltinApp } from "../../src/contract";
import { withBuiltins } from "../shell/nav";
import { SortHeader, sortRows, useUrlSort } from "../table";
import { AppSwatch, HeaderActions, levels, Panel } from "../ui";
import { AddApp } from "./apps/AddApp";
import "./apps/apps.css";
import "../settings.css";
import { AppSettings } from "./apps/AppSettings";
import { Install } from "./apps/Install";
import { appState, lastSeen, stateLabel } from "./apps/status";
import type { AnalyticsPageProps } from "./props";

const collects = (app: AppConfig) => app.collecting && app.hosts.length > 0;
const columns = {
  name: (a: AppConfig) => a.name,
  host: (a: AppConfig) => a.hosts[0],
  level: (a: AppConfig) => (collects(a) ? +a.detailed : null),
  seen: (a: AppConfig) => (a.lastSeen ? Date.parse(a.lastSeen) : null),
};

/** What stands under "Last visit": when it was, or why there is none. */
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

function AppDetail({
  app,
  install,
  settings,
}: {
  app: AppConfig;
  install?: ReactNode;
  settings: ReactNode;
}) {
  // Needed first until a visit arrives. It then stays as it is, so that the news is seen.
  const [waiting] = useState(!app.lastSeen);
  return (
    <div className="app-detail">
      {install && (
        <details className="more" open={waiting}>
          <summary>Install code</summary>
          {install}
        </details>
      )}
      {settings}
      {app.builtin && (
        <p className="muted small">
          Product and health data from {app.name} arrives separately and does not depend on these settings.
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
}: AnalyticsPageProps & {
  /** App chosen in the switcher; its row starts open. */
  selected: string;
  adding: boolean;
  setAdding: (adding: boolean) => void;
  onApps: (apps: AppConfig[]) => void;
}) {
  const [open, setOpen] = useState<string | null>(selected === "all" ? null : selected),
    [added, setAdded] = useState<string | null>(null),
    [message, setMessage] = useState(""),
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
    return () => controller.abort();
  }, [client]);
  useEffect(() => {
    if (!adding) return;
    setAdded(null);
    setMessage("");
  }, [adding]);
  const fresh = apps.find((a) => a.id === added),
    replace = (app: AppConfig) => onApps(apps.map((a) => (a.id === app.id ? app : a))),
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
            setMessage(`${app.name} was added. Next: install the snippet.`);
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
            <strong>Start with one website.</strong> Open an app and enter its hostname, or add an app. You then get
            one line of code to paste into the site.
          </p>
        )}
        <div className="set-row set-head">
          {header("name", "App")}
          {header("host", "Hostname")}
          {header("level", "Collects", "desc")}
          {header("seen", "Last visit", "desc")}
        </div>
        <ul className="set-list">
          {sortRows(rows, sort, columns).map((app) => {
            const expanded = open === app.id;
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
                      <span className="sr-only">Collects: </span>
                      {collects(app) ? (
                        <>
                          <span className="badge">{levels.basic.name}</span>
                          {app.detailed && <span className="badge detailed">{levels.detailed.name}</span>}
                        </>
                      ) : (
                        <span className="muted small">{app.hosts.length ? stateLabel.paused : "Nothing yet"}</span>
                      )}
                    </span>
                    <span className="col-seen">
                      <span className="sr-only">Last visit: </span>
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
                          setOpen(null);
                          if (selected === app.id) navigate("apps", "all");
                          onApps(apps.filter((a) => a.id !== app.id));
                          if (added === app.id) setAdded(null);
                          setMessage(`${app.name} and its data were deleted.`);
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
