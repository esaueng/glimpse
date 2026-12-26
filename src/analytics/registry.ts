// The app registry behind /api/apps. Apps are data: adding one needs no deployment.
import { BUILTIN_APPS, isBuiltinApp } from "../contract";
import { migrationPending, missingForApp } from "../migrations";
import { writeBody } from "../sources/api";
import { APP_ID, COLORS, RESERVED_APP_IDS, type AppConfig, type Color } from "./contract";
import { MAX_HOSTS, normalizeHost } from "./hosts";

type Row = {
  id: string;
  name: string;
  site_key: string;
  hosts: string;
  color: string;
  collecting: number;
  detailed: number;
  builtin: number;
  created_at: string;
  last: number | null;
};
// The newest day narrows MAX(last) to one day's rows through the (app, day) index.
const SELECT = `SELECT a.*, (SELECT MAX(last) FROM visits WHERE app=a.id AND day=(SELECT MAX(day) FROM visits WHERE app=a.id)) AS last FROM apps a`;
const config = (r: Row): AppConfig => ({
  id: r.id,
  name: r.name,
  siteKey: r.site_key,
  hosts: JSON.parse(r.hosts) as string[],
  color: r.color as Color,
  collecting: !!r.collecting,
  detailed: !!r.detailed,
  builtin: !!r.builtin,
  createdAt: r.created_at,
  lastSeen: r.last === null ? null : new Date(r.last * 1000).toISOString(),
});

/** Every registered app, by name. */
export async function listApps(db: D1Database): Promise<AppConfig[]> {
  const { results } = await db.prepare(`${SELECT} ORDER BY a.name COLLATE NOCASE, a.id`).all<Row>();
  return results.map(config);
}
export async function getApp(db: D1Database, id: string): Promise<AppConfig | null> {
  const row = await db.prepare(`${SELECT} WHERE a.id=?`).bind(id).first<Row>();
  return row && config(row);
}

/** A problem the person filling in the form can fix; its message is shown as is. */
class Invalid extends Error {}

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

type Fields = Partial<Pick<AppConfig, "name" | "hosts" | "color" | "collecting" | "detailed">>;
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
  for (const key of ["collecting", "detailed"] as const)
    if (body[key] !== undefined) {
      if (typeof body[key] !== "boolean") throw new Invalid(`"${key}" must be true or false.`);
      out[key] = body[key];
    }
  return out;
}

async function createApp(db: D1Database, body: Record<string, unknown>): Promise<AppConfig> {
  const { name, hosts, color, detailed = false } = fields(body, ["name", "hosts", "color", "detailed"]);
  if (name === undefined) throw new Invalid("Enter a name.");
  if (hosts === undefined) throw new Invalid("Send a list of hostnames; it may be empty.");
  const { results } = await db.prepare("SELECT id, color FROM apps").all<{ id: string; color: string }>(),
    ids = new Set([...RESERVED_APP_IDS, ...BUILTIN_APPS, ...results.map((r) => r.id)]),
    used = new Set(results.map((r) => r.color)),
    chosen = color ?? COLORS.find((c) => !used.has(c)) ?? COLORS[results.length % COLORS.length]!,
    base = slug(name);
  // The primary key decides when two requests want the same ID at once.
  for (let n = 1; n < 1000; n++) {
    const id = n === 1 ? base : `${base}-${n}`;
    if (ids.has(id)) continue;
    const { meta } = await db
      .prepare("INSERT OR IGNORE INTO apps(id,name,site_key,hosts,color,detailed,created_at) VALUES(?,?,?,?,?,?,?)")
      .bind(id, name, newKey(), JSON.stringify(hosts), chosen, +detailed, new Date().toISOString())
      .run();
    if (meta.changes) return (await getApp(db, id))!;
  }
  throw new Invalid("Choose a different name.");
}

async function updateApp(db: D1Database, id: string, patch: Fields): Promise<void> {
  const columns = Object.entries(patch).map(([key, value]) => [key, Array.isArray(value) ? JSON.stringify(value) : typeof value === "boolean" ? +value : value] as const);
  if (!columns.length) throw new Invalid("Nothing to change.");
  await db
    .prepare(`UPDATE apps SET ${columns.map(([key]) => `${key}=?`).join(",")} WHERE id=?`)
    .bind(...columns.map(([, value]) => value), id)
    .run();
}

const json = (body: unknown, status = 200, headers?: HeadersInit) => Response.json(body, { status, headers });
const fail = (error: string, status: number, headers?: HeadersInit) => json({ error }, status, headers);

/** /api/apps and /api/apps/<id>, behind Access. Storage failures are handled by the caller. */
export async function appsApi(request: Request, db: D1Database): Promise<Response> {
  const id = new URL(request.url).pathname.slice("/api/apps".length).replace(/^\//, "");
  if (["GET", "HEAD"].includes(request.method) && !id) return json({ apps: await listApps(db) });
  if (id && !APP_ID.test(id)) return fail("App not found.", 404);
  if (request.method !== "POST") return fail("Method not allowed.", 405, { Allow: id ? "POST" : "GET, HEAD, POST" });
  const body = await writeBody(request);
  if (body instanceof Response) return fail(await body.text(), body.status);
  try {
    if (!id) return json(await createApp(db, body), 201);
    const app = await getApp(db, id);
    if (!app) {
      const missing = await missingForApp(db, id);
      return missing.length ? migrationPending(missing) : fail("App not found.", 404);
    }
    const { action, ...rest } = body;
    if (action === "update") {
      await updateApp(db, id, fields(rest, ["name", "hosts", "color", "collecting", "detailed"]));
      return json(await getApp(db, id));
    }
    if (action === "rotate-key") {
      fields(rest, []);
      await db.prepare("UPDATE apps SET site_key=? WHERE id=?").bind(newKey(), id).run();
      return json(await getApp(db, id));
    }
    if (action === "delete") {
      const { confirm, ...other } = rest;
      fields(other, []);
      // Also an app someone gave a built-in app's id before the migration that adds it.
      if (app.builtin || isBuiltinApp(id)) return fail(`${app.name} is built in and cannot be deleted. Turn off collection instead.`, 409);
      if (confirm !== id) return fail(`Type ${id} to confirm.`, 400);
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
    throw error;
  }
}
