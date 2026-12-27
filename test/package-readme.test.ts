// What the package's README shows must work as it is. scripts/check-package.mjs checks its types.
import { build } from "esbuild";
import { parse, type ParseError } from "jsonc-parser";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import type { Glimpse } from "../packages/glimpse/src/api";
import { problem } from "../packages/glimpse/src/file";
import { NOW, openTab, site } from "./package-page";

const readme = readFileSync("packages/glimpse/README.md", "utf8"),
  snippets = [...readme.matchAll(/```(\w+)\n([\s\S]*?)```/g)].map((match) => match[2]!),
  snippet = (part: string) => snippets.find((code) => code.includes(part))!;
let folder = "";
beforeAll(() => void (folder = mkdtempSync(join(tmpdir(), "glimpse-readme-"))));
afterAll(() => rmSync(folder, { recursive: true, force: true }));
afterEach(() => void vi.useRealTimers());

/** Builds a snippet at the place it names, with the package as it is here. */
async function load(part: string) {
  const code = snippet(part),
    name = /^\/\/ (\S+)\n/.exec(code)![1]!,
    source = join(folder, name);
  mkdirSync(dirname(source), { recursive: true });
  writeFileSync(join(folder, "glimpse.json"), snippet('"events"'));
  writeFileSync(source, code);
  const alias = Object.fromEntries([["", "index"], ["/card", "card"], ["/worker", "worker"]].map(([entry, file]) => [`@esaueng/glimpse${entry}`, resolve(`packages/glimpse/src/${file}.ts`)]));
  await build({ entryPoints: [source], bundle: true, format: "esm", outfile: `${source}.mjs`, alias, logLevel: "error" });
  return (await import(/* @vite-ignore */ pathToFileURL(`${source}.mjs`).href)) as Record<string, unknown>;
}

it("shows a usable glimpse.json", () => {
  expect(problem(JSON.parse(snippet('"events"')))).toBeNull();
});

it("counts in the browser and passes it on, as the README says", async () => {
  vi.useFakeTimers({ now: NOW });
  const { fileSaved, glimpse } = (await load("createGlimpse(file);")) as { fileSaved(type: string, ms: number): void; glimpse: Glimpse },
    stored = site([["glimpse:app:my-app", JSON.stringify({ v: 1, yes: { usage: 1, performance: 1 }, asked: 1, until: "2027-01-01" })]]),
    tab = openTab(stored, () => null);
  tab.run(() => fileSaved("png", 420));
  tab.pass(2000);
  const { path, init, batch } = tab.sent[0]!;
  expect(batch).toEqual(JSON.parse(snippet('"items"')));
  expect(tab.run(() => glimpse.state())).toBe("yes");

  const send = vi.fn(async () => {}),
    waiting: Promise<unknown>[] = [],
    limiter = { limit: async () => ({ success: true }) },
    worker = (await load("export default")).default as { fetch(request: Request, env: object, ctx: object): Promise<Response> },
    request = new Request(`https://app.example.com${path}`, { ...init, signal: null, headers: { ...init.headers, Origin: "https://app.example.com" } });
  const answer = await worker.fetch(request, { GLIMPSE: { send, propose: async () => {} }, GLIMPSE_LIMITER: limiter }, { waitUntil: (promise: Promise<unknown>) => void waiting.push(promise) });
  expect(answer.status).toBe(204);
  expect(send.mock.calls).toEqual([[[["file_saved", "png", "usage", 1], ["save_time", "lt_1s", "performance", 1]]]]);
  expect(waiting).toHaveLength(1);
});

it("shows bindings that Glimpse and the Worker of the README have", () => {
  const errors: ParseError[] = [],
    config = parse(snippet('"services"'), errors) as { services: { binding: string; service: string; entrypoint: string }[]; ratelimits: { name: string }[] },
    worker = snippet("export default");
  expect(errors).toEqual([]);
  for (const name of [config.services[0]!.binding, config.ratelimits[0]!.name]) expect(worker).toContain(`${name}:`);
  expect((parse(readFileSync("wrangler.jsonc", "utf8")) as { name: string }).name).toBe(config.services[0]!.service);
  expect(readFileSync("src/index.ts", "utf8")).toContain(`export class ${config.services[0]!.entrypoint} `);
});
