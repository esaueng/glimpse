import { describe, expect, it } from "vitest";
import {
  accept,
  allowed,
  asked,
  changes,
  counted,
  FIELDS,
  mainDomain,
  MAX_EVENTS,
  MAX_RULES,
  MAX_VALUES,
  narrowed,
  parsePolicy,
  pathFor,
  presetOf,
  presetPolicy,
  PRESETS,
  problem,
  revise,
  sendsAnything,
  sourceFor,
  WHO,
  type Field,
  type Message,
  type Policy,
  type Who,
} from "../src/analytics/policy";

const visits = presetPolicy("visits"),
  ask = presetPolicy("ask"),
  none = presetPolicy("none"),
  pages = presetPolicy("pages"),
  withFields = (base: Policy, fields: Partial<Record<Field, Who>>, more: Partial<Policy> = {}): Policy => ({ ...base, ...more, fields: { ...base.fields, ...fields } }),
  event = (who: "all" | "ask", says = "Sign-ups", values?: string[]) => ({ who, says, ...(values && { values }) }),
  envelope = { v: 2, site: "gl_00112233445566aa" } as const,
  view = (more: object = {}): Message => ({ ...envelope, kind: "view", page: "/a", source: "github.com", campaign: { source: "x" }, ...more });

describe("presets", () => {
  it("say what their names promise", () => {
    expect(FIELDS.every((f) => visits.fields[f] === "all")).toBe(true);
    expect(FIELDS.every((f) => ask.fields[f] === "ask" && ask.since[f] === 1)).toBe(true);
    expect(FIELDS.filter((f) => pages.fields[f] !== "off")).toEqual(["page", "source"]);
    expect(PRESETS.map((id) => sendsAnything(presetPolicy(id)))).toEqual([true, true, true, false]);
    for (const id of PRESETS) {
      expect(problem(presetPolicy(id))).toBeNull();
      expect(presetOf(presetPolicy(id))).toBe(id);
      expect(parsePolicy(JSON.stringify(presetPolicy(id)))).toEqual(presetPolicy(id));
    }
    expect(presetOf(withFields(visits, { country: "off" }))).toBeNull();
    expect(sendsAnything({ ...none, events: { signup: event("all") } })).toBe(true);
  });

  it("are new objects each time", () => {
    presetPolicy("visits").fields.page = "off";
    expect(presetPolicy("visits").fields.page).toBe("all");
  });
});

