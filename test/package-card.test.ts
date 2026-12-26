// What the card says and does. Its looks, focus and keyboard need a real browser and are not tested here.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Glimpse } from "../packages/glimpse/src/api";
import { createGlimpse } from "../packages/glimpse/src/client";
import { rangesOf } from "../packages/glimpse/src/file";
import lattice from "./fixtures/openlattice3d.glimpse.json";
import { NOW, openTab, site, type Site } from "./package-page";

/** Only what the card uses of an element. */
class Fake {
  id = "";
  value = "";
  checked = false;
  open = false;
  onclick: (() => void) | null = null;
  onchange: (() => void) | null = null;
  children: (Fake | string)[] = [];
  root?: Fake;
  scrollTop = 0;
  activeElement = null;
  adoptedStyleSheets = [];
  attributes = new Map<string, string>();
  listeners = new Map<string, (e: object) => void>();
  classList = { remove() {} };
  constructor(readonly tag: string) {}
  static page = new Fake("body");
  append(...more: (Fake | string)[]) {
    this.children.push(...more);
  }
  replaceChildren(...all: (Fake | string)[]) {
    this.children = all;
  }
  setAttribute = (name: string, value: string) => void this.attributes.set(name, value);
  addEventListener = (type: string, fn: (e: object) => void) => void this.listeners.set(type, fn);
  attachShadow = () => (this.root = new Fake("root"));
  remove = () => void (Fake.page.children = Fake.page.children.filter((child) => child !== this));
  focus() {}
  showModal() {}
  close() {}
  set textContent(text: string) {
    this.children = text ? [text] : [];
  }
  get textContent(): string {
    return this.children.map((child) => (typeof child === "string" ? child : child.textContent)).join(" ");
  }
  all(tag: string): Fake[] {
    return this.children.flatMap((child) => (typeof child === "string" ? [] : [...(child.tag === tag ? [child] : []), ...child.all(tag)]));
  }
}
class FakeDialog extends Fake {}

