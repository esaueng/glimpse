import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Choice, Options } from "../packages/glimpse/src/api";
import { createGlimpse } from "../packages/glimpse/src/client";
import type { EventRule, Purpose } from "../packages/glimpse/src/file";
import lattice from "./fixtures/openlattice3d.glimpse.json";
import { NOW, openTab, site, type Site } from "./package-page";

const KEY = "glimpse:app:demo",
  event = (purpose: Purpose, notice: number): EventRule => ({ purpose, says: "That it happened", notice }),
  // Notice 2 added to both purposes, notice 3 only to usage.
  events = { open: event("usage", 1), fail: event("diagnostics", 1), save: event("usage", 2), crash: event("diagnostics", 2), share: event("usage", 3) },
  version = (notice: number) => ({
    app: "demo",
    name: "Demo",
    notice,
    purposes: { usage: "What you do.", diagnostics: "What fails." },
    never: ["Your files"],
    events: Object.fromEntries(Object.entries(events).filter(([, rule]) => rule.notice <= notice)),
  }),
  record = (more: Partial<Choice> = {}): Choice => ({ v: 1, yes: { usage: 1, diagnostics: 1 }, asked: 1, until: "2027-06-26", ...more }),
  saved = (more?: Partial<Choice>) => site([[KEY, JSON.stringify(record(more))]]),
  stored = (at: Site, key = KEY) => JSON.parse(at.stored.get(key) ?? "null") as Choice | null,
  open = (at: Site, notice: number, options?: Options, browser?: Record<string, unknown>) => openTab(at, () => createGlimpse(version(notice), options), browser);
/** What can be asked about the answer, in one look. */
const look = ({ app, run }: ReturnType<typeof open>) => run(() => ({ state: app.state(), allowed: Object.keys(app.file.events).filter((name) => app.allows(name)), pending: app.pending() }));

beforeEach(() => void vi.useFakeTimers({ now: NOW }));
afterEach(() => void vi.useRealTimers());

describe("an answer", () => {
  it("is asked for once, and covers only what was ticked", () => {
    const at = site(),
      tab = open(at, 2);
    expect(look(tab)).toEqual({ state: "ask", allowed: [], pending: [] });
    expect(at.stored.size).toBe(0);
    expect(tab.run(() => tab.app.choose(["usage"]))).toBe(true);
    expect(look(tab)).toEqual({ state: "yes", allowed: ["open", "save"], pending: [] });
    expect(stored(at)).toEqual({ v: 1, yes: { usage: 2 }, asked: 2, until: "2027-06-26" });
  });

  it("can be a no, which is not asked about again, also with a new notice", () => {
    const at = site(),
      tab = open(at, 1);
    tab.run(() => tab.app.choose([]));
    expect(stored(at)).toEqual({ v: 1, yes: {}, asked: 1, until: "2027-06-26" });
    expect(look(tab)).toEqual({ state: "no", allowed: [], pending: [] });
    expect(look(open(at, 3))).toEqual({ state: "no", allowed: [], pending: [] });
  });

  it("holds through its last day and then asks again", () => {
    const at = saved({ until: "2026-12-26" }),
      tab = open(at, 1);
    vi.setSystemTime(Date.parse("2026-12-26T23:59:59.999Z"));
    expect(look(tab)).toMatchObject({ state: "yes", allowed: ["open", "fail"] });
    vi.setSystemTime(Date.parse("2026-12-27T00:00:00Z"));
    expect(look(tab)).toEqual({ state: "ask", allowed: [], pending: [] });
    expect(tab.run(() => tab.app.choice())).toBeNull();
  });

  it.each([
    ["2026-01-15", "2026-07-15"],
    ["2026-08-31", "2027-02-28"],
    ["2027-08-30", "2028-02-29"],
    ["2026-12-31", "2027-06-30"],
    ["2026-10-31", "2027-04-30"],
  ])("given on %s holds until %s", (today, until) => {
    vi.setSystemTime(Date.parse(`${today}T23:30:00Z`));
    const at = site(),
      tab = open(at, 1);
    tab.run(() => tab.app.choose(["usage"]));
    expect(stored(at)?.until).toBe(until);
  });

  it.each([
    ["no JSON", "{"],
    ["another version", JSON.stringify({ ...record(), v: 2 })],
    ["no list of purposes", JSON.stringify({ ...record(), yes: null })],
    ["no end", JSON.stringify({ ...record(), until: undefined })],
    ["an end that is no day", JSON.stringify({ ...record(), until: "never" })],
    ["null", "null"],
  ])("counts as no answer with %s", (_, text) => {
    expect(look(open(site([[KEY, text]]), 1))).toEqual({ state: "ask", allowed: [], pending: [] });
  });

  it("belongs to one app at the address", () => {
    const at = saved(),
      other = openTab(at, () => createGlimpse({ ...version(1), app: "other" }));
    expect(other.run(() => other.app.state())).toBe("ask");
  });
});

