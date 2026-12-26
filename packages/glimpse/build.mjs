// Builds dist/: one readable ES module and its types for each file in src/. Uses the esbuild and
// TypeScript of the repository; the package itself needs neither.
import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import { readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url)),
  dist = join(here, "dist"),
  tsc = join(dirname(createRequire(import.meta.url).resolve("typescript/package.json")), "bin/tsc");

await rm(dist, { recursive: true, force: true });
await build({ absWorkingDir: here, entryPoints: ["src/*.ts"], outdir: dist, format: "esm", target: "es2022", charset: "utf8" });
const types = spawnSync(process.execPath, [tsc, "-p", here], { stdio: "inherit" });
if (types.status !== 0) throw types.error ?? new Error("The types could not be built.");
for (const name of await readdir(dist)) {
  const path = join(dist, name),
    text = await readFile(path, "utf8");
  // Node and TypeScript want the whole file name. The source leaves it to the bundler, as the rest of the repository does.
  await writeFile(path, text.replace(/(from |import\()"(\.\/[\w-]+)"/g, '$1"$2.js"'));
}
