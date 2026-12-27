// Counts in the browser, for people who said yes. Totals only: no ID, no time, no order.
import type { Glimpse, Options } from "./api";
import { openChoice } from "./choice";
import { MAX_COUNT, MAX_ITEMS, problem, ruleOf, valueOf, type Batch, type GlimpseFile, type Item } from "./file";

/** Long enough to put what happens together into one message. */
const WAIT = 2000;

/** `file` is glimpse.json as it is imported. An unusable one throws at once, with the reason. */
export function createGlimpse<F extends { events: object }>(file: F, options: Options = {}): Glimpse<keyof F["events"] & string> {
  const wrong = problem(file);
  if (wrong) throw new Error(`glimpse.json: ${wrong}`);
  const rules = file as unknown as GlimpseFile,
    path = options.path ?? "/api/glimpse/usage",
    listeners = new Set<() => void>(),
    // By "event value": neither can contain a space.
    queue = new Map<string, number>(),
    done = new Map<string, number>(),
    flying = new Map<AbortController, readonly Item[]>(),
    warned = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const choice = openChoice(rules, options.carry, () => {
    // What is not allowed any more does not leave, also when it is already on its way.
    for (const [controller, items] of flying) if (!items.every(([event]) => choice.allows(event))) controller.abort();
    for (const pair of queue.keys()) if (!choice.allows(pair.split(" ")[0]!)) queue.delete(pair);
    if (choice.state() === "no" || choice.state() === "ask") done.clear();
    for (const listener of [...listeners])
      try {
        listener();
      } catch (error) {
        console.error(error);
      }
  });

  const warn = (event: string, text: string, ...more: unknown[]) => {
      // Only the app's developer can do something about it, and once is enough.
      if (warned.has(event + text)) return;
      warned.add(event + text);
      console.warn(`Glimpse: "${event}" ${text}`, ...more);
    },
    count = (event: string, value?: string | number) => {
      try {
        const rule = ruleOf(rules, event);
        if (!rule) return warn(event, "is not in glimpse.json.");
        const label = valueOf(rule, value);
        if (label === null) return warn(event, "has no such value in glimpse.json:", value);
        if (!choice.allows(event)) return;
        const pair = `${event} ${label}`;
        queue.set(pair, Math.min(MAX_COUNT, (queue.get(pair) ?? 0) + 1));
        if (queue.size >= MAX_ITEMS) flush();
        else timer ??= setTimeout(flush, WAIT);
      } catch {
        // Counting must never break the app.
      }
    },
    flush = () => {
      clearTimeout(timer);
      timer = undefined;
      const items = [...queue]
        // Sorted, so that a message does not say what came first.
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([pair, n]): Item => [...(pair.split(" ") as [string, string]), n])
        .filter(([event]) => choice.allows(event));
      queue.clear();
      if (!items.length) return;
      const controller = new AbortController(),
        batch: Batch = { v: 1, items };
      flying.set(controller, items);
      for (const [event, value, n] of items) done.set(`${event} ${value}`, (done.get(`${event} ${value}`) ?? 0) + n);
      // Never tried again: a message that arrived without an answer would count twice.
      const end = () => flying.delete(controller);
      try {
        fetch(path, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(batch),
          credentials: "omit",
          referrerPolicy: "no-referrer",
          cache: "no-store",
          keepalive: true,
          signal: controller.signal,
        }).then(end, end);
      } catch {
        end();
      }
    },
    sent = () => [...done].map(([pair, n]) => ({ event: pair.split(" ")[0]!, value: pair.split(" ")[1]!, count: n }));

  // The last chance: many browsers say nothing more when a page goes away.
  globalThis.document?.addEventListener("visibilitychange", () => void (document.visibilityState === "hidden" && flush()));
  globalThis.window?.addEventListener("pagehide", flush);

  const { stored, allows, ...rest } = choice;
  return {
    ...rest,
    file: rules,
    count,
    allows,
    get stored() {
      return stored();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    sent,
    report: () => ({ schema: 2, app: rules.app, rows: sent().map(({ event, value, count }) => ({ event, bucket: value, count })) }),
  };
}
