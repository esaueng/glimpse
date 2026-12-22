// The public side of web analytics: the tracker script, its events, and erasure. Everything
// here is reachable without Access, so it validates strictly and never explains a refusal.
import { isoDay } from "../dates";
import { logFailure } from "../errors";
import { missingMigrations } from "../migrations";
import { readBody } from "../sources/api";
import { acquisition } from "./acquisition";
import { isBot, parseAgent } from "./agent";
import { CONSENT_VERSION, EVENT_PATH, FORGET_PATH, SCRIPT_PATH, VISIT_TIMEOUT_SECONDS } from "./contract";
import { hostMatches, hostnameOf, isLocal } from "./hosts";
import { cleanPath } from "./paths";
import { cleanProps, parseEvent, parseForget } from "./payload";
import { cleanText } from "./text";
import { erasedMark, networkValue, personValue, visitorValue } from "./visitor";

// Bytes. The longest event the tracker sends has about 16,300: the URL 7,821 (a path of 1,000 unencoded
// characters takes 3 each), ten properties 7,660 (120 characters at up to 6 each in JSON, and their names),
// the event name 360, the referring origin 267, and about 200 for the other fields and the JSON around them.
const BODY_LIMIT = 16384;
type Limits = Pick<Env, "INGEST_LIMIT" | "NETWORK_LIMIT" | "APP_LIMIT">;
type TrackEnv = Pick<Env, "DB" | "ASSETS"> & Partial<Limits>;
type AppRow = { id: string; hosts: string[]; collecting: number; detailed: number; first_day: string | null };

const HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  // Sites with Cross-Origin-Embedder-Policy can use the script too. Nothing here is private.
  "Cross-Origin-Resource-Policy": "cross-origin",
  "Access-Control-Allow-Origin": "*",
};
const reply = (status: number, headers: Record<string, string> = {}) =>
  new Response(null, { status, headers: { ...HEADERS, "Cache-Control": "no-store", ...headers } });

/** GET /t/script.js, POST /t/event and POST /t/forget. Never throws and never sets a cookie. */
export async function track(request: Request, env: TrackEnv, now = new Date()): Promise<Response> {
  const path = new URL(request.url).pathname;
  try {
    if (path === SCRIPT_PATH) return await script(request, env);
    if (path !== EVENT_PATH && path !== FORGET_PATH) return reply(404);
    if (request.method === "OPTIONS")
      return reply(204, {
        "Access-Control-Allow-Methods": "POST",
        "Access-Control-Allow-Headers": "Content-Type",
        "Access-Control-Max-Age": "86400",
        Allow: "OPTIONS, POST",
      });
    if (request.method !== "POST") return reply(405, { Allow: "OPTIONS, POST" });
    // An erasure request is honoured even with these signals on.
    if (path === EVENT_PATH && (request.headers.get("Sec-GPC") === "1" || request.headers.get("DNT") === "1")) return reply(202);
    if ((await missingMigrations(env.DB, "analytics")).length) return reply(503, { "Retry-After": "300" });
    // First, because everything else a sender can vary: the user agent, the ID, the site key.
    const network = await networkValue(env.DB, isoDay(now), request.headers.get("CF-Connecting-IP") ?? "");
    if (await limited(env, "NETWORK_LIMIT", network)) return reply(429, { "Retry-After": "60" });
    const body = await readBody(request, BODY_LIMIT);
    if (body === null) return reply(413);
    return path === EVENT_PATH ? await event(request, env, body, now) : await forget(env, body, now);
  } catch (error) {
    logFailure("Tracking request failed", error);
    return reply(503, { "Retry-After": "60" });
  }
}

