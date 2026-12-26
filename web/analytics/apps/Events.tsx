// The declared events of an app: a name for the code, a sentence for visitors, and who is counted.
import { useEffect, useId, useRef } from "react";
import { MAX_SAYS } from "../../../src/analytics/policy";
import { Copy } from "../../ui";
import { ChoiceRow } from "./Choices";
import { addEvent, editEvent, keepEvent, removeEvent, type Draft, type EventDraft } from "./draft";
import { whoWords } from "./words";

const WHO = (["all", "ask"] as const).map((id) => ({ id, name: whoWords[id] }));

/** The line of code that counts it. */
const callOf = (event: EventDraft) => {
  const value = event.values.split(/[\s,;]+/).find(Boolean);
  return `glimpse.count("${event.name.trim() || "name"}"${value ? `, "${value}"` : ""})`;
};

function EventRow({
  event,
  onEdit,
  onRemove,
  onKeep,
}: {
  event: EventDraft;
  onEdit: (patch: Partial<EventDraft>) => void;
  onRemove: () => void;
  onKeep: () => void;
}) {
  const id = useId(),
    title = event.name.trim() || "New event",
    // What goes is the event that visitors were counted under, not the name typed since.
    gone = event.saved ?? title;
  if (event.removed)
    return (
      <li className="event-gone">
        <p className="small">
          <s>{gone}</s> <span className="muted">is no longer counted once you save.</span>
        </p>
        <button type="button" className="link-button" onClick={onKeep}>
          Keep it<span className="sr-only">: {gone}</span>
        </button>
      </li>
    );
  return (
    <li role="group" aria-label={`Event ${title}`}>
      <div className="event-fields">
        <label>
          Name
          <input
            value={event.name}
            maxLength={40}
            placeholder="signup"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            data-event={event.key}
            onChange={(e) => onEdit({ name: e.target.value })}
          />
        </label>
        <label>
          What visitors read
          <input
            value={event.says}
            maxLength={MAX_SAYS}
            placeholder="An account is created"
            autoComplete="off"
            onChange={(e) => onEdit({ says: e.target.value })}
          />
        </label>
        <label>
          Values (optional)
          <input
            value={event.values}
            placeholder="free, pro"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            aria-describedby={`${id}-values`}
            onChange={(e) => onEdit({ values: e.target.value })}
          />
        </label>
      </div>
      <p id={`${id}-values`} className="sr-only">
        The only values this event can carry, separated by commas.
      </p>
      <div className="event-more">
        <ChoiceRow label={`Who is counted for ${title}`} hideLabel choices={WHO} value={event.who} onChange={(who) => onEdit({ who, chosen: who })} />
        <Copy value={callOf(event)} label={`code for ${title}`} />
        <button type="button" className="quiet" onClick={onRemove}>
          Remove<span className="sr-only"> {title}</span>
        </button>
      </div>
    </li>
  );
}

export function Events({ draft, onChange }: { draft: Draft; onChange: (draft: Draft) => void }) {
  const root = useRef<HTMLElement>(null),
    add = useRef<HTMLButtonElement>(null),
    // Buttons that vanish when pressed hand the focus on.
    focus = useRef<"add" | "last" | number | null>(null),
    id = useId();
  useEffect(() => {
    if (focus.current === "add") add.current?.focus();
    if (focus.current === "last") [...(root.current?.querySelectorAll<HTMLInputElement>("[data-event]") ?? [])].at(-1)?.focus();
    if (typeof focus.current === "number") root.current?.querySelector<HTMLInputElement>(`[data-event="${focus.current}"]`)?.focus();
    focus.current = null;
  });
  return (
    <section className="policy-part" ref={root} aria-labelledby={id}>
      <h4 id={id}>Events</h4>
      <p className="muted small">
        Things you count by name, such as a sign-up. An event can carry one value from your list, and never free text. The
        sentence is shown to visitors.
      </p>
      {draft.events.length > 0 && (
        <ul className="events">
          {draft.events.map((event) => (
            <EventRow
              key={event.key}
              event={event}
              onEdit={(patch) => onChange(editEvent(draft, event.key, patch))}
              onRemove={() => {
                focus.current = "add";
                onChange(removeEvent(draft, event.key));
              }}
              onKeep={() => {
                focus.current = event.key;
                onChange(keepEvent(draft, event.key));
              }}
            />
          ))}
        </ul>
      )}
      <div>
        <button
          ref={add}
          type="button"
          onClick={() => {
            focus.current = "last";
            onChange(addEvent(draft));
          }}
        >
          Add event
        </button>
      </div>
    </section>
  );
}
