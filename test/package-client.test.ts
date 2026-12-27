import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import type { Glimpse } from "../packages/glimpse/src/api";
import { createGlimpse } from "../packages/glimpse/src/client";
import type { EventRule } from "../packages/glimpse/src/file";
import { relay } from "../packages/glimpse/src/worker";
import { parseReport } from "../src/expanded";
import lattice from "./fixtures/openlattice3d.glimpse.json";
import { NOW, openTab, site } from "./package-page";

const KEY = "glimpse:app:openlattice3d",
  yes = (purposes: object = { usage: 2, diagnostics: 2, performance: 2 }) => JSON.stringify({ v: 1, yes: purposes, asked: 2, until: "2027-06-26" }),
  agreed = (purposes?: object) => site([[KEY, yes(purposes)]]),
  open = (at = agreed(), browser?: Record<string, unknown>) => openTab(at, () => createGlimpse(lattice), browser);

beforeEach(() => void vi.useFakeTimers({ now: NOW }));
afterEach(() => void vi.useRealTimers());

describe("before a yes", () => {
  it("sends and stores nothing, and remembers nothing for later", () => {
    const at = site(),
      tab = open(at);
    tab.run(() => tab.app.count("workspace_opened"));
    expect(at.stored.size).toBe(0);
    // Said while the message would still wait.
    tab.run(() => tab.app.choose(["usage"]));
    tab.pass(10_000);
    tab.fire("pagehide");
    expect(tab.sent).toEqual([]);
    expect(tab.app.sent()).toEqual([]);
  });

  it("sends nothing while the browser asks not to be tracked", () => {
    const tab = open(agreed(), { globalPrivacyControl: true });
    tab.run(() => tab.app.count("workspace_opened"));
    tab.pass(2000);
    expect(tab.sent).toEqual([]);
  });
});

