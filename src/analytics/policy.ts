// What a site may send. One policy per app decides it: the tracker applies it in the browser, the
// Worker applies the same functions again, and the Apps page edits it. Pure and small on purpose:
// it is part of the script that visitors download, so it imports nothing but constants.

export const WHO = ["all", "ask", "off"] as const;
/** Everyone, only visitors who said yes, or never. */
export type Who = (typeof WHO)[number];
/** What a site can count about a visit. IP address, user agent, full URL and free text have no entry. */
export const FIELDS = ["page", "source", "campaign", "country", "client", "time", "visitor"] as const;
export type Field = (typeof FIELDS)[number];

export interface EventRule {
  who: Exclude<Who, "off">;
  /** One sentence for visitors: what is counted. Shown on the public page. */
  says: string;
  /** The only values it can carry. None: the event stands alone. */
  values?: string[];
}
export interface Policy {
  v: 1;
  fields: Record<Field, Who>;
  events: Record<string, EventRule>;
  /** Pages that send nothing at all, such as "/admin/*". */
  skip: string[];
  /** Pages counted under the pattern itself: "/u/jane" as "/u/*". */
  group: string[];
  /** Pageviews and events counted per UTC day; the rest is refused. As many reports of time in view are taken. */
  limit: number;
  /**
   * The notice that first asked for each item that needs a yes, as "page" or "event:signup". A yes
   * covers what its own notice asked for, never something added later. Glimpse assigns the numbers.
   */
  since: Record<string, number>;
}
export const EVENT_NAME = /^[a-z][a-z0-9_-]{0,39}$/;
export const EVENT_VALUE = /^[a-z0-9][a-z0-9._-]{0,39}$/;
export const MAX_EVENTS = 50,
  MAX_VALUES = 50,
  MAX_RULES = 50,
  MAX_SAYS = 160,
  DEFAULT_LIMIT = 20_000,
  MAX_LIMIT = 1_000_000;

export const PRESETS = ["visits", "ask", "pages", "none"] as const;
export type Preset = (typeof PRESETS)[number];
const preset = (who: (field: Field) => Who): Record<Field, Who> =>
  Object.fromEntries(FIELDS.map((f) => [f, who(f)])) as Record<Field, Who>;
// Marked as pure, so that the build leaves them out of the script for visitors.
export const presetFields: Record<Preset, Record<Field, Who>> = {
  visits: /* @__PURE__ */ preset(() => "all"),
  ask: /* @__PURE__ */ preset(() => "ask"),
  pages: /* @__PURE__ */ preset((f) => (f === "page" || f === "source" ? "all" : "off")),
  none: /* @__PURE__ */ preset(() => "off"),
};
export function presetPolicy(id: Preset): Policy {
  const fields = { ...presetFields[id] };
  return {
    v: 1,
    fields,
    events: {},
    skip: [],
    group: [],
    limit: DEFAULT_LIMIT,
    since: id === "ask" ? Object.fromEntries(FIELDS.map((f) => [f, 1])) : {},
  };
}
/** The preset whose fields these are, or null for a mix of one's own. */
export const presetOf = (policy: Policy): Preset | null =>
  PRESETS.find((id) => FIELDS.every((f) => presetFields[id][f] === policy.fields[f])) ?? null;

export const itemOfEvent = (name: string) => `event:${name}`;
/** Everything that needs a yes, with the notice that asked for it. */
export const asked = (policy: Policy): Record<string, number> =>
  Object.fromEntries(
    [
      ...FIELDS.filter((f) => policy.fields[f] === "ask"),
      ...Object.keys(policy.events)
        .filter((name) => policy.events[name]!.who === "ask")
        .map(itemOfEvent),
    ].map((item) => [item, policy.since[item] ?? Infinity]),
  );
/** Whether anything at all can be counted. */
export const sendsAnything = (policy: Policy) =>
  FIELDS.some((f) => policy.fields[f] !== "off") || Object.keys(policy.events).length > 0;

// ---- Page rules -------------------------------------------------------------------------

