// The public side of web analytics: the tracker with a site's settings, the page that says what the
// site collects, and the messages that are added to its totals. Everything here is reachable
// without Access, so it validates strictly and never explains a refusal.
import { isoDay } from "../dates";
import { logFailure } from "../errors";
import { missingMigrations } from "../migrations";
import { readBody } from "../sources/api";
import { acquisition } from "./acquisition";
import { isBot, parseAgent } from "./agent";
import { EVENT_PATH, SCRIPT_ASSET, SITE_KEY, TRACK_PREFIX, VISIT_SLOTS, type RefusalReason } from "./contract";
import { hostMatches, hostnameOf, isLocal, normalizeHost } from "./hosts";
import { NOTICE_CSP, noticeHtml } from "./notice";
import { cleanPath } from "./paths";
import { BODY_LIMIT, parseMessage, siteOf } from "./payload";
import { accept, allowed, type Field, type Message, type Policy, type ViewMessage } from "./policy";
import { refuse } from "./refusals";
import { NEWER_POLICY, siteByKey, siteHistory, type Site } from "./registry";
import { PLACEHOLDER, siteConfig } from "./site";
import { networkValue, senderValue, visitorSecret, visitorValue, type SecretEnv } from "./visitor";

type Limits = Pick<Env, "INGEST_LIMIT" | "NETWORK_LIMIT" | "APP_LIMIT">;
type TrackEnv = Pick<Env, "DB" | "ASSETS"> & Partial<Limits> & SecretEnv;

const HEADERS = { "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" };
// Sites with Cross-Origin-Embedder-Policy can use the script too. Nothing here is private.
const SHARED = { ...HEADERS, "Cross-Origin-Resource-Policy": "cross-origin", "Access-Control-Allow-Origin": "*" };
const reply = (status: number, headers: Record<string, string> = {}) =>
  new Response(null, { status, headers: { ...SHARED, "Cache-Control": "no-store", ...headers } });
/** How long a browser keeps the script and the page. A change reaches every visitor within this and MINUTE. */
const BROWSER_CACHE = "public, max-age=600";

/** Everything under /t/. Never throws and never sets a cookie. */
export async function track(request: Request, env: TrackEnv, now = new Date()): Promise<Response> {
  const path = new URL(request.url).pathname;
  try {
    if (path === EVENT_PATH) return await receive(request, env, now);
    const name = path.slice(TRACK_PREFIX.length),
      key = name.replace(/\.js$/, "");
    if (!SITE_KEY.test(key)) return reply(404);
    if (!["GET", "HEAD"].includes(request.method)) return reply(405, { Allow: "GET, HEAD" });
    if ((await missingMigrations(env.DB, "analytics")).length) return reply(503, { "Retry-After": "300" });
    const site = await siteOfKey(env.DB, key, now);
    if (!site) return reply(404);
    return await (name === key ? notice(request, env, site, now) : script(request, env, site));
  } catch (error) {
    logFailure("Tracking request failed", error);
    return reply(503, { "Retry-After": "60" });
  }
}

// ---- What each isolate remembers ----------------------------------------------------------

const MINUTE = 60_000;
type Memory = {
  /** Sites by key, so that most messages do not read them again. `page`: what notice() made of it. */
  sites: Map<string, { at: number; site: Site; page?: string }>;
  /** What an app has counted today: read from the database, plus what this isolate added since. */
  used: Map<string, { at: number; day: string; count: number; quiet: number }>;
};
const memories = new WeakMap<D1Database, Memory>();
function memory(db: D1Database): Memory {
  const known = memories.get(db) ?? { sites: new Map(), used: new Map() };
  memories.set(db, known);
  return known;
}
const fresh = (at: number, now: Date) => now.getTime() >= at && now.getTime() < at + MINUTE;

/**
 * The site of a key, at most a minute old: a pause or a new hostname holds everywhere after that. A
 * newer policy stops at once what it no longer allows, because count() looks for one. What only the
 * new one allows is counted once this copy is read again.
 */