describe("problem", () => {
  const good = { ...visits, events: { "sign-up": event("ask", "Someone signs up.", ["free", "pro-2.0"]), x: event("all") }, skip: ["/", "/admin/*", "/caf%C3%A9"], group: ["/u/*", "/*/edit"] };
  it("accepts a full policy", () => expect(problem(good)).toBeNull());

  it.each<[string, unknown]>([
    ["nothing", null],
    ["a list", []],
    ["another version", { ...good, v: 2 }],
    ["an unknown setting", { ...good, ip: "all" }],
    ["a missing field", { ...good, fields: { page: "all" } }],
    ["an unknown field", { ...good, fields: { ...good.fields, ip: "all" } }],
    ["an unknown choice", { ...good, fields: { ...good.fields, page: "maybe" } }],
    ["events as a list", { ...good, events: [] }],
    ["too many events", { ...good, events: Object.fromEntries(Array.from({ length: MAX_EVENTS + 1 }, (_, i) => [`e${i}`, event("all")])) }],
    ["a capital in a name", { ...good, events: { Signup: event("all") } }],
    ["an address as a name", { ...good, events: { "jane@example.com": event("all") } }],
    ["a name every object has", { ...good, events: { constructor: event("all") } }],
    ["an event that is off", { ...good, events: { x: { who: "off", says: "x" } } }],
    ["an unknown part of an event", { ...good, events: { x: { ...event("all"), props: true } } }],
    ["no sentence", { ...good, events: { x: event("all", "  ") } }],
    ["a long sentence", { ...good, events: { x: event("all", "x".repeat(161)) } }],
    ["markup in a sentence", { ...good, events: { x: event("all", "<b>x") } }],
    ["a line break in a sentence", { ...good, events: { x: event("all", "a\nb") } }],
    ["no values", { ...good, events: { x: event("all", "x", []) } }],
    ["a value twice", { ...good, events: { x: event("all", "x", ["a", "a"]) } }],
    ["too many values", { ...good, events: { x: event("all", "x", Array.from({ length: MAX_VALUES + 1 }, (_, i) => `v${i}`)) } }],
    ["free text as a value", { ...good, events: { x: event("all", "x", ["Two words"]) } }],
    ["a number as a value", { ...good, events: { x: { ...event("all"), values: [1] } } }],
    ["a rule without a slash", { ...good, skip: ["admin"] }],
    ["a query in a rule", { ...good, skip: ["/a?b"] }],
    ["a star inside a word", { ...good, skip: ["/a*"] }],
    ["an address in a rule", { ...good, skip: ["/u/jane@example.com"] }],
    ["a rule that ends with a slash", { ...good, skip: ["/admin/"] }],
    ["a long rule", { ...good, skip: [`/${"x".repeat(200)}`] }],
    ["too many rules", { ...good, skip: Array.from({ length: MAX_RULES + 1 }, (_, i) => `/${i}`) }],
    ["a group without a star", { ...good, group: ["/u"] }],
    ["a low limit", { ...good, limit: 99 }],
    ["a high limit", { ...good, limit: 1_000_001 }],
    ["half a limit", { ...good, limit: 100.5 }],
    ["no limit", { ...good, limit: undefined }],
  ])("names what is wrong with %s", (_name, policy) => {
    expect(problem(policy)).toMatch(/^.{10,}\.$/);
    expect(parsePolicy(JSON.stringify(policy)) === null || /many rules/.test(_name)).toBe(true);
  });

  it("does not repeat a long input", () => {
    expect(problem({ ...good, ["x".repeat(5000)]: 1 })!.length).toBeLessThan(80);
    expect(problem({ ...good, skip: ["x".repeat(5000)] })!.length).toBeLessThan(200);
  });

  it("answers quickly on a hostile rule", () => {
    const started = performance.now();
    expect(problem({ ...good, skip: [`/${"a/".repeat(99)}?`] })).not.toBeNull();
    expect(performance.now() - started).toBeLessThan(100);
  });

  it("reads what is stored, and nothing broken", () => {
    expect(parsePolicy("{")).toBeNull();
    expect(parsePolicy(JSON.stringify({ ...visits, since: undefined }))).toEqual(visits);
  });
});

describe("page rules", () => {
  const rules = { skip: ["/admin/*", "/login", "/Shop/*/Checkout"], group: ["/u/*", "/*/edit"] },
    path = (p: string) => pathFor(rules, p);

  it("leaves out whole areas and single pages", () => {
    for (const p of ["/admin", "/admin/", "/admin/users/7", "/login", "/login/", "/shop/1/checkout"]) expect(path(p), p).toBeNull();
    for (const p of ["/", "/administrator", "/login/help", "/x/admin", "/shop/checkout", "/shop/1/2/checkout"]) expect(path(p), p).toBe(p);
  });

  it("is not misled by spelling", () => {
    for (const p of ["/ADMIN/users", "/%61dmin/users", "/%2561dmin", "/%25252561dmin", "//admin//users", "/./admin", "/admin%2Fusers", "/admin%252fusers", "/admin;jsessionid=1/users", "/admin%3Bx=1", "\\admin\\users", "/%5Cadmin", "/admin/%FF", "/%41dMiN"])
      expect(path(p), p).toBeNull();
    // A broken sequence neither throws nor protects the rest.
    expect(path("/%/admin")).toBe("/%/admin");
    expect(pathFor({ skip: ["/*/admin"], group: [] }, "/%zz/%61dmin")).toBeNull();
    expect(pathFor({ skip: ["/caf\u00e9"], group: [] }, "/caf%C3%A9")).toBeNull();
    expect(pathFor({ skip: ["/caf%C3%A9"], group: [] }, "/CAF%C3%89")).toBeNull();
  });

  it("groups pages under the pattern itself, the first rule first", () => {
    expect(path("/u/jane")).toBe("/u/*");
    expect(path("/U/Jane/orders/7")).toBe("/u/*");
    expect(path("/u")).toBe("/u");
    expect(path("/post/edit")).toBe("/*/edit");
    expect(path("/u/edit")).toBe("/u/*");
    expect(path("/post/1/edit")).toBe("/post/1/edit");
  });

  it("covers everything with /*, the root included, and only the root with /", () => {
    for (const p of ["/", "", "/a", "/a/b"]) expect(pathFor({ skip: ["/*"], group: [] }, p)).toBeNull();
    expect([pathFor({ skip: ["/"], group: [] }, "/"), pathFor({ skip: ["/"], group: [] }, "/a")]).toEqual([null, "/a"]);
  });
});

