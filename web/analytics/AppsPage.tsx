// The app registry: what is measured, whether data arrives, and how to add another app.
import { useEffect, useRef, useState } from "react";
import type { AppConfig } from "../../src/analytics/contract";
import { AppSwatch, HeaderActions, levels, Panel } from "../ui";
import { AddApp } from "./apps/AddApp";
import "./apps/apps.css";
import { AppSettings } from "./apps/AppSettings";
import { Install } from "./apps/Install";
import { appState, lastSeen, stateLabel } from "./apps/status";
import type { AnalyticsPageProps } from "./props";

const hostSummary = (hosts: string[]) =>
  hosts.length > 2 ? `${hosts.slice(0, 2).join(", ")} and ${hosts.length - 2} more` : hosts.join(", ");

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
    [message, setMessage] = useState("");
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
    replace = (app: AppConfig) => onApps(apps.map((a) => (a.id === app.id ? app : a)));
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
      {!adding && !fresh && !apps.some((a) => a.hosts.length) && (
        <section className="panel message">
          <h2>Start with one website</h2>
          <p className="muted">
            Add an app, or open one below and enter its hostname. You then get one line of code to paste
            into the site.
          </p>
        </section>
      )}
      <section className="panel" aria-label="Apps">
        <ul className="app-list">
          {apps.map((app) => {
            const state = appState(app),
              expanded = open === app.id;
            return (
              <li key={app.id} className={expanded ? "is-open" : undefined}>
                <h2>
                  <button
                    type="button"
                    className="app-row-button"
                    aria-expanded={expanded}
                    onClick={() => setOpen(expanded ? null : app.id)}
                  >
                    <AppSwatch app={app} />
                    <span className="app-row-name">
                      <strong>{app.name}</strong>
                      <span className="muted small">
                        {app.hosts.length ? hostSummary(app.hosts) : "Add a hostname to collect visits"}
                      </span>
                    </span>
                    <span className="app-row-level">
                      <span className={app.detailed ? "badge detailed" : "badge"}>{levels[app.detailed ? "detailed" : "basic"].name}</span>
                    </span>
                    <span className={`source-state ${state}`}>
                      <i aria-hidden="true" />
                      {stateLabel[state]}
                    </span>
                    <span className="app-row-seen muted small">
                      {app.lastSeen && (
                        <>
                          <span className="sr-only">Last visit </span>
                          {lastSeen(app)}
                        </>
                      )}
                    </span>
                    <svg className="chevron" viewBox="0 0 24 24" aria-hidden="true">
                      <path d="m6 9 6 6 6-6" />
                    </svg>
                  </button>
                </h2>
                {expanded && (
                  <div className="app-detail">
                    {app.hosts.length > 0 && app.id !== added && (
                      <section>
                        <h3>Install</h3>
                        <Install
                          client={client}
                          app={app}
                          onApps={onApps}
                          onTraffic={() => navigate("traffic", app.id)}
                          demo={demo}
                        />
                      </section>
                    )}
                    <section>
                      <h3>Settings</h3>
                      <AppSettings
                        key={app.id}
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
                      {app.builtin && (
                        <p className="muted small">
                          Product and health data from {app.name} arrives separately and does not depend on
                          these settings.
                        </p>
                      )}
                    </section>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </section>
    </>
  );
}
