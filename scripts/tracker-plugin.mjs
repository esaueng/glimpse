// Builds the script that visitors load (tracker/main.ts) into one file, with a placeholder where the
// Worker puts each site's settings. Used by vite.config.ts and by the tests, which run the result.
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

/** PLACEHOLDER in src/analytics/site.ts; test/tracker.test.ts compares the two. */
export const PLACEHOLDER = "__GLIMPSE_SITE__";

export async function bundleTracker() {
  const result = await build({
    entryPoints: [fileURLToPath(new URL("../tracker/main.ts", import.meta.url))],
    bundle: true,
    minify: true,
    write: false,
    format: "iife",
    target: "es2020",
    legalComments: "none",
    banner: { js: "/* github.com/esaueng/glimpse */" },
  });
  const code = result.outputFiles[0]?.text ?? "";
  // The Worker replaces it once. Twice would leave a script that fails on every site.
  if (code.split(PLACEHOLDER).length !== 2) throw new Error("The tracker must use its settings exactly once.");
  return code;
}

/** @returns {import("vite").Plugin} */
export const tracker = () => ({
  name: "glimpse-tracker",
  apply: "build",
  async generateBundle() {
    this.emitFile({ type: "asset", fileName: "t/script.js", source: await bundleTracker() });
  },
});
