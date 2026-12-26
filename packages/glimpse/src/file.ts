// glimpse.json: everything an app may count about the people who said yes, in plain words. The
// browser, the app's own server, Glimpse and the checker all read it with this file, so there is
// one set of rules. No DOM, Node or Workers types here.

export const PURPOSES = ["usage", "diagnostics", "performance"] as const;
export type Purpose = (typeof PURPOSES)[number];

export interface EventRule {
  purpose: Purpose;
  /** The sentence people read before they say yes. */
  says: string;
  /** The number of the notice it was first shown in, or last changed in. A yes to notice 2 covers 1 and 2. */
  notice: number;
  /** The only values it can carry. Without values or ranges it carries none. */
  values?: readonly string[];
  /** Turns a number into one of these labels: each holds what is below its limit; null has no limit. */
  ranges?: Readonly<Record<string, number | null>>;
  /** What the numbers of the ranges are, for people: "ms", "bytes", or a word such as "parts". */
  unit?: string;
}
export interface GlimpseFile {
  $schema?: string;
  /** The app's id in Glimpse. */
  app: string;
  /** The name people know. */
  name: string;
  /** The number of the notice people are shown now. It only goes up, also when an event is removed. */
  notice: number;
  /** What each tick box covers, in a few words. One for every purpose that is used. */
  purposes: Partial<Record<Purpose, string>>;
  /** What is never sent. */
  never: readonly string[];
  events: Readonly<Record<string, EventRule>>;
}

export const APP = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
export const EVENT = /^[a-zA-Z][a-zA-Z0-9_.-]{0,39}$/;
export const VALUE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,39}$/;
/** What an event without values is stored with. */
export const NONE = "none";
export const MAX_FILE = 65_536;
export const MAX_EVENTS = 100;
export const MAX_VALUES = 200;
export const MAX_TEXT = 160;
const MAX_UNIT = 20;
const MAX_NEVER = 8;
const MAX_NOTICE = 9999;

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const show = (value: unknown) => `"${String(value).slice(0, 60)}"`;
const stray = (value: Record<string, unknown>, known: readonly string[]) => Object.keys(value).find((key) => !known.includes(key));
const isNotice = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 1 && (value as number) <= MAX_NOTICE;
/** Control characters and the invisible ones that reorder text would let a sentence look like another. */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const isText = (value: unknown): value is string => typeof value === "string" && !!value.trim() && value === value.trim() && value.length <= MAX_TEXT && !HIDDEN.test(value);

