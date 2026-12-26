// "From the app itself": what an app says it counts about people who said yes, and what a person here
// decided about it. Nothing of it is stored before it was approved.
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { KEPT_DAYS, NONE, PURPOSES, rangesOf } from "../../../packages/glimpse/src/file";
import { APP_DAILY_LIMIT, type AppConfig, type AppLink, type AppLinkEvent, type LinkDecision } from "../../../src/analytics/contract";
import { number } from "../../data";
import type { AnalyticsClient } from "../client";
import { Confirm } from "./AppSettings";
import { hourWords, toApprove, waitingEvents } from "./status";
import { purposeWords } from "./words";

type State = AppLinkEvent["values"][number]["state"];
/** The values of an event in one state, ranges from the lowest. */
export function valuesIn(event: AppLinkEvent, state: State): { value: string; text?: string; count: number }[] {
  const values = event.values.filter((v) => v.state === state);
  if (!event.ranges) return values;
  return rangesOf(event).flatMap((range) => values.filter((v) => v.value === range.value).map((v) => ({ ...range, count: v.count })));
}
/** What these events have in one state, as a decision names it. */
export const named = (events: AppLinkEvent[], state: State): Record<string, string[]> =>
  Object.fromEntries(events.map((e) => [e.event, valuesIn(e, state).map((v) => v.value)]));
const total = (event: AppLinkEvent) => event.values.reduce((n, v) => n + v.count, 0),
  events = (n: number) => `${number(n)} ${n === 1 ? "event" : "events"}`;

/** What stands beside the heading of this part while it is closed. */
export function linkNote(link: AppLink): string {
  if (toApprove({ link })) return toApprove({ link });
  if (link.unseen) return "A new version of the list";
  const counted = link.events.filter((e) => valuesIn(e, "counted").length).length;
  return counted ? `${events(counted)} counted` : "Nothing is counted";
}

function Values({ list }: { list: ReturnType<typeof valuesIn> }) {
  if (list.length === 1 && list[0]!.value === NONE) return <p className="muted small">No value, only how often it happens.</p>;
  return (
    <ul className="event-values">
      {list.map(({ value, text }) => (
        <li key={value}>
          <code>{value}</code>
          {text && ` ${text}`}
        </li>
      ))}
    </ul>
  );
}

