// What OpenLattice3D says it counts, for the demo: a made-up list, and a person's decisions about it.
import { DAY, isoDay } from "../../src/dates";
import type { AppLink, AppLinkEvent, LinkDecision } from "../../src/analytics/contract";
import { valuesOf, type EventRule } from "../../packages/glimpse/src/file";
import { ServerError } from "../api";
import { demoStats } from "../demo-data";

const time = { lt_100ms: 100, "100ms_1s": 1000, "1s_10s": 10_000, "10s_60s": 60_000, gte_60s: null },
  rule = (purpose: EventRule["purpose"], says: string, notice: number, more?: Pick<EventRule, "values" | "ranges" | "unit">): EventRule => ({ purpose, says, notice, ...more });
const events: Record<string, EventRule> = {
  workspace_opened: rule("usage", "That you opened the workspace", 1),
  generation_completed: rule("usage", "That a lattice was generated", 1),
  export_completed: rule("usage", "That a mesh or project was saved", 1),
  generation_failed: rule("diagnostics", "That generating a lattice failed", 1),
  export_failed: rule("diagnostics", "That an export failed", 1),
  operation_latency: rule("performance", "How long an operation took, in five ranges", 1, { ranges: time, unit: "ms" }),
  feature_category: rule("usage", "The kind of action you completed, such as create or export", 2, { values: ["create", "import", "export", "measure", "repair"] }),
  project_size: rule("usage", "The size of a saved project, in four ranges", 2, { ranges: { lt_1mib: 1_048_576, "1_10mib": 10_485_760, "10_100mib": 104_857_600, gte_100mib: null }, unit: "bytes" }),
  lattice_cells: rule("usage", "How many unit cells a lattice has, in four ranges", 2, { ranges: { lt_1k: 1000, "1k_10k": 10_000, "10k_100k": 100_000, gte_100k: null }, unit: "unit cells" }),
  error_import: rule("diagnostics", "That opening a file failed", 2),
  error_gpu_lost: rule("diagnostics", "That the graphics context was lost", 2),
  error_out_of_memory: rule("diagnostics", "That memory ran out", 2),
  error_worker: rule("diagnostics", "That a background worker failed", 2),
  export_latency: rule("performance", "How long an export took, in five ranges", 2, { ranges: time, unit: "ms" }),
  colour_theme: rule("usage", "Whether you use the light or the dark theme", 2, { values: ["light", "dark"] }),
  template_opened: rule("usage", "Which template you started from", 3, { values: ["blank", "bracket", "insole", "sphere"] }),
  preview_latency: rule("performance", "How long the first preview took, in three ranges", 3, { ranges: { lt_1s: 1000, "1s_5s": 5000, gte_5s: null }, unit: "ms" }),
};
/** Not approved yet: two events that are new, and a new value of one that counts already. */
const waits = (event: string, value: string) => ["template_opened", "preview_latency"].includes(event) || value === "repair";

export function demoLink(now: Date): AppLink {
  // The numbers that the other pages of the demo show.
  const { rows } = demoStats({ app: "openlattice3d", level: "optional", from: isoDay(new Date(now.getTime() - 29 * DAY)), to: isoDay(now) }, now),
    counts = new Map<string, number>();
  for (const { event, bucket, count } of rows) counts.set(`${event}/${bucket}`, (counts.get(`${event}/${bucket}`) ?? 0) + count);
  return {
    file: "demo-3",
    seen: `${now.toISOString().slice(0, 13)}:00:00Z`,
    unseen: true,
    warnings: [],
    changed: [],
    full: false,
    name: "OpenLattice3D",
    notice: 3,
    purposes: {
      usage: "What you do, such as making a lattice or saving a project, and how large it is.",
      diagnostics: "That something failed, as one of a few fixed codes. Never the error text.",
      performance: "How long operations and exports take, in a few ranges.",
    },
    never: ["Your models, projects or settings", "File names or exact sizes", "Error messages", "Anything that identifies you or this browser"],
    events: Object.entries(events).map(([event, { purpose, says, notice, values, ranges, unit }]): AppLinkEvent => ({
      event,
      purpose,
      says,
      notice,
      values: valuesOf({ purpose, says, notice, values, ranges }).map((value) => ({
        value,
        state: event === "colour_theme" ? "left out" : waits(event, value) ? "waiting" : "counted",
        count: counts.get(`${event}/${value}`) ?? 0,
      })),
      ...(ranges && { ranges, unit }),
    })),
    others: ["tutorial_opened"],
  };
}

/** What the server does with a decision. */
export function decideLink(link: AppLink | null, { file, allow = {}, leave = {}, stop = [], erase = [] }: LinkDecision): AppLink {
  if (file !== link?.file) throw new ServerError("The app has sent a newer list in the meantime. Reload the page and decide again.", 409);
  return {
    ...link,
    unseen: false,
    warnings: [],
    changed: [],
    events: link.events.map((e) => ({
      ...e,
      values: e.values.map(({ value, state, count }) => ({
        value,
        state: allow[e.event]?.includes(value) ? "counted" : leave[e.event]?.includes(value) || (stop.includes(e.event) && state === "counted") ? "left out" : state,
        count: erase.includes(e.event) ? 0 : count,
      })),
    })),
    others: link.others.filter((event) => !stop.includes(event)),
  };
}
