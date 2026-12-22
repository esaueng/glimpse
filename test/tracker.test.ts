import { readFileSync } from "node:fs";
import { webcrypto } from "node:crypto";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { CONSENT_VERSION, PERSON_ID, type TrackPayload } from "../src/analytics/contract";
import { parseEvent, parseForget } from "../src/analytics/payload";

const SCRIPT = readFileSync("public/t/script.js", "utf8"),
  KEY = "gl_00112233445566aa",
  STORE = `glimpse:${KEY}`,
  PENDING = `${STORE}:erase:`,
  ID = "3f2a9c1e-1b2c-4d5e-8f90-123456789abc",
  OTHER = "4f2a9c1e-1b2c-4d5e-8f90-123456789abc",
  MINUTE = 60_000,
  DAY = 1440 * MINUTE,
  optedIn = (id = ID): [string, string] => [STORE, JSON.stringify({ c: CONSENT_VERSION, id })];

type Glimpse = { (name: string, props?: Record<string, unknown>): void; optIn(): boolean; optOut(): Promise<boolean>; optedIn(): boolean };
type Sent = { url: string; body: TrackPayload; init: RequestInit };
type Options = {
  url?: string;
  referrer?: string;
  data?: Record<string, string>;
  navigator?: Record<string, unknown>;
  storage?: Map<string, string> | "blocked";
  /** Reading and removing work, writing throws. */
  full?: boolean;
  prerendering?: boolean;
  queue?: unknown[][];
  network?: (body: { id?: string }) => Promise<unknown>;
  now?: number;
};

/** Runs the real script against just enough of a page. */
function load(options: Options = {}) {
  const sent: Sent[] = [],
    writes: string[] = [],
    timers: { fn: () => void; every: number; next: number }[] = [],
    listeners = { window: new Map<string, ((e: unknown) => void)[]>(), document: new Map<string, ((e: unknown) => void)[]>() };
  const passive: string[] = [],
    capturing: string[] = [];
  const target = (map: Map<string, ((e: unknown) => void)[]>) => (type: string, fn: (e: unknown) => void, how?: { passive?: boolean; capture?: boolean }) => {
    if (how?.passive) passive.push(type);
    if (how?.capture) capturing.push(type);
    map.set(type, [...(map.get(type) ?? []), fn]);
  };
  const storage = options.storage ?? new Map<string, string>();
  const go = (url: string) => {
    const next = new URL(url, page.location.href);
    for (const key of ["href", "protocol", "host", "hostname", "pathname", "search", "hash"] as const) page.location[key] = next[key];
  };
  const clock = { now: options.now ?? 1_000_000 };
  class FakeDate extends Date {
    static override now = () => clock.now;
  }
  const page = {
    location: { href: options.url ?? "https://app.example.com/" } as Record<string, string>,
    navigator: { language: "de-CH", ...options.navigator },
    innerWidth: 1280,
    history: {
      pushState(_state: unknown, _title: string, url: string) {
        go(url);
        return "original result";
      },
      replaceState(_state: unknown, _title: string, url: string) {
        go(url);
      },
    },
    document: {
      currentScript: { src: "https://glimpse.test/t/script.js?v=2", dataset: { site: KEY, ...options.data } },
      referrer: options.referrer ?? "",
      prerendering: options.prerendering ?? false,
      visibilityState: "visible",
      addEventListener: target(listeners.document),
    },
    addEventListener: target(listeners.window),
    get localStorage() {
      if (storage === "blocked") throw new Error("SecurityError");
      // As in a browser, the entries are the object's own keys and the methods are inherited.
      return Object.assign(
        Object.create({
          getItem: (k: string) => storage.get(k) ?? null,
          setItem: (k: string, v: unknown) => {
            if (options.full) throw new Error("QuotaExceededError");
            writes.push(k);
            storage.set(k, String(v));
          },
          removeItem: (k: string) => void storage.delete(k),
        }) as object,
        Object.fromEntries(storage),
      );
    },
    setInterval: (fn: () => void, every: number) => timers.push({ fn, every, next: clock.now + every }),
    fetch(url: URL, init: RequestInit) {
      sent.push({ url: String(url), init, body: JSON.parse(init.body as string) as TrackPayload });
      return (options.network ?? (() => Promise.resolve({ ok: true })))(JSON.parse(init.body as string) as { id?: string });
    },
    crypto: webcrypto,
    URL,
    URLSearchParams,
    Date: FakeDate,
    glimpse: undefined as unknown,
  };
  go(page.location.href!);
  if (options.queue) page.glimpse = Object.assign(() => {}, { q: options.queue });
  // Copies descriptors, not values: reading localStorage may throw.
  const context = Object.defineProperties({ window: page }, Object.getOwnPropertyDescriptors(page));
  runInNewContext(SCRIPT, context);
  const fire = (on: "window" | "document", type: string, e: unknown = {}) => {
    for (const fn of listeners[on].get(type) ?? []) fn(e);
  };
  return {
    page,
    sent,
    writes,
    storage,
    go,
    fire,
    clock,
    timers,
    listeners,
    passive,
    capturing,
    /** Lets time pass with the timers running. */
    pass(ms: number) {
      const end = clock.now + ms;
      for (let due; (due = timers.filter((x) => x.next <= end).sort((a, b) => a.next - b.next)[0]); due.next += due.every) {
        clock.now = due.next;
        due.fn();
      }
      clock.now = end;
    },
    forgets: () => sent.filter((s) => s.url.endsWith("/t/forget")).map((s) => (s.body as unknown as { id: string }).id),
    glimpse: () => page.glimpse as Glimpse,
    names: () => sent.map((s) => s.body.n),
    paths: () => sent.filter((s) => s.body.n === "pageview").map((s) => new URL(s.body.u).pathname),
    visibility(state: string) {
      page.document.visibilityState = state;
      fire("document", "visibilitychange");
    },
    rerun: () => runInNewContext(SCRIPT, context),
  };
}