async function script(request: Request, env: TrackEnv): Promise<Response> {
  if (!["GET", "HEAD"].includes(request.method)) return reply(405, { Allow: "GET, HEAD" });
  // A fresh request: the asset binding never sees the visitor's headers.
  const asset = await env.ASSETS.fetch(new URL(SCRIPT_PATH, request.url).href);
  if (!asset.ok) return reply(503, { "Retry-After": "60" });
  const etag = asset.headers.get("ETag");
  const headers = {
    ...HEADERS,
    "Content-Type": "text/javascript; charset=utf-8",
    "Cache-Control": "public, max-age=3600",
    ...(etag && { ETag: etag }),
  };
  if (etag && request.headers.get("If-None-Match") === etag) return new Response(null, { status: 304, headers });
  return new Response(request.method === "HEAD" ? null : asset.body, { headers });
}

async function appOf(db: D1Database, key: string): Promise<AppRow | null> {
  const row = await db
    .prepare("SELECT id, hosts, collecting, detailed, first_day FROM apps WHERE site_key=?")
    .bind(key)
    .first<Omit<AppRow, "hosts"> & { hosts: string }>();
  return row && { ...row, hosts: JSON.parse(row.hosts) as string[] };
}
/**
 * The app for a site key when the Origin and the page belong to it, otherwise the response to
 * send. An unknown key and a wrong origin look the same. Unregistered local origins get the
 * same answer whatever the key, so they reveal nothing either.
 */
async function authorize(request: Request, db: D1Database, key: string, page: URL): Promise<AppRow | Response> {
  const origin = hostnameOf(request.headers.get("Origin")),
    app = await appOf(db, key);
  const allowed = (host: string | null) => !!app && !!host && hostMatches(app.hosts, host);
  if (app && allowed(origin) && allowed(hostnameOf(page.href))) return app;
  return reply(origin && isLocal(origin) ? 202 : 403);
}

// The visit an event belongs to. Basic and opted-in visits never mix: people behind one address
// with the same browser share a basic visit, so an opt-in must not take it over. Opting in
// therefore starts a new visit.
const CURRENT = `SELECT id FROM visits WHERE app=?1 AND visitor=?2 AND last>=?3 AND person IS ?4 ORDER BY last DESC LIMIT 1`;

