import { useEffect, useRef, useState } from "react";
import type { AppConfig } from "../../../src/analytics/contract";
import { Panel } from "../../ui";
import type { AnalyticsClient } from "../client";
import { listHosts, nameFromHost, parseHosts } from "./hosts";

export function AddApp({
  client,
  onAdded,
  onCancel,
}: {
  client: AnalyticsClient;
  onAdded: (app: AppConfig) => void;
  onCancel: () => void;
}) {
  const [site, setSite] = useState(""),
    [typedName, setName] = useState<string | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.focus(), []);
  const { hosts, invalid } = parseHosts(site, true),
    name = typedName ?? (hosts[0] ? nameFromHost(hosts[0]) : "");
  return (
    <Panel title="Add app" className="add-app">
      <form
        className="form"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          if (invalid.length || !hosts.length) {
            setError(
              invalid.length
                ? `“${invalid[0]}” is not a website address. Try something like example.com.`
                : "Enter the address of your website.",
            );
            first.current?.focus();
            return;
          }
          if (!name.trim()) return setError("Enter a name.");
          setBusy(true);
          setError("");
          try {
            onAdded(await client.createApp({ name: name.trim(), hosts }));
          } catch (e) {
            setError(e instanceof Error ? e.message : "The app was not added. Try again.");
            setBusy(false);
          }
        }}
      >
        <div className="fields">
          <label>
            Website address
            <input
              ref={first}
              value={site}
              placeholder="example.com"
              inputMode="url"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              aria-invalid={error && (invalid.length || !hosts.length) ? true : undefined}
              aria-describedby="add-app-note"
              onChange={(e) => {
                setSite(e.target.value);
                setError("");
              }}
            />
          </label>
          <label>
            Name
            <input
              value={name}
              maxLength={60}
              autoComplete="off"
              aria-describedby="add-app-note"
              onChange={(e) => setName(e.target.value)}
            />
          </label>
        </div>
        <p
          id="add-app-note"
          className={error ? "error-message small" : "muted small"}
          role={error ? "alert" : undefined}
        >
          {error ||
            (hosts.length && !invalid.length
              ? `Collects visits from ${listHosts(hosts)} only.`
              : "Paste any address from the site.")}
        </p>
        <div className="actions">
          <button type="submit" className="primary" aria-disabled={busy || undefined}>
            {busy ? "Adding…" : "Add app"}
          </button>
          <button type="button" className="quiet" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </form>
    </Panel>
  );
}
