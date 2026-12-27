// Just enough of a browser for packages/glimpse without its card: tabs of one address that share a
// storage, and a network that keeps what it is given. The card needs a real browser.
import { vi } from "vitest";
import type { Batch } from "../packages/glimpse/src/file";

export const NOW = Date.parse("2026-12-26T10:00:00Z");
type Listener = (e: unknown) => void;
type Tab = { fire(type: string, e?: unknown): void; storage: Storage };

export interface Site {
  /** "blocked": every use throws. "full": only writing does. "stuck": deleting does too. */
  mode: "works" | "blocked" | "full" | "stuck";
  stored: Map<string, string>;
  tabs: Tab[];
}
export const site = (entries: [string, string][] = []): Site => ({ mode: "works", stored: new Map(entries), tabs: [] });

/** Opens a tab and runs `start` in it. The result runs more in the same tab. */
export function openTab<T>(at: Site, start: () => T, browser: Record<string, unknown> = {}) {
  const listeners = new Map<string, Listener[]>(),
    sent: { path: string; init: RequestInit; batch: Batch; fail(): void }[] = [],
    warnings: unknown[][] = [];
  const target = { addEventListener: (type: string, fn: Listener) => void listeners.set(type, [...(listeners.get(type) ?? []), fn]) },
    needs = (...broken: Site["mode"][]) => {
      if (broken.includes(at.mode)) throw new Error("SecurityError");
    },
    change = (key: string, value: string | null) => {
      if (value === null) at.stored.delete(key);
      else at.stored.set(key, value);
      for (const other of at.tabs) if (other !== tab) other.fire("storage", { key, newValue: value });
    };
  const storage = {
    getItem(key: string) {
      needs("blocked");
      return at.stored.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      needs("blocked", "full", "stuck");
      change(key, value);
    },
    removeItem(key: string) {
      needs("blocked", "stuck");
      if (at.stored.has(key)) change(key, null);
    },
  } as unknown as Storage;
  const document = { ...target, visibilityState: "visible" },
    globals = {
      window: {
        ...target,
        get localStorage() {
          needs("blocked");
          return storage;
        },
      },
      document,
      navigator: browser,
      fetch: (path: string, init: RequestInit) =>
        new Promise((_, reject) => {
          sent.push({ path, init, batch: JSON.parse(init.body as string) as Batch, fail: () => reject(new Error("offline")) });
          init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
      console: { ...console, warn: (...args: unknown[]) => warnings.push(args) },
    };
  const run = <R>(what: () => R): R => {
    const before = new Map(Object.keys(globals).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const));
    for (const [name, value] of Object.entries(globals)) vi.stubGlobal(name, value);
    try {
      return what();
    } finally {
      for (const [name, was] of before) if (was) Object.defineProperty(globalThis, name, was);
        else delete (globalThis as Record<string, unknown>)[name];
    }
  };
  const tab: Tab = { fire: (type, e = {}) => run(() => (listeners.get(type) ?? []).forEach((fn) => fn(e))), storage };
  at.tabs.push(tab);
  return {
    app: run(start),
    run,
    fire: tab.fire,
    sent,
    items: () => sent.map(({ batch }) => batch.items),
    warnings,
    pass: (ms: number) => run(() => void vi.advanceTimersByTime(ms)),
    hide() {
      document.visibilityState = "hidden";
      tab.fire("visibilitychange");
    },
  };
}