/** Why this is not a usable glimpse.json, or null when it is one. */
export function problem(value: unknown): string | null {
  if (!isObject(value)) return "This is not a glimpse.json: it must be a JSON object.";
  const extra = stray(value, ["$schema", "app", "name", "notice", "purposes", "never", "events"]);
  if (extra !== undefined) return `Unknown entry ${show(extra)}.`;
  if (value.$schema !== undefined && typeof value.$schema !== "string") return `"$schema" must be text.`;
  if (typeof value.app !== "string" || !APP.test(value.app)) return `"app" must be the app's id in Glimpse, such as "my-app".`;
  if (!isText(value.name) || value.name.length > 60) return `"name" must be the app's name, at most 60 characters.`;
  if (!isNotice(value.notice)) return `"notice" must be the number of the notice people are shown now, from 1.`;
  if (!isObject(value.purposes)) return `"purposes" must say what each tick box covers.`;
  if (!Array.isArray(value.never) || !value.never.length || value.never.length > MAX_NEVER || !value.never.every(isText))
    return `"never" must list what is never sent, in 1 to ${MAX_NEVER} lines of at most ${MAX_TEXT} characters.`;
  if (!isObject(value.events) || !Object.keys(value.events).length) return `"events" must name at least one event.`;
  const events = Object.entries(value.events),
    used = new Set<string>();
  if (events.length > MAX_EVENTS) return `Use at most ${MAX_EVENTS} events.`;
  for (const [name, rule] of events) {
    const wrong = EVENT.test(name) ? ruleProblem(rule, value.notice) : "is not a usable name: start with a letter, then letters, digits, _ . or -, at most 40 in all";
    if (wrong) return `Event ${show(name)} ${wrong}.`;
    used.add((rule as EventRule).purpose);
  }
  for (const [purpose, text] of Object.entries(value.purposes)) {
    if (!(PURPOSES as readonly string[]).includes(purpose)) return `Unknown purpose ${show(purpose)}. Use ${PURPOSES.join(", ")}.`;
    if (!isText(text)) return `The text for ${show(purpose)} must have 1 to ${MAX_TEXT} characters.`;
    if (!used.has(purpose)) return `No event has the purpose ${show(purpose)}. Remove its text.`;
  }
  for (const purpose of used) if (!Object.hasOwn(value.purposes, purpose)) return `"purposes" needs a text for ${show(purpose)}.`;
  return JSON.stringify(value).length > MAX_FILE ? `The file is too long. Use at most ${MAX_FILE} characters.` : null;
}
function ruleProblem(rule: unknown, last: number): string | null {
  if (!isObject(rule)) return "must be an object";
  const extra = stray(rule, ["purpose", "says", "notice", "values", "ranges", "unit"]);
  if (extra !== undefined) return `has an unknown entry ${show(extra)}`;
  if (!(PURPOSES as readonly unknown[]).includes(rule.purpose)) return `needs a purpose: ${PURPOSES.join(", ")}`;
  if (!isText(rule.says)) return `needs a sentence in "says", at most ${MAX_TEXT} characters`;
  if (!isNotice(rule.notice) || rule.notice > last) return `needs a "notice" from 1 to ${last}, the number of the file`;
  if (rule.unit !== undefined && (rule.ranges === undefined || !isText(rule.unit) || rule.unit.length > MAX_UNIT)) return `can have a "unit" of at most ${MAX_UNIT} characters, only with "ranges"`;
  if (rule.values !== undefined && rule.ranges !== undefined) return `can have "values" or "ranges", not both`;
  if (rule.values === undefined && rule.ranges === undefined) return null;
  if (rule.values !== undefined && !Array.isArray(rule.values)) return `must list its "values"`;
  if (rule.ranges !== undefined && !isObject(rule.ranges)) return `must have "ranges" with a limit for each label`;
  const list = (rule.values ?? Object.keys(rule.ranges as object)) as unknown[],
    bad = list.find((v) => typeof v !== "string" || !VALUE.test(v));
  if (!list.length || list.length > MAX_VALUES) return `needs 1 to ${MAX_VALUES} values`;
  if (bad !== undefined) return `has an unusable value ${show(bad)}: start with a letter or digit, then letters, digits, _ . or -, at most 40 in all`;
  if (list.includes(NONE)) return `cannot have the value "${NONE}": that is what an event without a value is stored as`;
  if (new Set(list).size !== list.length) return "has a value twice";
  if (rule.ranges === undefined) return null;
  const limits = Object.values(rule.ranges as object);
  if (limits.some((limit) => limit !== null && !Number.isFinite(limit))) return `must have a number or null for each of its "ranges"`;
  if (limits.filter((limit) => limit === null).length !== 1) return `needs exactly one range without a limit (null)`;
  return new Set(limits).size === limits.length ? null : "has the same limit twice";
}

/** The file, or null when it is not usable. */
export const parseFile = (value: unknown): GlimpseFile | null => (problem(value) ? null : (value as GlimpseFile));

/** The rule of an event, never something every object has. */
export const ruleOf = (file: GlimpseFile, event: string): EventRule | undefined => (Object.hasOwn(file.events, event) ? file.events[event] : undefined);
/** Every value an event can be stored with. */
export const valuesOf = (rule: EventRule): readonly string[] => rule.values ?? (rule.ranges ? Object.keys(rule.ranges) : [NONE]);
const sorted = (ranges: NonNullable<EventRule["ranges"]>) => Object.entries(ranges).sort(([, a], [, b]) => (a ?? Infinity) - (b ?? Infinity));
/** The labels of the ranges from the lowest, each with its limits in words. Empty without ranges. */
export function rangesOf({ ranges, unit }: Pick<EventRule, "ranges" | "unit">): { value: string; text: string }[] {
  let from: readonly [number: string, unit: string] | undefined;
  return sorted(ranges ?? {}).map(([value, limit]) => {
    const to = limit === null ? undefined : amount(limit, unit),
      // "1,000 to below 5,000 parts", but "100 ms to below 1 s".
      low = from && from[0] + (from[1] === to?.[1] ? "" : from[1]),
      text = to ? `${low ? `${low} to ` : ""}below ${to.join("")}` : low ? `${low} or more` : "any number";
    from = to;
    return { value, text };
  });
}
/** A limit as people write it. A larger unit only where it stays exact. */
function amount(n: number, unit = ""): readonly [number: string, unit: string] {
  if (unit === "ms" && n >= 1000) return amount(n / 1000, "s");
  if (unit === "bytes")
    for (const [name, size] of [["GiB", 2 ** 30], ["MiB", 2 ** 20], ["KiB", 2 ** 10]] as const) if (n >= size && n % size === 0) return amount(n / size, name);
  return [n.toLocaleString("en", { maximumFractionDigits: 20 }), unit && ` ${unit}`];
}
/** The value to store: a listed one, the range a number falls in, or NONE. null when it is not in the file. */
export function valueOf(rule: EventRule, value?: string | number): string | null {
  if (rule.ranges && typeof value === "number") {
    if (!(value >= 0 && value < Infinity)) return null;
    return sorted(rule.ranges).find(([, limit]) => limit === null || value < limit)![0];
  }
  if (value === undefined) return rule.values || rule.ranges ? null : NONE;
  return (rule.values || rule.ranges) && valuesOf(rule).includes(String(value)) ? String(value) : null;
}
/** The purposes that have an event no newer than `notice`, in the order they are shown. */
export const purposesOf = (file: GlimpseFile, notice = Infinity): Purpose[] =>
  PURPOSES.filter((purpose) => Object.values(file.events).some((rule) => rule.purpose === purpose && rule.notice <= notice));

