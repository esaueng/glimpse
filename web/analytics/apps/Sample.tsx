// What one visit would send with the settings on the left, before they are saved.
import { useId, useState } from "react";
import { EVENT_PATH, type AppConfig } from "../../../src/analytics/contract";
import { ChoiceRow } from "./Choices";
import type { Plan } from "./plan";
import { sampleOf, samplePages, type SampleVisitor } from "./sample";

const VISITORS = [
  { id: "none", name: "No answer" },
  { id: "yes", name: "Said yes" },
  { id: "off", name: "Switched off" },
] as const;

/** The message as it is sent, with spaces so that it can wrap and be read. */
const readable = (body: object) => JSON.stringify(body, null, 1).replace(/\n\s*/g, " ");
/** Why nothing is sent, in the order in which the script decides it. */
const silence = (visitor: SampleVisitor, skipped: boolean, asks: boolean) =>
  visitor === "off"
    ? "Nothing. This visitor switched counting off."
    : skipped
      ? "Nothing. This page is left out by your rules."
      : asks
        ? "Nothing yet. The site asks first, and nothing leaves before a yes."
        : "Nothing. These settings count nothing.";

export function LiveSample({ app, plan, origin, secret }: { app: AppConfig; plan: Plan; origin: string; secret: boolean }) {
  const [visitor, setVisitor] = useState<SampleVisitor>("none"),
    [chosen, setPage] = useState("/pricing"),
    id = useId(),
    pages = samplePages(plan.policy),
    // A rule that was edited away takes its page with it.
    page = pages.includes(chosen) ? chosen : pages[0]!,
    sample = sampleOf({
      policy: plan.policy,
      notice: plan.notice,
      site: app.siteKey,
      host: app.hosts[0]?.replace(/^\*\./, "") ?? "example.com",
      visitor,
      page,
      secret,
    });
  return (
    <aside className="sample" aria-labelledby={id}>
      <h4 id={id}>Try it: one visit</h4>
      <ChoiceRow label="Visitor" choices={VISITORS} value={visitor} onChange={setVisitor} />
      {pages.length > 1 && (
        <label className="sample-page app-select">
          Page
          <select value={page} onChange={(e) => setPage(e.target.value)}>
            {pages.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </label>
      )}
      <p className="sr-only" role="status">
        {sample.messages.length === 1 ? "1 message leaves" : `${sample.messages.length || "No"} messages leave`} the browser.
      </p>
      <div className="sample-out">
        <section>
          <h5>Leaves the browser</h5>
          {visitor === "yes" && !sample.questions && <p className="muted small">This site asks nothing, so an answer changes nothing.</p>}
          {sample.asks && sample.messages.length > 0 && <p className="muted small">The site also asks for a yes to count the rest.</p>}
          {sample.messages.length ? (
            sample.messages.map(({ when, body }) => (
              <div key={when} className="sample-message">
                <p className="muted small">{when}</p>
                <pre aria-label={`Message sent: ${when.toLowerCase()}`}>
                  <code>{readable(body)}</code>
                </pre>
              </div>
            ))
          ) : (
            <p className="sample-none">{silence(visitor, sample.skipped, sample.asks)}</p>
          )}
        </section>
        <section>
          <h5>Added to today’s totals</h5>
          {sample.totals.length ? (
            <dl className="sample-totals">
              {sample.totals.map(([name, amount]) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>{amount}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="sample-none">Nothing.</p>
          )}
        </section>
        <section>
          <h5>Kept about this visitor</h5>
          <p className="sample-none">
            {sample.code
              ? "A nameless code until just after midnight UTC, so that they are counted once. It does not say which pages they saw."
              : "Nothing."}
          </p>
        </section>
      </div>
      <p className="muted small">
        Messages go to <code>{new URL(EVENT_PATH, origin).host}</code>. As with every request, and with loading the script, it
        sees the visitor’s network address and browser name. Glimpse keeps neither.
      </p>
    </aside>
  );
}
