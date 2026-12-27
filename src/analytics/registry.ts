// The app registry behind /api/apps. Apps are data: adding one needs no deployment.
import { BUILTIN_APPS, isBuiltinApp } from "../contract";
import { DAY, isoDay } from "../dates";
import { decide, links, Refused } from "../events";
import { migrationPending, missingForApp, missingMigrations } from "../migrations";
import { writeBody } from "../sources/api";
import { APP_ID, COLORS, RESERVED_APP_IDS, type AppConfig, type Color, type Erasable, type RefusalReason, type Setup } from "./contract";
import { hostMatches, MAX_HOSTS, normalizeHost } from "./hosts";
import { asked, changes, EVENT_NAME, parsePolicy, presetPolicy, PRESETS, problem, revise, type Policy, type Preset } from "./policy";
import { recentRefusals } from "./refusals";
import { visitorSecret, type SecretEnv } from "./visitor";

const seconds = (now: Date) => Math.floor(now.getTime() / 1000);
const iso = (at: number) => new Date(at * 1000).toISOString();

// ---- Policies -------------------------------------------------------------------------------

type PolicyRow = { app: string; version: number; starts: number; body: string; applies: number };
/**
 * Whether the time of a version has come. One that was not planned for later applies from the moment
 * it is saved, also for a message that was received just before and is counted just after.
 */
const applies = (seconds: string) => `(p.starts<=${seconds} OR p.starts<=unixepoch(p.created_at))`;
// Of each app the version that applies, which is the highest whose time has come, and the newest.
// ?1 Unix seconds, ?2 an app or NULL for all.
const POLICIES = `SELECT p.app, p.version, p.starts, p.body, ${applies("?1")} AS applies FROM apps a JOIN policies p ON p.app=a.id AND p.version IN (
    (SELECT MAX(version) FROM policies WHERE app=a.id), (SELECT MAX(version) FROM policies p WHERE app=a.id AND ${applies("?1")}))
  WHERE ?2 IS NULL OR a.id=?2 ORDER BY p.version`;
/**
 * Fails, and with it the transaction it is in, when a newer version than ?2 applies to app ?1 at ?3:
 * the text is not JSON. Without one there is no row and nothing to fail.
 */
export const NEWER_POLICY = `SELECT json('newer policy: ' || version) FROM policies p WHERE app=?1 AND version>?2 AND ${applies("?3")}`;
/** A policy that is missing or cannot be read collects nothing. */
const readable = (body: string | undefined): Policy => (body && parsePolicy(body)) || presetPolicy("none");
/** `version`: of the policy that applies, 0 without one. */
function policiesOf(rows: PolicyRow[]): Pick<AppConfig, "policy" | "policyVersion" | "pending"> & { version: number } {
  const newest = rows.at(-1),
    current = rows.filter((r) => r.applies).at(-1);
  return {
    policy: readable(current?.body),
    version: current?.version ?? 0,
    policyVersion: newest?.version ?? 0,
    pending: newest && !newest.applies ? { policy: readable(newest.body), starts: iso(newest.starts) } : null,
  };
}

// ---- What the collector needs ------------------------------------------------------------------

export interface Site extends Pick<AppConfig, "id" | "name" | "siteKey" | "hosts" | "collecting" | "policy" | "pending"> {
  firstDay: string | null;
  /** The version of `policy`. */
  version: number;
}
export async function siteByKey(db: D1Database, key: string, now: Date): Promise<Site | null> {
  const app = await db
    .prepare("SELECT id, name, hosts, collecting, first_day FROM apps WHERE site_key=?")
    .bind(key)
    .first<{ id: string; name: string; hosts: string; collecting: number; first_day: string | null }>();
  if (!app) return null;
  const { results } = await db.prepare(POLICIES).bind(seconds(now), app.id).all<PolicyRow>(),
    { policy, version, pending } = policiesOf(results);
  return { id: app.id, name: app.name, siteKey: key, hosts: JSON.parse(app.hosts) as string[], collecting: !!app.collecting, policy, version, pending, firstDay: app.first_day };
}
/** Every version that ever applied, oldest first. A pending one that was replaced before its day never did. */
export async function siteHistory(db: D1Database, app: string, now: Date): Promise<{ starts: string; policy: Policy }[]> {
  const { results } = await db
    .prepare(
      `SELECT starts, body, created_at FROM policies p WHERE app=?1 AND starts<=?2
        AND NOT EXISTS (SELECT 1 FROM policies later WHERE later.app=?1 AND later.version>p.version AND later.starts<=p.starts) ORDER BY version`,
    )
    .bind(app, seconds(now))
    .all<{ starts: number; body: string; created_at: string }>();
  // The version an app got from the migration has always applied; it is as old as its row.
  return results.map((r) => ({ starts: r.starts ? iso(r.starts) : r.created_at, policy: readable(r.body) }));
}

