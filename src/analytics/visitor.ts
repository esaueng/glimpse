// Daily values: HMACs keyed with a random salt that exists for one UTC day. No input is stored or
// logged, and once the salt is deleted a value cannot be recomputed or linked to another day.
const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
const encode = (text: string) => new TextEncoder().encode(text);
const hmacKey = (secret: BufferSource) => crypto.subtle.importKey("raw", secret, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
const sign = async (key: CryptoKey, text: string) => new Uint8Array(await crypto.subtle.sign("HMAC", key, encode(text)));

/** A Worker secret, so wrangler.jsonc and the generated types do not know it. */
export interface SecretEnv {
  VISITOR_SECRET?: string;
}
/** Shorter ones could be guessed from a copy of the database. */
const MIN_SECRET = 32;
export const visitorSecret = (env: SecretEnv): string | null =>
  env.VISITOR_SECRET && env.VISITOR_SECRET.length >= MIN_SECRET ? env.VISITOR_SECRET : null;

type Day = { db: D1Database; day: string; salt: string; key: CryptoKey; visitor?: { secret: string; key: CryptoKey } };
let cached: Day | undefined;

/** Today's salt and its key. Concurrent isolates agree because only the first INSERT wins. */
async function today(db: D1Database, day: string): Promise<Day> {
  if (cached?.day === day && cached.db === db) return cached;
  const read = () => db.prepare("SELECT salt FROM visitor_salts WHERE day=?").bind(day).first<string>("salt");
  let salt = await read();
  if (!salt) {
    await db.batch([
      db.prepare("INSERT OR IGNORE INTO visitor_salts(day,salt) VALUES(?,?)").bind(day, hex(crypto.getRandomValues(new Uint8Array(32)))),
      // The hourly job does the same: earlier markers mean nothing without their salt.
      db.prepare("DELETE FROM visitor_salts WHERE day<?").bind(day),
      db.prepare("DELETE FROM seen WHERE day<?").bind(day),
    ]);
    salt = await read();
    if (!salt) throw new Error("Salt unavailable");
  }
  return (cached = { db, day, salt, key: await hmacKey(encode(salt)) });
}
const value = async (key: CryptoKey, ...parts: string[]) => hex((await sign(key, parts.join("\n"))).subarray(0, 16));

/**
 * The marker that stops one visitor from counting twice: app, IP address and user agent. Its key
 * needs the day's salt from the database and the Worker's secret, so a copy of either is no use.
 */
export async function visitorValue(db: D1Database, day: string, secret: string, app: string, ip: string, ua: string): Promise<string> {
  const now = await today(db, day);
  if (now.visitor?.secret !== secret) now.visitor = { secret, key: await hmacKey(await sign(await hmacKey(encode(secret)), now.salt)) };
  return value(now.visitor.key, "visitor", app, ip, ua);
}
/** One browser on one network, for rate limiting only; never stored. Needs no secret. */
export const senderValue = async (db: D1Database, day: string, app: string, ip: string, ua: string) => value((await today(db, day)).key, "sender", app, ip, ua);
/** The sender's network, for rate limiting only; never stored. */
export const networkValue = async (db: D1Database, day: string, ip: string) => value((await today(db, day)).key, "network", network(ip));

/** An IPv4 address, or the /64 of an IPv6 one: a single customer usually holds all of it. */
export function network(ip: string): string {
  if (!ip.includes(":")) return ip;
  if (ip.includes(".")) return ip.slice(ip.lastIndexOf(":") + 1);
  const [head = "", tail] = ip.split("::"),
    groups = (part: string) => (part ? part.split(":") : []),
    start = groups(head),
    end = groups(tail ?? ""),
    all = [...start, ...Array<string>(Math.max(0, 8 - start.length - end.length)).fill("0"), ...end];
  return all.slice(0, 4).map((group) => Number.parseInt(group, 16).toString(16)).join(":");
}
