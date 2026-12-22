// Settings for one app: identity, hostnames, what is collected, and the destructive actions.
import { useEffect, useRef, useState } from "react";
import { COLORS, type AppConfig, type AppPatch } from "../../../src/analytics/contract";
import { Switch } from "../../ui";
import type { AnalyticsClient } from "../client";
import { parseHosts } from "./hosts";

/** Asks again in place before something that cannot be undone. */
function Confirm({
  action,
  explanation,
  button,
  phrase,
  onConfirm,
}: {
  action: string;
  explanation: string;
  button: string;
  /** Text that must be typed first. */
  phrase?: string;
  onConfirm: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false),
    [typed, setTyped] = useState(""),
    [busy, setBusy] = useState(false),
    trigger = useRef<HTMLButtonElement>(null),
    first = useRef<HTMLInputElement & HTMLButtonElement>(null),
    wasOpen = useRef(false);
  useEffect(() => {
    if (open) first.current?.focus();
    else if (wasOpen.current) trigger.current?.focus();
    wasOpen.current = open;
  }, [open]);
  const close = () => {
    setOpen(false);
    setTyped("");
  };
  if (!open)
    return (
      <button ref={trigger} type="button" className="quiet" onClick={() => setOpen(true)}>
        {action}
      </button>
    );
  const ready = !phrase || typed.trim() === phrase;
  return (
    <form
      className="confirm"
      role="group"
      aria-label={action}
      onKeyDown={(e) => {
        if (e.key === "Escape") close();
      }}
      onSubmit={async (e) => {
        e.preventDefault();
        if (!ready || busy) return;
        setBusy(true);
        try {
          await onConfirm();
          close();
        } finally {
          setBusy(false);
        }
      }}
    >
      <p>{explanation}</p>
      {phrase && (
        <label>
          <span>
            Type <code>{phrase}</code> to confirm
          </span>
          <input
            ref={first}
            value={typed}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            onChange={(e) => setTyped(e.target.value)}
          />
        </label>
      )}
      <div className="actions">
        <button type="submit" className="danger" disabled={!ready} aria-disabled={busy || undefined}>
          {button}
        </button>
        <button ref={phrase ? undefined : first} type="button" className="quiet" onClick={close}>
          Cancel
        </button>
      </div>
    </form>
  );
}

export function AppSettings({
  client,
  app,
  onChanged,
  onDeleted,
}: {
  client: AnalyticsClient;
  app: AppConfig;
  onChanged: (app: AppConfig) => void;
  onDeleted: () => void;
}) {
  const [name, setName] = useState(app.name),
    [hosts, setHosts] = useState(app.hosts.join("\n")),
    [color, setColor] = useState(app.color),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [saved, setSaved] = useState("");
  const parsed = parseHosts(hosts),
    dirty =
      name.trim() !== app.name || color !== app.color || parsed.hosts.join() !== app.hosts.join() || parsed.invalid.length > 0;
  const run = async (work: () => Promise<AppConfig | void>, done: string) => {
    if (busy) return;
    setBusy(true);
    setError("");
    setSaved("");
    try {
      const next = await work();
      if (next) {
        setHosts((text) => (done === "Saved" ? next.hosts.join("\n") : text));
        onChanged(next);
      }
      setSaved(done);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The change was not saved. Try again.");
    } finally {
      setBusy(false);
    }
  };
  const update = (patch: AppPatch, done: string) => run(() => client.updateApp(app.id, patch), done);
  return (
    <div className="app-settings">
      <form
        className="form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return setError("Enter a name.");
          if (parsed.invalid.length)
            return setError(`“${parsed.invalid[0]}” is not a hostname. Try something like example.com.`);
          void update({ name: name.trim(), hosts: parsed.hosts, color }, "Saved");
        }}
      >
        <label>
          Hostnames
          <textarea
            rows={Math.max(2, hosts.split("\n").length)}
            value={hosts}
            placeholder="example.com"
            autoCapitalize="none"
            spellCheck={false}
            aria-describedby={`${app.id}-hosts`}
            onChange={(e) => {
              setHosts(e.target.value);
              setSaved("");
            }}
          />
        </label>
        <p id={`${app.id}-hosts`} className="muted small">
          One per line. Visits from other addresses are ignored. <code>*.example.com</code> covers its
          subdomains.
        </p>
        <label>
          Name
          <input
            value={name}
            maxLength={60}
            autoComplete="off"
            onChange={(e) => {
              setName(e.target.value);
              setSaved("");
            }}
          />
        </label>
        <fieldset className="colors">
          <legend>Colour</legend>
          {COLORS.map((c) => (
            <label key={c} title={c}>
              <input
                type="radio"
                name={`${app.id}-color`}
                checked={color === c}
                onChange={() => {
                  setColor(c);
                  setSaved("");
                }}
              />
              <span style={{ background: `var(--app-${c})` }} aria-hidden="true" />
              <span className="sr-only">{c}</span>
            </label>
          ))}
        </fieldset>
        <div className="actions">
          <button type="submit" disabled={!dirty} aria-disabled={busy || undefined}>
            Save changes
          </button>
          <span className={error ? "error-message small" : "muted small"} role={error ? "alert" : "status"}>
            {error || saved}
          </span>
        </div>
      </form>
      <div className="switches">
        <Switch
          label="Collect visits"
          checked={app.collecting}
          disabled={busy}
          onChange={(collecting) =>
            void update({ collecting }, collecting ? "Collecting" : "Paused")
          }
        >
          Off pauses collection. Stored data stays, and expires as usual.
        </Switch>
        <Switch
          label="Detailed collection"
          checked={app.detailed}
          disabled={busy}
          onChange={(detailed) =>
            void update({ detailed }, detailed ? "Detailed collection is on" : "Detailed collection is off")
          }
        >
          Adds event details, returning visits, journeys, language, screen size, app version and region,
          only for visitors who opt in on your site. Everyone else stays basic. While this is off, those
          details are dropped even if someone opts in.
        </Switch>
      </div>
      <div className="danger-zone">
        <Confirm
          action="Replace site key"
          explanation="The snippet on your site stops working at once, until you paste the new one. Use this if someone else is sending visits with your key."
          button="Replace site key"
          onConfirm={() => run(() => client.rotateKey(app.id), "New key ready. Update your snippet.")}
        />
        {!app.builtin && (
          <Confirm
            action="Delete app"
            explanation={`This deletes ${app.name} with all of its visits and events. It cannot be undone.`}
            button="Delete app and its data"
            phrase={app.id}
            onConfirm={() =>
              run(async () => {
                await client.deleteApp(app.id);
                onDeleted();
              }, "")
            }
          />
        )}
      </div>
    </div>
  );
}
