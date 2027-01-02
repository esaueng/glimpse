import { beforeAll, describe, expect, it } from "vitest";
import { bundleTracker, PLACEHOLDER as BUILT_PLACEHOLDER } from "../scripts/tracker-plugin.mjs";
import { FIELDS, presetPolicy, type Policy } from "../src/analytics/policy";
import { PLACEHOLDER } from "../src/analytics/site";
import { KEY, load as loadScript, MINUTE, OFF, STORE, type Options } from "./tracker-page";

let SCRIPT = "";
beforeAll(async () => void (SCRIPT = await bundleTracker()));
const load = (options?: Options) => loadScript(SCRIPT, options),
  policy = (change: Partial<Policy> = {}, base: "visits" | "ask" = "visits"): Policy => ({ ...presetPolicy(base), ...change }),
  ASK = policy({}, "ask"),
  view = (page: string, more: object = {}) => ({ v: 2, site: KEY, kind: "view", page, ...more }),
  saidYes = (more: object = {}): [string, string] => [STORE, JSON.stringify({ yes: 1, asked: 1, until: "2027-06-26", ...more })];

describe("what the script sends", () => {
  it("sends one view without storage, credentials or private parts of the address", () => {
    const t = load({ url: "https://app.example.com/docs?utm_source=x&utm_campaign=launch&email=jane@example.com#section", referrer: "https://jane.blog.example.net/secret?q=1" });
    expect(t.messages()).toEqual([view("/docs", { source: "example.net", campaign: { source: "x", name: "launch" } })]);
    expect(t.sent[0]!.url).toBe("https://glimpse.test/t/event");
    expect(t.sent[0]!.init).toMatchObject({ method: "POST", mode: "no-cors", credentials: "omit", keepalive: true, referrerPolicy: "strict-origin" });
    expect(t.sent[0]!.init.headers).toBeUndefined();
    expect(t.writes).toEqual([]);
    expect(SCRIPT).not.toMatch(/\.cookie\b|sessionStorage|indexedDB|innerHTML|randomUUID|getRandomValues/);
  });

  it("holds its placeholder once, under the name the Worker replaces", () => {
    expect(BUILT_PLACEHOLDER).toBe(PLACEHOLDER);
    expect(SCRIPT.split(PLACEHOLDER)).toHaveLength(2);
  });

  it("leaves out a campaign part with an address and a personal referral code", () => {
    const campaign = (query: string) => (load({ url: `https://app.example.com/?${query}` }).messages()[0] as { campaign?: unknown }).campaign;
    expect(campaign("utm_source=jane@example.com&utm_medium=email")).toEqual({ medium: "email" });
    expect(campaign("ref=a1b2c3d4e5f60718")).toBeUndefined();
    expect(campaign("ref=hn")).toEqual({ source: "hn" });
    expect(campaign("source=hn&ref=")).toEqual({ source: "hn" });
    expect(campaign(`utm_campaign=${"x".repeat(200)}`)).toEqual({ name: "x".repeat(100) });
  });

  it("masks obvious identifiers in the path before it leaves the browser", () => {
    const path = (p: string) => load({ url: `https://app.example.com${p}` }).paths()[0];
    expect(path("/u/jane@example.com")).toBe("/u/:id");
    expect(path("/u/jane%2540example.com")).toBe("/u/:id");
    expect(path("/orders/123456/items")).toBe("/orders/:id/items");
    expect(path("/o/%31%32%33%34%35")).toBe("/o/:id");
    expect(path("/d/3f2a9c1e-1b2c-4d5e-8f90-123456789abc")).toBe("/d/:id");
    expect(path("/c/deadbeefcafe")).toBe("/c/:id");
    expect(path(`/t/${"aB".repeat(20)}`)).toBe("/t/:id");
    expect(path(`/t/${"long-".repeat(21)}`)).toBe("/t/:id");
    expect(path("/cart;jsessionid=12345678")).toBe("/cart");
    expect(path("/cart%3Bjsessionid=12345678")).toBe("/:id");
    expect(path("/caf%C3%A9/2026/winter-launch")).toBe("/caf%C3%A9/2026/winter-launch");
    expect(path(`/${"part/".repeat(300)}`)).toHaveLength(1000);
  });

  it("applies page rules to the real address, and to what is left of it", () => {
    const rules = policy({ skip: ["/orders/12345", "/files/:id"], group: ["/u/*"] }),
      path = (p: string) => load({ policy: rules, url: `https://app.example.com${p}` }).paths()[0];
    expect(path("/orders/12345")).toBeUndefined();
    expect(path("/orders/12346")).toBe("/orders/:id");
    expect(path("/files/99999")).toBeUndefined();
    expect(path("/u/jane@example.com")).toBe("/u/*");
  });

  it("does not name the site itself as the source, and says the origin once", () => {
    const t = load({ url: "https://app.example.com/?utm_source=x", referrer: "https://github.com/" });
    t.push("/a");
    expect(t.messages()).toEqual([view("/", { source: "github.com", campaign: { source: "x" } }), view("/a")]);
    expect(load({ referrer: "https://www.example.com/" }).messages()).toEqual([view("/")]);
    expect(load({ referrer: "not a url" }).messages()).toEqual([view("/")]);
  });
});

