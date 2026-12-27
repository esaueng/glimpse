import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Item } from "../packages/glimpse/src/file";
import { relay, type RelayOptions } from "../packages/glimpse/src/worker";
import lattice from "./fixtures/openlattice3d.glimpse.json";

const ORIGIN = "https://app.example.com",
  ITEMS: Item[] = [["export_completed", "none", 1], ["operation_latency", "lt_100ms", 3]],
  message = (items: unknown = ITEMS) => JSON.stringify({ v: 1, items });

function setup(change: Partial<RelayOptions<typeof lattice>> = {}) {
  // A copy: the relay remembers for each file when it last showed it to Glimpse.
  const file = structuredClone(lattice),
    glimpse = { send: vi.fn(async (..._: unknown[]) => {}), propose: vi.fn(async (..._: unknown[]) => {}) },
    limiter = { limit: vi.fn(async (_: { key: string }) => ({ success: true })) },
    later: Promise<unknown>[] = [];
  const ask = (init: RequestInit = {}, headers: Record<string, string | null> = {}) => {
    const all = Object.entries({ Origin: ORIGIN, "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin", ...headers }).filter((pair): pair is [string, string] => pair[1] !== null);
    const request = new Request(`${ORIGIN}/api/glimpse/usage?from=secret`, { method: "POST", ...(init.method === "GET" ? {} : { body: message() }), ...init, headers: all });
    return relay(request, { file, glimpse, limiter, waitUntil: (promise) => void later.push(promise), ...change });
  };
  const status = async (...args: Parameters<typeof ask>) => (await ask(...args)).status;
  return { file, glimpse, limiter, later, ask, status };
}
beforeEach(() => void vi.useFakeTimers({ now: Date.parse("2026-12-26T10:00:00Z") }));
afterEach(() => void vi.useRealTimers());

describe("what goes on to Glimpse", () => {
  it("is event, value, purpose and number, and nothing about the sender", async () => {
    const { glimpse, limiter, file, status } = setup();
    expect(await status({}, { Cookie: "id=secret", "User-Agent": "secret", "CF-Connecting-IP": "192.0.2.1", Referer: `${ORIGIN}/secret` })).toBe(204);
    expect(glimpse.send.mock.calls).toEqual([[[["export_completed", "none", "usage", 1], ["operation_latency", "lt_100ms", "performance", 3]]]]);
    expect(limiter.limit.mock.calls).toEqual([[{ key: "glimpse" }]]);
    expect(glimpse.propose.mock.calls).toEqual([[file]]);
  });

  it("leaves out what this version of the file does not list", async () => {
    const { glimpse, status } = setup();
    expect(await status({ body: message([["old_event", "none", 1], ["feature_category", "other", 1], ["export_completed", "none", 2], ["toString", "none", 1]]) })).toBe(204);
    expect(glimpse.send.mock.calls).toEqual([[[["export_completed", "none", "usage", 2]]]]);
    expect(await status({ body: message([["old_event", "none", 1]]) })).toBe(204);
    expect(glimpse.send).toHaveBeenCalledTimes(1);
  });
});

describe("a message that is refused", () => {
  it.each([
    ["not a POST", 405, { method: "GET" }, {}],
    ["from another origin", 403, {}, { Origin: "https://evil.example.com" }],
    ["from no origin", 403, {}, { Origin: null }],
    ["from another site", 403, {}, { "Sec-Fetch-Site": "cross-site" }],
    ["from another host of the site", 403, {}, { "Sec-Fetch-Site": "same-site" }],
    ["not JSON by its type", 415, {}, { "Content-Type": "text/plain" }],
    ["without a type", 415, {}, { "Content-Type": "application/jsonp" }],
    ["too long", 413, { body: message().padEnd(5001) }, {}],
    ["no JSON", 400, { body: "{" }, {}],
    ["empty", 400, { body: "" }, {}],
    ["null", 400, { body: "null" }, {}],
    ["another version", 400, { body: JSON.stringify({ v: 2, items: ITEMS }) }, {}],
    ["with something else in it", 400, { body: JSON.stringify({ v: 1, items: ITEMS, page: "/" }) }, {}],
    ["the old form", 400, { body: JSON.stringify({ event: "export_completed", bucket: "none" }) }, {}],
    ["without items", 400, { body: message([]) }, {}],
    ["items that are no list", 400, { body: message({ length: 1 }) }, {}],
    ["with more than 50 items", 400, { body: message(Array.from({ length: 51 }, (_, i) => [`e${i}`, "none", 1])) }, {}],
    ["with a longer item", 400, { body: message([["export_completed", "none", 1, "more"]]) }, {}],
    ["with a count of 0", 400, { body: message([["export_completed", "none", 0]]) }, {}],
    ["with a count of 21", 400, { body: message([["export_completed", "none", 21]]) }, {}],
    ["with half a count", 400, { body: message([["export_completed", "none", 1.5]]) }, {}],
    ["with free text as an event", 400, { body: message([["my file.stl", "none", 1]]) }, {}],
    ["with free text as a value", 400, { body: message([["export_completed", "my file.stl", 1]]) }, {}],
    ["with the same item twice", 400, { body: message([["export_completed", "none", 1], ["export_completed", "none", 2]]) }, {}],
  ] as [string, number, RequestInit, Record<string, string | null>][])("%s: %i", async (_, expected, init, headers) => {
    const { glimpse, limiter, status } = setup();
    expect(await status(init, headers)).toBe(expected);
    expect(limiter.limit).not.toHaveBeenCalled();
    expect(glimpse.send).not.toHaveBeenCalled();
    expect(glimpse.propose).not.toHaveBeenCalled();
  });

  it("says what is allowed, and is never cached", async () => {
    const response = await setup().ask({ method: "GET" });
    expect(Object.fromEntries(response.headers)).toEqual({ allow: "POST", "cache-control": "no-store", "x-content-type-options": "nosniff" });
  });

  it("is refused for the first reason in this order", async () => {
    const bad = { method: "PUT", body: "{" },
      headers: Record<string, string | null> = { Origin: null, DNT: "1", "Content-Type": null },
      { status } = setup({ limiter: undefined });
    expect(await status(bad, headers)).toBe(405);
    expect(await status({ ...bad, method: "POST" }, headers)).toBe(403);
    expect(await status({ body: "{" }, { ...headers, Origin: ORIGIN })).toBe(204);
    expect(await status({ body: "{".repeat(6000) }, { "Content-Type": null })).toBe(415);
    expect(await status({ body: "{".repeat(6000) })).toBe(413);
    expect(await status({ body: "{" })).toBe(400);
    expect(await status()).toBe(429);
  });

  it("stops reading a body that is too long, whatever its length says", async () => {
    let given = 0;
    const cancel = vi.fn(),
      body = new ReadableStream({ pull: (stream) => (given++, stream.enqueue(new Uint8Array(1000))), cancel }, { highWaterMark: 0 });
    expect(await setup().status({ body, duplex: "half" } as RequestInit, { "Content-Length": "10" })).toBe(413);
    expect(given).toBe(6);
    expect(cancel).toHaveBeenCalled();
  });
});