export function AppEvents({
  client,
  app,
  link,
  onChanged,
  onApps,
}: {
  client: AnalyticsClient;
  app: AppConfig;
  link: AppLink;
  onChanged: (app: AppConfig) => void;
  onApps: (apps: AppConfig[]) => void;
}) {
  const [busy, setBusy] = useState(""),
    [failed, setFailed] = useState<{ at: string; text: string } | null>(null),
    [refused, setRefused] = useState(false),
    // The version that a person here has in front of them. A refresh in the background can bring another.
    [read, setRead] = useState(link.file),
    [done, setDone] = useState(""),
    newest = useRef<HTMLButtonElement>(null),
    // The button that was pressed goes away with what it was about; this is where focus goes on.
    focus = useRef<string | null>(null),
    id = useId();
  useEffect(() => {
    if (focus.current === null) return;
    const target = focus.current === "newest" ? newest.current : (document.getElementById(`${id}-${focus.current}`) ?? document.getElementById(`${id}-counted`));
    focus.current = null;
    target?.focus();
  });
  const stale = refused || link.file !== read,
    waiting = waitingEvents(app),
    counted = link.events.filter((e) => valuesIn(e, "counted").length),
    leftOut = link.events.filter((e) => e.values.every((v) => v.state === "left out")),
    /** The next event of a list, or the one before the last. */
    beside = (list: string, names: string[], name: string) => {
      const at = names.indexOf(name);
      return `${list}-${names[at + 1] ?? names[at - 1]}`;
    };

  /** `at` names the button, so that a failure is said beside it. */
  const decide = async (at: string, decision: Omit<LinkDecision, "file">, said: string, next: string) => {
    if (busy) return;
    setBusy(at);
    setFailed(null);
    setDone("");
    try {
      const changed = await client.decideEvents(app.id, { file: link.file, ...decision });
      setDone(said);
      focus.current = next;
      onChanged(changed);
    } catch (e) {
      if ((e as { status?: unknown }).status === 409) {
        setRefused(true);
        focus.current = "newest";
      } else setFailed({ at, text: e instanceof Error ? e.message : "The change was not saved. Try again." });
    } finally {
      setBusy("");
    }
  };
  const loadNewest = async () => {
    if (busy) return;
    setBusy("newest");
    setFailed(null);
    try {
      // What a refresh brought is there already; only a refused decision needs another look.
      let file = link.file;
      if (refused) {
        const next = await client.apps();
        file = next.find((a) => a.id === app.id)?.link?.file ?? file;
        onApps(next);
      }
      setRead(file);
      setRefused(false);
      setDone("This is the newest version.");
      focus.current = "waiting";
    } catch (e) {
      setFailed({ at: "newest", text: e instanceof Error ? e.message : "The newest version could not be loaded. Try again." });
    } finally {
      setBusy("");
    }
  };

  const failure = (at: string) =>
      failed?.at === at && (
        <p className="error-message small" role="alert">
          {failed.text}
        </p>
      ),
    button = (at: string, text: ReactNode, onClick: () => void, className?: string) => (
      <button type="button" className={className} aria-disabled={busy ? true : undefined} onClick={onClick}>
        {text}
      </button>
    ),
    /** Asks again in place. `list` and `names`: where the event stands, for the focus. */
    stop = (list: string, names: string[], event: string, says = event) => (
      <Confirm
        action="Stop"
        about={`counting “${says}”`}
        explanation={`Counting stops with the next message, also from older versions of the app. What was counted stays until it is ${KEPT_DAYS} days old.`}
        button="Stop counting"
        onConfirm={(chosen) => {
          const gone = chosen.has("erase");
          return decide(
            `${list}-${event}`,
            { stop: [event], ...(gone && { erase: [event] }) },
            `“${says}” is no longer counted.${gone ? " Its totals were deleted." : ""}`,
            beside(list, names, event),
          );
        }}
      >
        <div className="review-erase">
          <label>
            <input name="erase" type="checkbox" />
            <span>Also delete its totals. This cannot be undone, although a database backup can hold them for up to 30 days.</span>
          </label>
        </div>
      </Confirm>
    ),
    head = (list: string, e: AppLinkEvent, purpose = true) => (
      <>
        <p id={`${id}-${list}-${e.event}`} className="event-says" tabIndex={-1}>
          {e.says}
        </p>
        <p className="muted small">
          {purpose && `${purposeWords[e.purpose]} · `}
          <code>{e.event}</code>
        </p>
      </>
    );
  const names = { waiting: waiting.map((e) => e.event), counted: counted.map((e) => e.event), left: leftOut.map((e) => e.event) };
  return (
    <div className="app-events">
      <p className="small">
        {app.name} counts these itself, from people who said yes in the app. Nothing is stored before you approve it. The website settings on
        this page, also a pause, do not change this.
      </p>
      <p className="apps-message" role="status">
        {done}
      </p>
      {stale && (
        <div className="range-notice" role="alert">
          <p>
            <strong>This list has changed in the meantime.</strong>{" "}
            {refused ? "Your decision was not saved. Load the newest version, then decide again." : "What you see below is the newest version. Read it again before you decide."}
            {failed?.at === "newest" && <span className="error-message"> {failed.text}</span>}
          </p>
          <button ref={newest} type="button" aria-disabled={busy ? true : undefined} onClick={() => void loadNewest()}>
            {refused ? "Load the newest version" : "Decide about this version"}
          </button>
        </div>
      )}
      {link.warnings.length > 0 && (
        <div className="range-notice">
          <div>
            <p>
              <strong>The app says something else than before, without asking people again.</strong> Those who said yes read the earlier
              text. Correct this in the app’s <code>glimpse.json</code>:
            </p>
            <ul className="plain-list">
              {link.warnings.map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ul>
          </div>
        </div>
      )}
      {link.full && (
        <div className="range-notice">
          <p>
            <strong>{app.name} reached today’s limit of {number(APP_DAILY_LIMIT)} counts.</strong> Nothing more of it is counted before midnight UTC. If
            this is more than its users can do, someone may be sending made-up messages.
          </p>
        </div>
      )}
      {(link.warnings.length > 0 || link.changed.length > 0 || (link.unseen && !waiting.length)) && !stale && (
        <div className="planned-change">
          <div>
            <p>
              <strong>
                {link.unseen ? "Nobody has looked through this version of the app’s list yet." : "This is another version of the app’s list than you last looked at."}
              </strong>{" "}
              {!waiting.length && "Nothing in it waits for approval. "}
              {link.changed.length ? "These say something else now, and people are asked again:" : "Look through it below."}
            </p>
            {link.changed.length > 0 && (
              <ul className="plain-list">
                {link.changed.map((name) => (
                  <li key={name}>
                    {link.events.find((e) => e.event === name)?.says} <code>{name}</code>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {button("seen", "Looks right", () => void decide("seen", {}, "Noted.", "counted"))}
          {failure("seen")}
        </div>
      )}
      {waiting.length > 0 && (
        <section>
          <div className="event-head">
            <h4 id={`${id}-waiting`} tabIndex={-1}>
              Waiting for your approval
            </h4>
            {waiting.length > 1 &&
              !stale &&
              button(
                "all",
                busy === "all" ? "Approving…" : "Approve all",
                () => void decide("all", { allow: named(waiting, "waiting") }, `${events(waiting.length)} approved. They count from the next message on.`, "counted"),
                "primary",
              )}
          </div>
          {failure("all")}
          <ul className="event-list">
            {waiting.map((e) => {
              const at = `waiting-${e.event}`,
                fresh = valuesIn(e, "waiting"),
                already = valuesIn(e, "counted"),
                next = beside("waiting", names.waiting, e.event);
              return (
                <li key={e.event}>
                  <div className="event-text">
                    {head("waiting", e)}
                    {link.others.includes(e.event) && (
                      <p className="small">An earlier form of this event was approved, and still counts from older versions of the app.</p>
                    )}
                    {already.length > 0 ? (
                      <>
                        <p className="small">
                          This event already counts. {fresh.length === 1 ? "This value is" : "These values are"} new. Does the sentence
                          still cover {fresh.length === 1 ? "it" : "them"}? If not, leave {fresh.length === 1 ? "it" : "them"} out until the app
                          has a better sentence and asks people again.
                        </p>
                        <Values list={fresh} />
                        <p className="muted small">Approved before: {already.map((v) => v.value).join(", ")}</p>
                      </>
                    ) : (
                      <Values list={fresh} />
                    )}
                  </div>
                  {!stale && (
                    <div className="actions">
                      {button(
                        at,
                        <>
                          {busy === at ? "Approving…" : "Approve"}
                          <span className="sr-only"> “{e.says}”</span>
                        </>,
                        () => void decide(at, { allow: named([e], "waiting") }, `Approved: “${e.says}”. It counts from the next message on.`, next),
                        waiting.length > 1 ? undefined : "primary",
                      )}
                      {button(
                        `${at}-no`,
                        <>
                          Leave out<span className="sr-only"> “{e.says}”</span>
                        </>,
                        () =>
                          void decide(
                            `${at}-no`,
                            { leave: named([e], "waiting") },
                            already.length ? `Left out of “${e.says}”: ${fresh.map((v) => v.value).join(", ")}.` : `Left out: “${e.says}”.`,
                            next,
                          ),
                        "quiet",
                      )}
                    </div>
                  )}
                  {failure(at)}
                  {failure(`${at}-no`)}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <section>
        <div className="event-head">
          <h4 id={`${id}-counted`} tabIndex={-1}>
            Counted now
          </h4>
          {counted.length > 0 && <span className="muted small">In the last 30 days</span>}
        </div>
        {!counted.length && <p className="muted small">Nothing yet.</p>}
        {PURPOSES.filter((purpose) => counted.some((e) => e.purpose === purpose)).map((purpose) => (
          <div key={purpose}>
            <h5>{purposeWords[purpose]}</h5>
            <ul className="event-list with-totals">
              {counted
                .filter((e) => e.purpose === purpose)
                .map((e) => {
                  const at = `counted-${e.event}`,
                    list = valuesIn(e, "counted"),
                    out = valuesIn(e, "left out");
                  return (
                    <li key={e.event}>
                      <div className="event-text">
                        {head("counted", e, false)}
                        {(list[0]!.value !== NONE || out.length > 0) && (
                          <details className="more">
                            <summary>
                              {number(list.length)} {list.length === 1 ? "value" : "values"}
                              {out.length > 0 && `, ${number(out.length)} left out`}
                            </summary>
                            <dl className="event-counts">
                              {list.map(({ value, text, count }) => (
                                <div key={value}>
                                  <dt>
                                    <code>{value}</code>
                                    {text && ` ${text}`}
                                  </dt>
                                  <dd>{number(count)}</dd>
                                </div>
                              ))}
                            </dl>
                            {out.length > 0 && (
                              <div className="event-out">
                                <p className="muted small">Left out:</p>
                                <Values list={out} />
                                {!stale &&
                                  button(
                                    `${at}-more`,
                                    <>
                                      Count {out.length === 1 ? "it" : "them"} too<span className="sr-only">: {out.map((v) => v.value).join(", ")}</span>
                                    </>,
                                    () => void decide(`${at}-more`, { allow: named([e], "left out") }, `Approved: ${out.map((v) => v.value).join(", ")}.`, at),
                                  )}
                                {failure(`${at}-more`)}
                              </div>
                            )}
                          </details>
                        )}
                      </div>
                      <strong className="event-total">
                        {number(total(e))}
                        <span className="sr-only"> in the last 30 days</span>
                      </strong>
                      {!stale && stop("counted", names.counted, e.event, e.says)}
                      {failure(at)}
                    </li>
                  );
                })}
            </ul>
          </div>
        ))}
      </section>
      {link.others.length > 0 && (
        <section>
          <h4>Only from older versions of the app</h4>
          <p className="muted small">Approved before, in a form that the newest version does not send. They still count while someone uses an older one.</p>
          <ul className="event-list with-totals">
            {link.others.map((event) => (
              <li key={event}>
                <p id={`${id}-others-${event}`} className="event-text event-says" tabIndex={-1}>
                  <code>{event}</code>
                </p>
                {!stale && stop("others", link.others, event)}
                {failure(`others-${event}`)}
              </li>
            ))}
          </ul>
        </section>
      )}
      {leftOut.length > 0 && (
        <details className="more">
          <summary>Left out: {events(leftOut.length)}</summary>
          <ul className="event-list">
            {leftOut.map((e) => {
              const at = `left-${e.event}`;
              return (
                <li key={e.event}>
                  <div className="event-text">
                    {head("left", e)}
                    <Values list={valuesIn(e, "left out")} />
                    {total(e) > 0 && (
                      <p className="muted small">
                        {number(total(e))} counted in the last 30 days. They stay until they are {KEPT_DAYS} days old.
                      </p>
                    )}
                  </div>
                  {!stale &&
                    button(
                      at,
                      <>
                        Count it<span className="sr-only"> “{e.says}”</span>
                      </>,
                      () => void decide(at, { allow: named([e], "left out") }, `Approved: “${e.says}”. It counts from the next message on.`, beside("left", names.left, e.event)),
                    )}
                  {failure(at)}
                </li>
              );
            })}
          </ul>
        </details>
      )}
      <details className="more">
        <summary>What people are told</summary>
        <div className="event-told">
          <p className="muted small">
            Notice {number(link.notice)}. This list last arrived: {hourWords(link.seen).toLowerCase()}.
          </p>
          <dl>
            {PURPOSES.filter((purpose) => link.purposes[purpose]).map((purpose) => (
              <div key={purpose}>
                <dt>{purposeWords[purpose]}</dt>
                <dd>{link.purposes[purpose]}</dd>
              </div>
            ))}
            <div>
              <dt>Never sent</dt>
              <dd>
                <ul className="plain-list">
                  {link.never.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </dd>
            </div>
          </dl>
        </div>
      </details>
    </div>
  );
}
