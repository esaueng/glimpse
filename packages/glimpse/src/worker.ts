// The app's own server passes counts on to Glimpse. Only what glimpse.json lists goes further: no
// header, no address, no IP address and no time.
import { EVENT, MAX_COUNT, MAX_ITEMS, problem, ruleOf, VALUE, valuesOf, type Batch, type GlimpseFile, type Item, type Sent } from "./file";

export interface RelayOptions<F extends { events: object } = GlimpseFile> {
  /** glimpse.json as it is imported. */
  file: F;
  /** The service binding to Glimpse. Without one, nothing is counted. */
  glimpse: unknown;
  /** A rate limiter shared by everyone. Without one, every message is refused. */
  limiter: { limit(options: { key: string }): Promise<{ success: boolean }> } | undefined;
  /** Set it to false to stop counting. */
  on?: boolean;
  /** `(promise) => ctx.waitUntil(promise)`, so that the answer does not wait for the list. */
  waitUntil?: (promise: Promise<unknown>) => void;
}
interface Binding {
  send(items: Sent[]): Promise<unknown>;
  propose?(file: GlimpseFile): Promise<unknown>;
}

const HOUR = 3_600_000,
  /** The longest message that createGlimpse() can make has about 4,600 bytes. */
  MAX_BODY = 5000,
  // When this list was last passed on, in this isolate. A file is here once it has been checked.
  told = new WeakMap<object, number>();

function binding(value: unknown): Binding | null {
  const it = value as Partial<Binding> | null | undefined;
  return it && (typeof it === "object" || typeof it === "function") && typeof it.send === "function" ? (it as Binding) : null;
}
const reply = (status: number) =>
  new Response(null, { status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...(status === 405 && { Allow: "POST" }) } });

/** The body as text, or null when it is too long. The Content-Length may be missing or wrong. */
async function read(request: Request): Promise<string | null> {
  const reader = request.body?.getReader(),
    decoder = new TextDecoder();
  let text = "",
    size = 0;
  for (let part; reader && !(part = await reader.read()).done; ) {
    size += part.value.length;
    if (size > MAX_BODY) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(part.value, { stream: true });
  }
  return text + decoder.decode();
}
/** The items of a well-formed message, or null. */
function parse(text: string): readonly Item[] | null {
  let batch: Batch;
  try {
    batch = JSON.parse(text) as Batch;
  } catch {
    return null;
  }
  if (!batch || typeof batch !== "object" || Object.keys(batch).sort().join() !== "items,v" || batch.v !== 1) return null;
  const { items } = batch;
  if (!Array.isArray(items) || !items.length || items.length > MAX_ITEMS || !items.every(isItem)) return null;
  // The browser adds up what is the same. Twice would be a way around the limit per item.
  return new Set(items.map(([event, value]) => `${event} ${value}`)).size === items.length ? items : null;
}
const isItem = (item: unknown): item is Item =>
  Array.isArray(item) &&
  item.length === 3 &&
  typeof item[0] === "string" &&
  EVENT.test(item[0]) &&
  typeof item[1] === "string" &&
  VALUE.test(item[1]) &&
  Number.isInteger(item[2]) &&
  item[2] >= 1 &&
  item[2] <= MAX_COUNT;

/** Answers the app's route for counts. An unusable glimpse.json throws, with the reason. */
export async function relay<F extends { events: object }>(request: Request, { file, glimpse, limiter, on = true, waitUntil }: RelayOptions<F>): Promise<Response> {
  if (!told.has(file)) {
    const wrong = problem(file);
    if (wrong) throw new Error(`glimpse.json: ${wrong}`);
    told.set(file, -Infinity);
  }
  const rules = file as unknown as GlimpseFile,
    { headers } = request,
    from = headers.get("Sec-Fetch-Site");
  if (request.method !== "POST") return reply(405);
  if (headers.get("Origin") !== new URL(request.url).origin || (from !== null && from !== "same-origin")) return reply(403);
  if (headers.get("Sec-GPC") === "1" || headers.get("DNT") === "1") return reply(204);
  const target = binding(glimpse);
  if (!on || !target) return reply(204);
  if (!/^application\/json\s*(;|$)/i.test(headers.get("Content-Type") ?? "")) return reply(415);
  try {
    const text = await read(request);
    if (text === null) return reply(413);
    const items = parse(text);
    if (!items) return reply(400);
    // One limit for everyone, so nothing about the sender is used.
    if (!limiter || !(await limiter.limit({ key: "glimpse" })).success) return reply(429);
    // A page from before an update can send what this version no longer lists.
    const listed = items.flatMap(([event, value, n]): Sent[] => {
      const rule = ruleOf(rules, event);
      return rule && valuesOf(rule).includes(value) ? [[event, value, rule.purpose, n]] : [];
    });
    if (listed.length) await target.send(listed);
  } catch {
    return reply(503);
  }
  await propose(target, rules, waitUntil);
  return reply(204);
}

/** Shows Glimpse the list, so that a person can approve what is new. Counting never depends on it. */
async function propose(target: Binding, file: GlimpseFile, waitUntil: RelayOptions["waitUntil"]) {
  if (typeof target.propose !== "function" || Date.now() - told.get(file)! < HOUR) return;
  told.set(file, Date.now());
  // Without waitUntil the runtime may stop this work once the answer is out.
  const work = (async () => target.propose!(file))().catch(() => {});
  try {
    if (waitUntil) waitUntil(work);
    else await work;
  } catch {}
}
