// glimpse.json: the rules in file.ts, the schema for editors and the command must say the same.
import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import schema from "../packages/glimpse/glimpse.schema.json";
import { compare, problem, rangesOf, valueOf, type EventRule, type GlimpseFile } from "../packages/glimpse/src/file";
import lattice from "./fixtures/openlattice3d.glimpse.json";

const file = (change: object = {}) => ({
    app: "demo",
    name: "Demo",
    notice: 2,
    purposes: { usage: "What you do." },
    never: ["Your files"],
    events: { open: { purpose: "usage", says: "That you opened it", notice: 1 }, type: { purpose: "usage", says: "The type of a file", notice: 2, values: ["png", "svg"] }, time: { purpose: "usage", says: "How long it took", notice: 1, ranges: { short: 100, long: null } } },
    ...change,
  }),
  one = (rule: object) => file({ events: { open: { purpose: "usage", says: "That you opened it", notice: 1, ...rule } } }),
  many = (n: number) => Array.from({ length: n }, (_, i) => `v${i}`);

/** As much of JSON Schema as glimpse.schema.json uses. Anything else fails the test. */
type Rules = Record<string, unknown>;
function fits(value: unknown, rules: Rules): boolean {
  const object = !!value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null,
    keys = object && Object.keys(object),
    list = Array.isArray(value) ? value : null,
    text = typeof value === "string" ? value : null,
    types: Record<string, boolean> = { object: !!object, array: !!list, string: text !== null, number: typeof value === "number", integer: Number.isInteger(value), null: value === null };
  const checks: Record<string, (is: never) => boolean> = {
    type: (is: string | string[]) => [is].flat().some((name) => types[name]),
    enum: (is: unknown[]) => is.includes(value),
    const: (is: unknown) => value === is,
    pattern: (is: string) => text === null || new RegExp(is, "u").test(text),
    minLength: (is: number) => text === null || text.length >= is,
    maxLength: (is: number) => text === null || text.length <= is,
    minimum: (is: number) => typeof value !== "number" || value >= is,
    maximum: (is: number) => typeof value !== "number" || value <= is,
    minItems: (is: number) => !list || list.length >= is,
    maxItems: (is: number) => !list || list.length <= is,
    uniqueItems: () => !list || new Set(list).size === list.length,
    items: (is: Rules) => !list || list.every((item) => fits(item, is)),
    minProperties: (is: number) => !keys || keys.length >= is,
    maxProperties: (is: number) => !keys || keys.length <= is,
    required: (is: string[]) => !object || is.every((name) => Object.hasOwn(object, name)),
    properties: (is: Record<string, Rules>) => !object || Object.entries(is).every(([name, rule]) => !Object.hasOwn(object, name) || fits(object[name], rule)),
    propertyNames: (is: Rules) => !keys || keys.every((name) => fits(name, is)),
    additionalProperties: (is: Rules | false) => !object || keys!.every((name) => Object.hasOwn((rules.properties as object) ?? {}, name) || (is !== false && fits(object[name], is))),
    allOf: (is: Rules[]) => is.every((rule) => fits(value, rule)),
    not: (is: Rules) => !fits(value, is),
    dependencies: (is: Record<string, string[]>) => !object || Object.entries(is).every(([name, needs]) => !Object.hasOwn(object, name) || needs.every((need) => Object.hasOwn(object, need))),
    $ref: (is: string) => fits(value, schema.definitions[is.replace("#/definitions/", "") as keyof typeof schema.definitions]),
  };
  return Object.entries(rules).every(([name, is]) => ["$schema", "title", "description", "definitions"].includes(name) || checks[name]!(is as never));
}

