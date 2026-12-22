// Strict validation of what a browser sends to /t/. Unknown keys are errors, so a site can
// never slip in a field nobody reviewed.
import {
  MAX_PROPS,
  PERSON_ID,
  SCREENS,
  SITE_KEY,
  type DetailedPayload,
  type ForgetPayload,
  type TrackPayload,
} from "./contract";
import { cleanText, isCredentialName } from "./text";

const URL_MAX = 2048;
type Raw = Record<string, unknown>;
const record = (value: unknown): value is Raw => !!value && typeof value === "object" && !Array.isArray(value);
const only = (value: Raw, keys: readonly string[]) => Object.keys(value).every((key) => keys.includes(key));
const optional = (value: unknown, pattern: RegExp) => value === undefined || (typeof value === "string" && pattern.test(value));

function parse(body: string): Raw | null {
  try {
    const value: unknown = JSON.parse(body);
    return record(value) ? value : null;
  } catch {
    return null;
  }
}

function validProps(props: unknown): boolean {
  if (props === undefined) return true;
  if (!record(props)) return false;
  const entries = Object.entries(props);
  return (
    entries.length <= MAX_PROPS &&
    entries.every(
      ([key, value]) =>
        /^[A-Za-z][\w-]{0,39}$/.test(key) &&
        (typeof value === "boolean" || Number.isFinite(value) || (typeof value === "string" && value.length <= 120)),
    )
  );
}

const validDetails = (d: unknown): d is DetailedPayload =>
  record(d) &&
  only(d, ["c", "id", "l", "s", "a", "p"]) &&
  Number.isInteger(d.c) &&
  typeof d.id === "string" &&
  PERSON_ID.test(d.id) &&
  optional(d.l, /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{1,8}){0,3}$/) &&
  (d.s === undefined || (SCREENS as readonly unknown[]).includes(d.s)) &&
  optional(d.a, /^[\w .+()-]{1,40}$/) &&
  validProps(d.p);

export function parseEvent(body: string): (TrackPayload & { page: URL }) | null {
  const p = parse(body);
  if (
    !p ||
    !only(p, ["v", "k", "n", "u", "r", "d"]) ||
    p.v !== 1 ||
    !optional(p.k, SITE_KEY) ||
    p.k === undefined ||
    typeof p.n !== "string" ||
    !/^\P{Cc}{1,60}$/u.test(p.n) ||
    !p.n.trim() ||
    typeof p.u !== "string" ||
    p.u.length > URL_MAX ||
    (p.r !== undefined && (typeof p.r !== "string" || p.r.length > URL_MAX || !URL.canParse(p.r))) ||
    (p.d !== undefined && !validDetails(p.d)) ||
    !URL.canParse(p.u)
  )
    return null;
  return { ...(p as unknown as TrackPayload), page: new URL(p.u) };
}

export function parseForget(body: string): ForgetPayload | null {
  const p = parse(body);
  return p && only(p, ["v", "k", "id"]) && p.v === 1 && typeof p.k === "string" && SITE_KEY.test(p.k) && typeof p.id === "string" && PERSON_ID.test(p.id)
    ? (p as unknown as ForgetPayload)
    : null;
}

/** Properties as stored JSON: identifiers in text are replaced, and credential-like names are dropped. */
export function cleanProps(props: DetailedPayload["p"]): string | null {
  const out: NonNullable<DetailedPayload["p"]> = {};
  for (const [key, value] of Object.entries(props ?? {})) {
    if (isCredentialName(key)) continue;
    const clean = typeof value === "string" ? cleanText(value, 120, true) : value;
    if (clean !== null) out[key] = clean;
  }
  return Object.keys(out).length ? JSON.stringify(out) : null;
}
