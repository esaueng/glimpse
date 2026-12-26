// The install snippet with a live check that flips when the first visit arrives.
import { useEffect, useState } from "react";
import type { AppConfig } from "../../../src/analytics/contract";
import { Copy } from "../../ui";
import type { AnalyticsClient } from "../client";
import { listHosts } from "./hosts";
import { installSnippet, optInScript, optInSnippet } from "./snippet";
import { appState, lastSeen } from "./status";

const EVERY = 5_000,
  GIVE_UP = 10 * 60_000;

/** Re-reads the registry while the page is visible, until `app` has a visit or time runs out. */
export function useFirstVisit(
  client: AnalyticsClient,
  app: AppConfig,
  onApps: (apps: AppConfig[]) => void,
): { waiting: boolean; restart: () => void } {
  const [round, setRound] = useState(0),
    [expired, setExpired] = useState(false),
    needed = !app.lastSeen && app.hosts.length > 0 && app.collecting;
  useEffect(() => {
    if (!needed) return;
    setExpired(false);
    const started = Date.now(),
      controller = new AbortController();
    let busy = false;
    const timer = setInterval(async () => {
      if (Date.now() - started > GIVE_UP) {
        clearInterval(timer);
        setExpired(true);
        return;
      }
      if (document.hidden || busy) return;
      busy = true;
      try {
        onApps(await client.apps(controller.signal));
      } catch {
        // A failed check is not worth interrupting for: the next one follows shortly.
      } finally {
        busy = false;
      }
    }, EVERY);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [needed, app.id, client, round]);
  return { waiting: needed && !expired, restart: () => setRound((n) => n + 1) };
}

export function Install({
  client,
  app,
  onApps,
  onTraffic,
  demo,
}: {
  client: AnalyticsClient;
  app: AppConfig;
  onApps: (apps: AppConfig[]) => void;
  onTraffic: () => void;
  demo: boolean;
}) {
  const { waiting, restart } = useFirstVisit(client, app, onApps),
    state = appState(app),
    last = lastSeen(app).toLowerCase();
  return (
    <div className="install">
      <div className="install-step">
        <p>
          Paste this into the <code>&lt;head&gt;</code> of every page on {listHosts(app.hosts)}.
        </p>
        <Copy block value={installSnippet(client.origin, app)} label="install snippet" />
      </div>
      <div className="install-status" role="status">
        {state === "paused" ? (
          <span className="source-state paused">
            <i aria-hidden="true" /> Paused, so new visits are not stored.
            {app.lastSeen && ` Last one: ${last}.`} Turn on Collect visits to {app.lastSeen ? "go on" : "start"}.
          </span>
        ) : state === "quiet" ? (
          <span className="source-state">
            <i aria-hidden="true" /> No recent visits. Last one: {last}.
          </span>
        ) : app.lastSeen ? (
          <span className="source-state live">
            <i aria-hidden="true" /> Receiving visits. Last one: {last}.
          </span>
        ) : waiting ? (
          <span className="source-state waiting">
            <i aria-hidden="true" /> Waiting for the first visit…
          </span>
        ) : (
          <span className="source-state">
            <i aria-hidden="true" /> No visit yet.
          </span>
        )}
        {app.lastSeen ? (
          <button type="button" className="link-button" onClick={onTraffic}>
            Open traffic
          </button>
        ) : (
          !waiting &&
          app.collecting && (
            <button type="button" className="link-button" onClick={restart}>
              Check again
            </button>
          )
        )}
      </div>
      {!app.lastSeen && (
        <p className="muted small">
          {demo
            ? "This is a demo, so no visit will arrive here."
            : "Open your site in another tab to test it. An ad blocker, Do Not Track or Global Privacy Control in your browser will stop your own visit from counting."}
        </p>
      )}
      <details className="more">
        <summary>Let visitors opt in to detailed data (optional)</summary>
        <div className="install-step">
          <p className="muted small">
            Add these buttons to your consent banner or settings page, with your own wording. Nothing
            detailed is sent before someone chooses it, and opting out deletes what was stored.
            {!app.detailed && " You also need to turn on Detailed collection for this app."}
          </p>
          <Copy block value={optInSnippet} label="opt-in buttons" />
          <p className="muted small">
            Then add this to one of your site’s own script files, loaded after the buttons.
          </p>
          <Copy block value={optInScript} label="opt-in script" />
        </div>
      </details>
    </div>
  );
}