// ---- Reading -------------------------------------------------------------------------------------

type Row = {
  id: string;
  name: string;
  site_key: string;
  hosts: string;
  color: string;
  collecting: number;
  builtin: number;
  created_at: string;
  first_day: string | null;
  refused_host: string | null;
  refused_at: string | null;
  last: string | null;
};
// The primary key finds the newest hour without reading the others.
const SELECT = `SELECT a.*, (SELECT day||'T'||value||':00:00Z' FROM counts WHERE app=a.id AND kind='hour' AND count>0 ORDER BY day DESC, value DESC LIMIT 1) AS last FROM apps a`;

async function read(db: D1Database, id: string | null, now: Date): Promise<AppConfig[]> {
  const [[apps, policies, refusals], lists] = await Promise.all([
      db.batch([
        db.prepare(`${SELECT} WHERE ?1 IS NULL OR a.id=?1 ORDER BY a.name COLLATE NOCASE, a.id`).bind(id),
        db.prepare(POLICIES).bind(seconds(now), id),
        recentRefusals(db, now),
      ]) as unknown as Promise<[D1Result<Row>, D1Result<PolicyRow>, D1Result<{ app: string; reason: RefusalReason; count: number }>]>,
      links(db, id, now),
    ]),
    of = <T extends { app: string }>(rows: T[], app: string) => rows.filter((r) => r.app === app);
  return apps.results.map((r) => {
    const hosts = JSON.parse(r.hosts) as string[],
      { policy, policyVersion, pending } = policiesOf(of(policies.results, r.id));
    return {
      id: r.id,
      name: r.name,
      siteKey: r.site_key,
      hosts,
      color: r.color as Color,
      collecting: !!r.collecting,
      builtin: !!r.builtin,
      createdAt: r.created_at,
      lastSeen: r.last,
      policy,
      policyVersion,
      pending,
      counted: r.first_day !== null,
      refusals: of(refusals.results, r.id).map(({ reason, count }) => ({ reason, count })),
      // For up to a minute after a hostname was added, an isolate may still refuse it and write it again.
      refusedHost: r.refused_host && r.refused_at && !hostMatches(hosts, r.refused_host) ? { host: r.refused_host, at: r.refused_at } : null,
      link: lists.get(r.id) ?? null,
    };
  });
}
/** Every registered app, by name. */
export const listApps = (db: D1Database, now = new Date()): Promise<AppConfig[]> => read(db, null, now);
export const getApp = async (db: D1Database, id: string, now = new Date()): Promise<AppConfig | null> => (await read(db, id, now))[0] ?? null;
export const setupOf = (env: SecretEnv): Setup => ({ visitorSecret: visitorSecret(env) !== null });

// ---- Writing -------------------------------------------------------------------------------------

/** A problem the person filling in the form can fix; its message is shown as is. */
class Invalid extends Error {}
/** Someone else saved in between. */
class Conflict extends Error {}

const newKey = () =>
  `gl_${[...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, "0")).join("")}`;

function slug(name: string): string {
  const base = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 36)
    .replace(/^-+|-+$/g, "");
  return base || "app";
}