const ALONE = " This alone asks nobody again: if it changes what people agreed to, give the events it is about that notice too.";

/**
 * What a new version of the file may not do without asking people again: their yes was to what the
 * old one said. Values that join a list under an unchanged sentence are left to the person who
 * approves them in Glimpse. Finer ranges say more about someone, so they need a new yes.
 */
export function compare(before: GlimpseFile, after: GlimpseFile): string[] {
  const found: string[] = [],
    next = before.notice + 1,
    again = (what: string) => found.push(`${what}, so people must be asked again: use notice ${next} or higher for it and for the file.`);
  if (before.app !== after.app) found.push(`"app" was "${before.app}" and is now "${after.app}".`);
  if (after.notice < before.notice) found.push(`The notice of the file was ${before.notice} and is now ${after.notice}. It can only go up.`);
  for (const [name, rule] of Object.entries(after.events)) {
    const old = ruleOf(before, name),
      changed = old ? difference(old, rule) : "is new";
    if (changed && rule.notice <= before.notice) again(`"${name}" ${changed}`);
    else if (!changed && rule.notice < old!.notice) found.push(`"${name}" had notice ${old!.notice} and now has ${rule.notice}. It can only go up.`);
  }
  if (after.notice <= before.notice) {
    for (const purpose of PURPOSES)
      if (before.purposes[purpose] !== undefined && after.purposes[purpose] !== undefined && before.purposes[purpose] !== after.purposes[purpose])
        found.push(`The text for "${purpose}" changed. Use notice ${next} for the file.${ALONE}`);
    for (const line of before.never) if (!after.never.includes(line)) found.push(`"${line}" is no longer among what is never sent. Use notice ${next} for the file.${ALONE}`);
  }
  return found;
}
/** The events of both versions that say something else in the new one: another sentence, purpose or ranges. */
export const reworded = (before: GlimpseFile, after: GlimpseFile): string[] =>
  Object.entries(after.events).flatMap(([name, rule]) => {
    const old = ruleOf(before, name);
    return old && difference(old, rule) ? [name] : [];
  });
function difference(old: EventRule, rule: EventRule): string | null {
  if (old.purpose !== rule.purpose) return "has another purpose";
  if (old.says !== rule.says) return "has another sentence";
  return JSON.stringify(limits(old)) !== JSON.stringify(limits(rule)) || (!hasValues(old) && hasValues(rule)) ? "has other ranges or values" : null;
}
const hasValues = (rule: EventRule) => !!(rule.values || rule.ranges);
const limits = (rule: EventRule) => (rule.ranges ? [rule.unit ?? "", ...sorted(rule.ranges)] : null);

// ---- What the parts say to each other ----------------------------------------------------------

/** Between the browser and the app's own server: event, value and how often. */
export type Item = readonly [event: string, value: string, count: number];
export interface Batch {
  v: 1;
  items: readonly Item[];
}
/** Between the app's server and Glimpse. */
export type Sent = readonly [event: string, value: string, purpose: Purpose, count: number];
export const MAX_ITEMS = 50;
/** How often one item can count in one message. */
export const MAX_COUNT = 20;
/** Days for which Glimpse keeps the totals of apps. */
export const KEPT_DAYS = 90;
/** A yes or no lasts this long. */
export const CHOICE_MONTHS = 6;