const GOOD: [string, unknown][] = [
    ["OpenLattice3D's file", lattice],
    ["a small one", file()],
    ["with a schema", file({ $schema: "./x.json" })],
    ["the longest texts", file({ name: "n".repeat(60), never: Array(8).fill("x".repeat(160)) })],
    ["the most values", one({ values: many(200) })],
    ["text in any script", one({ says: "Dass du es geöffnet hast · 開いたこと" })],
  ],
  BAD: [string, unknown][] = [
    ["a list", []],
    ["null", null],
    ["another entry", file({ version: 1 })],
    ["$schema that is no text", file({ $schema: 1 })],
    ["no app", file({ app: undefined })],
    ["an app with capitals", file({ app: "Demo" })],
    ["an app that ends with a dash", file({ app: "demo-" })],
    ["no name", file({ name: "" })],
    ["a name with 61 characters", file({ name: "n".repeat(61) })],
    ["a name with a hidden character", file({ name: "Demo\u202e" })],
    ["notice 0", file({ notice: 0 })],
    ["notice 1.5", file({ notice: 1.5 })],
    ["notice 10000", file({ notice: 10_000 })],
    ["no purposes", file({ purposes: undefined })],
    ["an unknown purpose", file({ purposes: { usage: "What you do.", ads: "More." } })],
    ["a purpose without text", file({ purposes: { usage: " " } })],
    ["nothing that is never sent", file({ never: [] })],
    ["nine lines that are never sent", file({ never: many(9) })],
    ["no events", file({ events: {} })],
    ["101 events", file({ events: Object.fromEntries(many(101).map((name) => [name, { purpose: "usage", says: "It", notice: 1 }])) })],
    ["an event name with a space", file({ events: { "my event": { purpose: "usage", says: "It", notice: 1 } } })],
    ["an event name with 41 characters", file({ events: { ["e".repeat(41)]: { purpose: "usage", says: "It", notice: 1 } } })],
    ["an event that is a text", file({ events: { open: "That you opened it" } })],
    ["an event with another entry", one({ value: "x" })],
    ["an event with another purpose", one({ purpose: "ads" })],
    ["an event without a sentence", one({ says: undefined })],
    ["a sentence with 161 characters", one({ says: "x".repeat(161) })],
    ["a sentence with a space at the end", one({ says: "That " })],
    ["a sentence with a line break", one({ says: "That\nyou" })],
    ["an event without a notice", one({ notice: undefined })],
    ["values and ranges", one({ values: ["a"], ranges: { a: null } })],
    ["no values", one({ values: [] })],
    ["201 values", one({ values: many(201) })],
    ["a value twice", one({ values: ["a", "a"] })],
    ["a value with a space", one({ values: ["a b"] })],
    ["a value that is a number", one({ values: [1] })],
    ["the reserved value", one({ values: ["none"] })],
    ["a unit without ranges", one({ values: ["a"], unit: "ms" })],
    ["a unit that is too long", one({ ranges: { a: null }, unit: "x".repeat(21) })],
    ["ranges as a list", one({ ranges: [1] })],
    ["no ranges", one({ ranges: {} })],
    ["a range with the reserved name", one({ ranges: { none: null } })],
    ["a limit that is a text", one({ ranges: { a: "1", b: null } })],
  ],
  /** What needs more than one place of the file at a time. */
  ONLY_CHECKED: [string, unknown][] = [
    ["an event with a higher notice than the file", one({ notice: 3 })],
    ["a purpose without an event", file({ purposes: { usage: "What you do.", performance: "How long." } })],
    ["an event whose purpose has no text", one({ purpose: "performance" })],
    ["ranges without an open end", one({ ranges: { a: 1, b: 2 } })],
    ["two open ends", one({ ranges: { a: null, b: null } })],
    ["the same limit twice", one({ ranges: { a: 1, b: 1, c: null } })],
    ["a file that is too long", file({ events: Object.fromEntries(many(100).map((name) => [name, { purpose: "usage", says: "It", notice: 1, values: many(200).map((v) => v.padEnd(20, "x")) }])) })],
  ];
// As it is after JSON: without what is undefined.
const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown;

describe("the rules and the schema for editors", () => {
  it.each(GOOD)("accept %s", (_, value) => {
    expect(problem(json(value))).toBeNull();
    expect(fits(json(value), schema)).toBe(true);
  });
  it.each(BAD)("refuse %s", (_, value) => {
    expect(problem(json(value))).toMatch(/\.$/);
    expect(fits(json(value), schema)).toBe(false);
  });
  it.each(ONLY_CHECKED)("differ only where the schema cannot know: %s", (_, value) => {
    expect(problem(json(value))).toMatch(/\.$/);
    expect(fits(json(value), schema)).toBe(true);
  });
});

it("finds the range of a number, whatever the order in the file", () => {
  const rule: EventRule = { purpose: "usage", says: "It", notice: 1, ranges: { long: null, short: 100, medium: 1000 } };
  expect([0, 99.9, 100, 999, 1000, 1e300].map((n) => valueOf(rule, n))).toEqual(["short", "short", "medium", "medium", "long", "long"]);
  expect([-1, NaN, Infinity, undefined].map((n) => valueOf(rule, n))).toEqual([null, null, null, null]);
});

describe("a change of the file", () => {
  const before = file() as unknown as GlimpseFile,
    changed = (change: object) => compare(before, file(change) as unknown as GlimpseFile),
    event = (name: string, change: object, notice = 2) => changed({ notice, events: { ...before.events, [name]: { ...(before.events[name] ?? { purpose: "usage", says: "It" }), ...change } } });

  it("needs nothing when people were not told less", () => {
    expect(changed({})).toEqual([]);
    expect(changed({ events: { open: before.events.open } })).toEqual([]);
    expect(event("type", { values: ["png", "svg", "stl"] })).toEqual([]);
    expect(changed({ never: ["Your files", "Your name"] })).toEqual([]);
  });

  it.each([
    ["a new event", "close", {}],
    ["another sentence", "open", { says: "That you closed it" }],
    ["another unit", "time", { ranges: { short: 100, long: null }, unit: "s" }],
    ["finer ranges", "time", { ranges: { short: 50, long: null } }],
    ["values where there were none", "open", { values: ["a"] }],
  ])("needs a new notice for %s", (_, name, change) => {
    expect(event(name, { notice: 2, ...change })).toEqual([expect.stringMatching(new RegExp(`^"${name}" .*use notice 3 or higher`))]);
    expect(event(name, { ...change, notice: 3 }, 3)).toEqual([]);
  });

  it("never lets a number go down or a promise go away", () => {
    expect(event("type", { notice: 1 })).toEqual([expect.stringContaining("can only go up")]);
    expect(compare(before, file({ notice: 1, events: { open: before.events.open } }) as unknown as GlimpseFile)).toEqual([expect.stringContaining("can only go up")]);
    expect(changed({ never: ["Your name"] })).toEqual([expect.stringContaining('"Your files" is no longer')]);
    expect(changed({ purposes: { usage: "More." } })).toEqual([expect.stringContaining('The text for "usage" changed')]);
    expect(changed({ app: "other" })).toHaveLength(1);
  });
});