describe("a new version of the app", () => {
  it("asks about what is new, and counts what was agreed to meanwhile", () => {
    expect(look(open(saved(), 2))).toEqual({ state: "update", allowed: ["open", "fail"], pending: ["save", "crash"] });
  });

  it("does not ask when nothing is new in what they share", () => {
    // Notice 3 is about usage only.
    expect(look(open(saved({ yes: { diagnostics: 2 }, asked: 2 }), 3))).toEqual({ state: "yes", allowed: ["fail", "crash"], pending: [] });
  });

  it("takes a yes for every purpose that has something new, and leaves the end as it is", () => {
    const at = saved({ yes: { usage: 1, diagnostics: 2 }, asked: 2, until: "2027-01-10" }),
      tab = open(at, 3);
    tab.run(() => tab.app.agree());
    expect(stored(at)).toEqual({ v: 1, yes: { usage: 3, diagnostics: 2 }, asked: 3, until: "2027-01-10" });
    expect(look(tab)).toEqual({ state: "yes", allowed: ["open", "fail", "save", "crash", "share"], pending: [] });
  });

  it("takes a no for what is new, keeps the rest and does not ask again", () => {
    const at = saved({ until: "2027-01-10" }),
      tab = open(at, 2);
    tab.run(() => tab.app.keep());
    expect(stored(at)).toEqual(record({ asked: 2, until: "2027-01-10" }));
    expect(look(tab)).toEqual({ state: "yes", allowed: ["open", "fail"], pending: ["save", "crash"] });
  });

  it("lists what was refused before beside what is new, because one yes covers both", () => {
    const tab = open(saved({ asked: 2 }), 3);
    expect(look(tab)).toMatchObject({ state: "update", pending: ["save", "crash", "share"] });
    tab.run(() => tab.app.agree());
    expect(look(tab).allowed).toContain("save");
  });

  it("does not widen a purpose that stays ticked, only one that is new", () => {
    const at = saved({ yes: { usage: 1 }, asked: 2, until: "2027-01-10" }),
      tab = open(at, 2);
    tab.run(() => tab.app.choose(["usage", "diagnostics"]));
    expect(stored(at)).toEqual({ v: 1, yes: { usage: 1, diagnostics: 2 }, asked: 2, until: "2027-06-26" });
    tab.run(() => tab.app.choose(["diagnostics"]));
    tab.run(() => tab.app.choose(["usage", "diagnostics"]));
    // Taken back and given again, after the whole list was shown.
    expect(stored(at)?.yes).toEqual({ usage: 2, diagnostics: 2 });
  });

  it("leaves the higher number alone when an older tab answers", () => {
    const at = saved({ asked: 3 }),
      old = open(at, 2);
    old.run(() => old.app.agree());
    expect(stored(at)?.asked).toBe(3);
  });

  it("does nothing with agree and keep when there is no answer", () => {
    const at = site(),
      tab = open(at, 2);
    tab.run(() => (tab.app.agree(), tab.app.keep()));
    expect(at.stored.size).toBe(0);
  });
});

describe("two tabs", () => {
  it("follow each other at once", () => {
    const at = site(),
      one = open(at, 1),
      two = open(at, 1),
      changed = vi.fn();
    two.app.subscribe(changed);
    one.run(() => one.app.choose(["usage"]));
    expect(changed).toHaveBeenCalledTimes(1);
    expect(look(two)).toMatchObject({ state: "yes", allowed: ["open"] });
    two.run(() => two.app.choose([]));
    expect(look(one)).toMatchObject({ state: "no", allowed: [] });
  });

  it("does not wait for the event to notice a no", () => {
    const at = saved(),
      tab = open(at, 1);
    at.stored.set(KEY, JSON.stringify(record({ yes: {} })));
    expect(look(tab)).toMatchObject({ state: "no", allowed: [] });
  });

  it("tells a listener about each change until it stops listening, and survives one that fails", () => {
    const tab = open(site(), 1),
      changed = vi.fn(),
      error = vi.spyOn(console, "error").mockImplementation(() => {});
    tab.app.subscribe(() => {
      throw new Error("in the app");
    });
    const stop = tab.app.subscribe(changed);
    tab.run(() => tab.app.choose(["usage"]));
    stop();
    tab.run(() => tab.app.choose([]));
    expect(changed).toHaveBeenCalledTimes(1);
    expect(tab.run(() => tab.app.state())).toBe("no");
    error.mockRestore();
  });
});

