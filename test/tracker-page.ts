// Just enough of a browser page to run the built tracker in, for tracker.test.ts and
// policy-tracker.test.ts. The panel's looks and keyboard need a real browser and are not tested here.
import { runInNewContext } from "node:vm";
import { presetPolicy, type Message, type Policy } from "../src/analytics/policy";
import { PLACEHOLDER, siteConfig } from "../src/analytics/site";
import type { Glimpse } from "../tracker/api";

export const KEY = "gl_00112233445566aa",
  STORE = `glimpse:${KEY}`,
  OFF = "glimpse:off",
  MINUTE = 60_000,
  NOW = Date.parse("2026-12-26T10:00:00Z");

type Listener = (e: unknown) => void;
type Listeners = Map<string, Listener[]>;
export type Options = {
  policy?: Policy;
  /** The site key, KEY by default. */
  key?: string;
  collecting?: boolean;
  url?: string;
  referrer?: string;
  data?: Record<string, string>;
  navigator?: Record<string, unknown>;
  storage?: Map<string, string> | "blocked";
  /** Reading works, writing throws. */
  full?: boolean;
  hidden?: boolean;
  prerendering?: boolean;
  queue?: ArrayLike<unknown>[];
  network?: () => Promise<unknown>;
  now?: number;
};

class Node {
  id = "";
  textContent = "";
  parent: Node | null = null;
  children: (Node | string)[] = [];
  attributes = new Map<string, string>();
  listeners: Listeners = new Map();
  onclick?: () => void;
  root?: Node;
  constructor(readonly tag: string) {}
  append(...children: (Node | string)[]) {
    for (const child of children) if (typeof child !== "string") child.parent = this;
    this.children.push(...children);
  }
  replaceChildren(...children: (Node | string)[]) {
    this.children = [];
    this.append(...children);
  }
  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }
  removeAttribute(name: string) {
    this.attributes.delete(name);
  }
  attachShadow() {
    return (this.root = new Node("#root"));
  }
  addEventListener(type: string, fn: Listener) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this);
    this.parent = null;
  }
  get isConnected(): boolean {
    return this.tag === "html" || !!this.parent?.isConnected;
  }
  focus() {}
  text(): string {
    return this.textContent + this.children.map((c) => (typeof c === "string" ? c : c.text())).join(" ");
  }
  find(match: (node: Node) => boolean): Node | undefined {
    if (match(this)) return this;
    for (const child of this.children) {
      const found = typeof child === "string" ? undefined : child.find(match);
      if (found) return found;
    }
    return undefined;
  }
}

/** The script as the Worker serves it for this policy. */
export const served = (script: string, policy: Policy, collecting = true, siteKey = KEY) =>
  script.replace(PLACEHOLDER, () => JSON.stringify(siteConfig({ siteKey, hosts: ["app.example.com"], collecting, policy })));