/** Starts with "/", whole segments, "*" for one segment, and at the end for one or more. */
export const PATH_RULE = /^(?:\/(?:\*|[^/*?#\s]+))+$/;
const MAX_RULE = 200;
const decodeRun = (run: string) => {
  try {
    return decodeURIComponent(run);
  } catch {
    return run;
  }
};
/** Decoded and in small letters. */
export const plain = (text: string) => {
  let value = text;
  // Decoded until stable, so "%2561dmin" cannot slip past a rule for "/admin". Every pass shortens
  // the text. A stray "%" stays as it is and does not protect the rest.
  for (let next; (next = value.replace(/(?:%[0-9a-f]{2})+/gi, decodeRun)) !== value; ) value = next;
  return value.toLowerCase();
};
const segments = (path: string) =>
  plain(path)
    .split(/[/\\]+/)
    .map((s) => s.replace(/;.*$/, ""))
    .filter((s) => s && s !== ".");
function matches(rule: string, path: string[]): boolean {
  const parts = segments(rule),
    open = parts.at(-1) === "*";
  return (
    (open ? path.length >= parts.length : path.length === parts.length) &&
    parts.every((part, i) => part === "*" || part === path[i])
  );
}
/**
 * The path that may be sent for a page, or null when the page sends nothing. "/admin/*" also covers
 * "/admin" itself for skipping: the entrance to a private area is part of it.
 */
export function pathFor(policy: Pick<Policy, "skip" | "group">, pathname: string): string | null {
  const path = segments(pathname);
  if (policy.skip.some((rule) => matches(rule, path) || (rule.endsWith("/*") && matches(rule.slice(0, -2) || "/", path)))) return null;
  return policy.group.find((rule) => matches(rule, path)) ?? pathname;
}

// ---- Referring sites --------------------------------------------------------------------

// Hosts and Android apps that say more than their main domain and belong to no single person.
const WHOLE =
  /^(?:com\.(?:google\.android|reddit|twitter|linkedin|slack)(?:\.\w+)*|org\.telegram\.messenger|news\.ycombinator\.com|(?:mail|news|docs|drive|gemini)\.google\.com|copilot\.microsoft\.com|search\.brave\.com|search\.yahoo\.com|mail\.yahoo\.com|chat\.(?:openai|deepseek|mistral)\.(?:com|ai)|outlook\.(?:live|office|office365)\.com|mail\.proton\.me)$/;
// Second labels that belong to the ending, as in "example.co.uk".
const ENDING = /^(?:ac|co|com|edu|go|gob|gouv|gov|ltd|mil|ne|net|nhs|or|org|plc|sch)$/;
/** The main domain of a referring host: "jane.smith.example.co.uk" becomes "example.co.uk". */
export function mainDomain(host: string): string | null {
  const name = host.toLowerCase().replace(/\.+$/, "").replace(/^www\.(?=[^.]+\.)/, "");
  // An address, or a name on a local network, says nothing useful and could identify one.
  if (!name.includes(".") || /^\[|:|(?:^|\.)\d+$|\.(?:local|internal|lan|home|localhost)$/.test(name)) return null;
  if (WHOLE.test(name)) return name;
  const labels = name.split("."),
    [second = "", top = ""] = labels.slice(-2);
  return labels.slice(top.length === 2 && ENDING.test(second) && labels.length > 2 ? -3 : -2).join(".");
}
/** The source to send for a referrer, or null when there is none or it is the site itself. */
export function sourceFor(referrer: string, ownHost: string): string | null {
  let host: string;
  try {
    host = new URL(referrer).hostname;
  } catch {
    return null;
  }
  const source = mainDomain(host);
  return source === mainDomain(ownHost) ? null : source;
}

// ---- Messages ---------------------------------------------------------------------------

/** What identifies the site and what the visitor agreed to; part of every message. */
interface Envelope {
  v: 2;
  /** The site's public key. */
  site: string;
  /** The notice the visitor said yes to. Absent without a yes. */
  yes?: number;
}
export interface Campaign {
  source?: string;
  medium?: string;
  name?: string;
}
export type ViewMessage = Envelope & {
  kind: "view";
  /** The path alone. Never the full address. */
  page?: string;
  /** The main domain of the site the visitor came from. */
  source?: string;
  campaign?: Campaign;
  /** The yes was given on a later page: how the visitor arrived is unknown, and not "directly". */
  inside?: true;
  /** The same view once more, after a yes: only what waited for the yes is new. */
  again?: true;
};
export type TimeMessage = Envelope & {
  kind: "time";
  /** Seconds in view since the last report. */
  seconds: number;
};
export type EventMessage = Envelope & { kind: "event"; event: string; value?: string };
export type Message = ViewMessage | TimeMessage | EventMessage;
export type Refusal = "event" | "value";
export const MAX_SECONDS = 300;

/** Whether a field or event may be used for a visitor with this yes. */
export function allowed(policy: Policy, item: Field | `event:${string}`, yes: number | undefined): boolean {
  const who = item.startsWith("event:") ? policy.events[item.slice(6)]?.who : policy.fields[item as Field];
  return who === "all" || (who === "ask" && yes !== undefined && (policy.since[item] ?? Infinity) <= yes);
}

/** What a message may keep. `removed` names what the browser should not have sent. */
export type Accepted =
  | { ok: true; message: Message; removed: string[] }
  /** Nothing to count and nothing wrong, such as a skipped page. */
  | { ok: false; refusal: Refusal | null };

/**
 * The one filter, run by the tracker before sending and by the Worker before counting. Run twice it
 * changes nothing the second time, and test/policy-tracker.test.ts holds the real script to that.
 */
export function accept(policy: Policy, message: Message): Accepted {
  const { yes } = message,
    ok = (kept: Message, removed: string[] = []): Accepted => ({ ok: true, message: kept, removed });
  if (message.kind === "event") {
    const rule = Object.hasOwn(policy.events, message.event) ? policy.events[message.event] : undefined;
    if (!rule) return { ok: false, refusal: "event" };
    if (rule.values ? message.value === undefined || !rule.values.includes(message.value) : message.value !== undefined)
      return { ok: false, refusal: "value" };
    return allowed(policy, `event:${message.event}`, yes) ? ok(message) : { ok: false, refusal: null };
  }
  if (message.kind === "time") return allowed(policy, "time", yes) ? ok(message) : { ok: false, refusal: null };
  if (message.again && !FIELDS.some((f) => f !== "time" && policy.fields[f] === "ask" && allowed(policy, f, yes))) return { ok: false, refusal: null };
  // Without one field to count there is no pageview either.
  if (!FIELDS.some((f) => f !== "time" && allowed(policy, f, yes))) return { ok: false, refusal: null };
  const removed: string[] = [],
    kept: ViewMessage = { ...message };
  for (const field of ["page", "source", "campaign"] as const)
    if (kept[field] !== undefined && !allowed(policy, field, yes)) {
      delete kept[field];
      removed.push(field);
    }
  // Only a visit that begins with the yes can have lost its origin.
  if (kept.inside && !(policy.fields.visitor === "ask" && allowed(policy, "visitor", yes) && allowed(policy, "source", yes))) {
    delete kept.inside;
    removed.push("inside");
  }
  if (kept.page !== undefined) {
    const path = pathFor(policy, kept.page);
    if (path === null) return { ok: false, refusal: null };
    if (path !== kept.page) {
      kept.page = path;
      removed.push("path");
    }
  }
  if (kept.source !== undefined) {
    const source = mainDomain(kept.source);
    if (source !== kept.source) removed.push("host");
    if (source === null) delete kept.source;
    else kept.source = source;
  }
  return ok(kept, removed);
}

// ---- Editing ------------------------------------------------------------------------------

/** The first thing wrong with a policy someone typed, for people to read, or null. */
export function problem(input: unknown, maxRules = MAX_RULES): string | null {
  const is = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v),
    only = (v: Record<string, unknown>, keys: readonly string[]) => Object.keys(v).find((k) => !keys.includes(k));
  if (!is(input) || input.v !== 1) return "This is not a list of what a site sends.";
  const extra = only(input, ["v", "fields", "events", "skip", "group", "limit", "since"]);
  if (extra) return `Unknown setting "${extra.slice(0, 40)}".`;
  const { fields, events, skip, group, limit } = input;
  if (!is(fields) || only(fields, FIELDS) || FIELDS.some((f) => !(WHO as readonly unknown[]).includes(fields[f])))
    return "Choose Everyone, With a yes or Never for every row.";
  if (!is(events)) return "Events must be a list of names.";
  const names = Object.keys(events);
  if (names.length > MAX_EVENTS) return `Use at most ${MAX_EVENTS} events.`;
  for (const name of names) {
    const rule = events[name];
    if (!EVENT_NAME.test(name) || name in {}) return `"${name.slice(0, 40)}" is not usable as an event name. Use small letters, digits, - and _, such as sign-up.`;
    if (!is(rule) || only(rule, ["who", "says", "values"]) || !["all", "ask"].includes(rule.who as string)) return `Choose Everyone or With a yes for ${name}.`;
    if (typeof rule.says !== "string" || !rule.says.trim() || rule.says.length > MAX_SAYS || /[\p{Cc}<>]/u.test(rule.says))
      return `Say in one sentence of at most ${MAX_SAYS} characters what ${name} counts.`;
    if (rule.values !== undefined) {
      const values = rule.values;
      if (!Array.isArray(values) || !values.length || values.length > MAX_VALUES || new Set(values).size !== values.length)
        return `List 1 to ${MAX_VALUES} different values for ${name}, or none.`;
      const bad = values.find((v) => typeof v !== "string" || !EVENT_VALUE.test(v));
      if (bad !== undefined) return `"${String(bad).slice(0, 40)}" is not usable as a value of ${name}. Use small letters, digits, dots, - and _.`;
    }
  }
  for (const rules of [skip, group]) {
    if (!Array.isArray(rules) || rules.length > maxRules) return `Use at most ${MAX_RULES} page rules of each kind.`;
    const bad = rules.find((r) => typeof r !== "string" || r.length > MAX_RULE || !(PATH_RULE.test(r) || r === "/") || r.includes("@"));
    if (bad !== undefined) return `"${String(bad).slice(0, 60)}" is not a page rule. Start with / and use * for a part that varies, such as /u/*.`;
  }
  if ((group as string[]).some((r) => !r.includes("*"))) return "A rule for grouping pages needs a *, such as /u/*.";
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 100 || limit > MAX_LIMIT)
    return `Choose a daily limit from 100 to ${MAX_LIMIT.toLocaleString("en-US")}.`;
  return null;
}
/** Reads a stored policy. Until the next day it can hold the page rules of two versions: see narrowed(). */
export function parsePolicy(json: string): Policy | null {
  try {
    const value: unknown = JSON.parse(json);
    return problem(value, Infinity) === null ? { ...(value as Policy), since: (value as Policy).since ?? {} } : null;
  } catch {
    return null;
  }
}

/** One difference between two policies, as a sentence for the public history and the review. */
export interface Change {
  item: Field | `event:${string}` | "paths" | "limit";
  text: string;
  /** More is counted from everyone than before: starts the next day, with a changed notice. */
  wider: boolean;
  /** Asks for something new: only a yes to the new notice covers it. */
  asks: boolean;
  /** Collected data that no longer has a reason to stay. */
  ends: boolean;
}
export const fieldNames: Record<Field, string> = {
  page: "Page",
  source: "Referring site",
  campaign: "Campaign",
  country: "Country",
  client: "Browser, system and device",
  time: "Time in view",
  visitor: "Visitors and visits",
};
const whoNames: Record<Who, string> = { all: "from everyone", ask: "only with a yes", off: "never" };
const RANK: Record<Who, number> = { off: 0, ask: 1, all: 2 };

export function changes(from: Policy, to: Policy): Change[] {
  const out: Change[] = [];
  for (const f of FIELDS) {
    const a = from.fields[f],
      b = to.fields[f];
    if (a !== b)
      out.push({ item: f, text: `${fieldNames[f]}: ${whoNames[b]}, was ${whoNames[a]}`, wider: b === "all", asks: b === "ask", ends: b === "off" });
  }
  for (const name of new Set([...Object.keys(from.events), ...Object.keys(to.events)])) {
    const a = from.events[name],
      b = to.events[name],
      item = itemOfEvent(name) as Change["item"],
      add = (text: string, more: Partial<Change> = {}) => out.push({ item, text, wider: false, asks: false, ends: false, ...more });
    if (!b) add(`No longer counts "${a!.says}"`, { ends: true });
    else if (!a) add(`Counts "${b.says}" ${whoNames[b.who]}`, { wider: b.who === "all", asks: b.who === "ask" });
    else {
      if (a.who !== b.who) add(`"${b.says}": ${whoNames[b.who]}, was ${whoNames[a.who]}`, { wider: b.who === "all", asks: b.who === "ask" });
      // An old yes was given to the old sentence.
      if (a.says !== b.says) add(`"${a.says}" now reads "${b.says}"`, { wider: b.who === "all", asks: b.who === "ask" });
      const fresh = (b.values ?? ["on its own"]).filter((v) => !(a.values ?? ["on its own"]).includes(v)),
        gone = (a.values ?? []).filter((v) => !b.values?.includes(v));
      if (fresh.length) add(`"${b.says}" can also be: ${fresh.join(", ")}`, { wider: b.who === "all", asks: b.who === "ask" });
      if (gone.length) add(`"${b.says}" can no longer be: ${gone.join(", ")}`);
    }
  }
  const lost = [...from.skip.filter((r) => !to.skip.includes(r)), ...from.group.filter((r) => !to.group.includes(r))],
    gained = [...to.skip.filter((r) => !from.skip.includes(r)), ...to.group.filter((r) => !from.group.includes(r))];
  // The first matching group rule wins, so their order matters too: a new one in front of an old one
  // can split its pages into finer groups, which is more detail.
  const reordered = !lost.length && from.group.some((r, i) => r !== to.group[i]);
  if (lost.length || reordered)
    out.push({
      item: "paths",
      text: lost.length ? `Pages no longer left out or grouped: ${lost.join(", ")}` : "Pages are grouped in another order",
      wider: to.fields.page === "all" || lost.some((r) => from.skip.includes(r)),
      asks: to.fields.page === "ask",
      ends: false,
    });
  if (gained.length) out.push({ item: "paths", text: `Pages left out or grouped: ${gained.join(", ")}`, wider: false, asks: false, ends: false });
  if (from.limit !== to.limit)
    out.push({ item: "limit", text: `At most ${to.limit.toLocaleString("en-US")} counts a day, was ${from.limit.toLocaleString("en-US")}`, wider: false, asks: false, ends: false });
  return out;
}

/** The part of a change that can apply at once: everything narrower, nothing wider for everyone. */
export function narrowed(from: Policy, to: Policy): Policy {
  const events: Policy["events"] = {};
  for (const [name, b] of Object.entries(to.events)) {
    const a = from.events[name];
    if (b.who === "ask") events[name] = b;
    else if (a) {
      const values = b.values && a.values ? b.values.filter((v) => a.values!.includes(v)) : undefined;
      // Its values changed altogether: nothing of the old event is left to count today.
      if (!b.values !== !a.values || (values && !values.length)) continue;
      events[name] = { ...a, ...(values && { values }) };
    }
  }
  return {
    ...to,
    fields: Object.fromEntries(FIELDS.map((f) => [f, RANK[to.fields[f]] > RANK[from.fields[f]] && to.fields[f] === "all" ? from.fields[f] : to.fields[f]])) as Policy["fields"],
    events,
    skip: [...new Set([...from.skip, ...to.skip])],
    // The old rules come first, so a page grouped today stays grouped the same way until tomorrow.
    group: [...new Set([...from.group, ...to.group])],
  };
}

/**
 * What saving does. `now` applies at once; `next`, when something widens for everyone, from the next
 * UTC day. `notice` is the highest number ever given for this app: a new question always gets a
 * higher one, so an old yes can never cover it.
 */
export function revise(from: Policy, to: Policy, notice: number): { now: Policy; next: Policy | null; notice: number; changes: Change[] } {
  const list = changes(from, to),
    fresh = list.filter((c) => c.asks),
    number = fresh.length ? notice + 1 : notice,
    // Pages without their old rules are a new question about the page.
    renewed = new Set<string>(fresh.map((c) => (c.item === "paths" ? "page" : c.item))),
    numbered = (policy: Policy): Policy => ({
      ...policy,
      since: Object.fromEntries(Object.keys(asked(policy)).map((item) => [item, renewed.has(item) ? number : (from.since[item] ?? number)])),
    }),
    wider = list.some((c) => c.wider);
  return { now: numbered(wider ? narrowed(from, to) : to), next: wider ? numbered(to) : null, notice: number, changes: list };
}

// ---- Words for visitors ---------------------------------------------------------------------

const visitorWords: Record<Field, string> = {
  page: "which page is viewed",
  source: "which website a visit came from",
  campaign: "which campaign link was used",
  country: "the country",
  client: "the kind of browser, system and device",
  time: "how long pages are in view",
  visitor: "how many visitors and visits there are",
};
/** What is counted, in a visitor's words, for `who`. Events use their own sentences. */
export const counted = (policy: Policy, who: Exclude<Who, "off">): string[] => [
  ...FIELDS.filter((f) => policy.fields[f] === who).map((f) => visitorWords[f]),
  ...Object.values(policy.events)
    .filter((e) => e.who === who)
    .map((e) => (e.values ? `${e.says} (${e.values.join(", ")})` : e.says)),
];