async function event(request: Request, env: TrackEnv, body: string, now: Date): Promise<Response> {
  const { DB: db } = env;
  const payload = parseEvent(body);
  if (!payload) return reply(400);
  const pageview = payload.n === "pageview",
    engagement = payload.n === "engagement",
    name = pageview || engagement ? payload.n : cleanText(payload.n, 60);
  if (!name || (name !== payload.n && (name === "pageview" || name === "engagement"))) return reply(400);
  const app = await authorize(request, db, payload.k, payload.page);
  if (app instanceof Response) return app;
  const ua = request.headers.get("User-Agent") ?? "";
  if (!app.collecting || isBot(ua)) return reply(202);

  // The one place that decides whether detailed fields exist for this event.
  const d = payload.d?.c === CONSENT_VERSION && app.detailed ? payload.d : undefined,
    day = isoDay(now),
    at = Math.floor(now.getTime() / 1000),
    visitor = d
      ? await personValue(db, day, app.id, d.id)
      : await visitorValue(db, day, app.id, request.headers.get("CF-Connecting-IP") ?? "", ua);
  if ((await limited(env, "INGEST_LIMIT", visitor)) || (await limited(env, "APP_LIMIT", app.id))) return reply(429, { "Retry-After": "60" });

  const from = acquisition(payload.page, payload.r, app.hosts),
    cf = (request.cf ?? {}) as { country?: string; regionCode?: string },
    country = /^[A-Z]{2}$/.test(cf.country ?? "") && cf.country !== "XX" ? cf.country! : null,
    // ISO 3166-2, because the subdivision code alone repeats across countries.
    region = d && country && /^[A-Z0-9]{1,3}$/.test(cf.regionCode ?? "") ? `${country}-${cf.regionCode}` : null,
    person = d?.id ?? null,
    path = cleanPath(payload.page.pathname),
    current = [app.id, visitor, at - VISIT_TIMEOUT_SECONDS, person] as const,
    statements: D1PreparedStatement[] = [];

  // One batch is one transaction, so two simultaneous events cannot open two visits.
  if (!engagement) {
    const { browser, os, device } = parseAgent(ua);
    statements.push(
      db
        .prepare(
          `INSERT INTO visits(app,visitor,id,day,started,last,channel,source,referrer,medium,campaign,country,browser,os,device,detailed,person)
          SELECT ?1,?2,?5,?6,?7,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?4 IS NOT NULL,?4
          WHERE EXISTS (SELECT 1 FROM apps WHERE id=?1) AND NOT EXISTS (${CURRENT})
            AND NOT EXISTS (SELECT 1 FROM erased WHERE mark=?17)`,
        )
        .bind(
          ...current, crypto.randomUUID(), day, at, from.channel, from.source, from.referrer, from.medium, from.campaign,
          country, browser, os, device,
          // Erasing an ID deletes its visits and leaves this mark. A late event then finds no visit and opens none.
          person && (await erasedMark(app.id, person)),
        ),
    );
  }
  // A custom event can overtake the first pageview, which alone carries the referrer. Expressions
  // on the right see the row as it was, so all five fields switch together.
  const arrives = "?6=1 AND pageviews=0 AND channel='Direct'",
    filled = ["channel", "source", "referrer", "medium", "campaign"].map((c, i) => `${c}=CASE WHEN ${arrives} THEN ?${13 + i} ELSE ${c} END`);
  statements.push(
    db
      .prepare(
        `UPDATE visits SET last=MAX(last,?5), pageviews=pageviews+?6, events=events+?7, entry=COALESCE(entry,?8), exit=COALESCE(?8,exit),
          language=COALESCE(?9,language), screen=COALESCE(?10,screen), version=COALESCE(?11,version), region=COALESCE(?12,region),
          ${filled.join(", ")}
        WHERE id=(${CURRENT})`,
      )
      .bind(...current, at, +pageview, +(!pageview && !engagement), pageview ? path : null, d?.l ?? null, d?.s ?? null, d?.a ?? null, region,
        from.channel, from.source, from.referrer, from.medium, from.campaign),
  );
  if (!engagement)
    statements.push(
      db
        .prepare(
          `INSERT INTO events(app,visitor,visit,day,hour,name,path,detailed,at,props,person)
          SELECT ?1,?2,v.id,?5,?6,?7,?8,?9,?10,?11,?4 FROM (${CURRENT}) v`,
        )
        .bind(...current, day, now.getUTCHours(), name, path, +!!d, d ? at : null, d ? cleanProps(d.p) : null),
    );
  // Comparisons start here. Set once: retention and erasure delete visits, not the app's history.
  if (!engagement && !app.first_day)
    statements.push(
      db
        .prepare(
          `UPDATE apps SET first_day=(SELECT MIN(day) FROM visits WHERE app=?1)
          WHERE id=?1 AND first_day IS NULL AND EXISTS (SELECT 1 FROM visits WHERE app=?1)`,
        )
        .bind(app.id),
    );
  await db.batch(statements);
  return reply(202);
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

/**
 * Erases an opted-in ID: its events and its visits. Knowing the random ID is the authorisation, so
 * the page's hostname does not matter: it may have been removed from the app since. An unknown
 * key is refused, because 202 tells the visitor that the data is gone.
 */
async function forget(env: TrackEnv, body: string, now: Date): Promise<Response> {
  const payload = parseForget(body);
  if (!payload) return reply(400);
  const app = await appOf(env.DB, payload.k);
  if (!app) return reply(403);
  await env.DB.batch([
    env.DB
      .prepare("INSERT OR REPLACE INTO erased(mark,at) VALUES(?,?)")
      .bind(await erasedMark(app.id, payload.id), Math.floor(now.getTime() / 1000)),
    env.DB.prepare("DELETE FROM events WHERE app=?1 AND person=?2").bind(app.id, payload.id),
    env.DB.prepare("DELETE FROM visits WHERE app=?1 AND person=?2").bind(app.id, payload.id),
  ]);
  return reply(202);
}