export function load(script: string, options: Options = {}) {
  const sent: { url: string; body: string; init: RequestInit }[] = [],
    writes: string[] = [],
    warnings: unknown[][] = [],
    timers: { fn: () => void; every: number; next: number }[] = [],
    listeners = { window: new Map() as Listeners, document: new Map() as Listeners },
    passive: string[] = [],
    capturing: string[] = [],
    storage = options.storage ?? new Map<string, string>(),
    clock = { now: options.now ?? NOW },
    code = served(script, options.policy ?? presetPolicy("visits"), options.collecting, options.key);
  const target = (map: Listeners) => (type: string, fn: Listener, how?: { passive?: boolean; capture?: boolean }) => {
    if (how?.passive) passive.push(type);
    if (how?.capture) capturing.push(type);
    map.set(type, [...(map.get(type) ?? []), fn]);
  };
  const go = (url: string) => {
    const next = new URL(url, page.location.href);
    for (const key of ["href", "protocol", "host", "hostname", "pathname", "search", "hash"] as const) page.location[key] = next[key];
  };
  class FakeDate extends Date {
    static override now = () => clock.now;
  }
  const observers = new Set<() => void>(),
    html = new Node("html"),
    body = new Node("body");
  html.append(body);
  const page = {
    location: { href: options.url ?? "https://app.example.com/" } as Record<string, string>,
    navigator: { ...options.navigator },
    history: {
      state: null,
      pushState(_state: unknown, _title: string, url: string) {
        go(url);
        return "original result";
      },
      replaceState(_state: unknown, _title: string, url: string) {
        go(url);
      },
    },
    document: {
      currentScript: { src: `https://glimpse.test/t/${options.key ?? KEY}.js`, dataset: { ...options.data } },
      referrer: options.referrer ?? "",
      prerendering: options.prerendering ?? false,
      visibilityState: options.hidden || options.prerendering ? "hidden" : "visible",
      body,
      documentElement: html,
      activeElement: body,
      createElement: (tag: string) => new Node(tag),
      addEventListener: target(listeners.document),
    },
    addEventListener: target(listeners.window),
    get localStorage() {
      if (storage === "blocked") throw new Error("SecurityError");
      const methods = {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem(k: string, v: unknown) {
          if (options.full) throw new Error("QuotaExceededError");
          writes.push(k);
          storage.set(k, String(v));
        },
        removeItem: (k: string) => void storage.delete(k),
      };
      // As in a browser, the entries are its own keys.
      return Object.assign(Object.create(methods) as typeof methods, Object.fromEntries(storage));
    },
    setInterval: (fn: () => void, every: number) => timers.push({ fn, every, next: clock.now + every }),
    setTimeout: (fn: () => void) => fn(),
    clearTimeout() {},
    MutationObserver: class {
      constructor(readonly changed: () => void) {}
      observe() {
        observers.add(this.changed);
      }
      disconnect() {
        observers.delete(this.changed);
      }
    },
    CSSStyleSheet: class {
      replaceSync() {}
    },
    console: { warn: (...args: unknown[]) => warnings.push(args) },
    fetch(url: URL, init: RequestInit) {
      sent.push({ url: String(url), init, body: init.body as string });
      return (options.network ?? (() => Promise.resolve({ ok: true })))();
    },
    URL,
    URLSearchParams,
    Date: FakeDate,
    glimpse: undefined as unknown,
  };
  go(page.location.href!);
  if (options.queue) page.glimpse = { q: options.queue };
  // Copies descriptors, not values: reading localStorage may throw.
  const context = Object.defineProperties({ window: page }, Object.getOwnPropertyDescriptors(page));
  runInNewContext(code, context);
  const fire = (on: "window" | "document", type: string, e: unknown = {}) => {
    for (const fn of listeners[on].get(type) ?? []) fn(e);
  };
  const messages = () => sent.map((s) => JSON.parse(s.body) as Message),
    card = () => html.find((n) => n.tag === "glimpse-panel")?.root?.find((n) => n.id === "p");
  return {
    page,
    sent,
    writes,
    warnings,
    storage,
    clock,
    timers,
    listeners,
    passive,
    capturing,
    go,
    fire,
    messages,
    kinds: () => messages().map((m) => m.kind),
    paths: () => messages().flatMap((m) => (m.kind === "view" ? [m.page] : [])),
    glimpse: page.glimpse as Glimpse,
    choice: () => (storage === "blocked" ? null : storage.has(OFF) ? { off: true } : (JSON.parse(storage.get(STORE) ?? "null") as unknown)),
    /** Moves inside a single-page app. */
    push: (url: string) => page.history.pushState(null, "", url),
    /** Changes the fragment, as following a link does. */
    follow(url: string) {
      const oldURL = page.location.href;
      go(url);
      fire("window", "popstate");
      fire("window", "hashchange", { oldURL });
    },
    /** Puts a new body in place, as Turbo and htmx do. */
    swapBody() {
      page.document.body.remove();
      html.append((page.document.body = new Node("body")));
      for (const changed of observers) changed();
    },
    /** Lets time pass with the timers running. */
    pass(ms: number) {
      const end = clock.now + ms;
      for (let due; (due = timers.filter((x) => x.next <= end).sort((a, b) => a.next - b.next)[0]); due.next += due.every) {
        clock.now = due.next;
        due.fn();
      }
      clock.now = end;
    },
    visibility(state: "visible" | "hidden") {
      page.document.visibilityState = state;
      page.document.prerendering = false;
      fire("document", "visibilitychange");
    },
    /** The open card's words, or null. */
    panel: () => card()?.text() ?? null,
    press(label: string) {
      const button = card()?.find((n) => n.tag === "button" && n.text() === label);
      if (!button) throw new Error(`No button ${label} in: ${card()?.text()}`);
      button.onclick!();
    },
    escape() {
      const host = html.find((n) => n.tag === "glimpse-panel")!;
      for (const fn of host.listeners.get("keydown")!) fn({ key: "Escape", stopPropagation() {} });
    },
    rerun: () => runInNewContext(code, context),
  };
}
