// The step between choosing and saving: what happens when, and what may be deleted with it.
import { useEffect, useRef, useState } from "react";
import { isBuiltinApp } from "../../../src/contract";
import { visitScope } from "../../../src/analytics/notice";
import type { AppConfig, Erasable } from "../../../src/analytics/contract";
import { eventsToErase, type Plan, type Step } from "./plan";
import { eraseWords, moment, upper } from "./words";

function Changes({ step, builtIn }: { step: Step; builtIn: boolean }) {
  return (
    <>
      <ul className="plain-list">
        {step.changes.map((change) => (
          <li key={change.text}>
            {builtIn && !change.item.startsWith("event:")
              ? change.text.replaceAll("from everyone", "on received views").replaceAll("only with a yes", "requires a tracker response")
              : change.text}
          </li>
        ))}
      </ul>
      {!builtIn && step.sentences.length > 0 && (
        <div className="review-words">
          <p className="muted small">The public page then also says, under “Counted from everyone”:</p>
          <ul className="plain-list">
            {step.sentences.map((text) => (
              <li key={text}>{upper(text)}</li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

export function Review({
  app,
  plan,
  unchanged = false,
  busy,
  error,
  onSave,
  onBack,
}: {
  app: AppConfig;
  plan: Plan;
  /** Nothing is saved but the deletion of what was switched off earlier. */
  unchanged?: boolean;
  busy: boolean;
  error: string;
  onSave: (erase: Erasable[]) => void;
  onBack: () => void;
}) {
  const [erase, setErase] = useState<Erasable[]>([]),
    [events, setEvents] = useState(""),
    [wrong, setWrong] = useState(""),
    heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const { now, next, asks, ends, earlier } = plan,
    builtIn = isBuiltinApp(app.id),
    deletes = erase.length > 0 || events.trim() !== "",
    box = (item: Erasable, before = false) => (
      <label key={item}>
        <input
          type="checkbox"
          checked={erase.includes(item)}
          onChange={(e) => setErase(e.target.checked ? [...erase, item] : erase.filter((x) => x !== item))}
        />
        <span>{eraseWords(item, app.policy, before)}</span>
      </label>
    ),
    offEarlier = (
      <>
        {earlier.map((item) => box(item, true))}
        <label className="erase-events">
          <span>Events removed earlier, by their names in the code</span>
          <input
            value={events}
            placeholder="signup, contact"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            aria-invalid={wrong ? true : undefined}
            aria-describedby={wrong ? `${app.id}-wrong` : undefined}
            onChange={(e) => {
              setEvents(e.target.value);
              setWrong("");
            }}
          />
        </label>
      </>
    ),
    // What goes with this change, or on its own.
    fate = (
      <p className="muted small">
        It stays until it expires, unless you delete it here. Deleting cannot be undone, although a database backup can hold it
        for up to 30 days.
      </p>
    );
  return (
    <form
      className="review"
      aria-labelledby={`${app.id}-review`}
      onSubmit={(e) => {
        e.preventDefault();
        if (busy || (unchanged && !deletes)) return;
        const typed = eventsToErase(events, plan.policy);
        if (typed.wrong !== null) setWrong(typed.wrong);
        else onSave([...new Set([...erase, ...typed.items])]);
      }}
    >
      <h4 id={`${app.id}-review`} ref={heading} tabIndex={-1}>
        {unchanged ? "Delete earlier totals" : "Check before you save"}
      </h4>
      {!unchanged && (
        <div className="review-steps">
          {builtIn && (
            <p className="muted small">
              These settings limit what Glimpse accepts. Only people who enable Count visits send a fixed / view.
              The app sends no referrer, campaign, time in view or tracker response. Ask first blocks all app pageviews.{" "}
              {visitScope(plan.policy)}
            </p>
          )}
          <section>
            <h5>Applies now</h5>
            {now.changes.length ? (
              <>
                <Changes step={now} builtIn={builtIn} />
                <p className="muted small">
                  Glimpse applies it within a minute. Browsers can go on sending the old way for about ten minutes; what is no longer
                  allowed is dropped on arrival.
                </p>
              </>
            ) : (
              <p className="muted small">{next ? "Nothing changes today." : "What the site sends stays as it is now."}</p>
            )}
          </section>
          {next && (
            <section>
              <h5>Starts on {moment(next.starts)}</h5>
              <Changes step={next} builtIn={builtIn} />
              <p className="muted small">
                {builtIn
                  ? "The change starts the next day. The public page describes what this means for opted-in visits."
                  : "It counts more from everyone, so it waits for the next day. Until then the public page announces it."}
              </p>
            </section>
          )}
          {!builtIn && asks.length > 0 && (
            <section>
              <h5>{plan.again ? "Asks visitors again" : "Asks visitors"}</h5>
              <ul className="plain-list">
                {asks.map((text) => (
                  <li key={text}>{upper(text)}</li>
                ))}
              </ul>
              <p className="muted small">
                {plan.again
                  ? "Visitors who said yes are asked again on their next visit. Until then, their yes covers only what it was given for."
                  : "None of this is counted before a visitor says yes."}
              </p>
            </section>
          )}
        </div>
      )}
      {plan.replaces && !unchanged && (
        <p className="small">
          This replaces the change that was planned for {moment(plan.replaces)}.
        </p>
      )}
      {ends.length > 0 && (
        <fieldset className="review-erase">
          <legend>What was collected so far</legend>
          {fate}
          {ends.map((item) => box(item))}
        </fieldset>
      )}
      {unchanged ? (
        <fieldset className="review-erase">
          <legend>What was switched off before</legend>
          {fate}
          {offEarlier}
        </fieldset>
      ) : (
        app.counted && (
          <details className="more">
            <summary>Also delete totals of what was switched off before</summary>
            <fieldset className="review-erase">
              <legend className="sr-only">What was switched off before</legend>
              {!ends.length && fate}
              {offEarlier}
            </fieldset>
          </details>
        )
      )}
      <div className="actions">
        <button type="submit" className="primary" disabled={unchanged && !deletes} aria-disabled={busy || undefined}>
          {unchanged ? (busy ? "Deleting…" : "Delete") : busy ? "Saving…" : deletes ? "Save and delete" : "Save"}
        </button>
        <button type="button" className="quiet" onClick={onBack}>
          Back
        </button>
        {(wrong || error) && (
          <span id={wrong ? `${app.id}-wrong` : undefined} className="error-message small" role="alert">
            {wrong || error}
          </span>
        )}
      </div>
    </form>
  );
}