type Fields = Partial<Pick<AppConfig, "name" | "hosts" | "color" | "collecting">>;
/** Validates the fields present in `body`; `allowed` lists the keys this request may carry. */
function fields(body: Record<string, unknown>, allowed: readonly string[]): Fields {
  const extra = Object.keys(body).find((key) => !allowed.includes(key));
  if (extra !== undefined) throw new Invalid(`Unknown field "${extra.slice(0, 40)}".`);
  const out: Fields = {};
  if (body.name !== undefined) {
    const name = typeof body.name === "string" ? body.name.replace(/\s+/g, " ").trim() : "";
    if (!name) throw new Invalid("Enter a name.");
    if (name.length > 60 || /\p{Cc}/u.test(name)) throw new Invalid("Use a name of at most 60 characters.");
    out.name = name;
  }
  if (body.hosts !== undefined) {
    if (!Array.isArray(body.hosts) || body.hosts.some((h) => typeof h !== "string"))
      throw new Invalid("Hostnames must be a list of text values.");
    const hosts = (body.hosts as string[])
      .filter((h) => h.trim())
      .map((input) => {
        const host = normalizeHost(input);
        if (!host) throw new Invalid(`"${input.trim().slice(0, 80)}" is not a usable hostname. Use one like app.example.com or *.example.com.`);
        return host;
      });
    out.hosts = [...new Set(hosts)];
    if (out.hosts.length > MAX_HOSTS) throw new Invalid(`Use at most ${MAX_HOSTS} hostnames.`);
  }
  if (body.color !== undefined) {
    if (!(COLORS as readonly unknown[]).includes(body.color)) throw new Invalid(`Choose one of these colours: ${COLORS.join(", ")}.`);
    out.color = body.color as Color;
  }
  if (body.collecting !== undefined) {
    if (typeof body.collecting !== "boolean") throw new Invalid('"collecting" must be true or false.');
    out.collecting = body.collecting;
  }
  return out;
}

/** Highest number of characters of a stored policy; the table has the same limit. */
const MAX_POLICY = 32768;
function policyText(policy: Policy): string {
  const text = JSON.stringify(policy);
  if (text.length > MAX_POLICY) throw new Invalid("This is too long to save. Use fewer events, values or page rules.");
  return text;
}

async function createApp(db: D1Database, body: Record<string, unknown>, now: Date): Promise<AppConfig> {
  const { preset = "visits", ...rest } = body,
    { name, hosts, color } = fields(rest, ["name", "hosts", "color"]);
  if (name === undefined) throw new Invalid("Enter a name.");
  if (hosts === undefined) throw new Invalid("Send a list of hostnames; it may be empty.");
  if (!(PRESETS as readonly unknown[]).includes(preset)) throw new Invalid(`Choose one of these presets: ${PRESETS.join(", ")}.`);
  const policy = presetPolicy(preset as Preset),
    notice = Math.max(0, ...Object.values(policy.since));
  const { results } = await db.prepare("SELECT id, color FROM apps").all<{ id: string; color: string }>(),
    ids = new Set([...RESERVED_APP_IDS, ...BUILTIN_APPS, ...results.map((r) => r.id)]),
    used = new Set(results.map((r) => r.color)),
    chosen = color ?? COLORS.find((c) => !used.has(c)) ?? COLORS[results.length % COLORS.length]!,
    base = slug(name),
    key = newKey();
  // The primary key decides when two requests want the same ID at once.
  for (let n = 1; n < 1000; n++) {
    const id = n === 1 ? base : `${base}-${n}`;
    if (ids.has(id)) continue;
    const [added] = await db.batch([
      db
        .prepare("INSERT OR IGNORE INTO apps(id,name,site_key,hosts,color,created_at) VALUES(?,?,?,?,?,?)")
        .bind(id, name, key, JSON.stringify(hosts), chosen, now.toISOString()),
      // Only for the app that this request added.
      db
        .prepare("INSERT INTO policies(app,version,starts,notice,body,created_at) SELECT id,1,?3,?4,?5,?6 FROM apps WHERE id=?1 AND site_key=?2")
        .bind(id, key, seconds(now), notice, policyText(policy), now.toISOString()),
    ]);
    if (added!.meta.changes) return (await getApp(db, id, now))!;
  }
  throw new Invalid("Choose a different name.");
}