describe("the command", () => {
  let folder = "";
  beforeAll(async () => {
    folder = mkdtempSync(join(tmpdir(), "glimpse-cli-"));
    await build({ entryPoints: ["packages/glimpse/src/cli.ts"], bundle: true, platform: "node", format: "esm", outfile: join(folder, "cli.mjs"), logLevel: "error" });
  });
  afterAll(() => rmSync(folder, { recursive: true, force: true }));
  const put = (name: string, value: unknown) => writeFileSync(join(folder, name), typeof value === "string" ? value : JSON.stringify(value)),
    run = (...args: string[]) => {
      const { status, stdout, stderr } = spawnSync(process.execPath, [join(folder, "cli.mjs"), ...args], { cwd: folder, encoding: "utf8" });
      return { status, out: stdout.trim(), lines: stderr.trim().split("\n").filter(Boolean) };
    };

  it("is quiet about a good file", () => {
    put("glimpse.json", file());
    expect(run("check", "glimpse.json")).toEqual({ status: 0, out: "glimpse.json is in order.", lines: [] });
    expect(run("check", "glimpse.json", "--since", "glimpse.json").status).toBe(0);
  });

  it("ends with 1 and a line for what is wrong", () => {
    put("bad.json", file({ app: "Demo" }));
    put("broken.json", '{\n  "app":\n}');
    expect(run("check", "bad.json")).toMatchObject({ status: 1, out: "", lines: ['bad.json: "app" must be the app\'s id in Glimpse, such as "my-app".'] });
    expect(run("check", "broken.json")).toMatchObject({ status: 1, lines: [expect.stringContaining("broken.json: This is not valid JSON.")] });
    expect(run("check", "missing.json")).toMatchObject({ status: 1, lines: ["missing.json: The file cannot be read."] });
  });

  it("has one line for each change that needs a new yes", () => {
    put("old.json", file());
    put("new.json", file({ purposes: { usage: "More." }, events: { ...file().events, close: { purpose: "usage", says: "That you closed it", notice: 2 } } }));
    const { status, lines } = run("check", "new.json", "--since", "old.json");
    expect(status).toBe(1);
    expect(lines).toEqual([expect.stringMatching(/^new\.json: "close" is new/), expect.stringMatching(/^new\.json: The text for "usage" changed/)]);
    expect(run("check", "new.json", "--since", "missing.json")).toMatchObject({ status: 1, lines: ["missing.json: The file cannot be read."] });
  });

  it.each([[[]], [["check"]], [["build", "glimpse.json"]], [["check", "a.json", "b.json"]], [["check", "glimpse.json", "--after", "x"]]])("explains itself for %j", (args) => {
    expect(run(...args)).toMatchObject({ status: 1, lines: ["Usage: glimpse check glimpse.json [--since old.json]"] });
  });
});

it("puts ranges in words, whatever their order", () => {
  const words = (ranges: Record<string, number | null>, unit?: string) => rangesOf({ ranges, ...(unit && { unit }) }).map(({ value, text }) => `${value}: ${text}`);
  expect(words({ b: 2.5, c: null, a: 0.001 })).toEqual(["a: below 0.001", "b: 0.001 to below 2.5", "c: 2.5 or more"]);
  expect(words({ all: null })).toEqual(["all: any number"]);
  expect(words({ a: 100, b: 1500, c: 60_000, d: null }, "ms")).toEqual(["a: below 100 ms", "b: 100 ms to below 1.5 s", "c: 1.5 to below 60 s", "d: 60 s or more"]);
  // Only a whole number of the larger unit, so that no limit is rounded.
  expect(words({ a: 1000, b: 1024, c: 1_048_576, d: null }, "bytes")).toEqual(["a: below 1,000 bytes", "b: 1,000 bytes to below 1 KiB", "c: 1 KiB to below 1 MiB", "d: 1 MiB or more"]);
  expect(words({ a: 1000, b: 5000, c: null }, "parts")).toEqual(["a: below 1,000 parts", "b: 1,000 to below 5,000 parts", "c: 5,000 parts or more"]);
  expect(rangesOf({})).toEqual([]);
});
