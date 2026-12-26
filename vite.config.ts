import { defineConfig } from "vite";
import { tracker } from "./scripts/tracker-plugin.mjs";
export default defineConfig({ plugins: [tracker()], build: { outDir: "dist" } });
