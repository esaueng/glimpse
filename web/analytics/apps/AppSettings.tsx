// Settings for one app: identity, hostnames, what is collected, and the destructive actions.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { COLORS, type AppConfig, type AppPatch } from "../../../src/analytics/contract";
import { asked } from "../../../src/analytics/policy";
import { isBuiltinApp } from "../../../src/contract";
import { Switch } from "../../ui";
import type { AnalyticsClient } from "../client";
import { mergeHosts, parseHosts } from "./hosts";

/** Asks again in place before something that cannot be undone. */
export function Confirm({
  action,
  about,
  explanation,
  button,
  phrase,
  children,
  onConfirm,
}: {
  action: string;
  /** Which one, where several stand on a page. Only read out. */
  about?: string;
  explanation: string;
  button: string;
  /** Text that must be typed first. */
  phrase?: string;
  /** Something to choose with it. Gone, and so back as it was, when this closes. */
  children?: ReactNode;
  /** Gets what was chosen in this form, and in no other that is open. */
  onConfirm: (chosen: FormData) => Promise<void>;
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
        {about && <span className="sr-only"> {about}</span>}
      </button>
    );
  const ready = !phrase || typed.trim() === phrase;
  return (
    <form
      className="confirm"
      role="group"
      aria-label={about ? `${action} ${about}` : action}
      onKeyDown={(e) => {
        if (e.key === "Escape") close();
      }}
      onSubmit={async (e) => {
        e.preventDefault();
        if (!ready || busy) return;
        const chosen = new FormData(e.currentTarget);
        setBusy(true);
        try {
          await onConfirm(chosen);
          close();
        } finally {
          setBusy(false);
        }
      }}
    >
      <p>{explanation}</p>
      {children}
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

/** What a new key changes for the site and its visitors. */
export const rotateWords = (app: Pick<AppConfig, "id" | "policy" | "pending">) =>
  isBuiltinApp(app.id)
    ? "Visit counting stops until you update the app with the new key and deploy it. The public page address changes too. Copy the new privacy text. In-app choices stay the same."
    : [
    "The code on your site stops counting at once, until you paste the new one.",
    "The address of the public page changes too, so copy the privacy text again.",
    "Visitors who switched counting off stay off.",
    // Their yes or no is kept in the browser under the old key.
    [app.policy, app.pending?.policy].some((p) => p && Object.keys(asked(p)).length) && "Visitors who answered your question are asked again.",
    "Use this if someone else is sending messages with your key.",
  ]
    .filter(Boolean)
    .join(" ");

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
  const known = app.hosts.join("\n"),
    shown = useRef(app.hosts);
  useEffect(() => {
    // A hostname was added elsewhere on this page.
    const before = shown.current;
    setHosts((text) => mergeHosts(text, before, app.hosts));
    shown.current = app.hosts;
  }, [known]);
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
          One per line. Messages from other addresses are not counted. <code>*.example.com</code> covers its
          subdomains. {isBuiltinApp(app.id) ? "Use the hostname where the app is served." : "The first one is shown on the public page, with a link to the visitor’s switch."}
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
          label="Collecting"
          checked={app.collecting}
          disabled={busy}
          onChange={(collecting) => void update({ collecting }, collecting ? "Collecting" : "Paused")}
        >
          Off pauses website visits and events. Totals stay, and expire as usual.
          {app.link && " What the app itself counts goes on: stop that under “From the app itself”."}
        </Switch>
      </div>
      <div className="danger-zone">
        <Confirm
          action="Replace site key"
          explanation={rotateWords(app)}
          button="Replace site key"
          onConfirm={() => run(() => client.rotateKey(app.id), isBuiltinApp(app.id) ? "New key ready. Update and deploy the app." : "New key ready. Update the code on your site.")}
        />
        {!app.builtin && (
          <Confirm
            action="Delete app"
            explanation={`This deletes ${app.name} with all of its totals. It cannot be undone.`}
            button="Delete app and its totals"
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