describe("pages", () => {
  it("follows single-page navigation once per page", () => {
    const t = load();
    expect(t.push("/a?x=1")).toBe("original result");
    t.push("/a?x=2");
    t.page.history.replaceState(null, "", "/a?x=3");
    t.push("/b");
    t.follow("/a");
    t.fire("window", "pageshow", { persisted: false });
    t.fire("window", "pageshow", { persisted: true });
    expect(t.paths()).toEqual(["/", "/a", "/b", "/a", "/a"]);
  });

  it("supports hash routing only when asked, without taking #glimpse for a page", () => {
    const t = load({ url: "https://app.example.com/app/#/settings?tab=2", data: { hash: "" } });
    t.follow("/app/#!/profile");
    t.follow("/app/#glimpse");
    expect(t.paths()).toEqual(["/app/settings", "/app/profile"]);
    expect(t.panel()).toContain("Your visit is counted");
    const plain = load({ url: "https://app.example.com/app/#/settings" });
    plain.follow("/app/#/profile");
    expect(plain.paths()).toEqual(["/app/"]);
  });

  it("keeps the page under #glimpse what it was, so a skipped one stays skipped", () => {
    const rules = policy({ skip: ["/admin/*"], events: { signup: { who: "all", says: "Sign-ups" } } }),
      start = (options: Options = {}) => load({ policy: rules, url: "https://app.example.com/#/admin/users", data: { hash: "" }, ...options }),
      use = (t: ReturnType<typeof load>) => {
        t.follow("/#glimpse");
        t.press("Switch off");
        t.press("Switch on");
        t.glimpse.count("signup");
        t.press("\u2715");
        t.glimpse.count("signup");
        t.pass(6000);
        t.visibility("hidden");
        t.visibility("visible");
      },
      t = start();
    use(t);
    expect([t.sent, t.page.location.hash]).toEqual([[], "#/admin/users"]);
    // Also when the router changed the route without a word.
    const quiet = start({ url: "https://app.example.com/#/home" });
    quiet.page.history.replaceState(null, "", "/#/admin/users");
    use(quiet);
    expect([quiet.paths(), quiet.kinds(), quiet.page.location.hash]).toEqual([["/home"], ["view"], "#/admin/users"]);
    // And with a privacy signal, where the script looks at no page at all.
    const signal = start({ navigator: { globalPrivacyControl: true } });
    signal.follow("/#glimpse");
    signal.press("\u2715");
    expect(signal.page.location.hash).toBe("#/admin/users");
    // Without data-hash a fragment is no page, and goes.
    const plain = load({ url: "https://app.example.com/a#part" });
    plain.follow("/a#glimpse");
    plain.press("\u2715");
    expect(plain.page.location.href).toBe("https://app.example.com/a");
  });

  it("sends no view for a skipped page whose address was replaced", () => {
    const t = load({ policy: policy({ skip: ["/login"] }), url: "https://app.example.com/login" });
    t.page.history.replaceState(null, "", "/home");
    t.visibility("hidden");
    t.visibility("visible");
    expect(t.sent).toEqual([]);
    t.push("/next");
    expect(t.paths()).toEqual(["/next"]);
  });

  it("waits until a prerendered or background page is seen, then counts the page it shows", () => {
    for (const options of [{ prerendering: true }, { hidden: true }]) {
      const t = load(options);
      t.push("/a");
      t.glimpse.count("signup");
      expect(t.sent).toEqual([]);
      t.visibility("visible");
      expect(t.paths()).toEqual(["/a"]);
    }
  });

  it("does not count pages an app opens while nobody looks", () => {
    const t = load();
    t.visibility("hidden");
    t.push("/a");
    t.push("/b");
    t.visibility("visible");
    t.visibility("hidden");
    t.visibility("visible");
    expect(t.paths()).toEqual(["/", "/b"]);
  });

  it("leaves views to the site with data-manual", () => {
    const t = load({ data: { manual: "" }, referrer: "https://github.com/" });
    t.push("/a");
    expect(t.sent).toEqual([]);
    t.glimpse.page();
    t.glimpse.page("/virtual?email=jane@example.com#x");
    t.glimpse.page("/virtual");
    t.glimpse.page("https://[");
    expect(t.messages()).toEqual([view("/a", { source: "github.com" }), view("/virtual"), view("/virtual")]);
  });

  it("sends nothing at all from a skipped page", () => {
    const t = load({ policy: policy({ skip: ["/admin/*"], events: { signup: { who: "all", says: "Sign-ups" } } }), url: "https://app.example.com/Admin/users" });
    t.glimpse.count("signup");
    t.fire("window", "keydown");
    t.pass(4 * MINUTE);
    t.visibility("hidden");
    expect(t.sent).toEqual([]);
    t.visibility("visible");
    t.push("/home");
    t.pass(20_000);
    // Time from before belongs to the page before, and is not sent from the private one.
    t.push("/admin");
    t.pass(20_000);
    t.visibility("hidden");
    expect(t.kinds()).toEqual(["view"]);
    t.visibility("visible");
    t.push("/home");
    t.visibility("hidden");
    expect(t.messages().slice(1)).toEqual([view("/home"), { v: 2, site: KEY, kind: "time", seconds: 20 }]);
    // A path the site gives is held to the rules too, and does not hide the real one.
    const manual = load({ policy: policy({ skip: ["/admin/*"] }), data: { manual: "" } });
    manual.glimpse.page("/admin/x");
    manual.go("/admin");
    manual.glimpse.page("/fine");
    expect(manual.sent).toEqual([]);
  });

  it("runs once even when the tag is included twice", () => {
    const t = load();
    t.rerun();
    t.push("/a");
    expect(t.paths()).toEqual(["/", "/a"]);
  });
});