describe("a browser that does not store", () => {
  it.each(["blocked", "full", "stuck"] as const)("keeps the answer for this page (%s)", (mode) => {
    const at = site(),
      tab = open(at, 1);
    at.mode = mode;
    expect(tab.run(() => tab.app.choose(["usage"]))).toBe(false);
    expect(tab.run(() => tab.app.stored)).toBe(false);
    expect(look(tab)).toMatchObject({ state: "yes", allowed: ["open"] });
    at.mode = "works";
    expect(look(open(at, 1)).state).toBe("ask");
  });

  it.each(["blocked", "full", "stuck"] as const)("follows a no at once, whatever is still stored (%s)", (mode) => {
    const at = saved(),
      tab = open(at, 1);
    at.mode = mode;
    expect(tab.run(() => tab.app.choose([]))).toBe(false);
    expect(look(tab)).toMatchObject({ state: "no", allowed: [] });
    at.mode = "works";
    // A full storage can delete, so there the older yes does not come back.
    expect(look(open(at, 1)).state).toBe(mode === "full" ? "ask" : "yes");
  });

  it("is known before there is an answer", () => {
    const at = site();
    at.mode = "blocked";
    const tab = open(at, 1);
    expect(tab.run(() => tab.app.stored)).toBe(false);
    expect(look(tab).state).toBe("ask");
  });

  it("follows a newer answer from another tab", () => {
    const at = site(),
      one = open(at, 1),
      two = open(at, 1);
    at.mode = "full";
    one.run(() => one.app.choose(["usage"]));
    at.mode = "works";
    two.run(() => two.app.choose([]));
    expect(look(one)).toMatchObject({ state: "no", allowed: [] });
  });
});

describe("what blocks counting", () => {
  it.each([[{ globalPrivacyControl: true }], [{ doNotTrack: "1" }]])("is the browser's signal: %o", (browser) => {
    const tab = open(saved(), 1, {}, browser);
    expect(tab.run(() => tab.app.blocked())).toBe("signal");
    // The answer itself stays, and can be changed.
    expect(look(tab)).toMatchObject({ state: "yes", allowed: [] });
    tab.run(() => tab.app.choose([]));
    expect(look(tab).state).toBe("no");
  });

  it("is the Off switch of a Glimpse tag, also from another tab", () => {
    const at = saved(),
      tab = open(at, 1, {}, { doNotTrack: "unspecified", globalPrivacyControl: false }),
      other = openTab(at, () => null),
      changed = vi.fn();
    tab.app.subscribe(changed);
    expect(tab.run(() => tab.app.blocked())).toBeNull();
    other.run(() => localStorageOf(at).setItem("glimpse:off", "1"));
    expect(tab.run(() => tab.app.blocked())).toBe("off");
    expect(changed).toHaveBeenCalledTimes(1);
    expect(look(tab).allowed).toEqual([]);
  });
  const localStorageOf = (at: Site) => at.tabs.at(-1)!.storage;
});

describe("an answer from before the package", () => {
  const OLD = "demo.consent",
    carry = { key: OLD, grants: { "granted-v1": 1, "granted-v2": 2 } };

  it("covers exactly what its notice covered, for six months", () => {
    const at = site([[OLD, "granted-v1"]]);
    expect(look(open(at, 2, { carry }))).toEqual({ state: "update", allowed: ["open", "fail"], pending: ["save", "crash"] });
    expect([...at.stored]).toEqual([[KEY, JSON.stringify({ v: 1, yes: { usage: 1, diagnostics: 1 }, asked: 1, until: "2027-06-26" })]]);
  });

  it("covers only purposes that had an event then", () => {
    const at = site([["openlattice3d.glimpse.consent.v1", "granted-v1"]]),
      file = { ...lattice, events: { ...lattice.events, operation_latency: { ...lattice.events.operation_latency, notice: 2 } } };
    openTab(at, () => createGlimpse(file, { carry: { key: "openlattice3d.glimpse.consent.v1", grants: { "granted-v1": 1 } } }));
    expect(stored(at, "glimpse:app:openlattice3d")?.yes).toEqual({ usage: 1, diagnostics: 1 });
  });

  it.each([
    ["an answer that holds", record({ yes: {} })],
    ["one that has ended", record({ until: "2026-12-25" })],
  ])("gives way to %s", (_, newer) => {
    const at = site([[OLD, "granted-v2"], [KEY, JSON.stringify(newer)]]);
    open(at, 2, { carry });
    expect([...at.stored]).toEqual([[KEY, JSON.stringify(newer)]]);
  });

  it("is not taken over when its value is unknown", () => {
    for (const value of ["denied", "toString", ""]) {
      const at = site([[OLD, value]]);
      expect(look(open(at, 2, { carry })).state).toBe("ask");
      expect(at.stored.size).toBe(0);
    }
  });

  it("never covers a notice that this file does not have", () => {
    const at = site([[OLD, "granted-v2"]]);
    open(at, 1, { carry });
    expect(stored(at)?.yes).toEqual({ usage: 1, diagnostics: 1 });
  });

  it("holds for this page when it cannot be stored", () => {
    const at = site([[OLD, "granted-v2"]]);
    at.mode = "full";
    const tab = open(at, 2, { carry });
    expect(look(tab).state).toBe("yes");
    expect(tab.run(() => tab.app.stored)).toBe(false);
    expect(at.stored.size).toBe(0);
  });
});

it("needs no browser to be created, as on a server", () => {
  const app = createGlimpse(version(1));
  expect([app.state(), app.blocked(), app.stored, app.allows("open")]).toEqual(["ask", null, false, false]);
  expect(() => app.count("open")).not.toThrow();
});
