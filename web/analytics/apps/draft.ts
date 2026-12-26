// What the owner is typing, before it is a policy: text as entered, with nothing checked yet.
import type { AppConfig } from "../../../src/analytics/contract";
import {
  FIELDS,
  presetFields,
  presetOf,
  problem,
  type EventRule,
  type Field,
  type Policy,
  type Preset,
  type Who,
} from "../../../src/analytics/policy";

export interface EventDraft {
  /** Tells rows apart while their names change. */
  key: number;
  name: string;
  says: string;
  /** Separated by commas, spaces or new lines. */
  values: string;
  who: EventRule["who"];
  /** What a person chose for it, so that leaving "Ask first" brings it back. */
  chosen: EventRule["who"];
  /** Goes when this is saved. It stays in the list until then, so it can be taken back. */
  removed?: "person" | "preset";
  /** Its name in the saved settings. Absent for a new one. */
  saved?: string;
}
export interface Draft {
  fields: Record<Field, Who>;
  events: EventDraft[];
  /** One rule per line. */
  skip: string;
  group: string;
  limit: string;
}

export const draftOf = (policy: Policy): Draft => ({
  fields: { ...policy.fields },
  events: Object.entries(policy.events).map(([name, rule], key) => ({
    key,
    name,
    saved: name,
    says: rule.says,
    values: rule.values?.join(", ") ?? "",
    who: rule.who,
    chosen: rule.who,
  })),
  skip: policy.skip.join("\n"),
  group: policy.group.join("\n"),
  limit: String(policy.limit),
});

const split = (text: string, by: RegExp) => [...new Set(text.split(by).map((s) => s.trim()).filter(Boolean))];
const kept = (draft: Draft) => draft.events.filter((e) => !e.removed);
const nameOf = (event: EventDraft) => event.name.trim();
/** `since` comes from the policy it replaces; revise() numbers what is new. */
export const policyOf = (draft: Draft, since: Policy["since"] = {}): Policy => ({
  v: 1,
  fields: draft.fields,
  events: Object.fromEntries(
    kept(draft).map((e): [string, EventRule] => {
      const values = split(e.values, /[\s,;]+/);
      return [nameOf(e), { who: e.who, says: e.says.trim(), ...(values.length && { values }) }];
    }),
  ),
  skip: split(draft.skip, /\n/),
  group: split(draft.group, /\n/),
  // "20,000", "20 000" and "20.000" are all ways to write it.
  limit: Number(draft.limit.replace(/[\s,.'’]/g, "") || NaN),
  since,
});

/** The first thing to correct, and the part of the form it is in. */
export function draftProblem(draft: Draft): { text: string; part: "events" | "rules" } | null {
  const names = kept(draft).map(nameOf),
    twice = names.find((name, i) => name && names.indexOf(name) !== i);
  if (names.includes("")) return { text: "Give every event a name.", part: "events" };
  if (twice) return { text: `The event ${twice} is listed twice.`, part: "events" };
  const policy = policyOf(draft),
    text = problem(policy);
  if (text === null) return null;
  return { text, part: problem({ ...policy, events: {} }) === null ? "events" : "rules" };
}

/** Whether saving would change anything. How the text is spaced does not count. */
export const sameDraft = (a: Draft, b: Draft) => {
  const text = (d: Draft) => JSON.stringify([policyOf(d), kept(d).map(nameOf), d.limit.replace(/\D/g, "")]);
  return text(a) === text(b);
};

/**
 * A preset sets every field. "Ask first" and "Nothing" are promises about the whole site, so they
 * take the events along; the other two give back what those changed.
 */
export const applyPreset = (draft: Draft, id: Preset): Draft => ({
  ...draft,
  fields: { ...presetFields[id] },
  events: draft.events.map(({ removed, ...event }) => ({
    ...event,
    who: id === "ask" ? "ask" : event.chosen,
    ...(removed === "person" ? { removed } : id === "none" ? { removed: "preset" as const } : {}),
  })),
});
/** The preset the form shows as chosen, or null for a mix. */
export function draftPreset(draft: Draft): Preset | null {
  const events = kept(draft),
    id = presetOf({ ...policyOf({ ...draft, events: [] }) });
  if (id === "none" && events.length) return null;
  return id === "ask" && events.some((e) => e.who !== "ask") ? null : id;
}
export const addEvent = (draft: Draft): Draft => {
  // On a site that asks, a new event asks too until its owner says otherwise.
  const who = FIELDS.some((f) => draft.fields[f] === "ask") ? "ask" : "all";
  return {
    ...draft,
    events: [...draft.events, { key: Math.max(-1, ...draft.events.map((e) => e.key)) + 1, name: "", says: "", values: "", who, chosen: who }],
  };
};
export const editEvent = (draft: Draft, key: number, patch: Partial<EventDraft>): Draft => ({
  ...draft,
  events: draft.events.map((e) => (e.key === key ? { ...e, ...patch } : e)),
});
/** One that was never saved simply goes; a saved one is only marked, whatever it is called by now. */
export const removeEvent = (draft: Draft, key: number): Draft =>
  draft.events.some((e) => e.key === key && e.saved !== undefined)
    ? editEvent(draft, key, { removed: "person" })
    : { ...draft, events: draft.events.filter((e) => e.key !== key) };
/** Takes a removal back. A changed name goes back too: the list showed the saved one. */
export const keepEvent = (draft: Draft, key: number): Draft => {
  const event = draft.events.find((e) => e.key === key);
  return event ? editEvent(draft, key, { removed: undefined, name: event.saved ?? event.name }) : draft;
};

/** Choices that are not saved yet, by app, with the version they started from. */
export type Unsaved = Map<string, { base: AppConfig; draft: Draft }>;
const unsaved = new WeakMap<object, Unsaved>();
/**
 * They stay in memory while the form is closed: looking at another app or page must not throw them
 * away. Held per client, which lives as long as the dashboard is open.
 */
export function unsavedOf(client: object): Unsaved {
  if (!unsaved.has(client)) unsaved.set(client, new Map());
  return unsaved.get(client)!;
}
