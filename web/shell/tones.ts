import type { BuiltinApp } from "../../src/contract";
import type { Tone } from "../charts";

/**
 * Chart tones for the built-in apps. They resolve to the --app-openzcad, … properties, which
 * the shell sets from each app's registered colour, so an app looks the same on every page.
 */
export const appTone: Record<BuiltinApp, Tone> = {
  openzcad: "app-openzcad",
  "openzcad-stable": "app-openzcad-stable",
  openfea: "app-openfea",
  openlattice3d: "app-openlattice3d",
};
