// "What this site sends": the owner's choices, a live sample of one visit, and a review before saving.
import { useEffect, useId, useRef, useState } from "react";
import type { AppConfig, Erasable } from "../../../src/analytics/contract";
import { visitScope, visitSetting } from "../../../src/analytics/notice";
import { isBuiltinApp } from "../../../src/contract";
import { FIELDS, PRESETS, WHO, changes, fieldNames } from "../../../src/analytics/policy";
import type { AnalyticsClient } from "../client";
import { ChoiceCards, ChoiceRow } from "./Choices";
import { applyPreset, draftOf, draftPreset, draftProblem, policyOf, sameDraft, unsavedOf, type Draft } from "./draft";
import { Events } from "./Events";
import { planOf } from "./plan";
import { Review } from "./Review";
import { LiveSample } from "./LiveSample";
import { CAREFUL, changeWords, erasedWords, fieldWords, moment, presetWords, whoWords } from "./words";

const presets = PRESETS.map((id) => ({ id, ...presetWords[id] })),
  who = WHO.map((id) => ({ id, name: whoWords[id] }));
const appPresets = PRESETS.map((id) => ({
  id, name: presetWords[id].name, text: {
    visits: "Count opted-in visits, pageviews, country and device details.",
    ask: "Blocks all app pageviews, even after opt-in.",
    pages: "Count opted-in pageviews without identifying daily visitors.",
    none: "Count no app pageviews.",
  }[id],
}));
const appWho = WHO.map((id) => ({ id, name: { all: "Opted in", ask: "Tracker only", off: "Never" }[id] }));
const appFields = {
  ...fieldWords,
  page: "Only the fixed path / is sent.",
  source: "The app sends no referrer.",
  campaign: "The app sends no campaign labels.",
  time: "The app sends no time in view.",
};
/** What the owner chose last: a planned change counts as chosen, although it does not apply yet. */
const newest = (app: AppConfig) => app.pending?.policy ?? app.policy;