const settle = () => new Promise((next) => setTimeout(next, 5));

describe("tracker script", () => {
  it("sends a basic pageview without storage, credentials or private URL parts", () => {
    const t = load({ url: "https://app.example.com/docs?utm_source=x&email=jane@example.com&ref=hn#section", referrer: "https://www.google.com/search?q=secret" });
    expect(t.sent).toHaveLength(1);
    expect(t.sent[0]!.url).toBe("https://glimpse.test/t/event");
    expect(t.sent[0]!.body).toEqual({ v: 1, k: KEY, n: "pageview", u: "https://app.example.com/docs?utm_source=x&ref=hn", r: "https://www.google.com" });
    expect(t.sent[0]!.init).toMatchObject({ method: "POST", mode: "no-cors", credentials: "omit", keepalive: true, referrerPolicy: "strict-origin" });
    expect(t.sent[0]!.init.headers).toBeUndefined();
    expect(parseEvent(t.sent[0]!.init.body as string)).not.toBeNull();
    expect(t.writes).toEqual([]);
    expect(SCRIPT).not.toMatch(/document\.cookie|\.cookie\b|sessionStorage|indexedDB/);
  });

  it("follows single-page navigation once per page", () => {
    const t = load({ referrer: "https://github.com/" });
    expect(t.page.history.pushState(null, "", "/a?x=1")).toBe("original result");
    t.page.history.pushState(null, "", "/a?x=2");
    t.page.history.replaceState(null, "", "/a?x=3");
    t.page.history.pushState(null, "", "/b");
    t.go("/a");
    t.fire("window", "popstate");
    t.fire("window", "pageshow", { persisted: false });
    t.fire("window", "pageshow", { persisted: true });
    expect(t.paths()).toEqual(["/", "/a", "/b", "/a", "/a"]);
    // The referrer describes the arrival, not each later page.
    expect(t.sent.map((s) => s.body.r)).toEqual(["https://github.com", undefined, undefined, undefined, undefined]);
  });

  it("supports hash routing only when asked", () => {
    const t = load({ url: "https://app.example.com/app/#/settings?tab=2", data: { hash: "" } });
    t.go("/app/#!/profile");
    t.fire("window", "hashchange");
    expect(t.paths()).toEqual(["/app/settings", "/app/profile"]);
    const plain = load({ url: "https://app.example.com/app/#/settings" });
    plain.fire("window", "hashchange");
    expect(plain.paths()).toEqual(["/app/"]);
  });

  it("waits for a prerendered page to be shown", () => {
    const t = load({ prerendering: true });
    expect(t.sent).toEqual([]);
    t.page.document.prerendering = false;
    t.fire("document", "prerenderingchange");
    expect(t.names()).toEqual(["pageview"]);
  });

  it("sends an engagement ping only after a few visible seconds", () => {
    const t = load();
    t.clock.now += 2000;
    t.visibility("hidden");
    t.clock.now += 60000;
    t.visibility("visible");
    expect(t.names()).toEqual(["pageview"]);
    t.clock.now += 9000;
    t.visibility("hidden");
    expect(t.names()).toEqual(["pageview", "engagement"]);
  });

  it("does nothing with GPC, Do Not Track, on local pages or without a key", () => {
    for (const options of [
      { navigator: { globalPrivacyControl: true } },
      { navigator: { doNotTrack: "1" } },
      { url: "http://localhost:5173/" },
      { url: "http://127.0.0.1/" },
      { url: "http://tauri.localhost/" },
      { url: "file:///home/a.html" },
      { data: { site: "" } },
    ] satisfies Options[]) {
      const t = load(options);
      t.glimpse()("Signup");
      expect(t.glimpse().optIn()).toBe(false);
      expect(t.glimpse().optedIn()).toBe(false);
      t.page.history.pushState(null, "", "/next");
      expect(t.sent, JSON.stringify(options)).toEqual([]);
      expect(t.writes).toEqual([]);
    }
    expect(load({ url: "http://localhost:5173/", data: { local: "" } }).paths()).toEqual(["/"]);
  });

  it("sends custom events and the stub queue, without properties before opt-in", () => {
    const t = load({ queue: [["Early", { plan: "pro" }]] });
    t.glimpse()("Signup", { plan: "pro" });
    t.glimpse()("  ");
    expect(t.names()).toEqual(["pageview", "Early", "Signup"]);
    expect(JSON.stringify(t.sent.map((s) => s.body))).not.toContain("plan");
    for (const s of t.sent) expect(s.body).not.toHaveProperty("d");
  });

  it("leaves pageviews to the site with data-manual", () => {
    const t = load({ data: { manual: "" } });
    t.page.history.pushState(null, "", "/a");
    expect(t.sent).toEqual([]);
    t.glimpse()("pageview");
    expect(t.paths()).toEqual(["/a"]);
  });

  it("stores an ID only at opt-in, then sends valid details", () => {
    const t = load({ data: { version: "1.4.0 <beta>" } });
    expect(t.glimpse().optedIn()).toBe(false);
    expect(t.glimpse().optIn()).toBe(true);
    expect(t.writes).toEqual([STORE]);
    const saved = JSON.parse((t.storage as Map<string, string>).get(STORE)!) as Record<string, unknown>;
    expect(Object.keys(saved).sort()).toEqual(["at", "c", "id"]);
    expect(saved).toMatchObject({ c: CONSENT_VERSION, id: expect.stringMatching(PERSON_ID) });
    t.glimpse()("Buy", { plan: "x".repeat(200), seats: 2, trial: false, nested: { a: 1 }, nothing: null, "bad key": 1, infinite: Infinity });
    const buy = t.sent.at(-1)!;
    expect(buy.body.d).toEqual({ c: CONSENT_VERSION, id: saved.id, l: "de-CH", s: "lg", a: "1.4.0 beta", p: { plan: "x".repeat(120), seats: 2, trial: false } });
    expect(t.names()).toEqual(["pageview", "Buy"]);
    for (const s of t.sent) expect(parseEvent(s.init.body as string), s.body.n).not.toBeNull();
    // Opting in again keeps the same ID, so one opt-out still erases everything.
    t.glimpse().optIn();
    expect(JSON.parse((t.storage as Map<string, string>).get(STORE)!)).toMatchObject({ id: saved.id });
  });

  it("keeps the arrival's referrer for the visit that starts at opt-in", () => {
    const t = load({ referrer: "https://news.ycombinator.com/item?id=1" });
    t.page.history.pushState(null, "", "/a");
    t.glimpse().optIn();
    t.glimpse()("Buy");
    t.page.history.pushState(null, "", "/b");
    t.page.history.pushState(null, "", "/c");
    const hn = "https://news.ycombinator.com";
    expect(t.sent.map((s) => [s.body.n, s.body.r])).toEqual([["pageview", hn], ["pageview", undefined], ["Buy", hn], ["pageview", hn], ["pageview", undefined]]);
  });

  it("waits for every request on its way before the second erasure", async () => {
    const waiting: (() => void)[] = [];
    let slow = true;
    const t = load({ storage: new Map([[STORE, JSON.stringify({ c: CONSENT_VERSION, id: "3f2a9c1e-1b2c-4d5e-8f90-123456789abc" })]]), network: () => (slow ? new Promise((done) => waiting.push(() => done({ ok: true }))) : Promise.resolve({ ok: true })) });
    t.glimpse()("First");
    t.glimpse()("Second");
    slow = false;
    const done = t.glimpse().optOut(),
      forgets = () => t.sent.filter((s) => s.url.endsWith("/t/forget")).length;
    waiting[2]!();
    await settle();
    expect(forgets()).toBe(1);
    waiting[1]!();
    waiting[0]!();
    expect(await done).toBe(true);
    expect(forgets()).toBe(2);
  });

  it("follows another tab, and ignores consent given to an older version", () => {
    const storage = new Map<string, string>(),
      t = load({ storage });
    const id = "3f2a9c1e-1b2c-4d5e-8f90-123456789abc";
    storage.set(STORE, JSON.stringify({ c: CONSENT_VERSION - 1, id }));
    t.glimpse()("Old");
    storage.set(STORE, JSON.stringify({ c: CONSENT_VERSION, id }));
    t.glimpse()("Current");
    storage.set(STORE, "not json");
    t.glimpse()("Broken");
    expect(t.sent.slice(1).map((s) => s.body.d?.id)).toEqual([undefined, id, undefined]);
  });

  it("removes the ID at opt-out, asks for erasure and continues as basic", async () => {
    const t = load();
    t.glimpse().optIn();
    const { id } = JSON.parse((t.storage as Map<string, string>).get(STORE)!) as { id: string };
    const done = t.glimpse().optOut();
    // Off at once, but the ID waits under another name until the server confirms.
    expect([...(t.storage as Map<string, string>).keys()]).toEqual([PENDING + id]);
    expect(t.glimpse().optedIn()).toBe(false);
    // The first request leaves at once; the page may be closing.
    expect(t.sent.at(-1)!.url).toBe("https://glimpse.test/t/forget");
    expect(await done).toBe(true);
    expect((t.storage as Map<string, string>).size).toBe(0);
    const forgets = t.sent.filter((s) => s.url.endsWith("/t/forget"));
    expect(forgets).toHaveLength(2);
    for (const s of forgets) expect(parseForget(s.init.body as string)).toEqual({ v: 1, k: KEY, id });
    t.glimpse()("After");
    expect(t.sent.at(-1)!.body).toEqual({ v: 1, k: KEY, n: "After", u: "https://app.example.com/" });
    expect(await t.glimpse().optOut()).toBe(true);
    expect(t.sent.filter((s) => s.url.endsWith("/t/forget"))).toHaveLength(2);
  });

  it("still erases when GPC was switched on after opting in", async () => {
    const storage = new Map([[STORE, JSON.stringify({ c: CONSENT_VERSION, id: "3f2a9c1e-1b2c-4d5e-8f90-123456789abc" })]]),
      t = load({ storage, navigator: { globalPrivacyControl: true } });
    expect(t.glimpse().optedIn()).toBe(false);
    expect(await t.glimpse().optOut()).toBe(true);
    expect(storage.size).toBe(0);
  });

  it("never throws into the page", async () => {
    const blocked = load({ storage: "blocked" });
    expect(blocked.glimpse().optIn()).toBe(false);
    blocked.glimpse()("Signup");
    expect(await blocked.glimpse().optOut()).toBe(true);
    expect(blocked.names()).toEqual(["pageview", "Signup"]);

    const storage = new Map<string, string>(),
      offline = load({ storage, network: () => Promise.reject(new TypeError("Failed to fetch")) });
    expect(offline.glimpse().optIn()).toBe(true);
    expect(await offline.glimpse().optOut()).toBe(false);
    const broken = load({
      network: () => {
        throw new Error("blocked");
      },
    });
    broken.glimpse()("Signup");
    broken.glimpse().optIn();
    expect(await broken.glimpse().optOut()).toBe(false);
    expect(broken.page.history.pushState(null, "", "/x")).toBe("original result");
  });

  it("keeps the ID of a failed erasure and asks again on the next call and page load", async () => {
    let answer: () => Promise<unknown> = () => Promise.reject(new TypeError("Failed to fetch"));
    const storage = new Map([optedIn()]),
      network = () => answer(),
      t = load({ storage, network });
    expect(await t.glimpse().optOut()).toBe(false);
    expect(t.glimpse().optedIn()).toBe(false);
    answer = () => Promise.resolve({ ok: false, status: 429 });
    expect(await t.glimpse().optOut()).toBe(false);
    expect(t.forgets()).toEqual([ID, ID, ID, ID]);
    t.glimpse()("After");
    expect(t.sent.at(-1)!.body).not.toHaveProperty("d");
    // Every page load retries, also where the tracker itself is switched off.
    for (const options of [
      {},
      { navigator: { globalPrivacyControl: true } },
      { navigator: { doNotTrack: "1" } },
      { data: { manual: "" } },
      { url: "http://localhost:5173/" },
    ] satisfies Options[]) {
      const next = load({ ...options, storage, network });
      await settle();
      expect(next.forgets(), JSON.stringify(options)).toEqual([ID]);
      expect([...storage.keys()]).toEqual([PENDING + ID]);
    }
    answer = () => Promise.resolve({ ok: true });
    load({ storage, network });
    await settle();
    expect(storage.size).toBe(0);
    expect(load({ storage, network }).forgets()).toEqual([]);
  });

  it("lets the second answer decide", async () => {
    const answers = [true, false],
      storage = new Map([optedIn()]),
      t = load({ storage, data: { manual: "" }, network: () => Promise.resolve({ ok: answers.shift() }) });
    expect(await t.glimpse().optOut()).toBe(false);
    expect([...storage.keys()]).toEqual([PENDING + ID]);
  });

  it("creates a new ID when someone opts in again while an erasure is pending", async () => {
    let failing = [ID];
    const storage = new Map([optedIn()]),
      t = load({ storage, network: ({ id }) => Promise.resolve({ ok: !id || !failing.includes(id) }) });
    expect(await t.glimpse().optOut()).toBe(false);
    expect(t.glimpse().optIn()).toBe(true);
    const second = (JSON.parse(storage.get(STORE)!) as { id: string }).id;
    expect(second).not.toBe(ID);
    // The confirmed ID goes, the other stays and the result says so.
    expect(await t.glimpse().optOut()).toBe(false);
    expect([...storage.keys()]).toEqual([PENDING + ID]);
    expect(new Set(t.forgets())).toEqual(new Set([ID, second]));
    failing = [];
    expect(t.glimpse().optIn()).toBe(true);
    expect(await t.glimpse().optOut()).toBe(true);
    expect(storage.size).toBe(0);
  });

  it("removes only the confirmed ID when two tabs race", async () => {
    const storage = new Map([[PENDING + ID, "1000000"]]),
      waiting: (() => void)[] = [];
    // This tab's retry is on its way while another tab adds its own pending ID.
    load({ storage, data: { manual: "" }, network: () => new Promise((done) => waiting.push(() => done({ ok: true }))) });
    storage.set(PENDING + OTHER, "1000000");
    storage.set(...optedIn("5f2a9c1e-1b2c-4d5e-8f90-123456789abc"));
    expect(waiting).toHaveLength(1);
    waiting[0]!();
    await settle();
    expect([...storage.keys()]).toEqual([PENDING + OTHER, STORE]);
  });

  it("asks once more after 90 days before dropping a pending erasure, and survives damaged entries", async () => {
    const now = 1_000_000 + 200 * DAY,
      offline = () => Promise.reject(new TypeError("Failed to fetch")),
      storage = new Map([[PENDING + ID, String(now - 91 * DAY)], [PENDING + OTHER, String(now - 89 * DAY)]]),
      t = load({ storage, network: offline, now });
    expect(t.forgets()).toEqual([ID, OTHER]);
    expect([...storage.keys()]).toEqual([PENDING + OTHER]);
    // The page that dropped it still knows it, so its answer stays honest. The next page does not.
    storage.delete(PENDING + OTHER);
    expect(await t.glimpse().optOut()).toBe(false);
    expect(load({ storage, network: offline, now }).forgets()).toEqual([]);
    for (const text of ["{", "null", "5", '"x"', "[]", '{"c":1}']) {
      const damaged = new Map([[STORE, text], [PENDING + ID, text === "5" ? "soon" : text]]),
        page = load({ storage: damaged, network: offline, now });
      expect(page.names(), text).toContain("pageview");
      expect(page.glimpse().optedIn()).toBe(false);
      await page.glimpse().optOut();
    }
    // Without a readable time the 90 days start now, so the request is neither lost nor kept for ever.
    for (const text of ["soon", ""]) {
      const unclear = new Map([[PENDING + ID, text]]);
      expect(load({ storage: unclear, network: offline, now }).forgets()).toEqual([ID]);
      expect(unclear.get(PENDING + ID), text).toBe(String(now));
    }
  });

  it("still asks for erasure when storage is full, and gives the honest result", async () => {
    let ok = false;
    const storage = new Map([optedIn()]),
      t = load({ storage, full: true, network: () => Promise.resolve({ ok }) });
    expect(await t.glimpse().optOut()).toBe(false);
    expect(t.glimpse().optedIn()).toBe(false);
    // This page still knows the ID.
    ok = true;
    expect(await t.glimpse().optOut()).toBe(true);
    expect(t.forgets()).toEqual([ID, ID, ID, ID]);
    expect(await t.glimpse().optOut()).toBe(true);
    expect(t.forgets()).toHaveLength(4);
  });

  it("writes nothing for a visitor who never opted in", async () => {
    const t = load();
    t.glimpse()("Signup");
    expect(await t.glimpse().optOut()).toBe(true);
    expect([t.writes, t.forgets()]).toEqual([[], []]);
  });

  it("reports a long visible session every four minutes while the person is active", () => {
    const t = load();
    for (const type of ["pointermove", "pointerdown", "keydown", "wheel", "touchstart"]) {
      const before = t.names().length;
      t.pass(MINUTE);
      t.fire("window", type);
      t.pass(3 * MINUTE);
      expect(t.names().slice(before), type).toEqual(["engagement"]);
    }
    // Untouched, it says nothing more.
    const before = t.names().length;
    t.pass(60 * MINUTE);
    expect(t.names()).toHaveLength(before);
    expect(t.names().filter((n) => n === "pageview")).toHaveLength(1);
  });

  it("does not take a page that scrolls by itself for use", () => {
    const t = load();
    // Live logs and carousels scroll from code, and browsers scroll when content above grows.
    for (let i = 0; i < 60; i++) {
      t.pass(MINUTE);
      t.fire("window", "scroll");
    }
    expect(t.names()).toEqual(["pageview"]);
  });

  it("sends no engagement while hidden, and no second one right after a periodic one", () => {
    const t = load();
    t.pass(3 * MINUTE);
    t.fire("window", "keydown");
    t.pass(MINUTE + 2000);
    expect(t.names()).toEqual(["pageview", "engagement"]);
    t.visibility("hidden");
    t.fire("window", "keydown");
    t.pass(30 * MINUTE);
    expect(t.names()).toEqual(["pageview", "engagement"]);
    // Coming back is not use by itself, and what happened before no longer counts.
    t.visibility("visible");
    t.pass(8 * MINUTE);
    expect(t.names()).toEqual(["pageview", "engagement"]);
    t.visibility("hidden");
    expect(t.names()).toEqual(["pageview", "engagement", "engagement"]);
  });

  it("does not count time asleep, when a timer fires late", () => {
    const t = load();
    t.pass(MINUTE);
    t.fire("window", "pointerdown");
    t.clock.now += 20 * MINUTE;
    t.timers[0]!.fn();
    expect(t.names()).toEqual(["pageview"]);
    t.fire("window", "pointerdown");
    t.timers[0]!.fn();
    expect(t.names()).toEqual(["pageview", "engagement"]);
  });

  it("listens passively, also with data-manual, and not at all when switched off", () => {
    const manual = load({ data: { manual: "" } });
    manual.fire("window", "wheel");
    manual.pass(4 * MINUTE);
    expect(manual.names()).toEqual(["engagement"]);
    // Capturing, so an editor or game that stops these events still counts as use.
    for (const types of [manual.passive, manual.capturing]) expect(types.sort()).toEqual(["keydown", "pointerdown", "pointermove", "touchstart", "wheel"]);
    const off = load({ navigator: { globalPrivacyControl: true } });
    expect([off.timers.length, off.listeners.window.size, off.listeners.document.size]).toEqual([0, 0, 0]);
  });

  it("runs once even when the tag is included twice", () => {
    const t = load();
    t.rerun();
    t.page.history.pushState(null, "", "/a");
    expect(t.paths()).toEqual(["/", "/a"]);
  });
});