describe("a message that is not counted", () => {
  it.each([[{ "Sec-GPC": "1" }], [{ DNT: "1" }]])("because of the browser's signal: %o", async (headers) => {
    const { glimpse, status } = setup();
    expect(await status({}, headers as unknown as Record<string, string>)).toBe(204);
    expect(glimpse.send).not.toHaveBeenCalled();
  });

  it("because it is switched off or has no Glimpse", async () => {
    const off = setup({ on: false });
    expect(await off.status()).toBe(204);
    expect(off.glimpse.send).not.toHaveBeenCalled();
    for (const glimpse of [undefined, null, "glimpse", {}, { send: true }]) expect(await setup({ glimpse }).status()).toBe(204);
  });

  it("because of the limit, or because there is none", async () => {
    for (const limiter of [undefined, { limit: async () => ({ success: false }) }]) {
      const { glimpse, status } = setup({ limiter });
      expect(await status()).toBe(429);
      expect(glimpse.send).not.toHaveBeenCalled();
    }
  });

  it("because Glimpse or the limiter failed", async () => {
    const down = async () => {
      throw new Error("down");
    };
    expect(await setup({ glimpse: { send: down } }).status()).toBe(503);
    expect(await setup({ limiter: { limit: down } }).status()).toBe(503);
  });
});

it("takes the usual forms of a good message", async () => {
  expect(await setup().status({}, { "Content-Type": "application/json; charset=utf-8", "Sec-Fetch-Site": null })).toBe(204);
  // A service binding is a function to typeof in some runtimes.
  const binding = Object.assign(() => {}, { send: vi.fn(async () => {}) });
  expect(await setup({ glimpse: binding }).status()).toBe(204);
  expect(binding.send).toHaveBeenCalledTimes(1);
});

describe("the list", () => {
  it("goes to Glimpse once an hour, after the counts", async () => {
    const { glimpse, status } = setup();
    await status();
    await status();
    expect(glimpse.propose).toHaveBeenCalledTimes(1);
    expect(glimpse.send.mock.invocationCallOrder[0]).toBeLessThan(glimpse.propose.mock.invocationCallOrder[0]!);
    vi.advanceTimersByTime(3_599_999);
    await status();
    expect(glimpse.propose).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    await status();
    expect(glimpse.propose).toHaveBeenCalledTimes(2);
    expect(glimpse.send).toHaveBeenCalledTimes(4);
  });

  it("does not hold up or change the answer, and is not tried again before the hour is over", async () => {
    const { glimpse, later, status } = setup();
    glimpse.propose.mockImplementationOnce(() => new Promise((_, reject) => setTimeout(() => reject(new Error("down")), 60_000)));
    expect(await status()).toBe(204);
    expect(later).toHaveLength(1);
    vi.advanceTimersByTime(60_000);
    await expect(later[0]).resolves.toBeUndefined();
    expect(await status()).toBe(204);
    expect(glimpse.propose).toHaveBeenCalledTimes(1);
  });

  it("is optional, and so is waitUntil", async () => {
    expect(await setup({ glimpse: { send: async () => {} } }).status()).toBe(204);
    const { glimpse, status } = setup({ waitUntil: undefined });
    let finished = false;
    glimpse.propose.mockImplementationOnce(async () => {
      await Promise.resolve();
      finished = true;
      throw new Error("down");
    });
    expect(await status()).toBe(204);
    expect(finished).toBe(true);
    const lost = setup({
      waitUntil: () => {
        throw new TypeError("Illegal invocation");
      },
    });
    expect(await lost.status()).toBe(204);
  });
});

it("fails with the reason when glimpse.json cannot be used", async () => {
  const request = new Request(ORIGIN, { method: "POST" });
  await expect(relay(request, { file: { ...lattice, never: [] }, glimpse: undefined, limiter: undefined })).rejects.toThrow('glimpse.json: "never" must list');
});
