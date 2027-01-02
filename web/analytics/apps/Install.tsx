// What to put on the site: the script, the policy that has to allow it, words for visitors, and a
// live check that flips when the first page is counted.
import { useEffect, useState } from "react";
import { noticePath, type AppConfig } from "../../../src/analytics/contract";
import { isBuiltinApp } from "../../../src/contract";
import { privacyText, visitSetting } from "../../../src/analytics/notice";
import { asked } from "../../../src/analytics/policy";
import { Copy } from "../../ui";
import type { AnalyticsClient } from "../client";
import { listHosts } from "./hosts";
import { bannerButtons, bannerScript, cspLine, installSnippet, switchLink } from "./snippet";
import { appState, lastSeen } from "./status";
import { moment } from "./words";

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
    needed = appState(app) === "waiting";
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

/** The last hour is all that is known, so this names the hour and never the minute. */
function Status({ app, waiting }: { app: AppConfig; waiting: boolean }) {
  const state = appState(app),
    last = app.lastSeen && ` Last counted page: ${lastSeen(app).toLowerCase()}.`,
    [tone, text] = {
      live: ["live", "Receiving."],
      receiving: ["live", "Receiving."],
      quiet: ["quiet", "No recent visits."],
      paused: ["paused", `Paused, so nothing is counted. Turn on Collecting to ${app.lastSeen ? "go on" : "start"}.`],
      off: ["paused", "This site is set to count no pages. Choose what it sends first."],
      unset: ["paused", "Enter a hostname first."],
      waiting: waiting ? ["waiting", "Waiting for the first visit…"] : ["", "No visit yet."],
    }[state] as [string, string];
  return (
    <span className={`source-state ${tone}`}>
      <i aria-hidden="true" /> {text}
      {last}
    </span>
  );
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
    { origin } = client,
    page = `${origin}${noticePath(app.siteKey)}`,
    pending = app.pending,
    questions = Object.keys({ ...asked(app.policy), ...(pending && asked(pending.policy)) }).length > 0;
  if (isBuiltinApp(app.id)) {
    return (
      <div className="install">
        <div className="install-step">
          <h4>Built-in visit counting</h4>
          <p>The hosted app sends a fixed <code>/</code> pageview only after someone opts in at {visitSetting[app.id]}.</p>
          <p className="muted small">App opens are counted separately. Changing the site key requires updating the app.</p>
          <div className="install-status" role="status">
            <Status app={app} waiting={waiting} />
            {app.lastSeen && <button type="button" className="link-button" onClick={onTraffic}>Open traffic</button>}
          </div>
        </div>
        <div className="install-step">
          <Copy block value={privacyText(app, origin)} label="privacy text" />
          {demo ? <code>{page}</code> : <a href={page} target="_blank" rel="noreferrer">Public visit notice</a>}
        </div>
      </div>
    );
  }
  return (
    <div className="install">
      <div className="install-step">
        <p>
          Paste this into the <code>&lt;head&gt;</code> of every page on {listHosts(app.hosts)}.
        </p>
        <Copy block value={installSnippet(origin, app)} label="install code" />
      </div>
      <div className="install-status" role="status">
        <Status app={app} waiting={waiting} />
        {app.lastSeen ? (
          <button type="button" className="link-button" onClick={onTraffic}>
            Open traffic
          </button>
        ) : (
          !waiting &&
          appState(app) === "waiting" && (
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
            : `Open your site in another tab to test it${questions ? " and say yes when it asks" : ""}. An ad blocker, Do Not Track or Global Privacy Control in your browser will stop your own visit from counting.`}
        </p>
      )}
      <div className="install-step">
        <h4>If your site has a Content Security Policy</h4>
        <p className="muted small">Add this address to both lists. Nothing else is needed: the script uses no inline code or styles.</p>
        <Copy block value={cspLine(origin)} label="Content Security Policy" />
      </div>
      <div className="install-step">
        <h4>Tell your visitors</h4>
        <p className="muted small">
          For your privacy page, made from this app’s settings. Read it before you use it, and copy it again when you change what the
          site sends.
        </p>
        <Copy block value={privacyText(app, origin)} label="privacy text" />
        {pending && (
          <>
            <p className="muted small">What to say from {moment(pending.starts)}:</p>
            <Copy block value={privacyText({ ...app, policy: pending.policy }, origin)} label="privacy text after the planned change" />
          </>
        )}
        <p>
          The same is always up to date on{" "}
          {demo ? (
            <>
              the app’s public page, <code>{page}</code>
            </>
          ) : (
            <a href={page} target="_blank" rel="noreferrer">
              the public page of {app.name}
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          )}
          .
        </p>
      </div>
      <div className="install-step">
        <h4>The visitor’s switch</h4>
        <p className="muted small">
          Any page of your site with <code>#glimpse</code> at the end of its address opens it. It turns counting off or on in that
          browser. For a link on your own pages:
        </p>
        <Copy block value={switchLink} label="link to the switch" />
      </div>
      {questions && (
        <details className="more">
          <summary>Use your own banner instead of the built-in question</summary>
          <div className="install-step">
            <p className="muted small">
              With <code>data-ask="manual"</code> Glimpse shows no question of its own. Nothing that needs a yes is counted until your
              banner calls <code>glimpse.allow()</code>. Use this code in place of the one above.
            </p>
            <Copy block value={installSnippet(origin, app, true)} label="install code for your own banner" />
            <p className="muted small">Give both buttons the same weight, with your own wording.</p>
            <Copy block value={bannerButtons} label="banner buttons" />
            <p className="muted small">
              Then add this to one of your site’s own script files, loaded after the buttons. <code>glimpse.refuse()</code> stores the
              no. Show your banner only when <code>glimpse.choice()</code> returns <code>"ask"</code>.
            </p>
            <Copy block value={bannerScript} label="banner script" />
          </div>
        </details>
      )}
    </div>
  );
}