async function siteOfKey(db: D1Database, key: string, now: Date): Promise<Site | null> {
  const { sites } = memory(db),
    known = sites.get(key);
  if (known && fresh(known.at, now)) return known.site;
  const site = await siteByKey(db, key, now);
  // Unknown keys are not remembered: anyone can make up any number of them.
  if (site) sites.set(key, { at: now.getTime(), site });
  else sites.delete(key);
  return site;
}
/** What the daily number of an app does not contain: seconds, and what a yes adds to a page that is counted already. */
const isQuiet = (message: Message) => message.kind === "time" || (message.kind === "view" && !!message.again);
/**
 * Whether an app reached its daily limit. Isolates do not see each other's last minute, so with
 * much traffic the total can end somewhat above the limit. Quiet messages would never reach it, and
 * each of them is a write, so they have an allowance of their own, as large as the limit. Only this
 * isolate counts them, so that number is rougher still.
 */
async function full(db: D1Database, site: Site, message: Message, day: string, now: Date): Promise<boolean> {
  const { used } = memory(db);
  let today = used.get(site.id);
  if (!today || today.day !== day || !fresh(today.at, now)) {
    const count = await db
        .prepare("SELECT COALESCE(SUM(count),0) AS n FROM counts WHERE app=? AND kind IN ('hour','event') AND day=?")
        .bind(site.id, day)
        .first<number>("n"),
      // Looked up again: others may have added to it while this one waited. It is in no table, so it is kept.
      last = used.get(site.id);
    today = { at: now.getTime(), day, count: count ?? 0, quiet: last?.day === day ? last.quiet : 0 };
    used.set(site.id, today);
  }
  const { limit } = site.policy;
  return today.count >= limit || (isQuiet(message) && today.quiet >= limit);
}

// ---- The script and the page ----------------------------------------------------------------

