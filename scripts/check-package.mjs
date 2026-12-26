// Packs packages/glimpse as npm would and uses the result as an app does: every entry loads in plain
// Node, the snippets of the README have the right types, and the command runs. No network.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), ".."),
  source = join(root, "packages/glimpse"),
  app = mkdtempSync(join(tmpdir(), "glimpse-package-"));

/** @param {string} command @param {string[]} args @param {string} cwd */
function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, encoding: "utf8" });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, `${command} ${args.join(" ")}\n${result.stdout}${result.stderr}`);
  return result.stdout;
}
/** @param {string} name @param {string | object} content */
function put(name, content) {
  mkdirSync(dirname(join(app, name)), { recursive: true });
  writeFileSync(join(app, name), typeof content === "string" ? content : JSON.stringify(content));
}

try {
  // "prepack" builds it, so that nobody can publish without a build.
  run("npm", ["pack", "--offline", "--pack-destination", app], source);
  const manifest = JSON.parse(readFileSync(join(source, "package.json"), "utf8"));
  const tarball = `esaueng-glimpse-${manifest.version}.tgz`;
  run("tar", ["-xzf", tarball], app);
  const files = run("tar", ["-tzf", tarball], app).trim().split("\n").map((name) => name.replace(/^package\//, ""));
  assert.deepEqual(
    files.filter((name) => !name.startsWith("dist/")).sort(),
    ["LICENSE", "NOTICE", "README.md", "glimpse.schema.json", "package.json"],
  );
  assert.deepEqual(files.filter((name) => name.startsWith("dist/") && !/^dist\/[a-z]+\.(js|d\.ts)$/.test(name)), []);
  for (const name of ["LICENSE", "NOTICE"]) assert.equal(readFileSync(join(source, name), "utf8"), readFileSync(join(root, name), "utf8"), `${name} must be that of the repository`);
  assert.deepEqual(Object.keys(manifest).filter((key) => /dependencies/i.test(key)), []);
  cpSync(join(app, "package"), join(app, "node_modules/@esaueng/glimpse"), { recursive: true });

  put("package.json", { type: "module", private: true });
  put(
    "load.js",
    `for (const [entry, name] of [["", "createGlimpse"], ["/card", "openCard"], ["/card", "invite"], ["/worker", "relay"], ["/file", "problem"]]) {
      const loaded = await import("@esaueng/glimpse" + entry);
      if (typeof loaded[name] !== "function") throw new Error(entry + " has no " + name);
    }`,
  );
  run(process.execPath, ["load.js"], app);

  // The snippets of the README, at the places they name.
  const readme = readFileSync(join(source, "README.md"), "utf8"),
    snippets = [...readme.matchAll(/```(\w+)\n([\s\S]*?)```/g)].map(([, language, code]) => ({ language, code: code ?? "" })),
    file = snippets.find(({ code }) => code.includes('"events"'));
  assert(file, "The README must show a glimpse.json");
  put("glimpse.json", file.code);
  const modules = snippets.filter(({ language }) => language === "ts").map(({ code }) => ({ name: /^\/\/ (\S+)\n/.exec(code)?.[1], code }));
  assert.deepEqual(modules.map(({ name }) => name), ["src/glimpse.ts", "worker/index.ts"]);
  for (const { name, code } of modules) put(/** @type {string} */ (name), code);
  // An event or value that is not in the file is a type error, and so is a missing limiter.
  put(
    "src/wrong.ts",
    `import { relay } from "@esaueng/glimpse/worker";
    import file from "../glimpse.json";
    import { glimpse } from "./glimpse";
    import { compare, parseFile, problem } from "@esaueng/glimpse/file";
    export const checks = [problem(file), compare(parseFile(file)!, parseFile(file)!)];
    glimpse.count("app_opened");
    // @ts-expect-error
    glimpse.count("app_closed");
    // @ts-expect-error
    void relay(new Request("https://app.example.com"), { file, glimpse: null });`,
  );
  const compilerOptions = { target: "ES2022", module: "ESNext", moduleResolution: "Bundler", strict: true, noEmit: true, resolveJsonModule: true, types: [], lib: ["ES2022", "DOM", "DOM.Iterable"] };
  put("tsconfig.json", { compilerOptions, include: ["src"] });
  put("worker/tsconfig.json", { compilerOptions: { ...compilerOptions, lib: ["ES2022"], skipLibCheck: true }, files: ["index.ts", join(root, "worker-configuration.d.ts")] });
  // Node's own way to find files is the strictest.
  put("node/index.ts", `import { createGlimpse, type Glimpse } from "@esaueng/glimpse";\nimport { openCard } from "@esaueng/glimpse/card";\nimport { relay } from "@esaueng/glimpse/worker";\nimport { parseFile, type GlimpseFile } from "@esaueng/glimpse/file";\nconst file: GlimpseFile = parseFile({})!, glimpse: Glimpse = createGlimpse(file);\nexport { glimpse, openCard, relay };\n`);
  put("node/tsconfig.json", { compilerOptions: { ...compilerOptions, module: "NodeNext", moduleResolution: "NodeNext" }, files: ["index.ts"] });
  for (const project of [".", "worker", "node"]) run(process.execPath, [join(root, "node_modules/typescript/bin/tsc"), "-p", project], app);

  run(process.execPath, ["node_modules/@esaueng/glimpse/dist/cli.js", "check", "glimpse.json"], app);
  console.log("PASS: the packed @esaueng/glimpse loads, its README is right and its command runs.");
} finally {
  rmSync(app, { recursive: true, force: true });
}