describe("a message", () => {
  it("goes after two seconds, with everything since the first count, sorted and added up", () => {
    const tab = open();
    tab.run(() => {
      tab.app.count("workspace_opened");
      tab.app.count("operation_latency", 99.9);
      tab.app.count("operation_latency", 100);
      tab.app.count("feature_category", "measure");
    });
    tab.pass(1999);
    tab.run(() => tab.app.count("workspace_opened"));
    expect(tab.sent).toEqual([]);
    tab.pass(1);
    expect(tab.sent.map(({ batch }) => batch)).toEqual([
      { v: 1, items: [["feature_category", "measure", 1], ["operation_latency", "100ms_1s", 1], ["operation_latency", "lt_100ms", 1], ["workspace_opened", "none", 2]] },
    ]);
    tab.run(() => tab.app.count("generation_failed"));
    tab.pass(2000);
    expect(tab.items()[1]).toEqual([["generation_failed", "none", 1]]);
  });

  it("carries no credentials and no address, and nothing keeps it", () => {
    const tab = open();
    tab.run(() => tab.app.count("workspace_opened"));
    tab.pass(2000);
    const { path, init } = tab.sent[0]!;
    expect(path).toBe("/api/glimpse/usage");
    expect(init).toMatchObject({ method: "POST", credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store", keepalive: true, headers: { "Content-Type": "application/json" } });
  });

  it.each(["hide", "pagehide"] as const)("goes at once when the page goes away (%s), and only once", (how) => {
    const tab = open();
    tab.run(() => tab.app.count("workspace_opened"));
    if (how === "hide") tab.hide();
    else tab.fire("pagehide");
    expect(tab.sent).toHaveLength(1);
    tab.fire("pagehide");
    tab.pass(5000);
    expect(tab.items()).toEqual([[["workspace_opened", "none", 1]]]);
  });

  it("waits two seconds from its own first count", () => {
    const tab = open(),
      count = () => tab.run(() => tab.app.count("workspace_opened"));
    count();
    tab.pass(500);
    count();
    tab.pass(500);
    count();
    tab.pass(1000);
    count();
    tab.pass(1999);
    expect(tab.items()).toEqual([[["workspace_opened", "none", 3]]]);
    tab.pass(1);
    expect(tab.sent).toHaveLength(2);
  });

  it("goes to another path when asked", () => {
    const tab = openTab(agreed(), () => createGlimpse(lattice, { path: "/counts" }));
    tab.run(() => tab.app.count("workspace_opened"));
    tab.pass(2000);
    expect(tab.sent[0]!.path).toBe("/counts");
  });

  it("counts one item at most 20 times and is not sent again after a failure", async () => {
    const tab = open();
    tab.run(() => {
      for (let i = 0; i < 50; i++) tab.app.count("workspace_opened");
    });
    tab.pass(2000);
    tab.sent[0]!.fail();
    await vi.advanceTimersByTimeAsync(60_000);
    tab.fire("pagehide");
    expect(tab.items()).toEqual([[["workspace_opened", "none", 20]]]);
  });

  it("holds at most 50 items, and the largest one is not too long for the relay", async () => {
    const name = (i: number) => `e${String(i).padStart(2, "0")}`.padEnd(40, "x"),
      file = {
        app: "demo",
        name: "Demo",
        notice: 1,
        purposes: { usage: "What you do." },
        never: ["Your files"],
        events: Object.fromEntries(Array.from({ length: 60 }, (_, i): [string, EventRule] => [name(i), { purpose: "usage", says: "That it happened", notice: 1, values: ["v".repeat(40)] }])),
      },
      tab = openTab(site([["glimpse:app:demo", yes({ usage: 1 })]]), () => createGlimpse(file));
    tab.run(() => {
      for (let n = 0; n < 20; n++) for (let i = 0; i < 49; i++) tab.app.count(name(i), "v".repeat(40));
      for (let i = 49; i < 60; i++) tab.app.count(name(i), "v".repeat(40));
    });
    tab.pass(2000);
    expect(tab.items().map((items) => items.length)).toEqual([50, 10]);
    const send = vi.fn(async () => {}),
      request = new Request("https://app.example.com/api/glimpse/usage", { method: "POST", body: tab.sent[0]!.init.body as string, headers: { Origin: "https://app.example.com", "Content-Type": "application/json" } });
    expect((await relay(request, { file, glimpse: { send }, limiter: { limit: async () => ({ success: true }) } })).status).toBe(204);
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe("a no", () => {
  it("drops what waits, stops what is on its way and forgets what was sent", () => {
    const tab = open();
    tab.run(() => tab.app.count("workspace_opened"));
    tab.pass(2000);
    tab.run(() => tab.app.count("export_completed"));
    expect(tab.app.sent()).toEqual([{ event: "workspace_opened", value: "none", count: 1 }]);
    // A new yes does not bring back what waited before the no.
    tab.run(() => (tab.app.choose([]), tab.app.choose(["usage"])));
    tab.pass(5000);
    expect(tab.sent).toHaveLength(1);
    expect(tab.sent[0]!.init.signal!.aborted).toBe(true);
    expect(tab.app.sent()).toEqual([]);
  });

  it("does the same in the other tabs", () => {
    const at = agreed(),
      one = open(at),
      two = open(at);
    one.run(() => one.app.count("workspace_opened"));
    one.pass(2000);
    one.run(() => one.app.count("export_completed"));
    two.run(() => two.app.choose([]));
    expect(one.sent[0]!.init.signal!.aborted).toBe(true);
    one.pass(5000);
    expect(one.sent).toHaveLength(1);
    expect(one.app.sent()).toEqual([]);
  });

  it("to one purpose stops only messages that have something of it", () => {
    const tab = open();
    tab.run(() => tab.app.count("workspace_opened"));
    tab.pass(2000);
    tab.run(() => tab.app.count("error_runtime"));
    tab.pass(2000);
    tab.run(() => {
      tab.app.count("error_runtime");
      tab.app.count("export_completed");
      tab.app.choose(["usage"]);
    });
    tab.pass(2000);
    expect(tab.sent.map(({ init }) => init.signal!.aborted)).toEqual([false, true, false]);
    expect(tab.items()[2]).toEqual([["export_completed", "none", 1]]);
  });

  it("that only the storage knows is seen before the message leaves", () => {
    const at = agreed(),
      tab = open(at);
    tab.run(() => tab.app.count("workspace_opened"));
    at.stored.set(KEY, yes({}));
    tab.pass(2000);
    expect(tab.sent).toEqual([]);
  });

  it("leaves a finished message alone", async () => {
    const tab = open();
    tab.run(() => tab.app.count("workspace_opened"));
    tab.pass(2000);
    tab.sent[0]!.fail();
    await vi.advanceTimersByTimeAsync(0);
    tab.run(() => tab.app.choose([]));
    expect(tab.sent[0]!.init.signal!.aborted).toBe(false);
  });
});

describe("a mistake of the app", () => {
  it("warns once per kind, sends nothing and never throws", () => {
    const tab = open(),
      count = tab.app.count as (event: unknown, value?: unknown) => void;
    tab.run(() => {
      for (let i = 0; i < 3; i++) {
        count("workspace_closed");
        count("toString");
        count("feature_category", "other");
        count("feature_category", "secret.step");
        count("feature_category");
        count("workspace_opened", "now");
        count("operation_latency", NaN);
        count("export_latency", -1);
      }
      count(Symbol("event"));
      count("feature_category", Object.create(null));
    });
    tab.pass(5000);
    expect(tab.sent).toEqual([]);
    expect(tab.warnings.map(([text]) => String(text).split('"')[1]).sort()).toEqual(["export_latency", "feature_category", "operation_latency", "toString", "workspace_closed", "workspace_opened"]);
  });

  it("in glimpse.json stops the app at once, with the reason", () => {
    expect(() => createGlimpse({ ...lattice, notice: 1 })).toThrow('glimpse.json: Event "feature_category" needs a "notice" from 1 to 1');
  });

  it("survives a browser without a network", () => {
    const tab = open();
    tab.run(() => {
      vi.stubGlobal("fetch", () => {
        throw new Error("no network");
      });
      expect(() => (tab.app.count("workspace_opened"), vi.advanceTimersByTime(2000))).not.toThrow();
    });
  });
});

it("keeps what was sent in memory, as a report that Glimpse reads", () => {
  const at = agreed(),
    tab = open(at);
  for (let i = 0; i < 2; i++) {
    tab.run(() => (tab.app.count("project_size", 2_000_000), tab.app.count("export_completed")));
    tab.pass(2000);
  }
  expect([...at.stored.keys()]).toEqual([KEY]);
  const report = tab.app.report();
  expect(report).toEqual({ schema: 2, app: "openlattice3d", rows: [{ event: "export_completed", bucket: "none", count: 2 }, { event: "project_size", bucket: "1_10mib", count: 2 }] });
  expect(parseReport(report)?.report.rows).toContainEqual({ event: "project_size", bucket: "1_10mib", count: 2 });
  // Someone who changes the copy does not change the count.
  tab.app.sent()[0]!.count = 99;
  expect(tab.app.sent()[0]!.count).toBe(2);
});

it("knows the events of an imported glimpse.json, without a cast", () => {
  const app = createGlimpse(lattice);
  expectTypeOf(app.count).parameter(0).toEqualTypeOf<keyof typeof lattice.events>();
  expectTypeOf(app).toExtend<Glimpse>();
  // @ts-expect-error: not in the file.
  app.allows("workspace_closed");
  void ((request: Request) => relay(request, { file: lattice, glimpse: undefined, limiter: undefined }));
});
