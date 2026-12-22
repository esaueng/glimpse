// Daily values: HMACs keyed with a random salt that exists for one UTC day. No input is stored or
// logged, and once the salt is deleted a value cannot be recomputed or linked to another day.
const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
const encode = (text: string) => new TextEncoder().encode(text);

let cached: { db: D1Database; day: string; key: CryptoKey } | undefined;

/** Today's HMAC key. Concurrent isolates agree because only the first INSERT wins. */
async function dailyKey(db: D1Database, day: string): Promise<CryptoKey> {
  if (cached?.day === day && cached.db === db) return cached.key;
  const read = () => db.prepare("SELECT salt FROM visitor_salts WHERE day=?").bind(day).first<string>("salt");
  let salt = await read();
  if (!salt) {
    await db.batch([
      db.prepare("INSERT OR IGNORE INTO visitor_salts(day,salt) VALUES(?,?)").bind(day, hex(crypto.getRandomValues(new Uint8Array(32)))),
      db.prepare("DELETE FROM visitor_salts WHERE day<?").bind(day),
    ]);
    salt = await read();
    if (!salt) throw new Error("Salt unavailable");
  }
  const key = await crypto.subtle.importKey("raw", encode(salt), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  cached = { db, day, key };
  return key;
}
async function daily(db: D1Database, day: string, ...parts: string[]): Promise<string> {
  const mac = await crypto.subtle.sign("HMAC", await dailyKey(db, day), encode(parts.join("\n")));
  return hex(new Uint8Array(mac, 0, 16));
}

/** The visitor of a basic visit: app, IP address and user agent. */
export const visitorValue = (db: D1Database, day: string, app: string, ip: string, ua: string) => daily(db, day, "visitor", app, ip, ua);
/**
 * The visitor of an opted-in visit. Made from the random ID alone, so it never equals the value on
 * basic rows, and nothing in the database connects those rows to the ID.
 */
export const personValue = (db: D1Database, day: string, app: string, id: string) => daily(db, day, "person", app, id);
/** The sender's network, for rate limiting only; never stored. */
export const networkValue = (db: D1Database, day: string, ip: string) => daily(db, day, "network", network(ip));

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

/** Marks an erased ID, so an event still on its way cannot store it again. The ID is random, so this cannot be reversed. */
export async function erasedMark(app: string, id: string): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", encode(`${app}\n${id}`))));
}