async function script(request: Request, env: TrackEnv, site: Site): Promise<Response> {
  // A fresh request: the asset binding never sees the visitor's headers.
  const asset = await env.ASSETS.fetch(new URL(SCRIPT_ASSET, request.url).href),
    source = asset.ok ? await asset.text() : "";
  if (!source.includes(PLACEHOLDER)) {
    console.error("The tracker is missing from the build");
    return reply(503, { "Retry-After": "60" });
  }
  // A function, because "$" has a meaning in a replacement text.
  const body = source.replace(PLACEHOLDER, () => JSON.stringify(siteConfig(site))),
    hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body)), 0, 16),
    etag = `"${[...hash].map((b) => b.toString(16).padStart(2, "0")).join("")}"`,
    headers = { ...SHARED, "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": BROWSER_CACHE, ETag: etag };
  // Compression on the way turns the tag into a weak one.
  const seen = (request.headers.get("If-None-Match") ?? "").split(",").map((tag) => tag.trim().replace(/^W\//, ""));
  if (seen.includes(etag)) return new Response(null, { status: 304, headers });
  return new Response(request.method === "HEAD" ? null : body, { headers });
}

async function notice(request: Request, env: TrackEnv, site: Site, now: Date): Promise<Response> {
  if (!site.hosts.length) return reply(404);
  const { name, siteKey, hosts, collecting, policy, pending } = site,
    // Not a developer's own computer, where visitors find no switch. "*.example.com" does not cover
    // example.com, so a site with nothing else gets no link to its switch.
    host = hosts.find((h) => !h.startsWith("*.") && !isLocal(h)) ?? hosts.find((h) => h.startsWith("*.")) ?? hosts[0]!,
    // Made once for as long as the site is remembered: the history can be long, and anyone may ask for this page.
    known = memory(env.DB).sites.get(siteKey),
    html = known?.page ?? noticeHtml({ id: site.id, name, siteKey, host, collecting, policy, pending, history: await siteHistory(env.DB, site.id, now) }, now);
  if (known) known.page = html;
  return new Response(request.method === "HEAD" ? null : html, {
    headers: {
      ...HEADERS,
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": NOTICE_CSP,
      "X-Robots-Tag": "noindex",
      "Cache-Control": BROWSER_CACHE,
    },
  });
}

// ---- Messages --------------------------------------------------------------------------------

async function receive(request: Request, env: TrackEnv, now: Date): Promise<Response> {
  if (request.method === "OPTIONS")
    return reply(204, {
      "Access-Control-Allow-Methods": "POST",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Max-Age": "86400",
      Allow: "OPTIONS, POST",
    });
  if (request.method !== "POST") return reply(405, { Allow: "OPTIONS, POST" });
  const { DB: db } = env,
    header = (name: string) => request.headers.get(name) ?? "";
  // The visitor's browser says no, so not even the message is read.
  if (header("Sec-GPC") === "1" || header("DNT") === "1") return reply(202);
  if ((await missingMigrations(db, "analytics")).length) return reply(503, { "Retry-After": "300" });
  const day = isoDay(now),
    ip = header("CF-Connecting-IP"),
    ua = header("User-Agent"),
    busy = () => reply(429, { "Retry-After": "60" });
  // First, because a sender can vary everything else: the user agent and the site key.
  if (await limited(env, "NETWORK_LIMIT", await networkValue(db, day, ip))) return busy();
  const body = await readBody(request, BODY_LIMIT);
  if (body === null) return reply(413);

  const message = parseMessage(body);
  if (!message) {
    const key = isBot(ua) ? null : siteOf(body),
      site = key && (await siteOfKey(db, key, now));
    if (site) await refuse(db, site.id, "format", now);
    return reply(400);
  }
  const site = await siteOfKey(db, message.site, now),
    origin = hostnameOf(request.headers.get("Origin"));
  if (!site || !origin || !hostMatches(site.hosts, origin)) {
    // An unknown key and a wrong origin look the same. Local pages are somebody's development.
    if (origin && isLocal(origin)) return reply(202);
    if (site && !isBot(ua)) await refuse(db, site.id, "host", now, origin && normalizeHost(origin));
    return reply(403);
  }
  if (!site.collecting || isBot(ua)) return reply(202);
  if ((await limited(env, "INGEST_LIMIT", await senderValue(db, day, site.id, ip, ua))) || (await limited(env, "APP_LIMIT", site.id))) return busy();

  const context = { request, ip, ua, day, now };
  try {
    await take(env, site, message, context);
  } catch (error) {
    // Perhaps because a newer policy applies. Whatever the database called it, only the policy decides
    // whether to try again: then the message meets the new one, once.
    memory(db).sites.delete(message.site);
    const current = await siteOfKey(db, message.site, now);
    if (!current || current.version === site.version) throw error;
    if (current.collecting) await take(env, current, message, context);
  }
  return reply(202);
}

type Context = { request: Request; ip: string; ua: string; day: string; now: Date };

/** Counts what the site's policy allows of a message, or notes why not. */
async function take(env: TrackEnv, site: Site, message: Message, context: Context): Promise<void> {
  const { DB: db } = env,
    { policy } = site,
    { ip, ua, day, now } = context,
    accepted = accept(policy, message);
  let refusal: RefusalReason | null = null;
  if (!accepted.ok) refusal = accepted.refusal;
  else if (await full(db, site, accepted.message, day, now)) refusal = "limit";
  else {
    const kept = accepted.message,
      visitors = allowed(policy, "visitor", kept.yes),
      secret = visitorSecret(env),
      visitor = visitors && secret && ip ? await visitorValue(db, day, secret, site.id, ip, ua) : null;
    await count(db, site, kept, visitor, context);
    // One page is one refusal: with visitors from everyone it was noted before the yes.
    if (visitors && !visitor && kept.kind === "view" && !(kept.again && policy.fields.visitor === "all")) refusal = "visitor";
  }
  if (refusal) await refuse(db, site.id, refusal, now);
}

/** Keyed by a daily value or an app, never an address. Fails open: losing counts is worse than extra ones. */
async function limited(env: TrackEnv, limit: keyof Limits, key: string): Promise<boolean> {
  try {
    const binding = env[limit];
    return !!binding && !(await binding.limit({ key })).success;
  } catch (error) {
    logFailure("Rate limit unavailable", error);
    return false;
  }
}

// ---- Counting -----------------------------------------------------------------------------------

/** Five-minute slots of the UTC day. A marker keeps no finer time. */
const slotOf = (now: Date) => Math.floor((now.getUTCHours() * 60 + now.getUTCMinutes()) / 5);
/** Fields that count once per visit. The others count every time, or are the visit itself. */
const PER_VISIT = ["page", "source", "campaign", "country", "client"] as const satisfies readonly Field[];

// ?1 day, ?2 app, ?3 visitor or NULL, ?4 slot. A pause longer than VISIT_SLOTS ends a visit.
const MARKER = "day=?1 AND app=?2 AND visitor=?3",
  EXPIRED = `slot < ?4-${VISIT_SLOTS}`,
  CURRENT = `${MARKER} AND slot >= ?4-${VISIT_SLOTS}`;
// The marker of a view. ?5 whether the yes covers something, ?6 whether the view is sent again, which
// is no further step. A view that changes nothing is not written.
const VIEW_MARK = `INSERT INTO seen(day,app,visitor,slot,agreed) SELECT ?1,id,?3,?4,?5 FROM apps WHERE id=?2
  ON CONFLICT(day,app,visitor) DO UPDATE SET
    steps=CASE WHEN ${EXPIRED} THEN 1 ELSE MIN(steps+(NOT ?6),3) END,
    visits=visits+(${EXPIRED}),
    agreed=CASE WHEN ${EXPIRED} OR agreed=0 THEN excluded.agreed ELSE 2 END,
    slot=MAX(slot,?4)
  WHERE slot < ?4 OR steps < 3 OR agreed=1 OR agreed < excluded.agreed`,
  // A yes to more, in a visit that began without one. It changes what may be counted, not how long the
  // visit lasts, so the marker's time stays and an answer after a long pause still belongs to its page.
  AGREE_MARK = `UPDATE seen SET agreed=1 WHERE ${MARKER} AND agreed=0`,
  // An event and time in view continue a visit but never begin one.
  EVENT_MARK = `UPDATE seen SET steps=MIN(steps+1,3), slot=MAX(slot,?4) WHERE ${CURRENT} AND (steps < 3 OR slot < ?4)`,
  TIME_MARK = `UPDATE seen SET slot=?4 WHERE ${CURRENT} AND slot < ?4`;

/**
 * What a message adds: kind, value, how often, and what makes it one more visit. Each visit is added once:
 *   all      this view opens it
 *   ask      this view is its first with a yes
 *   late     it is open, and this is its first yes
 *   landing  the same, and nothing followed its first page
 *   null     never
 */
type Row = [kind: string, value: string, count: number, visit: "all" | "ask" | "late" | "landing" | null];
// ?5 the rows as JSON, ?6 as above. It runs before the statement that moves the marker, in the same
// transaction, so it sees the visit as it was and simultaneous views cannot both open one. A view
// that is sent again counts only together with its visit, so that a repeated message adds nothing.
const OPENS = `COALESCE(s.slot,-100) < ?4-${VISIT_SLOTS}`;
const ADD = `INSERT INTO counts(app,day,kind,value,count,visitors,visits,engaged)
  SELECT app,?1,kind,value, CASE WHEN ?6 AND ?3 IS NOT NULL THEN n*opened ELSE n END AS added, opened AND first AND kind<>'page', opened, engaged FROM (
    SELECT a.id AS app, r.value->>0 AS kind, r.value->>1 AS value, r.value->>2 AS n,
      ?3 IS NOT NULL AND COALESCE(CASE r.value->>3
        WHEN 'all' THEN ${OPENS}
        WHEN 'ask' THEN ${OPENS} OR s.agreed=0
        WHEN 'late' THEN s.agreed=0
        WHEN 'landing' THEN s.agreed=0 AND s.steps=1 END, 0) AS opened,
      s.visits IS NULL OR (s.visits=1 AND (r.value->>3 IN ('late','landing') OR NOT ${OPENS})) AS first,
      r.value->>0='hour' AND NOT ?6 AND COALESCE(s.steps=1 AND NOT ${OPENS}, 0) AS engaged
    FROM json_each(?5) r JOIN apps a ON a.id=?2
      LEFT JOIN seen s ON s.day=?1 AND s.app=?2 AND s.visitor=?3)
  WHERE added > 0 OR opened OR engaged
  ON CONFLICT(app,kind,day,value) DO UPDATE SET count=count+excluded.count, visitors=visitors+excluded.visitors,
    visits=visits+excluded.visits, engaged=engaged+excluded.engaged`;
const ADD_TIME = `INSERT INTO counts(app,day,kind,value,seconds) SELECT id,?1,'hour',?5,?6 FROM apps
  WHERE id=?2 AND (?3 IS NULL OR EXISTS (SELECT 1 FROM seen WHERE ${CURRENT}))
  ON CONFLICT(app,kind,day,value) DO UPDATE SET seconds=seconds+excluded.seconds`;

/**
 * Adds a message to the totals. One batch is one transaction, and it fails as a whole when a newer
 * policy applies by now: a total that was deleted with that change must not come back.
 * `visitor` is null where visitors are not counted.
 */
async function count(db: D1Database, site: Site, message: Message, visitor: string | null, { request, ua, day, now }: Context): Promise<void> {
  const slot = slotOf(now),
    hour = String(now.getUTCHours()).padStart(2, "0"),
    who = [day, site.id, visitor, slot] as const,
    again = +(message.kind === "view" && !!message.again),
    statements = [db.prepare(NEWER_POLICY).bind(site.id, site.version, Math.floor(now.getTime() / 1000))],
    add = (rows: Row[]) => statements.push(db.prepare(ADD).bind(...who, JSON.stringify(rows), again));
  if (message.kind === "time") {
    statements.push(db.prepare(ADD_TIME).bind(...who, hour, message.seconds));
    if (visitor) statements.push(db.prepare(TIME_MARK).bind(...who));
  } else if (message.kind === "event") {
    add([["event", message.value === undefined ? message.event : `${message.event}/${message.value}`, 1, null], ["hour", hour, 0, null]]);
    if (visitor) statements.push(db.prepare(EVENT_MARK).bind(...who));
  } else {
    add(viewRows(site, message, !!visitor, hour, request, ua));
    const asks = PER_VISIT.some((field) => site.policy.fields[field] === "ask" && allowed(site.policy, field, message.yes));
    if (visitor && again && site.policy.fields.visitor === "all") statements.push(db.prepare(AGREE_MARK).bind(day, site.id, visitor));
    else if (visitor) statements.push(db.prepare(VIEW_MARK).bind(...who, +asks, again));
  }
  // Comparisons start here. Set once: retention deletes totals, not the app's history.
  if (!site.firstDay)
    statements.push(
      db.prepare("UPDATE apps SET first_day=?1 WHERE id=?2 AND first_day IS NULL AND EXISTS (SELECT 1 FROM counts WHERE app=?2)").bind(day, site.id),
    );
  await db.batch(statements);
  const today = memory(db).used.get(site.id);
  if (today?.day === day) today[isQuiet(message) ? "quiet" : "count"]++;
  if (message.kind !== "time") site.firstDay ??= day;
}

/**
 * The rows of a view. With a visitor, everything but the hour and the page counts visits, once each.
 * Without one it counts this view, and an arrival only when the message says where from: "Direct"
 * would be every later page. A view that is sent again after a yes adds what waited for it. What
 * everyone sends is counted already, but where the visitor waited too, their visit begins now, with
 * everything that belongs to it.
 */
function viewRows({ policy, hosts }: Site, view: ViewMessage, visitor: boolean, hour: string, request: Request, ua: string): Row[] {
  const { again } = view,
    counted = again && !(visitor && policy.fields.visitor === "ask"),
    rows: Row[] = counted ? [] : [["hour", hour, again ? 0 : 1, visitor ? "all" : null]],
    row = (field: (typeof PER_VISIT)[number], value: string | null, every = 0, known = true) => {
      const all = policy.fields[field] === "all";
      if (value === null || !allowed(policy, field, view.yes) || (counted && all)) return;
      if (!visitor) rows.push([field, value, 1, null]);
      else if (all) rows.push([field, value, again ? 0 : every, "all"]);
      // Without a known origin, a yes on a later page must not turn the visit into a direct one.
      else rows.push([field, value, every, counted ? (known ? "late" : "landing") : known ? "ask" : "all"]);
    };
  if (view.page !== undefined) row("page", cleanPath(view.page), 1);
  const from = acquisition(view, hosts),
    known = from.source !== "Direct" || from.channel !== "Direct";
  row("source", (visitor && !view.inside) || known ? `${from.channel}/${from.source}` : null, 0, known);
  row("campaign", from.campaign);
  const country = ((request.cf ?? {}) as { country?: string }).country ?? "";
  row("country", /^[A-Z]{2}$/.test(country) && country !== "XX" ? country : null);
  const { browser, os, device } = parseAgent(ua);
  row("client", `${browser}/${os}/${device}`);
  return rows;
}
