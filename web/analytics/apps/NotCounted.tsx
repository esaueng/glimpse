// What arrived and was not counted: why, how often, and what to do about it.
import { useState } from "react";
import type { AppConfig } from "../../../src/analytics/contract";
import { hostMatches, MAX_HOSTS } from "../../../src/analytics/hosts";
import { number } from "../../data";
import type { AnalyticsClient } from "../client";
import { DAYS_SHOWN, isRecent, refusalWords } from "./words";

/** Messages that were not counted. "visitor" is not among them: those pages were. */
export const refusedCount = (app: AppConfig) => app.refusals.reduce((n, r) => (r.reason === "visitor" ? n : n + r.count), 0);

export function NotCounted({ app }: { app: AppConfig }) {
  return (
    <div className="not-counted">
      {app.refusals.length > 0 ? (
        <ul>
          {app.refusals.map(({ reason, count }) => (
            <li key={reason}>
              <strong>{number(count)}</strong>
              <div>
                <p>{refusalWords[reason].text}</p>
                <p className="muted small">{refusalWords[reason].hint}</p>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p>Nothing was refused in the last {DAYS_SHOWN} days.</p>
      )}
      <p className="muted small">
        An event or a value that is not declared above does not even leave the visitor’s browser, so it is missing here. The browser’s console names it. Glimpse notes only the reason and the number, and the last hostname that is not on your list. Never what the message said. Visitors who switched counting off or whose browser
        asks for privacy, and robots, are left out here too.
      </p>
    </div>
  );
}

/** The most common reason for silence: the site answers on a hostname that nobody registered. */
export function UnknownHost({
  client,
  app,
  onChanged,
}: {
  client: AnalyticsClient;
  app: AppConfig;
  onChanged: (app: AppConfig) => void;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    host = app.refusedHost?.host;
  if (!host || !isRecent(app) || hostMatches(app.hosts, host)) return null;
  const full = app.hosts.length >= MAX_HOSTS;
  return (
    <div className="range-notice">
      <p>
        <strong>Messages arrive from {host}.</strong> They are not counted, because this hostname is not on the list of {app.name}.
        {full ? ` The list is full: it holds ${MAX_HOSTS} hostnames.` : " Add it only if it is yours."}
        {error && (
          <span className="error-message" role="alert">
            {" "}
            {error}
          </span>
        )}
      </p>
      {!full && (
        <button
          type="button"
          aria-disabled={busy || undefined}
          onClick={async () => {
            if (busy) return;
            setBusy(true);
            setError("");
            try {
              onChanged(await client.updateApp(app.id, { hosts: [...app.hosts, host] }));
            } catch (e) {
              setError(e instanceof Error ? e.message : "The hostname was not added. Try again.");
            } finally {
              setBusy(false);
            }
          }}
        >
          Add {host}
        </button>
      )}
    </div>
  );
}

/** Without the secret there is no nameless code, so nobody is counted as a visitor. */
export function MissingSecret() {
  return (
    <div className="range-notice" role="status">
      <p>
        <strong>Visitors and visits are not counted yet.</strong> The secret <code>VISITOR_SECRET</code> is not set, so Glimpse counts
        pageviews only. Set it once, in the folder of this installation: <code>openssl rand -hex 32 | npx wrangler secret put VISITOR_SECRET</code>
      </p>
    </div>
  );
}