export function PolicyEditor({
  client,
  app,
  secret,
  onChanged,
  onApps,
}: {
  client: AnalyticsClient;
  app: AppConfig;
  /** VISITOR_SECRET is set. */
  secret: boolean;
  onChanged: (app: AppConfig) => void;
  onApps: (apps: AppConfig[]) => void;
}) {
  const unsaved = unsavedOf(client),
    [base, setBase] = useState(() => unsaved.get(app.id)?.base ?? app),
    [draft, setDraft] = useState(() => unsaved.get(app.id)?.draft ?? draftOf(newest(app))),
    [reviewing, setReviewing] = useState(false),
    [rules, setRules] = useState(false),
    [busy, setBusy] = useState(false),
    [refused, setRefused] = useState(false),
    [error, setError] = useState(""),
    [saved, setSaved] = useState(""),
    heading = useRef<HTMLHeadingElement>(null),
    review = useRef<HTMLButtonElement>(null),
    deletion = useRef<HTMLButtonElement>(null),
    focus = useRef<"heading" | "review" | null>(null),
    id = useId();
  const dirty = !sameDraft(draft, draftOf(newest(base))),
    // Someone else saved. With nothing typed here, their version simply takes over.
    ahead = app.policyVersion > base.policyVersion,
    conflict = refused || (dirty && ahead);
  useEffect(() => {
    // Closing this app or opening another one takes the form away. What was chosen waits here.
    if (dirty) unsaved.set(app.id, { base, draft });
    else unsaved.delete(app.id);
  }, [unsaved, app.id, dirty, base, draft]);
  useEffect(() => {
    // An answer that was on its way while this was saved is older than what is here.
    if (base === app || app.policyVersion < base.policyVersion || conflict) return;
    // The same version again: a planned change may have come into force behind the form.
    setBase(app);
    if (ahead) setDraft(draftOf(newest(app)));
  }, [app, base, ahead, conflict]);
  useEffect(() => {
    // Back from the review: to the button that opened it. Without a change the first one is disabled.
    (focus.current === "heading" ? heading : focus.current === "review" ? (dirty ? review : deletion) : null)?.current?.focus();
    focus.current = null;
  });
  const edit = (next: Draft) => {
    setDraft(next);
    setError("");
    setSaved("");
  };
  const policy = policyOf(draft, newest(base).since),
    wrong = draftProblem(draft),
    // Also with something half typed, so that the sample keeps up with every other choice.
    plan = planOf(base, policy);

  const save = async (erase: Erasable[]) => {
    setBusy(true);
    setError("");
    try {
      const next = await client.savePolicy(app.id, { policy, version: base.policyVersion, ...(erase.length && { erase }) });
      // Also when the form was closed in the meantime, and so no longer notices.
      unsaved.delete(app.id);
      setBase(next);
      setDraft(draftOf(newest(next)));
      setReviewing(false);
      setSaved(
        [
          dirty && "Saved.",
          dirty && next.pending && `${plan.now.changes.length ? "The rest" : "It"} starts on ${moment(next.pending.starts)}.`,
          erase.length > 0 && erasedWords(erase),
        ]
          .filter(Boolean)
          .join(" "),
      );
      focus.current = "heading";
      onChanged(next);
    } catch (e) {
      if ((e as { status?: unknown }).status === 409) setRefused(true);
      else setError(e instanceof Error ? e.message : "The change was not saved. Try again.");
    } finally {
      setBusy(false);
    }
  };
  const loadNewest = async () => {
    setError("");
    try {
      const all = await client.apps(),
        next = all.find((a) => a.id === app.id);
      if (next) {
        setBase(next);
        setDraft(draftOf(newest(next)));
      }
      setRefused(false);
      setReviewing(false);
      focus.current = "heading";
      onApps(all);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The newest version could not be loaded. Try again.");
    }
  };
  const planned = base.pending, builtIn = isBuiltinApp(app.id);
  return (
    <section className="policy" aria-labelledby={id}>
      <div className="policy-head">
        <h3 id={id} ref={heading} tabIndex={-1}>
          {builtIn ? "What Glimpse counts from this app" : "What this site sends"}
        </h3>
        <span className="muted small" role="status">
          {saved}
        </span>
      </div>
      {conflict && (
        <div className="range-notice" role="alert">
          <p>
            <strong>Someone else changed this in the meantime.</strong> Your choices were not saved, so that neither of you undoes
            the other. Load the newest version, then make your change again.
            {error && <span className="error-message"> {error}</span>}
          </p>
          <button type="button" onClick={() => void loadNewest()}>
            Load the newest version
          </button>
        </div>
      )}
      {planned && !reviewing && (
        <div className="planned-change">
          <p>
            <strong>Changes on {moment(planned.starts)}.</strong> Until then the site sends what it did before. The form shows the
            planned settings; saving something else replaces them.
          </p>
          <ul className="plain-list small">
            {changes(base.policy, planned.policy).map((change) => (
              <li key={change.text}>{changeWords(change, builtIn)}</li>
            ))}
          </ul>
          <button type="button" className="link-button" onClick={() => edit(draftOf(base.policy))}>
            Go back to what applies today
          </button>
        </div>
      )}
      {reviewing ? (
        !conflict && (
          <Review
            app={base}
            plan={plan}
            secret={secret}
            unchanged={!dirty}
            busy={busy}
            error={error}
            onSave={(erase) => void save(erase)}
            onBack={() => {
              focus.current = "review";
              setError("");
              setReviewing(false);
            }}
          />
        )
      ) : (
        <div className="policy-grid">
          <div className="policy-form">
            <div className="policy-part">
              <ChoiceCards
                label="Start from"
                choices={builtIn ? appPresets : presets}
                value={draftPreset(draft)}
                onChange={(preset) => edit(applyPreset(draft, preset))}
              />
              <p className="muted small">
                {builtIn
                  ? "The app has its own Count visits switch. It never sends a tracker response. Ask first blocks all pageviews and Tracker only fields stay empty."
                  : draftPreset(draft) ? CAREFUL : `Your own mix. ${CAREFUL}`}
              </p>
            </div>
            <div className="policy-part">
              <h4>What is counted, and from whom</h4>
              <div className="policy-fields">
                {FIELDS.map((field) => (
                  <ChoiceRow
                    key={field}
                    label={fieldNames[field]}
                    text={builtIn ? appFields[field] : fieldWords[field]}
                    choices={builtIn ? appWho : who}
                    value={draft.fields[field]}
                    onChange={(value) => edit({ ...draft, fields: { ...draft.fields, [field]: value } })}
                  />
                ))}
              </div>
            </div>
            <Events draft={draft} onChange={edit} />
            <details className="more policy-rules" open={rules} onToggle={(e) => setRules(e.currentTarget.open)}>
              <summary>
                Page rules and daily limit
                {policy.skip.length + policy.group.length > 0 && ` · ${policy.skip.length + policy.group.length}`}
              </summary>
              <div className="form">
                <p className="muted small">
                  One rule per line. <code>*</code> stands for one part of the address, and at the end for everything below it.
                  {builtIn ? " The app only sends /. Rules never need project paths." : (
                    <><strong> Anyone can read these rules in the script and on the public page, where removed rules stay in the history</strong>,
                    so do not name a page that must stay secret.</>
                  )}
                </p>
                <div className="fields">
                  <label>
                    Send nothing from
                    <textarea
                      rows={3}
                      value={draft.skip}
                      placeholder={"/admin/*\n/account"}
                      autoCapitalize="none"
                      spellCheck={false}
                      onChange={(e) => edit({ ...draft, skip: e.target.value })}
                    />
                  </label>
                  <label>
                    Count together as
                    <textarea
                      rows={3}
                      value={draft.group}
                      placeholder={"/users/*\n/orders/*/items"}
                      autoCapitalize="none"
                      spellCheck={false}
                      aria-describedby={`${id}-group`}
                      onChange={(e) => edit({ ...draft, group: e.target.value })}
                    />
                  </label>
                </div>
                <p id={`${id}-group`} className="muted small">
                  With <code>/users/*</code>, every page below it is sent and counted as <code>/users/*</code>. Use it where addresses
                  hold names or numbers.
                </p>
                <label className="limit">
                  Daily limit
                  <input
                    value={draft.limit}
                    inputMode="numeric"
                    autoComplete="off"
                    aria-describedby={`${id}-limit`}
                    onChange={(e) => edit({ ...draft, limit: e.target.value })}
                  />
                </label>
                <p id={`${id}-limit`} className="muted small">
                  About how many pageviews and events are counted in a day. The rest is refused, which protects your numbers and your
                  bill if someone floods the site.
                </p>
              </div>
            </details>
          </div>
          {isBuiltinApp(app.id) ? (
            <aside className="sample" aria-labelledby={`${id}-sample`}>
              <h4 id={`${id}-sample`}>One opted-in visit</h4>
              <p>After someone enables {visitSetting[app.id]}, the app sends a fixed <code>/</code> view per visible load.</p>
              <p className="sample-out" aria-live="polite">{visitScope(plan.policy, secret)}</p>
              {!app.collecting && <p>Collection is paused.</p>}
              {!app.hosts.length && <p>Add a hostname before collecting visits.</p>}
              {!secret && <p>Daily visitors and visits need a visitor secret.</p>}
            </aside>
          ) : <LiveSample app={app} plan={plan} origin={client.origin} secret={secret} />}
          <div className="policy-actions" data-dirty={dirty || undefined}>
            <button
              ref={review}
              type="button"
              className="primary"
              disabled={!dirty || conflict}
              onClick={() => {
                if (wrong) {
                  if (wrong.part === "rules") setRules(true);
                  return setError(wrong.text);
                }
                setError("");
                setReviewing(true);
              }}
            >
              Review changes
            </button>
            {dirty ? (
              <button type="button" className="quiet" onClick={() => edit(draftOf(newest(base)))}>
                Undo
              </button>
            ) : (
              // Without a change there is no review, but what was switched off earlier can still go.
              base.counted && (
                <button
                  ref={deletion}
                  type="button"
                  className="quiet"
                  onClick={() => {
                    setError("");
                    setSaved("");
                    setReviewing(true);
                  }}
                >
                  Delete earlier totals
                </button>
              )
            )}
            {error && !conflict ? (
              <span className="error-message small" role="alert">
                {error}
              </span>
            ) : (
              <span className="muted small">{dirty ? "Not saved yet." : "Nothing is saved before you have checked it."}</span>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