describe("where nothing may be counted", () => {
  it("sends nothing with a privacy signal, on local pages or when paused", () => {
    for (const options of [
      { navigator: { globalPrivacyControl: true } },
      { navigator: { doNotTrack: "1" } },
      { url: "http://localhost:5173/" },
      { url: "http://127.0.0.1/" },
      { url: "http://[::1]/" },
      { url: "http://tauri.localhost/" },
      { url: "file:///home/a.html" },
      { collecting: false },
      { policy: presetPolicy("none") },
      { storage: new Map([[OFF, "1"]]) },
    ] satisfies Options[]) {
      const t = load({ policy: policy({ events: { signup: { who: "all", says: "Sign-ups" } } }), queue: [["signup"]], ...options });
      t.glimpse.count("signup");
      t.glimpse.page("/x");
      t.push("/next");
      t.pass(5 * MINUTE);
      t.visibility("hidden");
      expect(t.sent, JSON.stringify(options)).toEqual([]);
      expect(t.writes).toEqual([]);
    }
    expect(load({ url: "http://localhost:5173/", data: { local: "" } }).paths()).toEqual(["/"]);
  });

  it("does not listen or ask with a privacy signal", () => {
    const t = load({ policy: ASK, navigator: { globalPrivacyControl: true } });
    expect([t.timers.length, [...t.listeners.window.keys()], t.listeners.document.size]).toEqual([0, ["hashchange"], 0]);
    expect(t.panel()).toBeNull();
    expect(t.glimpse.choice()).toBe("signal");
    expect(t.glimpse.allow()).toBe(false);
    expect(t.writes).toEqual([]);
    t.glimpse.ask();
    expect(t.panel()).toContain("asks websites not to track you");
  });
});