describe("referring sites", () => {
  it.each([
    ["www.example.com", "example.com"],
    ["jane.smith.example.co.uk", "example.co.uk"],
    ["example.co.uk", "example.co.uk"],
    ["jane.blogspot.com", "blogspot.com"],
    ["Forum.Example.ORG.", "example.org"],
    ["news.ycombinator.com", "news.ycombinator.com"],
    ["mail.google.com", "mail.google.com"],
    ["com.google.android.gm", "com.google.android.gm"],
    ["org.telegram.messenger", "org.telegram.messenger"],
    ["evil.news.ycombinator.com.example.net", "example.net"],
    ["t.co", "t.co"],
    ["x.www.com", "www.com"],
    ["www.com", "www.com"],
    ["example.com..", "example.com"],
    ["192.168.1.7", null],
    ["[2001:db8::1]", null],
    ["intranet", null],
    ["printer.local", null],
    ["git.corp.internal", null],
    ["", null],
  ])("%s becomes %s", (host, expected) => {
    expect(mainDomain(host)).toBe(expected);
    // The Worker runs it again on the result.
    if (expected) expect(mainDomain(expected)).toBe(expected);
  });

  it("names no source for the site itself, an address or no referrer", () => {
    expect(sourceFor("https://www.github.com/a?b=c", "example.com")).toBe("github.com");
    expect(sourceFor("https://blog.example.com/", "app.example.com")).toBeNull();
    expect(sourceFor("android-app://com.google.android.gm/", "example.com")).toBe("com.google.android.gm");
    for (const referrer of ["", "x", "http://10.0.0.1/", "about:blank"]) expect(sourceFor(referrer, "example.com"), referrer).toBeNull();
  });
});

