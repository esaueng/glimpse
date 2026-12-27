#!/usr/bin/env node
// glimpse check glimpse.json [--since old.json]
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { compare, problem, type GlimpseFile } from "./file";

const USAGE = "Usage: glimpse check glimpse.json [--since old.json]";

/** The file, or why it cannot be used. */
function load(path: string): { file: GlimpseFile } | { wrong: string } {
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return { wrong: `${path}: The file cannot be read.` };
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return { wrong: `${path}: This is not valid JSON. ${(error as Error).message.replace(/\s+/g, " ")}` };
  }
  const wrong = problem(value);
  return wrong ? { wrong: `${path}: ${wrong}` } : { file: value as GlimpseFile };
}

function check(path: string, since: string | undefined): string[] {
  const all = [path, ...(since === undefined ? [] : [since])].map(load),
    found = all.flatMap((one) => ("wrong" in one ? [one.wrong] : []));
  if (found.length) return found;
  const [now, before] = all.flatMap((one) => ("file" in one ? [one.file] : []));
  return before ? compare(before, now!).map((text) => `${path}: ${text}`) : [];
}

function main(): string[] {
  let args;
  try {
    args = parseArgs({ allowPositionals: true, options: { since: { type: "string" } } });
  } catch {
    return [USAGE];
  }
  const [command, path, ...rest] = args.positionals;
  return command === "check" && path !== undefined && !rest.length ? check(path, args.values.since) : [USAGE];
}

const found = main();
for (const line of found) console.error(line);
if (found.length) process.exitCode = 1;
else console.log("glimpse.json is in order.");