describe("events", () => {
  const events: Policy["events"] = { signup: { who: "all", says: "Sign-ups", values: ["free", "pro"] }, download: { who: "all", says: "Downloads" } };

  it("sends declared events with listed values, after the view, and tells the developer about others", () => {
    const early = (function (..._args: string[]) {
        return arguments;
      })("signup", "pro"),
      t = load({ policy: policy({ events }), queue: [["download"], early] });
    t.glimpse.count("signup", "free");
    expect(t.messages().map((m) => (m.kind === "event" ? [m.event, m.value] : m.kind))).toEqual(["view", ["download", undefined], ["signup", "pro"], ["signup", "free"]]);
    expect(t.warnings).toEqual([]);
    for (const [name, value] of [["signup"], ["signup", "jane@example.com"], ["download", "x"], ["other"], ["constructor"], [""]] as [string, string?][]) t.glimpse.count(name, value);
    t.glimpse.count(undefined as never);
    t.glimpse.count("download", null as never);
    expect(t.sent).toHaveLength(5);
    expect(t.warnings).toHaveLength(7);
  });

  it("keeps a list of what it sent, for the visitor", () => {
    const t = load({ policy: policy({ events }) });
    t.glimpse.count("download");
    expect(t.glimpse.sent()).toEqual(t.messages());
    for (let i = 0; i < 150; i++) t.glimpse.count("download");
    expect(t.glimpse.sent()).toHaveLength(100);
  });
});