// The DOM types of the card do not fit beside those of the Worker, which this folder also has.
const source = "../packages/glimpse/src/card";
let openCard: (glimpse: Glimpse) => void, invite: (glimpse: Glimpse) => void;
beforeEach(async () => {
  vi.useFakeTimers({ now: NOW });
  vi.resetModules();
  Fake.page = new Fake("body");
  vi.stubGlobal("HTMLDialogElement", FakeDialog);
  vi.stubGlobal("CSSStyleSheet", class { replaceSync() {} });
  ({ openCard, invite } = (await import(/* @vite-ignore */ source)) as { openCard: typeof openCard; invite: typeof invite });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const KEY = "glimpse:app:openlattice3d",
  saved = (yes: object, asked = 2) => site([[KEY, JSON.stringify({ v: 1, yes, asked, until: "2027-06-20" })]]),
  ALL = { usage: 2, diagnostics: 2, performance: 2 };
function start(at: Site = site(), how: "openCard" | "invite" = "invite", browser?: Record<string, unknown>) {
  const tab = openTab(at, () => {
      Object.assign(document, { body: Fake.page, activeElement: Fake.page, createElement: (tag: string) => new (tag === "dialog" ? FakeDialog : Fake)(tag) });
      return createGlimpse(lattice);
    }, browser),
    show = (which = how) => tab.run(() => ((which === "invite" ? invite : openCard)(tab.app), vi.advanceTimersByTime(100))),
    host = () => Fake.page.all("glimpse-card")[0],
    card = () => host()?.root;
  show();
  return {
    ...tab,
    show,
    stored: () => JSON.parse(at.stored.get(KEY) ?? "null") as { yes: object; asked: number } | null,
    text: () => card()?.textContent ?? null,
    buttons: () => card()!.all("button").map((button) => button.textContent),
    ticks: () => Object.fromEntries(card()!.all("input").map((input) => [input.value, input.checked])),
    tick: (name: string, checked = true) => void (card()!.all("input").find((input) => input.value === name)!.checked = checked),
    press: (label: string) => tab.run(() => card()!.all("button").find((button) => button.textContent === label)!.onclick!()),
    escape: () => tab.run(() => host()!.listeners.get("keydown")!({ key: "Escape", stopPropagation() {} })),
  };
}

describe("the question", () => {
  it("says everything before the yes and ticks nothing", () => {
    const t = start(),
      text = t.text()!;
    expect(t.ticks()).toEqual({ usage: false, diagnostics: false, performance: false });
    for (const rule of Object.values(lattice.events)) {
      expect(text).toContain(rule.says);
      for (const value of "ranges" in rule ? rangesOf(rule).map((range) => range.text) : "values" in rule ? rule.values : []) expect(text).toContain(value);
    }
    for (const line of [...lattice.never, ...Object.values(lattice.purposes), "kept for 90 days", "cannot be removed", "kept for six months", "This list can grow"]) expect(text).toContain(line);
    expect(text).toContain("below 100 ms; 100 ms to below 1 s");
    expect(text).toContain("60 s or more");
    expect(t.buttons()).toEqual(["\u2715", "Yes, share these", "No"]);
  });

  it("does not take a yes without a tick", () => {
    const t = start();
    t.press("Yes, share these");
    expect(t.text()).toContain("Tick at least one, or choose No.");
    expect(t.stored()).toBeNull();
    t.tick("usage");
    t.press("Yes, share these");
    expect(t.stored()?.yes).toEqual({ usage: 2 });
    expect(t.text()).toBeNull();
  });

  it("takes a no, and does not come back", () => {
    const t = start();
    t.press("No");
    expect(t.stored()?.yes).toEqual({});
    t.show();
    expect(t.text()).toBeNull();
  });

  it.each(["escape", "\u2715"])("stores nothing when it is closed (%s), and stays away on this page", (how) => {
    const t = start();
    if (how === "escape") t.escape();
    else t.press(how);
    t.show();
    expect(t.text()).toBeNull();
    expect(t.stored()).toBeNull();
    // A person can still open it.
    t.show("openCard");
    expect(t.text()).toContain("Off until you say yes.");
  });

  it("does not appear when something blocks counting, or after a yes", () => {
    expect(start(site(), "invite", { doNotTrack: "1" }).text()).toBeNull();
    expect(start(site([["glimpse:off", "1"]])).text()).toBeNull();
    expect(start(saved(ALL)).text()).toBeNull();
  });

  it("goes away when another tab answers", () => {
    const at = site(),
      t = start(at),
      other = openTab(at, () => createGlimpse(lattice));
    other.run(() => other.app.choose([]));
    expect(t.text()).toBeNull();
  });

  it("stays to say that the browser does not store the answer", () => {
    const at = site(),
      t = start(at);
    at.mode = "full";
    t.press("No");
    expect(t.text()).toMatch(/You said no, so nothing is sent\. .*ends with this page\. If you said yes here before/);
    // Also in the line that is read out.
    expect(t.text()).toContain("This holds until you close this page. Nothing more is sent.");
    expect(t.text()).not.toContain("Saved.");
    t.press("Close");
    expect(t.text()).toBeNull();
  });
});

describe("a card that was left open past the last day", () => {
  it.each(["Save", "Yes, these too", "No, keep it as it is"])("asks again instead of taking %s for an answer", (button) => {
    const t = start(saved({ usage: 1 }, 1), "openCard");
    expect(t.text()).toContain("Not shared yet");
    const before = t.stored();
    t.run(() => vi.setSystemTime(new Date("2027-06-21T00:01:00Z")));
    t.press(button);
    expect(t.stored()).toEqual(before);
    expect(t.text()).toContain("Off until you say yes.");
    expect(t.ticks()).toEqual({ usage: false, diagnostics: false, performance: false });
  });
});

describe("more than they said yes to", () => {
  it("is asked with everything that waits, and a way to stop", () => {
    const t = start(saved({ usage: 1, performance: 2 }, 1)),
      text = t.text()!;
    for (const [event, rule] of Object.entries(lattice.events)) expect(text.includes(rule.says), event).toBe(rule.purpose === "usage" && rule.notice === 2);
    expect(t.buttons()).toEqual(["\u2715", "Yes, these too", "No, keep it as it is", "Stop sharing"]);
    t.press("Yes, these too");
    expect(t.stored()).toMatchObject({ yes: { usage: 2, performance: 2 }, asked: 2 });
  });

  it("is a part of its own in the opened card, and not listed as shared", () => {
    const t = start(saved({ usage: 1 }, 1), "openCard");
    expect(t.text()).toContain('Everything in "What I use" (3)');
    expect(t.text()).toContain("Not shared yet");
    t.press("No, keep it as it is");
    expect(t.stored()).toMatchObject({ yes: { usage: 1 }, asked: 2 });
    expect(t.buttons()).toEqual(["\u2715", "Yes, these too", "Save", "Stop sharing"]);
  });
});

describe("the opened card", () => {
  it("shows what they share, and saves a change", () => {
    const t = start(saved({ usage: 2, diagnostics: 2 }), "openCard");
    expect(t.text()).toContain("This holds until 20 June 2027.");
    expect(t.ticks()).toEqual({ usage: true, diagnostics: true, performance: false });
    t.tick("usage", false);
    t.press("Save");
    expect(t.stored()?.yes).toEqual({ diagnostics: 2 });
    expect(t.text()).toContain("Saved.");
    t.tick("diagnostics", false);
    t.press("Save");
    expect(t.text()).toContain("Tick at least one, or choose Stop sharing.");
    t.press("Stop sharing");
    expect(t.stored()?.yes).toEqual({});
    expect(t.text()).toContain("You said no, so nothing is sent. This holds until 26 June 2027");
  });

  it("lists what this page has sent, until a no", () => {
    const t = start(saved(ALL), "openCard");
    expect(t.text()).not.toContain("What this page has sent");
    t.run(() => (t.app.count("lattice_cells", 5000), t.app.count("workspace_opened")));
    t.pass(2000);
    t.show();
    const cells = () => Fake.page.all("glimpse-card")[0]!.root!.all("td").map((cell) => cell.textContent);
    expect(cells()).toEqual(["How many unit cells a lattice has, in four ranges", "1,000 to below 10,000 unit cells", "1", "That you opened the workspace", "", "1"]);
    t.press("Stop sharing");
    expect(cells()).toEqual([]);
  });

  it.each([
    ["the browser's signal", site(), { globalPrivacyControl: true }, "Your browser asks websites not to track you, so nothing is sent"],
    ["the Off switch", site([["glimpse:off", "1"]]), {}, "You switched counting off for this web address, so nothing is sent"],
  ])("says that %s blocks counting, and still takes an answer", (_, at, browser, text) => {
    const t = start(at, "openCard", browser);
    expect(t.text()).toContain(text);
    t.tick("usage");
    t.press("Yes, share these");
    expect(t.stored()?.yes).toEqual({ usage: 2 });
    expect(t.text()).not.toContain("You share");
  });

  it("is there once, whoever opens it", () => {
    const t = start();
    t.show("openCard");
    t.show("openCard");
    t.show("invite");
    expect(Fake.page.all("glimpse-card")).toHaveLength(1);
    expect(t.buttons()).toContain("No");
  });
});