describe("accept", () => {
  it("keeps only allowed fields, and names what it removed", () => {
    expect(accept(visits, view())).toEqual({ ok: true, message: view(), removed: [] });
    expect(accept(withFields(visits, { source: "off", campaign: "off" }), view())).toEqual({ ok: true, message: view({ source: undefined, campaign: undefined }), removed: ["source", "campaign"] });
    const cleaned = accept({ ...visits, group: ["/u/*"] }, view({ page: "/u/jane", source: "jane.example.com" }));
    expect(cleaned).toEqual({ ok: true, message: view({ page: "/u/*", source: "example.com" }), removed: ["path", "host"] });
    expect(accept(visits, view({ source: "10.0.0.1" }))).toEqual({ ok: true, message: view({ source: undefined }), removed: ["host"] });
  });

  it("counts a view only when something about it may be counted", () => {
    expect(accept(none, view())).toEqual({ ok: false, refusal: null });
    expect(accept(withFields(none, { time: "all" }), view())).toEqual({ ok: false, refusal: null });
    expect(accept(withFields(none, { country: "all" }), view())).toMatchObject({ ok: true, message: { ...envelope, kind: "view" } });
    expect(accept({ ...visits, skip: ["/a"] }, view())).toEqual({ ok: false, refusal: null });
  });

  it("wants a yes to the right notice", () => {
    expect(accept(ask, view())).toEqual({ ok: false, refusal: null });
    // Said only of a visit that begins with the yes, and where its origin may be counted.
    const inside = view({ yes: 1, source: undefined, inside: true });
    expect(accept(ask, inside)).toMatchObject({ ok: true, message: { inside: true }, removed: [] });
    for (const fields of [{ source: "off" }, { visitor: "all" }, { visitor: "off" }] as const)
      expect(accept(withFields(ask, fields), inside)).toMatchObject({ ok: true, removed: ["inside"] });
    expect(accept(ask, view({ yes: 1 }))).toEqual({ ok: true, message: view({ yes: 1 }), removed: [] });
    const newer = { ...ask, since: { ...ask.since, source: 2 } };
    expect(accept(newer, view({ yes: 1 }))).toMatchObject({ removed: ["source"] });
    expect(accept(newer, view({ yes: 2 }))).toMatchObject({ removed: [] });
    // Without a number nothing covers it.
    expect(accept({ ...ask, since: {} }, view({ yes: 99 }))).toEqual({ ok: false, refusal: null });
    expect(accept(visits, { ...envelope, kind: "time", seconds: 9 })).toMatchObject({ ok: true });
    expect(accept(ask, { ...envelope, kind: "time", seconds: 9 })).toEqual({ ok: false, refusal: null });
  });

  it("takes declared events with a listed value only", () => {
    const policy: Policy = { ...ask, events: { signup: event("all", "Sign-ups", ["free", "pro"]), download: event("ask") }, since: { ...ask.since, "event:download": 2 } },
      send = (name: string, value?: string, yes?: number) => accept(policy, { ...envelope, kind: "event", event: name, ...(value !== undefined && { value }), ...(yes && { yes }) });
    expect(send("signup", "pro")).toMatchObject({ ok: true, removed: [] });
    expect(send("signup")).toEqual({ ok: false, refusal: "value" });
    expect(send("signup", "jane@example.com")).toEqual({ ok: false, refusal: "value" });
    expect(send("download", "x", 2)).toEqual({ ok: false, refusal: "value" });
    expect([send("download", undefined, 1), send("download", undefined, 2)]).toMatchObject([{ ok: false, refusal: null }, { ok: true }]);
    for (const name of ["other", "constructor", "__proto__", ""]) expect(send(name), name).toEqual({ ok: false, refusal: "event" });
    expect(allowed(policy, "event:constructor", 9)).toBe(false);
  });

  it("changes nothing the second time, for any policy and message", () => {
    let seed = 11;
    const random = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff,
      pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)]!,
      some = <T>(list: readonly T[]) => list.filter(() => random() < 0.3),
      parts = ["u", "admin", "%61dmin", "a", "*", "%2a", "x%2Fy", "..", ".", ";", "%", ""],
      rules = ["/u/*", "/*/a", "/*/*", "/*", "/admin/*", "/u/*/a", "/a/*/*"];
    let kept = 0;
    for (let i = 0; i < 20_000; i++) {
      const policy = { ...none, fields: Object.fromEntries(FIELDS.map((f) => [f, pick(WHO)])) as Policy["fields"], skip: some(rules), group: some(rules), since: Object.fromEntries(FIELDS.map((f) => [f, pick([1, 2])])) },
        message = view({
          yes: pick([undefined, 1, 2]),
          page: `/${Array.from({ length: Math.floor(random() * 4) }, () => pick(parts)).join("/")}`,
          source: Array.from({ length: 1 + Math.floor(random() * 4) }, () => pick(["www", "com", "co", "uk", "example", "", "7", "google", "mail"])).join("."),
        }),
        copy = structuredClone(message),
        once = accept(policy, message);
      expect(message).toEqual(copy);
      if (!once.ok) continue;
      kept++;
      expect(accept(policy, once.message), JSON.stringify([policy, message])).toEqual({ ok: true, message: once.message, removed: [] });
    }
    expect(kept).toBeGreaterThan(5000);
  });
});