describe("the visitor's choice", () => {
  it("asks first, sends nothing before a yes, and then the page they are on", () => {
    const t = load({ policy: ASK, url: "https://app.example.com/?utm_source=x", referrer: "https://github.com/" });
    expect(t.panel()).toContain("May we count your visit?");
    expect(t.panel()).toContain("No cookies. We keep daily totals, not a record of what you did.");
    expect(t.glimpse.choice()).toBe("ask");
    expect([t.sent, t.writes]).toEqual([[], []]);
    t.press("Yes");
    expect(t.messages()).toEqual([view("/", { yes: 1, source: "github.com", campaign: { source: "x" } })]);
    expect(t.choice()).toEqual({ yes: 1, asked: 1, until: "2027-06-26" });
    expect([t.panel(), t.glimpse.choice()]).toEqual([null, "yes"]);
    t.glimpse.allow();
    expect(t.sent).toHaveLength(1);
  });

  it("takes a no, remembers it and does not ask again until it ends", () => {
    const storage = new Map<string, string>(),
      t = load({ policy: ASK, storage });
    t.press("No");
    expect(t.choice()).toEqual({ yes: 0, asked: 1, until: "2027-06-26" });
    t.push("/a");
    const later = policy({ since: Object.fromEntries(FIELDS.map((f) => [f, 4])) }, "ask");
    // Not even for something new.
    for (const p of [ASK, later]) {
      const next = load({ policy: p, storage });
      expect([next.panel(), next.glimpse.choice(), next.sent]).toEqual([null, "no", []]);
    }
    const last = load({ policy: ASK, storage, now: Date.parse("2027-06-26T23:00:00Z") }),
      ended = load({ policy: ASK, storage, now: Date.parse("2027-06-27T00:00:00Z") });
    expect([last.panel(), t.sent]).toEqual([null, []]);
    expect(ended.panel()).toContain("May we count");
  });

  it("lets a yes end", () => {
    const t = load({ policy: ASK, storage: new Map([saidYes({ until: "2026-12-25" })]) });
    expect([t.sent, t.glimpse.choice()]).toEqual([[], "ask"]);
  });

  it("asks again when something newer needs a yes, and uses the old yes for what it covered", () => {
    const newer = policy({ since: { ...ASK.since, source: 2 } }, "ask"),
      storage = new Map([saidYes()]),
      t = load({ policy: newer, storage, referrer: "https://github.com/" });
    expect(t.messages()).toEqual([view("/", { yes: 1 })]);
    expect(t.panel()).toContain("May we count");
    t.press("Yes");
    t.push("/a");
    // The first view that may say where they came from says it.
    expect(t.messages().slice(1)).toEqual([view("/a", { yes: 2, source: "github.com" })]);
    expect(load({ policy: newer, storage }).panel()).toBeNull();
    // A no to the new question is a no.
    const other = load({ policy: newer, storage: new Map([saidYes()]) });
    other.press("No");
    other.push("/a");
    expect(other.sent).toHaveLength(1);
  });

  it("asks only for what needs a yes, and starts the visit with its origin when visitors do", () => {
    const mixed = policy({ fields: { ...ASK.fields, page: "all", source: "all" } }, "ask"),
      t = load({ policy: mixed, referrer: "https://github.com/" });
    expect(t.panel()).toContain("Counted for everyone:");
    t.press("Yes");
    t.push("/a");
    expect(t.messages()).toEqual([view("/", { source: "github.com" }), view("/", { yes: 1, source: "github.com", again: true }), view("/a", { yes: 1 })]);
    // Sent again it says how they arrived, once; the Worker leaves out what it has from everyone.
    const single = load({ policy: { ...mixed, fields: { ...mixed.fields, visitor: "off" } }, referrer: "https://github.com/" });
    single.press("Yes");
    single.push("/a");
    expect(single.messages().slice(1)).toEqual([view("/", { yes: 1, source: "github.com", again: true }), view("/a", { yes: 1 })]);
    single.glimpse.refuse();
    single.push("/b");
    single.glimpse.allow();
    expect(single.messages().at(-1)).toEqual(view("/b", { yes: 1, again: true }));
    // Also when the first view had a yes already.
    const before = load({ policy: policy({ fields: { ...mixed.fields, source: "ask", visitor: "off" } }, "ask"), referrer: "https://github.com/", storage: new Map([saidYes()]) });
    before.glimpse.refuse();
    before.push("/x");
    before.glimpse.allow();
    expect(before.messages().filter((m) => m.kind === "view" && m.source !== undefined)).toHaveLength(1);
    // No means no to the rest only. The switch stops everything.
    const no = load({ policy: mixed });
    no.press("No");
    no.push("/a");
    expect(no.messages()[1]).toEqual(view("/a"));
    const off = load({ policy: mixed });
    off.press("Switch everything off");
    off.push("/a");
    expect([off.sent.length, off.panel(), off.choice()]).toEqual([1, null, { off: true }]);
  });

  it("sends the open page once more after a yes, once, and only for what waited for it", () => {
    const events: Policy["events"] = { signup: { who: "ask", says: "Sign-ups" } },
      since = { ...ASK.since, "event:signup": 1 },
      fields = (all: string[], ask: string[]) => Object.fromEntries(FIELDS.map((f) => [f, all.includes(f) ? "all" : ask.includes(f) ? "ask" : "off"])) as Policy["fields"],
      again = (t: ReturnType<typeof load>) => t.messages().filter((m) => "again" in m),
      campaign = policy({ since, fields: fields(["page", "visitor"], ["campaign"]) }),
      url = "https://app.example.com/?utm_campaign=launch",
      t = load({ policy: campaign, url });
    t.push("/a");
    t.press("Yes");
    // The page they are on now, with what is known of their arrival.
    expect(t.messages()).toEqual([view("/"), view("/a"), view("/a", { yes: 1, campaign: { name: "launch" }, again: true })]);
    for (const step of [() => t.glimpse.refuse(), () => t.glimpse.allow(), () => t.glimpse.off(), () => t.glimpse.on(), () => t.glimpse.allow(), () => t.visibility("hidden"), () => t.visibility("visible")]) step();
    expect(again(t)).toHaveLength(1);
    // A page that was sent with the yes has nothing left to say.
    t.push("/b");
    t.glimpse.allow();
    expect(t.messages().slice(3)).toEqual([view("/b", { yes: 1 })]);

    // The campaign was said before the yes. Without it here the visit would look like a direct one.
    const link = load({ policy: policy({ since, fields: fields(["page", "visitor", "campaign"], ["source"]) }), url });
    link.press("Yes");
    expect(link.messages()).toEqual([view("/", { campaign: { name: "launch" } }), view("/", { yes: 1, campaign: { name: "launch" }, again: true })]);

    // A yes to time or an event says nothing about the page.
    for (const ask of [["time"], []]) {
      const other = load({ policy: policy({ since, events, fields: fields(["page", "visitor"], ask) }) });
      other.press("Yes");
      other.glimpse.count("signup");
      expect(other.messages()).toEqual([view("/"), { v: 2, site: KEY, kind: "event", event: "signup", yes: 1 }]);
    }
    // Neither does a no.
    const no = load({ policy: campaign, url });
    no.press("No");
    expect(no.messages()).toEqual([view("/")]);
    // Off in between does not make a second view of a page that was counted without a yes.
    const back = load();
    back.glimpse.off();
    back.glimpse.on();
    expect(back.messages()).toEqual([view("/")]);
    // Answered in another tab, while this page was open without one.
    const storage = new Map<string, string>(),
      tab = load({ policy: campaign, url, storage });
    storage.set(...saidYes());
    tab.visibility("hidden");
    tab.visibility("visible");
    expect(again(tab)).toHaveLength(1);
  });

  it("sends again with data-manual only a page the site reported", () => {
    const mixed = policy({ fields: { ...ASK.fields, page: "all" } }, "ask"),
      t = load({ policy: mixed, data: { manual: "" } });
    t.glimpse.allow();
    expect(t.sent).toEqual([]);
    const reported = load({ policy: mixed, data: { manual: "" } });
    reported.glimpse.page("/virtual");
    reported.push("/other");
    reported.glimpse.allow();
    expect(reported.messages()).toEqual([view("/virtual"), view("/virtual", { yes: 1, again: true })]);
  });

  it("keeps Off for the whole address when the site gets a new key, and a yes for its own key", () => {
    const storage = new Map([saidYes(), ["glimpse:gl_ffeeddccbbaa9988", '{"yes":0}'], ["glimpse:theme", "the site's own"]]),
      t = load({ policy: ASK, storage });
    t.glimpse.off();
    // Off is the only thing left of the visitor's answers.
    expect([...storage]).toEqual([["glimpse:theme", "the site's own"], [OFF, "1"]]);
    for (const p of [policy(), ASK]) {
      const next = load({ policy: p, storage, key: "gl_other" });
      expect([next.sent, next.panel(), next.glimpse.choice()]).toEqual([[], null, "off"]);
    }
    expect(load({ policy: ASK, storage, key: "gl_other" }).glimpse.on()).toBe(true);
    expect([...storage.keys()]).toEqual(["glimpse:theme"]);
    // The numbers of the notices belong to one site, so its yes says nothing about another.
    const both = new Map([saidYes()]),
      other = load({ policy: ASK, storage: both, key: "gl_other" });
    expect([other.sent, other.glimpse.choice()]).toEqual([[], "ask"]);
    // An answer to one leaves the answer to the other alone.
    other.press("No");
    expect([...both.keys()]).toEqual([STORE, "glimpse:gl_other"]);
  });

  it("keeps the question when a site puts a new body in place", () => {
    const t = load({ policy: ASK });
    t.push("/a");
    t.swapBody();
    expect(t.panel()).toContain("May we count");
    t.press("Yes");
    expect([t.paths(), t.panel()]).toEqual([["/a"], null]);
  });

  it("says that a visit which begins with a yes on a later page was already here, once", () => {
    const own = { policy: ASK, url: "https://app.example.com/two", referrer: "https://app.example.com/" },
      t = load(own);
    t.press("Yes");
    t.push("/three");
    expect(t.messages()).toEqual([view("/two", { yes: 1, inside: true }), view("/three", { yes: 1 })]);
    // Not of a visitor who arrives, and not of one who said yes before.
    for (const other of [{ ...own, referrer: "" }, { ...own, referrer: "https://github.com/" }]) {
      const arriving = load(other);
      arriving.press("Yes");
      expect(arriving.sent[0]!.body).not.toContain("inside");
    }
    expect(load({ ...own, storage: new Map([saidYes()]) }).messages()).toEqual([view("/two", { yes: 1 })]);
    // Nor where visitors are counted without a yes: their visit began on the first page.
    const mixed = load({ ...own, policy: policy({ fields: { ...ASK.fields, page: "all", visitor: "all" } }, "ask") });
    mixed.press("Yes");
    expect(mixed.sent.map((s) => s.body).join()).not.toContain("inside");
  });

  it("says yes only when that covers something", () => {
    expect(load({ storage: new Map([saidYes()]) }).messages()).toEqual([view("/")]);
    const t = load();
    expect([t.glimpse.choice(), t.glimpse.allow(), t.glimpse.refuse(), t.writes, t.panel()]).toEqual([null, false, false, [], null]);
  });

  it("switches off and on through #glimpse, on every site", () => {
    const storage = new Map<string, string>(),
      t = load({ storage });
    t.follow("/#glimpse");
    expect(t.panel()).toContain("Your visit is counted");
    t.press("Switch off");
    expect(t.panel()).toContain("Counting is off");
    t.push("/a");
    t.pass(5 * MINUTE);
    expect([t.sent.length, t.choice()]).toEqual([1, { off: true }]);
    const next = load({ storage, url: "https://app.example.com/b#glimpse" });
    expect([next.sent, next.glimpse.choice()]).toEqual([[], "off"]);
    next.press("Switch on");
    expect(next.paths()).toEqual(["/b"]);
    expect(storage.size).toBe(0);
    next.press("\u2715");
    // The same link works again.
    expect([next.panel(), next.page.location.hash]).toEqual([null, ""]);
    // Also while the site collects nothing.
    const paused = load({ collecting: false, url: "https://app.example.com/#glimpse" });
    expect(paused.panel()).toContain("Nothing is counted");
    paused.press("Switch off");
    expect(paused.choice()).toEqual({ off: true });
  });

  it("never asks after Off, and a site's own banner cannot undo it", () => {
    const t = load({ policy: ASK, storage: new Map([[OFF, "1"]]) });
    expect([t.panel(), t.glimpse.allow(), t.glimpse.refuse(), t.choice(), t.sent]).toEqual([null, false, false, { off: true }, []]);
    // Switched on again, an ask-first site has no answer yet.
    expect(t.glimpse.on()).toBe(true);
    expect([t.glimpse.choice(), t.sent]).toEqual(["ask", []]);
    expect(t.panel()).toContain("May we count");
  });

  it("asks once per page load, never on a skipped or unseen page, and not with data-ask=manual", () => {
    const t = load({ policy: { ...ASK, skip: ["/private"] }, url: "https://app.example.com/private" });
    expect(t.panel()).toBeNull();
    t.push("/a");
    expect(t.panel()).toContain("May we count");
    t.push("/private");
    expect(t.panel()).toBeNull();
    t.push("/a");
    expect(t.panel()).toContain("May we count");
    t.escape();
    t.push("/b");
    expect([t.panel(), t.writes]).toEqual([null, []]);
    const hidden = load({ policy: ASK, hidden: true });
    expect(hidden.panel()).toBeNull();
    hidden.visibility("visible");
    expect(hidden.panel()).toContain("May we count");
    const own = load({ policy: ASK, data: { ask: "manual" } });
    expect([own.panel(), own.glimpse.choice()]).toEqual([null, "ask"]);
    expect(own.glimpse.allow()).toBe(true);
    expect(own.paths()).toEqual(["/"]);
    expect(own.glimpse.refuse()).toBe(true);
    own.push("/a");
    expect(own.sent).toHaveLength(1);
  });

  it("follows a choice made in another tab at once", () => {
    const storage = new Map<string, string>(),
      t = load({ policy: ASK, storage });
    storage.set(...saidYes());
    t.visibility("hidden");
    t.visibility("visible");
    expect([t.paths(), t.panel()]).toEqual([["/"], null]);
    storage.set(OFF, "1");
    t.push("/a");
    expect(t.sent).toHaveLength(1);
  });

  it("honours Off from another tab even when this page could not save its answer", () => {
    const storage = new Map<string, string>(),
      p = policy({ events: { signup: { who: "ask", says: "Sign-ups" } }, since: { ...ASK.since, "event:signup": 1 } }, "ask"),
      tab = load({ policy: p, storage, full: true }),
      other = load({ policy: p, storage, key: "gl_ffeeddccbbaa9988" });
    tab.press("Yes");
    expect([storage.size, tab.glimpse.choice(), tab.kinds()]).toEqual([0, "yes", ["view"]]);

    expect(other.glimpse.off()).toBe(true);
    tab.push("/next");
    tab.glimpse.count("signup");
    tab.pass(4 * MINUTE);
    expect(tab.kinds()).toEqual(["view"]);
    expect(tab.glimpse.choice()).toBe("off");
    expect(tab.glimpse.allow()).toBe(false);
    expect(storage.get(OFF)).toBe("1");

    // Turning counting back on cannot restore the old yes.
    expect(other.glimpse.on()).toBe(true);
    tab.push("/again");
    expect([tab.glimpse.choice(), tab.kinds()]).toEqual(["ask", ["view"]]);
  });

  it("forgets a page-only yes when another tab switches off and back on between views", () => {
    const tab = load({ policy: ASK, full: true });
    tab.press("Yes");
    tab.fire("window", "storage", { key: OFF, newValue: "1" });
    tab.fire("window", "storage", { key: OFF, newValue: null });
    tab.push("/next");
    expect([tab.glimpse.choice(), tab.paths()]).toEqual(["ask", ["/"]]);
  });

  it("keeps a choice for the page when the browser does not store it, and says so", () => {
    for (const options of [{ storage: "blocked" }, { full: true }] satisfies Options[]) {
      const t = load(options);
      expect(t.glimpse.off()).toBe(false);
      t.push("/a");
      t.glimpse.ask();
      expect([t.sent.length, t.glimpse.choice()]).toEqual([1, "off"]);
      expect(t.panel()).toContain("ends with this page");
      const asked = load({ ...options, policy: ASK });
      asked.press("Yes");
      expect([asked.paths(), asked.panel()]).toEqual([["/"], null]);
    }
  });

  it("takes a damaged entry for no answer", () => {
    for (const text of ["{", "null", "5", '"x"', "[]", '{"yes":1}', '{"yes":1,"asked":1,"until":7}', '{"yes":"x","asked":"y","until":"2027-01-01"}']) {
      const t = load({ policy: ASK, storage: new Map([[STORE, text]]) });
      expect([t.sent, t.glimpse.choice()], text).toEqual([[], "ask"]);
    }
  });
});

