// Strict validation of what a browser sends to /t/event. Unknown keys are errors, so a site can
// never slip in a field nobody reviewed. Whether the site may send it is up to accept() in ./policy.ts.
import { SITE_KEY } from "./contract";
import { MAX_SECONDS, type Message } from "./policy";

/**
 * Bytes. The longest message is a pageview of about 8,250: a path of 1,000 characters and three
 * campaign parts of 100, at up to 6 bytes each in JSON (7,800), a hostname of 253, and 200 for the
 * site key, the notice number and the JSON around them. test/collect.test.ts builds it.
 */
export const BODY_LIMIT = 8448;
// Cleaning takes time that grows with the square of the length, so every part has its own limit.
const PAGE_MAX = 1000,
  CAMPAIGN_MAX = 100,
  // Longer than any event or value a site can declare, so a wrong one is refused as such.
  NAME_MAX = 100;
type Raw = Record<string, unknown>;
const record = (value: unknown): value is Raw => !!value && typeof value === "object" && !Array.isArray(value);
const only = (value: Raw, keys: readonly string[]) => Object.keys(value).every((key) => keys.includes(key));
const text = (value: unknown, max: number): value is string => typeof value === "string" && value.length <= max;
const optional = (value: unknown, valid: (value: unknown) => boolean) => value === undefined || valid(value);

function parse(body: string): Raw | null {
  try {
    const value: unknown = JSON.parse(body);
    return record(value) ? value : null;
  } catch {
    return null;
  }
}

const ENVELOPE = ["v", "site", "yes", "kind"];
const KINDS: Record<Message["kind"], (m: Raw) => boolean> = {
  view: (m) =>
    only(m, [...ENVELOPE, "page", "source", "campaign", "inside", "again"]) &&
    optional(m.inside, (inside) => inside === true) &&
    optional(m.again, (again) => again === true) &&
    optional(m.page, (page) => text(page, PAGE_MAX) && /^\/[^?#]*$/.test(page)) &&
    // A hostname or an Android app, as the tracker takes them from the referrer.
    optional(m.source, (source) => text(source, 253) && /^[\w.-]+$/.test(source)) &&
    optional(
      m.campaign,
      (c) => record(c) && only(c, ["source", "medium", "name"]) && Object.values(c).every((part) => text(part, CAMPAIGN_MAX)),
    ),
  time: (m) => only(m, [...ENVELOPE, "seconds"]) && Number.isInteger(m.seconds) && (m.seconds as number) >= 1 && (m.seconds as number) <= MAX_SECONDS,
  event: (m) => only(m, [...ENVELOPE, "event", "value"]) && text(m.event, NAME_MAX) && optional(m.value, (value) => text(value, NAME_MAX)),
};

export function parseMessage(body: string): Message | null {
  const m = parse(body);
  return m &&
    m.v === 2 &&
    typeof m.site === "string" &&
    SITE_KEY.test(m.site) &&
    optional(m.yes, (yes) => Number.isSafeInteger(yes) && (yes as number) >= 1) &&
    typeof m.kind === "string" &&
    Object.hasOwn(KINDS, m.kind) &&
    KINDS[m.kind as Message["kind"]](m)
    ? (m as unknown as Message)
    : null;
}
/** The site key of a message that cannot be used, so that its owner learns about it. */
export function siteOf(body: string): string | null {
  const site = parse(body)?.site;
  return typeof site === "string" && SITE_KEY.test(site) ? site : null;
}