async function updateApp(db: D1Database, app: AppConfig, patch: Fields): Promise<void> {
  const columns = Object.entries(patch).map(([key, value]) => [key, Array.isArray(value) ? JSON.stringify(value) : typeof value === "boolean" ? +value : value] as const);
  if (!columns.length) throw new Invalid("Nothing to change.");
  // The row may name a host that `app` leaves out because it is registered by now.
  const { hosts } = patch,
    refused = hosts && (await db.prepare("SELECT refused_host FROM apps WHERE id=?").bind(app.id).first<string | null>("refused_host")),
    solved = hosts && refused && hostMatches(hosts, refused);
  await db
    .prepare(`UPDATE apps SET ${columns.map(([key]) => `${key}=?`).join(",")}${solved ? ",refused_host=NULL,refused_at=NULL" : ""} WHERE id=?`)
    .bind(...columns.map(([, value]) => value), app.id)
    .run();
}

const ERASABLE = ["page", "source", "campaign", "country", "client", "time", "visitor"] as const;
/**
 * The totals to delete. Only what the new policy has off, so that nothing deleted fills up again. An
 * isolate that still remembers the old policy cannot do that either: see count() in ./collect.ts.
 */
function erasures(erase: unknown, to: Policy): Erasable[] {
  if (erase === undefined) return [];
  if (!Array.isArray(erase)) throw new Invalid("Send what to delete as a list.");
  return [...new Set(erase as unknown[])].map((item) => {
    const field = ERASABLE.find((f) => f === item),
      event = typeof item === "string" && item.startsWith("event:") ? item.slice(6) : null;
    if (!field && !(event !== null && EVENT_NAME.test(event))) throw new Invalid(`"${String(item).slice(0, 50)}" cannot be deleted.`);
    if (field ? to.fields[field] !== "off" : Object.hasOwn(to.events, event!))
      throw new Invalid(`Turn ${field ?? event} off before you delete its totals.`);
    return item as Erasable;
  });
}
function erase(db: D1Database, app: string, item: Erasable): D1PreparedStatement[] {
  const run = (sql: string, ...values: string[]) => db.prepare(sql).bind(app, ...values);
  if (item === "time") return [run("UPDATE counts SET seconds=0 WHERE app=?1 AND kind='hour' AND seconds>0")];
  if (item === "visitor")
    return [
      run("UPDATE counts SET visitors=0, visits=0, engaged=0 WHERE app=?1 AND (visits>0 OR engaged>0)"),
      // Where a visitor's visit was all that a row counted, nothing is left of it.
      run("DELETE FROM counts WHERE app=?1 AND count=0 AND seconds=0 AND visits=0"),
      run("DELETE FROM seen WHERE app=?1"),
    ];
  if (item.startsWith("event:"))
    return [run("DELETE FROM counts WHERE app=?1 AND kind='event' AND (value=?2 OR substr(value,1,length(?2)+1)=?2||'/')", item.slice(6))];
  return [run("DELETE FROM counts WHERE app=?1 AND kind=?2", item)];
}

/**
 * Saves what a site sends. What is narrower applies at once. What counts more from everyone waits
 * for the next UTC day, so that a day is never half one and half the other, unless nothing was
 * counted yet. A change that still waits is replaced: nobody saw it applied.
 */
async function savePolicy(db: D1Database, app: AppConfig, body: Record<string, unknown>, now: Date): Promise<void> {
  const { policy: wanted, version, erase: unwanted, ...rest } = body;
  fields(rest, []);
  const wrong = problem(wanted);
  if (wrong) throw new Invalid(wrong);
  if (!Number.isInteger(version)) throw new Invalid("Send the version that you changed.");
  if (version !== app.policyVersion) throw new Conflict();
  const to: Policy = { ...(wanted as Policy), since: {} },
    items = erasures(unwanted, to),
    highest = await db.prepare("SELECT MAX(notice) AS n FROM policies WHERE app=?").bind(app.id).first<number | null>("n"),
    revised = revise(app.policy, to, highest ?? 0),
    saved: [starts: number, policy: Policy][] = [];
  if (!app.counted) saved.push([seconds(now), revised.next ?? revised.now]);
  else {
    // Without a difference today there is only tomorrow's version to save.
    const same = !changes(app.policy, revised.now).length && JSON.stringify(asked(app.policy)) === JSON.stringify(asked(revised.now));
    if (!same || (app.pending && !revised.next)) saved.push([seconds(now), revised.now]);
    if (revised.next) saved.push([(Date.parse(isoDay(now)) + DAY) / 1000, revised.next]);
  }
  if (!revised.changes.length && !app.pending) saved.length = 0;
  if (!saved.length && !items.length) throw new Invalid("Nothing to change.");
  try {
    await db.batch([
      ...saved.map(([starts, policy], i) =>
        db
          .prepare("INSERT INTO policies(app,version,starts,notice,body,created_at) VALUES(?,?,?,?,?,?)")
          .bind(app.id, app.policyVersion + 1 + i, starts, revised.notice, policyText(policy), now.toISOString()),
      ),
      ...items.flatMap((item) => erase(db, app.id, item)),
    ]);
  } catch (error) {
    // Two people saved at the same moment. The whole batch is undone, deletions included.
    if (/UNIQUE constraint failed/i.test(String(error))) throw new Conflict();
    throw error;
  }
}