describe("time in view", () => {
  const seconds = (t: ReturnType<typeof load>) => t.messages().flatMap((m) => (m.kind === "time" ? [m.seconds] : []));

  it("is sent on leaving, from five seconds on, and only for what was visible", () => {
    const t = load();
    t.pass(2000);
    t.visibility("hidden");
    t.pass(MINUTE);
    t.visibility("visible");
    expect(seconds(t)).toEqual([]);
    t.pass(9500);
    t.visibility("hidden");
    // The two seconds from before are part of it.
    expect(seconds(t)).toEqual([11]);
    t.visibility("visible");
    t.visibility("hidden");
    expect(seconds(t)).toEqual([11]);
  });

  it("is sent every four minutes and adds up while the person is active", () => {
    const t = load();
    for (const type of ["pointermove", "pointerdown", "keydown", "wheel", "touchstart"]) {
      t.pass(3 * MINUTE);
      t.fire("window", type);
      t.pass(MINUTE);
    }
    expect(seconds(t)).toEqual([240, 240, 240, 240, 240]);
  });

  it("stops five minutes after the last sign of life, and scrolling is none", () => {
    const t = load();
    for (let i = 0; i < 60; i++) {
      t.pass(MINUTE);
      t.fire("window", "scroll");
    }
    expect(seconds(t)).toEqual([240, 60]);
    // The idle hour before a new sign of life is not added.
    t.pass(2 * MINUTE);
    t.fire("window", "keydown");
    t.pass(MINUTE);
    t.visibility("hidden");
    expect(seconds(t)).toEqual([240, 60, 60]);
  });

  it("leaves out time asleep, when a timer fires late", () => {
    const t = load();
    t.pass(4 * MINUTE);
    t.fire("window", "pointerdown");
    t.clock.now += 20 * MINUTE;
    t.timers[0]!.fn();
    expect(seconds(t)).toEqual([240]);
  });

  it("starts at the yes, and is not measured where it is never counted", () => {
    const t = load({ policy: ASK });
    t.pass(3 * MINUTE);
    t.press("Yes");
    t.pass(10_000);
    t.visibility("hidden");
    expect(seconds(t)).toEqual([10]);
    const never = load({ policy: policy({ fields: { ...presetPolicy("visits").fields, time: "off" } }) });
    expect([never.timers, never.passive]).toEqual([[], []]);
  });

  it("listens passively, also with data-manual", () => {
    const manual = load({ data: { manual: "" } });
    manual.pass(3 * MINUTE);
    manual.fire("window", "wheel");
    manual.pass(MINUTE);
    expect(manual.kinds()).toEqual(["time"]);
    // Capturing, so an editor or game that stops these events still counts as use.
    for (const types of [manual.passive, manual.capturing]) expect(types.sort()).toEqual(["keydown", "pointerdown", "pointermove", "touchstart", "wheel"]);
  });
});

it("never throws into the page", async () => {
  const offline = load({ network: () => Promise.reject(new TypeError("Failed to fetch")) }),
    broken = load({
      storage: "blocked",
      network: () => {
        throw new Error("blocked");
      },
    });
  for (const t of [offline, broken]) {
    t.glimpse.count("x");
    t.glimpse.off();
    t.glimpse.on();
    expect(t.push("/x")).toBe("original result");
  }
  await new Promise((next) => setTimeout(next, 5));
});

// How it looks and is read out needs a browser. These two rules were wrong once, and nothing else
// here would notice.
it("keeps the empty panel in the accessibility tree and its buttons in view", () => {
  expect(SCRIPT).toMatch(/#p:empty\{(?![^}]*(?:display|visibility):)/);
  expect(SCRIPT).toMatch(/#b\{position:sticky;bottom:/);
});
