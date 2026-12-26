// Which built-in apps a page covers, and which of them send a measure.
import type { Tone } from "./charts";
import { BUILTIN_APPS, metric, productOf, type App, type BuiltinApp } from "../src/contract";
import { EXPANDED, TIMINGS } from "../src/expanded";

/** Colours of the five coarse timing ranges, fastest first. */
export const timingTones: Tone[] = ["accent", "tone-2", "tone-3", "warn", "error"];
/** The built-in apps a scope ("all" or one app) covers. */
export const inScope = (scope: string): BuiltinApp[] => BUILTIN_APPS.filter((a) => scope === "all" || scope === a);
/** Whether a scope covers any app of these products; OpenZCAD Beta and Stable are one product. */
export const covers = (scope: string, products: readonly App[]) => inScope(scope).some((a) => products.includes(productOf(a)));
/**
 * Apps whose contract accepts an opt-in event, so what applies follows the allowlist instead of a
 * copy of it. OpenLattice3D has its own subset (ADR 0001).
 */
export const senders = (event: string): BuiltinApp[] =>
  BUILTIN_APPS.filter((a) =>
    [...(EXPANDED[event] ?? []), ...TIMINGS, "none"].some((bucket) => metric({ level: "optional", event, bucket }, productOf(a))),
  );
