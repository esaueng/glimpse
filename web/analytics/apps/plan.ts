// What saving would do, for the owner to read first. It uses the same revise() as the server.
import type { AppConfig, Erasable } from "../../../src/analytics/contract";
import { asked, changes, counted, EVENT_NAME, FIELDS, itemOfEvent, revise, type Change, type Policy } from "../../../src/analytics/policy";
import { DAY } from "../../../src/dates";

export interface Step {
  changes: Change[];
  /** Newly counted from everyone, in the words of the public page. What needs a yes is in `asks`. */
  sentences: string[];
}
export interface Plan {
  now: Step;
  /** Null when everything can apply at once. */
  next: (Step & { starts: string }) | null;
  /** Needs a yes that nobody has given yet, in a visitor's words. */
  asks: string[];
  /** Whether some visitors may have said yes to an earlier question. */
  again: boolean;
  /** Switched off, so what was collected may go too. Empty when nothing was ever counted. */
  ends: Erasable[];
  /** Off before and after, so totals from an earlier time may still be there. Nothing here knows whether they are. */
  earlier: Erasable[];
  /** When the planned change that this one replaces would have started. */
  replaces: string | null;
  /** The settings once everything applies, numbered, and the yes that covers all of them. */
  policy: Policy;
  notice: number;
}

export const nextMidnight = (now: Date) => new Date((Math.floor(now.getTime() / DAY) + 1) * DAY).toISOString();
/** The highest notice this app's settings mention. The server knows older ones; only the order matters here. */
const noticeOf = (app: Pick<AppConfig, "policy" | "pending">) =>
  Math.max(0, ...Object.values(app.policy.since), ...Object.values(app.pending?.policy.since ?? {}));

const step = (from: Policy, to: Policy): Step => {
  const before = counted(from, "all");
  return { changes: changes(from, to), sentences: counted(to, "all").filter((text) => !before.includes(text)) };
};
/** One item in a visitor's words. */
function wordsOf(policy: Policy, item: Change["item"]): string[] {
  const name = item.startsWith("event:") ? item.slice(6) : null,
    field = item === "paths" ? "page" : item;
  return counted(
    {
      ...policy,
      fields: Object.fromEntries(Object.entries(policy.fields).map(([f, who]) => [f, f === field ? who : "off"])) as Policy["fields"],
      events: name && policy.events[name] ? { [name]: policy.events[name] } : {},
    },
    "ask",
  );
}

/**
 * The events someone typed to delete their totals. The registry does not list what was removed
 * earlier, so the owner names it. Null for `items` when there is something to correct.
 */
export function eventsToErase(text: string, policy: Policy): { items: Erasable[]; wrong: null } | { items: null; wrong: string } {
  const names = [...new Set(text.split(/[\s,;]+/).filter(Boolean))],
    bad = names.find((name) => !EVENT_NAME.test(name)),
    kept = names.find((name) => Object.hasOwn(policy.events, name));
  if (bad !== undefined) return { items: null, wrong: `“${bad.slice(0, 40)}” is not the name of an event.` };
  if (kept !== undefined) return { items: null, wrong: `The event ${kept} is still counted. Remove it from the events first.` };
  return { items: names.map((name) => itemOfEvent(name) as Erasable), wrong: null };
}

export function planOf(app: Pick<AppConfig, "policy" | "pending" | "counted">, to: Policy, now = new Date()): Plan {
  const result = revise(app.policy, to, noticeOf(app)),
    last = result.next ?? result.now,
    // Without totals nobody was told anything yet, so there is no day to wait for.
    first = app.counted ? result.now : last;
  return {
    now: step(app.policy, first),
    next: app.counted && result.next ? { ...step(result.now, result.next), starts: nextMidnight(now) } : null,
    asks: [...new Set(result.changes.filter((c) => c.asks).flatMap((c) => wordsOf(to, c.item)))],
    again: Object.keys(asked(app.policy)).length > 0,
    ends: app.counted ? [...new Set(result.changes.filter((c) => c.ends).map((c) => c.item as Erasable))] : [],
    earlier: app.counted ? FIELDS.filter((f) => app.policy.fields[f] === "off" && to.fields[f] === "off") : [],
    replaces: app.pending?.starts ?? null,
    policy: last,
    notice: result.notice,
  };
}