const json = (body: unknown, status = 200, headers?: HeadersInit) => Response.json(body, { status, headers });
const fail = (error: string, status: number, headers?: HeadersInit) => json({ error }, status, headers);

/** Bytes: a policy of MAX_POLICY characters, at up to 3 each. */
const MAX_BODY = 100_000;

/** /api/apps and /api/apps/<id>, behind Access. Storage failures are handled by the caller. */
export async function appsApi(request: Request, env: Pick<Env, "DB"> & SecretEnv, now = new Date()): Promise<Response> {
  const { DB: db } = env,
    id = new URL(request.url).pathname.slice("/api/apps".length).replace(/^\//, "");
  if (["GET", "HEAD"].includes(request.method) && !id) return json({ apps: await listApps(db, now), setup: setupOf(env) });
  if (id && !APP_ID.test(id)) return fail("App not found.", 404);
  if (request.method !== "POST") return fail("Method not allowed.", 405, { Allow: id ? "POST" : "GET, HEAD, POST" });
  const body = await writeBody(request, MAX_BODY);
  if (body instanceof Response) return fail(await body.text(), body.status);
  try {
    if (!id) return json(await createApp(db, body, now), 201);
    const app = await getApp(db, id, now);
    if (!app) {
      const missing = await missingForApp(db, id);
      return missing.length ? migrationPending(missing) : fail("App not found.", 404);
    }
    const { action, ...rest } = body;
    if (action === "update") {
      await updateApp(db, app, fields(rest, ["name", "hosts", "color", "collecting"]));
      return json(await getApp(db, id, now));
    }
    if (action === "policy") {
      await savePolicy(db, app, rest, now);
      return json(await getApp(db, id, now));
    }
    if (action === "events") {
      const missing = await missingMigrations(db, "app_events");
      if (missing.length) return migrationPending(missing);
      await decide(db, id, rest, now);
      return json(await getApp(db, id, now));
    }
    if (action === "rotate-key") {
      fields(rest, []);
      await db.prepare("UPDATE apps SET site_key=? WHERE id=?").bind(newKey(), id).run();
      return json(await getApp(db, id, now));
    }
    if (action === "delete") {
      const { confirm, ...other } = rest;
      fields(other, []);
      // Also an app someone gave a built-in app's id before the migration that adds it.
      if (app.builtin || isBuiltinApp(id)) return fail(`${app.name} is built in and cannot be deleted. Turn off collection instead.`, 409);
      if (confirm !== id) return fail(`Type ${id} to confirm.`, 400);
      // Its totals, markers, policies and refusals go with the row; the older tables do not refer to it.
      await db.batch([
        db.prepare("DELETE FROM events WHERE app=?").bind(id),
        db.prepare("DELETE FROM visits WHERE app=?").bind(id),
        db.prepare("DELETE FROM apps WHERE id=? AND builtin=0").bind(id),
      ]);
      return new Response(null, { status: 204 });
    }
    return fail("Unknown action.", 400);
  } catch (error) {
    if (error instanceof Invalid) return fail(error.message, 400);
    if (error instanceof Refused) return fail(error.message, error.status);
    if (error instanceof Conflict) return fail("Someone else changed this in the meantime. Reload the page and try again.", 409);
    throw error;
  }
}