describe("changes and revise", () => {
  const items = (from: Policy, to: Policy) => changes(from, to).map((c) => [c.item, ...(["wider", "asks", "ends"] as const).filter((k) => c[k])]);

  it("says which way each change goes", () => {
    expect(changes(visits, presetPolicy("visits"))).toEqual([]);
    expect(items(visits, withFields(visits, { country: "ask", client: "off" }))).toEqual([["country", "asks"], ["client", "ends"]]);
    expect(items(ask, withFields(ask, { page: "all" }))).toEqual([["page", "wider"]]);
    expect(items(visits, { ...visits, events: { a: event("all"), b: event("ask") }, limit: 500 })).toEqual([["event:a", "wider"], ["event:b", "asks"], ["limit"]]);
    expect(items({ ...visits, events: { a: event("all") } }, visits)).toEqual([["event:a", "ends"]]);
    expect(changes(visits, withFields(visits, { country: "ask" }))[0]!.text).toBe("Country: only with a yes, was from everyone");
  });

  it("takes new words and new values of an event for something new", () => {
    const of = (who: "all" | "ask", says: string, values?: string[]): Policy => ({ ...visits, events: { a: event(who, says, values) } });
    for (const [who, way] of [["all", "wider"], ["ask", "asks"]] as const) {
      expect(items(of(who, "Old"), of(who, "New"))).toEqual([["event:a", way]]);
      expect(items(of(who, "Old", ["x"]), of(who, "Old", ["x", "y"]))).toEqual([["event:a", way]]);
      expect(items(of(who, "Old"), of(who, "Old", ["x"]))).toEqual([["event:a", way]]);
      expect(items(of(who, "Old", ["x"]), of(who, "Old"))).toEqual([["event:a", way], ["event:a"]]);
      expect(items(of(who, "Old", ["x", "y"]), of(who, "Old", ["y"]))).toEqual([["event:a"]]);
    }
  });

  it("takes fewer or reordered page rules for wider", () => {
    const rules = (skip: string[], group: string[], base = visits): Policy => ({ ...base, skip, group });
    expect(items(rules(["/a"], []), rules([], []))).toEqual([["paths", "wider"]]);
    expect(items(rules([], ["/u/*"]), rules([], []))).toEqual([["paths", "wider"]]);
    expect(items(rules([], ["/u/*", "/*/a"]), rules([], ["/*/a", "/u/*"]))).toEqual([["paths", "wider"]]);
    expect(items(rules([], []), rules(["/a"], ["/u/*"]))).toEqual([["paths"]]);
    // A new rule after the old ones takes only pages that no old one groups. In front of them it can show more.
    expect(items(rules([], ["/shop/*"]), rules([], ["/shop/*", "/u/*"]))).toEqual([["paths"]]);
    const front = [rules([], ["/shop/*"]), rules([], ["/shop/clinic/*", "/shop/*"])] as const,
      { now, next } = revise(...front, 0);
    expect(items(...front)).toEqual([["paths", "wider"], ["paths"]]);
    expect([now, next!].map((policy) => pathFor(policy, "/shop/clinic/x"))).toEqual(["/shop/*", "/shop/clinic/*"]);
    // An old yes was given to the coarser pages.
    const waits = revise(rules([], ["/shop/*"], ask), rules([], ["/shop/clinic/*", "/shop/*"], ask), 1);
    expect([waits.next, waits.now.since.page, waits.now.since.source]).toEqual([null, 2, 1]);
    expect(items(rules([], ["/u/*"], ask), rules([], [], ask))).toEqual([["paths", "asks"]]);
    expect(items(rules(["/a"], [], ask), rules([], [], ask))).toEqual([["paths", "wider", "asks"]]);
  });

  it("applies what is narrower at once and what is wider later", () => {
    const from: Policy = { ...withFields(visits, { country: "off", time: "ask" }), since: { time: 1 }, events: { old: event("all"), plan: event("all", "Plans", ["a", "b"]) }, skip: ["/a"], group: ["/u/*"] },
      to: Policy = { ...withFields(visits, { country: "all", time: "all", client: "off" }), events: { plan: event("all", "Plans", ["b", "c"]), fresh: event("all", "New"), asking: event("ask", "Asked") }, skip: ["/b"], group: ["/v/*"], limit: 500 },
      { now, next, notice } = revise(from, to, 1);
    expect(now.fields).toEqual({ ...from.fields, client: "off" });
    expect(now.events).toEqual({ plan: event("all", "Plans", ["b"]), asking: event("ask", "Asked") });
    expect([now.skip, now.group, now.limit]).toEqual([["/a", "/b"], ["/u/*", "/v/*"], 500]);
    expect(now.since).toEqual({ time: 1, "event:asking": 2 });
    expect(next).toEqual({ ...to, since: { "event:asking": 2 } });
    expect(notice).toBe(2);
    // Nothing wider: one version, today.
    expect(revise(visits, pages, 0)).toMatchObject({ now: { ...pages, since: {} }, next: null, notice: 0 });
  });

  it("drops an event today whose values changed altogether", () => {
    const of = (values?: string[]): Policy => ({ ...visits, events: { a: event("all", "A", values) } });
    for (const [a, b] of [[["x"], ["y"]], [undefined, ["y"]], [["x"], undefined]]) expect(narrowed(of(a), of(b)).events).toEqual({});
  });

  it("stores a day with the page rules of two versions", () => {
    const many = (prefix: string): Policy => ({ ...visits, skip: Array.from({ length: MAX_RULES }, (_, i) => `/${prefix}${i}`) }),
      { now } = revise(many("a"), many("b"), 0);
    expect(now.skip).toHaveLength(2 * MAX_RULES);
    expect(parsePolicy(JSON.stringify(now))).toEqual(now);
  });

  it("never lets an old yes cover something new", () => {
    // Removing one question and adding another, then the first again: three different notices.
    let policy = withFields(none, { page: "ask" }, { since: { page: 1 } }),
      notice = 1;
    const step = (to: Policy) => ({ now: policy, notice } = revise(policy, to, notice));
    step(withFields(none, { source: "ask" }));
    expect([policy.since, notice]).toEqual([{ source: 2 }, 2]);
    step(none);
    expect([policy.since, notice]).toEqual([{}, 2]);
    step(withFields(none, { page: "ask" }));
    expect([policy.since, notice]).toEqual([{ page: 3 }, 3]);
    expect(allowed(policy, "page", 2)).toBe(false);
    // Unchanged questions keep their number, so an old yes still holds for them.
    step(withFields(none, { page: "ask", country: "ask" }));
    expect([policy.since, notice]).toEqual([{ page: 3, country: 4 }, 4]);
    // From everyone to a yes is a question too.
    step(withFields(none, { page: "ask", country: "ask", client: "all" }));
    expect(notice).toBe(4);
    // What someone sends as `since` is not believed.
    expect(revise(none, { ...ask, since: { page: 1 } }, 7).now.since.page).toBe(8);
  });

  it("holds that for any series of changes, and widens nothing today", () => {
    let seed = 5;
    const random = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff,
      pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)]!,
      some = <T>(list: readonly T[]) => list.filter(() => random() < 0.5),
      // What each number asked for, in full. A yes to n agreed to everything asked at that time.
      question = (p: Policy, item: string) => (item.startsWith("event:") ? JSON.stringify([p.events[item.slice(6)]!.says, p.events[item.slice(6)]!.values]) : item);
    for (let run = 0; run < 60; run++) {
      let policy = none,
        notice = 0;
      const agreed = new Map<number, Set<string>>();
      for (let i = 0; i < 25; i++) {
        const events: Policy["events"] = {};
        for (const name of some(["a", "b"])) events[name] = event(pick(["all", "ask"]), pick(["One", "Two"]), pick([undefined, ["x"], ["x", "y"]]));
        const to: Policy = { ...none, fields: Object.fromEntries(FIELDS.map((f) => [f, random() < 0.6 ? policy.fields[f] : pick(WHO)])) as Policy["fields"], events, skip: some(["/s", "/t"]), group: some(["/u/*"]) },
          before = policy,
          result = revise(policy, to, notice);
        expect(result.notice).toBeGreaterThanOrEqual(notice);
        for (const stored of [result.now, result.next ?? result.now]) {
          expect(problem(stored)).toBeNull();
          expect(Object.keys(stored.since).sort()).toEqual(Object.keys(asked(stored)).sort());
          for (const [item, since] of Object.entries(stored.since)) {
            expect(since).toBeLessThanOrEqual(result.notice);
            for (const [n, had] of agreed)
              if (n >= since) {
                const words = question(stored, item);
                // Fewer values than agreed to are fine; anything else must be what they read.
                const [says, values] = item.startsWith("event:") ? (JSON.parse(words) as [string, string[] | null]) : [item, null];
                expect([...had].some((h) => h === `${item}|${words}` || (values && h.startsWith(`${item}|`) && (JSON.parse(h.slice(item.length + 1)) as [string, string[] | null])[0] === says && values.every((v) => (JSON.parse(h.slice(item.length + 1)) as [string, string[] | null])[1]?.includes(v)))), `${item} ${words} by a yes to ${n}`).toBe(true);
              }
          }
        }
        // Today nobody without a yes is counted more than yesterday.
        for (const f of FIELDS) if (result.now.fields[f] === "all") expect(before.fields[f]).toBe("all");
        for (const [name, e] of Object.entries(result.now.events)) if (e.who === "all") expect(before.events[name]).toMatchObject({ who: "all", says: e.says });
        for (const rule of before.skip) if (result.next) expect(result.now.skip).toContain(rule);
        // The next day begins, and people say yes to the newest notice.
        policy = result.next ?? result.now;
        if (result.notice > notice) agreed.set(result.notice, new Set(Object.keys(asked(policy)).map((item) => `${item}|${question(policy, item)}`)));
        notice = result.notice;
      }
    }
  });
});

it("puts what is counted into a visitor's words", () => {
  const policy: Policy = { ...withFields(ask, { page: "all", country: "off" }), events: { a: event("ask", "Sign-ups", ["free", "pro"]), b: event("all", "Downloads") } };
  expect(counted(policy, "all")).toEqual(["which page is viewed", "Downloads"]);
  expect(counted(policy, "ask")).toHaveLength(6);
  expect(counted(policy, "ask").at(-1)).toBe("Sign-ups (free, pro)");
});
