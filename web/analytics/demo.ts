// Fictional visits for the public demo, held in memory. They are added up into the rows that the
// database would hold, by the rules that the Worker follows, and src/analytics/report.ts turns those
// into the pages, exactly as it does for real apps. Registry changes last until reload.
import { DAY, isoDay } from "../../src/dates";
import {
  APP_ID,
  COLORS,
  comparisonOf,
  RESERVED_APP_IDS,
  type AppConfig,
  type Erasable,
  type Query,
} from "../../src/analytics/contract";
import { asked, changes, pathFor, presetPolicy, problem, revise, type EventRule, type Field, type Policy, type Preset } from "../../src/analytics/policy";
import {
  buildBreakdown,
  buildEvent,
  buildLive,
  buildOverview,
  buildReport,
  type AppInput,
  type EventRow,
  type HourRow,
  type Period,
  type ValueKind,
  type ValueRow,
} from "../../src/analytics/report";
import { hostMatches } from "../../src/analytics/hosts";
import { APP_NAMES, isBuiltinApp } from "../../src/contract";
import { ServerError } from "../api";
import type { AnalyticsClient } from "./client";
import { decideLink, demoLink } from "./demo-link";

/** The longest range, 90 days, and the one it is compared with, which begins on the same weekday 91 days before. */
export const DEMO_DAYS = 181;
type Step = { at: number; path: string; /** The event, with its value. Without one the step is a pageview. */ event?: string };
type Visit = {
  started: number;
  last: number;
  /** One number per visitor, app and UTC day, like the daily code. */
  visitor: number;
  /** Said yes where the app asks. */
  yes: boolean;
  source: Source;
  country: string;
  client: string;
  steps: Step[];
};

// ---- Generation -----------------------------------------------------------------------

type Rng = () => number;
/** Small seeded generator (mulberry32): the same day always yields the same visits. */
function seeded(text: string): Rng {
  let h = 1779033703;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 3432918353) ^ (h >>> 13);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
type Weighted<T> = { values: T[]; upTo: number[]; sum: number };
/** Values with relative weights; running sums make each pick cheap. */
function w<T>(...items: (readonly [weight: number, value: T])[]): Weighted<T> {
  let sum = 0;
  const upTo = items.map(([weight]) => (sum += weight));
  return { values: items.map(([, value]) => value), upTo, sum };
}
function pick<T>(r: Rng, items: Weighted<T>): T {
  const at = r() * items.sum;
  let i = 0;
  while (items.upTo[i]! <= at) i++;
  return items.values[i]!;
}

type Source = { channel: string; source: string; campaign?: string };
const direct: Source = { channel: "Direct", source: "Direct" },
  google: Source = { channel: "Organic search", source: "Google" },
  bing: Source = { channel: "Organic search", source: "Bing" },
  duck: Source = { channel: "Organic search", source: "DuckDuckGo" },
  github: Source = { channel: "Referral", source: "GitHub" },
  hackerNews: Source = { channel: "Organic social", source: "Hacker News" },
  reddit: Source = { channel: "Organic social", source: "Reddit" },
  youtube: Source = { channel: "Organic social", source: "YouTube" },
  linkedin: Source = { channel: "Organic social", source: "LinkedIn" },
  newsletter: Source = { channel: "Email", source: "newsletter", campaign: "monthly-update" },
  forum: Source = { channel: "Referral", source: "example.org" },
  directory: Source = { channel: "Referral", source: "example.net" },
  university: Source = { channel: "Referral", source: "example.edu" };

const places = w(
  [30, "US"],
  [15, "DE"],
  [9, "GB"],
  [7, "FR"],
  [6, "IN"],
  [6, "NL"],
  [5, "CA"],
  [5, "CH"],
  [4, "JP"],
  [4, "BR"],
  [3, "PL"],
  [3, "SE"],
  [2, "AU"],
  [2, "ES"],
  [1, "KR"],
);
// As stored: browser, system and device.
const desktops = w(
  [28, "Chrome/Windows/Desktop"],
  [9, "Edge/Windows/Desktop"],
  [6, "Firefox/Windows/Desktop"],
  [15, "Chrome/macOS/Desktop"],
  [12, "Safari/macOS/Desktop"],
  [5, "Firefox/Linux/Desktop"],
  [4, "Chrome/Linux/Desktop"],
);
const phones = w([14, "Safari/iOS/Mobile"], [12, "Chrome/Android/Mobile"], [2, "Samsung Internet/Android/Mobile"], [3, "Safari/iOS/Tablet"]);
// Weight of each UTC hour: a European day that overlaps an American one.
const hours = w(
  ...[5, 4, 3, 3, 3, 4, 6, 10, 15, 18, 19, 18, 17, 20, 23, 24, 23, 20, 17, 15, 13, 11, 9, 7].map(
    (weight, hour) => [weight, hour] as const,
  ),
);

/** An event an app counts: what visitors read about it, and how often it happens. */
type EventPlan = Omit<EventRule, "who" | "values"> & { chance: number; path?: string; values?: Weighted<string> };
type Profile = {
  /** Visits on a recent weekday. */
  size: number;
  /** Share of that size on the first day. */
  start: number;
  weekend: number;
  /** A launch post: days ago, extra visits as a multiple, and where they came from. */
  launch?: { age: number; boost: number; source: Source };
  mobile: number;
  bounce: number;
  sources: Weighted<Source>;
  pages: Weighted<string>;
  events: Record<string, EventPlan>;
};
const formats = w([9, "step"], [7, "stl"], [4, "3mf"], [1, "obj"]);
const profiles: Record<string, Profile> = {
  openzcad: {
    size: 92,
    start: 0.42,
    weekend: 0.62,
    launch: { age: 19, boost: 2.6, source: hackerNews },
    mobile: 0.14,
    bounce: 0.3,
    sources: w([30, direct], [27, google], [16, github], [6, reddit], [5, hackerNews], [4, youtube], [4, duck], [3, bing], [4, newsletter], [3, forum], [2, directory]),
    pages: w([30, "/"], [26, "/editor"], [11, "/gallery"], [9, "/docs/quick-start"], [6, "/gallery/gear-housing"], [5, "/docs/sketches"], [4, "/pricing"], [4, "/changelog"], [3, "/gallery/phone-stand"], [2, "/docs/keyboard-shortcuts"], [2, "/docs/import-step"], [1, "/about"]),
    events: {
      export: { says: "A model is exported, and in which format", chance: 0.2, path: "/editor", values: formats },
      "open-template": { says: "A template is opened, and which one", chance: 0.13, path: "/gallery", values: w([5, "gear-housing"], [4, "phone-stand"], [2, "hinge"], [1, "enclosure"]) },
      signup: { says: "An account is created, and how", chance: 0.055, path: "/", values: w([5, "github"], [4, "email"]) },
      "share-link": { says: "A link to a model is shared", chance: 0.05, path: "/editor" },
      "start-tour": { says: "The guided tour is started", chance: 0.04, path: "/editor" },
    },
  },
  "openzcad-stable": {
    size: 58,
    start: 0.55,
    weekend: 0.55,
    mobile: 0.17,
    bounce: 0.33,
    sources: w([32, google], [28, direct], [11, github], [6, youtube], [6, university], [5, bing], [4, duck], [4, newsletter], [4, directory]),
    pages: w([32, "/"], [30, "/editor"], [9, "/docs/quick-start"], [8, "/gallery"], [6, "/pricing"], [5, "/docs/sketches"], [4, "/gallery/gear-housing"], [3, "/docs/import-step"], [2, "/changelog"], [1, "/about"]),
    events: {
      export: { says: "A model is exported, and in which format", chance: 0.24, path: "/editor", values: formats },
      signup: { says: "An account is created", chance: 0.07, path: "/" },
    },
  },
  openfea: {
    size: 42,
    start: 0.5,
    weekend: 0.45,
    mobile: 0.08,
    bounce: 0.34,
    sources: w([32, direct], [30, google], [12, university], [9, github], [5, youtube], [4, linkedin], [4, duck], [2, reddit]),
    pages: w([28, "/"], [27, "/studio"], [10, "/examples/bracket"], [9, "/docs/first-study"], [8, "/docs/solvers"], [6, "/examples/bridge"], [5, "/docs/mesh"], [3, "/pricing"], [2, "/validation"]),
    events: {
      "run-solver": { says: "A simulation is started, and of which kind", chance: 0.27, path: "/studio", values: w([8, "static"], [3, "modal"], [2, "thermal"]) },
      "import-geometry": { says: "A model is imported", chance: 0.17, path: "/studio" },
      signup: { says: "An account is created", chance: 0.04, path: "/" },
    },
  },
  openlattice3d: {
    size: 27,
    start: 0.18,
    weekend: 0.85,
    launch: { age: 46, boost: 2.1, source: reddit },
    mobile: 0.22,
    bounce: 0.38,
    sources: w([24, direct], [22, google], [15, reddit], [14, youtube], [8, github], [6, directory], [4, duck]),
    pages: w([32, "/"], [30, "/generator"], [12, "/gallery"], [9, "/docs/cells"], [5, "/docs/print-settings"], [3, "/about"]),
    events: {
      generate: { says: "A lattice is generated, and of which cell type", chance: 0.38, path: "/generator", values: w([8, "gyroid"], [5, "octet"], [3, "diamond"], [2, "bcc"]) },
      export: { says: "A lattice is exported", chance: 0.16, path: "/generator" },
    },
  },
  "field-guide": {
    size: 66,
    start: 0.66,
    weekend: 0.5,
    mobile: 0.24,
    bounce: 0.46,
    sources: w([48, google], [20, direct], [10, bing], [8, duck], [7, github], [4, { channel: "AI assistant", source: "ChatGPT" }], [2, forum]),
    pages: w([16, "/"], [14, "/start"], [11, "/guides/deploy"], [10, "/guides/authentication"], [9, "/reference/api"], [8, "/guides/webhooks"], [7, "/reference/cli"], [6, "/guides/testing"], [5, "/reference/errors"], [4, "/guides/migrations"], [3, "/changelog"], [2, "/reference/limits"], [2, "/guides/backups"]),
    events: {
      "copy-snippet": { says: "A code example is copied", chance: 0.14 },
      feedback: { says: "Someone says whether a page helped", chance: 0.05, values: w([4, "yes"], [1, "no"]) },
    },
  },
  studio: {
    size: 24,
    start: 0.8,
    weekend: 0.6,
    launch: { age: 6, boost: 1.4, source: { channel: "Email", source: "newsletter", campaign: "winter-launch" } },
    mobile: 0.42,
    bounce: 0.52,
    sources: w([30, google], [24, direct], [14, linkedin], [8, { channel: "Paid search", source: "Google", campaign: "brand-search" }], [8, newsletter], [5, bing], [4, directory]),
    pages: w([34, "/"], [15, "/work"], [12, "/services"], [9, "/contact"], [8, "/work/harbor-museum"], [6, "/journal/choosing-a-typeface"], [5, "/journal/slow-websites"], [4, "/about"]),
    events: {
      contact: { says: "The contact form is sent, and about what", chance: 0.22, path: "/contact", values: w([5, "new-project"], [2, "support"], [1, "press"]) },
      newsletter: { says: "Someone subscribes to the newsletter", chance: 0.08 },
    },
  },
};

type Person = Pick<Visit, "country" | "client" | "visitor" | "yes">;
/** Share of visitors who say yes where a site asks first. */
const SAY_YES = 0.62;

/** The visits of one app, day by day. The last round adds whoever is there at this moment. */
function generate(app: string, now: number): Visit[] {
  const p = profiles[app]!,
    visits: Visit[] = [],
    midnight = Date.parse(isoDay(new Date(now)));
  let visitors = 0;
  const visitor = (r: Rng, launch: boolean): Person => ({
    visitor: ++visitors,
    country: pick(r, places),
    client: pick(r, r() < (launch ? p.mobile * 1.6 : p.mobile) ? phones : desktops),
    yes: r() < SAY_YES,
  });
  for (let age = DEMO_DAYS - 1; age >= -1; age--) {
    const live = age === -1,
      start = midnight - Math.max(age, 0) * DAY,
      r = seeded(`${app}:${live ? "live" : isoDay(new Date(start))}`),
      weekend = [0, 6].includes(new Date(start).getUTCDay()) ? p.weekend : 1,
      growth = p.start + (1 - p.start) * (1 - Math.max(age, 0) / DEMO_DAYS) ** 1.4,
      since = p.launch ? p.launch.age - age : -1,
      boost = p.launch && since >= 0 && since < 12 ? p.launch.boost * Math.exp(-since / 1.9) : 0,
      base = p.size * growth * weekend * (0.88 + r() * 0.24),
      count = live ? Math.max(2, Math.round(p.size / 16)) : Math.round(base * (1 + boost)),
      today: Person[] = [];
    for (let i = 0; i < count; i++) {
      const launch = !live && r() < boost / (1 + boost),
        started = live ? now - Math.floor(40 + r() * 400) * 1000 : start + (pick(r, hours) * 3600 + Math.floor(r() * 3600)) * 1000,
        // Some come back on the same day; on another day nobody could tell.
        who = today.length > 4 && r() < 0.11 ? today[Math.floor(r() * today.length)]! : visitor(r, launch),
        source = launch ? p.launch!.source : pick(r, p.sources),
        bounce = r() < p.bounce * (source.channel === "Organic social" ? 1.35 : who.client.endsWith("Desktop") ? 0.92 : 1.2),
        steps: Step[] = [],
        more = bounce ? 1 : 2 + Math.floor(-Math.log(1 - r()) * 1.9);
      today.push(who);
      let t = started,
        path = "";
      for (let n = 0; n < more && n < 16; n++) {
        let next = n === 0 && launch ? "/" : pick(r, p.pages);
        if (next === path) next = p.pages.values[Math.floor(r() * p.pages.values.length)]!;
        if (next === path) continue;
        path = next;
        steps.push({ at: t, path });
        t += Math.floor(6 + -Math.log(1 - r()) * (bounce ? 24 : 62)) * 1000;
        if (bounce) continue;
        for (const [name, e] of Object.entries(p.events)) {
          // An event with a page fires there; its chance is spread over that page's visits.
          if (e.path ? e.path !== path || r() >= e.chance * 1.5 : r() >= e.chance / 2.6) continue;
          steps.push({ at: t, path, event: e.values ? `${name}/${pick(r, e.values)}` : name });
          t += Math.floor(4 + r() * 40) * 1000;
        }
      }
      if (started > now) continue;
      // A visit in progress has only the steps that already happened, and none spans midnight.
      const end = Math.min(now, (Math.floor(started / DAY) + 1) * DAY - 1000);
      while (steps.length > 1 && steps.at(-1)!.at > end) steps.pop();
      visits.push({ ...who, started, last: Math.min(t, end), source, steps });
    }
  }
  return visits.sort((a, b) => a.started - b.started);
}

// ---- Adding up ------------------------------------------------------------------------

type DayRows = { hours: Map<number, HourRow>; values: Map<string, ValueRow> };
/** What the database would hold for one app: its rows by day, and who was there in the last minutes. */
type Totals = { days: Map<string, DayRows>; live: number };

/** Counts the visits as the Worker does (src/analytics/collect.ts), under what the app may send. */
function addUp(app: string, visits: Visit[], policy: Policy, now: number): Totals {
  const days = new Map<string, DayRows>(),
    seen = new Set<string>(),
    live = new Set<number>(),
    // The same few paths come again and again.
    paths = new Map<string, string | null>(),
    pathOf = (path: string) => {
      if (!paths.has(path)) paths.set(path, pathFor(policy, path));
      return paths.get(path)!;
    };
  for (const v of visits) {
    const day = isoDay(new Date(v.started)),
      may = (field: Field) => policy.fields[field] === "all" || (policy.fields[field] === "ask" && v.yes),
      visitor = may("visitor");
    let rows = days.get(day);
    if (!rows) days.set(day, (rows = { hours: new Map(), values: new Map() }));
    const { hours, values } = rows,
      hourAt = (time: number): HourRow => {
        const hour = new Date(time).getUTCHours();
        let row = hours.get(hour);
        if (!row) hours.set(hour, (row = { app, day, hour, count: 0, visitors: 0, visits: 0, engaged: 0, seconds: 0 }));
        return row;
      },
      add = (kind: ValueKind, value: string, more: Partial<Pick<ValueRow, "count" | "visits" | "visitors">>) => {
        const key = `${kind}:${value}`,
          row = values.get(key) ?? { app, kind, value, count: 0, visits: 0, visitors: 0 };
        row.count += more.count ?? 0;
        row.visits += more.visits ?? 0;
        row.visitors += more.visitors ?? 0;
        values.set(key, row);
      };
    // A page that may be counted opens the visit; an event never does.
    let done = 0;
    v.steps.forEach((step, i) => {
      const hour = hourAt(step.at),
        page = pathOf(step.path);
      if (page === null) return;
      if (step.event !== undefined) {
        const rule = policy.events[step.event.split("/")[0]!];
        if (!rule || (rule.who === "ask" && !v.yes)) return;
        add("event", step.event, { count: 1 });
        if (visitor && done && ++done === 2) hour.engaged++;
      } else {
        if (!(["page", "source", "campaign", "country", "client", "visitor"] as const).some(may)) return;
        const opens = visitor && !done,
          fresh = opens && !seen.has(`${day}:${v.visitor}`),
          once = opens ? { visits: 1, visitors: +fresh } : { count: 1 };
        hour.count++;
        if (may("page")) add("page", page, { count: 1, visits: +opens });
        if (visitor) {
          if (opens) {
            hour.visits++;
            hour.visitors += +fresh;
            seen.add(`${day}:${v.visitor}`);
          }
          if (++done === 2) hour.engaged++;
        }
        // Once per visit, or with every page where visits are not counted.
        if (opens || !visitor) {
          if (may("country")) add("country", v.country, once);
          if (may("client")) add("client", v.client, once);
          // Only the first page says where someone came from. Without visits, "Direct" would be a guess.
          if (may("source") && (visitor || (!i && v.source !== direct))) add("source", `${v.source.channel}/${v.source.source}`, once);
          if (may("campaign") && v.source.campaign && (visitor || !i)) add("campaign", v.source.campaign, once);
        }
      }
      if (may("time")) hour.seconds += Math.round(((v.steps[i + 1]?.at ?? v.last) - step.at) / 1000);
    });
    if (visitor && done && v.last > now - 10 * 60_000) live.add(v.visitor);
  }
  return { days, live: live.size };
}

/** Deletes totals as the server does (src/analytics/registry.ts). */
function eraseFrom(totals: Totals, item: Erasable) {
  if (item === "visitor") totals.live = 0;
  for (const { hours, values } of totals.days.values()) {
    if (item === "time") for (const hour of hours.values()) hour.seconds = 0;
    else if (item === "visitor") {
      for (const hour of hours.values()) hour.visitors = hour.visits = hour.engaged = 0;
      for (const [key, row] of values) {
        row.visitors = row.visits = 0;
        // Where visits were all that a row counted, nothing is left of it.
        if (!row.count) values.delete(key);
      }
    } else for (const key of values.keys()) if (item.startsWith("event:") ? key === item || key.startsWith(`${item}/`) : key.startsWith(`${item}:`)) values.delete(key);
  }
}

/** The rows of some days, with the values summed over them as the server's query does. */
function period(all: Iterable<Totals>, { from, to }: { from: string; to: string }): Period {
  const hours: HourRow[] = [],
    values = new Map<string, ValueRow>();
  for (const { days } of all)
    for (const [day, rows] of days) {
      if (day < from || day > to) continue;
      hours.push(...rows.hours.values());
      for (const [key, row] of rows.values) {
        const sum = values.get(`${row.app}:${key}`);
        if (!sum) values.set(`${row.app}:${key}`, { ...row });
        else {
          sum.count += row.count;
          sum.visits += row.visits;
          sum.visitors += row.visitors;
        }
      }
    }
  return { hours, values: [...values.values()] };
}
function eventRows(all: Iterable<Totals>, name: string, { from, to }: { from: string; to: string }): EventRow[] {
  const out: EventRow[] = [];
  for (const { days } of all)
    for (const [day, { values }] of days)
      if (day >= from && day <= to)
        for (const { app, kind, value, count } of values.values()) if (kind === "event" && value.split("/")[0] === name) out.push({ app, day, value, count });
  return out;
}

// ---- Registry -------------------------------------------------------------------------

/** What a demo app may send: a preset, the events above, and what makes it worth looking at. */
function policyOf(id: string, preset: Preset, more: Partial<Policy> = {}): Policy {
  const base = presetPolicy(preset),
    who = preset === "ask" ? "ask" : "all",
    events = Object.fromEntries(
      Object.entries(profiles[id]?.events ?? {}).map(([name, { says, values }]): [string, EventRule] => [name, { who, says, ...(values && { values: values.values }) }]),
    );
  return { ...base, events, ...(who === "ask" && { since: { ...base.since, ...Object.fromEntries(Object.keys(events).map((n) => [`event:${n}`, 1])) } }), ...more };
}
type Entry = Pick<AppConfig, "id" | "name" | "color" | "hosts"> & { days: number; site: string; policy: Policy; version?: number };
const registry: Entry[] = [
  { id: "openzcad", name: APP_NAMES.openzcad, color: "blue", hosts: ["beta.cad.example.com"], days: 210, site: "3f6a1c92d4e80b57", policy: policyOf("openzcad", "visits"), version: 2 },
  { id: "openzcad-stable", name: APP_NAMES["openzcad-stable"], color: "amber", hosts: ["cad.example.com"], days: 210, site: "6b0e84d1f39a27c5", policy: policyOf("openzcad-stable", "ask") },
  {
    id: "openfea",
    name: "OpenFEA",
    color: "green",
    hosts: ["fea.example.com"],
    days: 210,
    site: "91b7e05c4a2d3f68",
    policy: policyOf("openfea", "visits", { fields: { ...presetPolicy("visits").fields, campaign: "off" } }),
  },
  { id: "openlattice3d", name: "OpenLattice3D", color: "violet", hosts: ["lattice.example.com"], days: 210, site: "c4d80f3b7e1596a2", policy: policyOf("openlattice3d", "visits") },
  { id: "field-guide", name: "Field Guide", color: "teal", hosts: ["docs.example.com"], days: 200, site: "5e2b9a7046fcd183", policy: policyOf("field-guide", "pages") },
  {
    id: "studio",
    name: "Studio Website",
    color: "indigo",
    hosts: ["studio.example.com", "www.studio.example.com"],
    days: 190,
    site: "a80c63e5f1b7294d",
    policy: policyOf("studio", "visits", { skip: ["/admin/*"], group: ["/journal/*"] }),
    version: 3,
  },
  { id: "unit-converter", name: "Unit Converter", color: "coral", hosts: ["units.example.net"], days: 2, site: "07d94bf28a6ce315", policy: policyOf("unit-converter", "visits") },
];
const randomKey = () =>
  `gl_${[...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, "0")).join("")}`;

export function demoAnalytics(now = new Date()): AnalyticsClient {
  const clock = now.getTime(),
    today = isoDay(now),
    tomorrow = new Date(Date.parse(today) + DAY).toISOString(),
    seconds = (iso: string) => Date.parse(iso) / 1000;
  const totals = new Map<string, Totals>(),
    // Made when a page first asks for numbers. Like on the server, a later policy changes nothing
    // that was already added up.
    counted = () => {
      if (!totals.size) for (const { id, policy } of registry) if (id in profiles) totals.set(id, addUp(id, generate(id, clock), policy, clock));
      return totals;
    },
    /** The highest notice each app ever had, and since when its policies apply. */
    notices = new Map(registry.map((a) => [a.id, a.policy.fields.visitor === "ask" ? 1 : 0])),
    rules = new Map<string, AppInput["rules"]>(),
    applies = (id: string, starts: number, { fields }: Policy) => rules.set(id, [...(rules.get(id) ?? []), { starts, visitor: fields.visitor, time: fields.time }]);
  let apps = registry.map(({ days, site: key, version = 1, ...a }): AppConfig => {
    applies(a.id, 0, a.policy);
    return {
      ...a,
      siteKey: `gl_${key}`,
      hosts: [...a.hosts],
      collecting: true,
      builtin: isBuiltinApp(a.id),
      createdAt: new Date(Date.parse(today) - days * DAY).toISOString(),
      // Kept to the hour, like the totals it is read from.
      lastSeen: a.id in profiles ? `${now.toISOString().slice(0, 13)}:00:00Z` : null,
      policyVersion: version,
      pending: null,
      counted: a.id in profiles,
      refusals: [],
      refusedHost: null,
      link: null,
    };
  });
  const find = (id: string) => {
      const found = apps.find((a) => a.id === id);
      if (!found) throw new Error("App not found.");
      return found;
    },
    save = (next: AppConfig) => {
      apps = apps.map((a) => (a.id === next.id ? next : a));
      return next;
    },
    /** What the server does with a changed policy: narrower at once, wider from tomorrow. */
    change = (app: AppConfig, to: Policy, erasing = false) => {
      const { now: at, next, notice, changes: list } = revise(app.policy, to, notices.get(app.id) ?? 0);
      if (!list.length && !app.pending) {
        if (!erasing) throw new Error("Nothing to change.");
        return app;
      }
      notices.set(app.id, notice);
      if (!app.counted) {
        applies(app.id, Math.floor(clock / 1000), next ?? at);
        return save({ ...app, policy: next ?? at, policyVersion: app.policyVersion + 1 });
      }
      // Without a difference today there is only tomorrow's version to save.
      const today = !next || changes(app.policy, at).length > 0 || JSON.stringify(asked(at)) !== JSON.stringify(asked(app.policy));
      if (today) applies(app.id, Math.floor(clock / 1000), at);
      if (next) applies(app.id, seconds(tomorrow), next);
      return save({
        ...app,
        policy: today ? at : app.policy,
        policyVersion: app.policyVersion + +today + +!!next,
        pending: next && { policy: next, starts: tomorrow },
      });
    };
  // One app with a change that waits for tomorrow. In another the tag is on an unknown hostname, and
  // events of the app itself wait for a decision.
  change(find("openfea"), { ...find("openfea").policy, fields: { ...find("openfea").policy.fields, campaign: "all" } });
  save({
    ...find("openlattice3d"),
    refusals: [
      { reason: "host", count: 214 },
      { reason: "value", count: 9 },
    ],
    refusedHost: { host: "preview.lattice.example.com", at: isoDay(new Date(clock - 3 * 3600_000)) },
    link: demoLink(now),
  });

  /** A resolved promise, unless the page has already moved on. */
  const answer = async <T>(signal: AbortSignal | undefined, make: () => T): Promise<T> => {
    await Promise.resolve();
    signal?.throwIfAborted();
    return make();
  };
  const inputs = (): AppInput[] =>
      apps.map(({ id }) => {
        const own = counted().get(id),
          first = own ? [...own.days.keys()].reduce((a, b) => (a < b ? a : b)) : null;
        return { id, since: first, firstDay: first, live: own?.live ?? 0, rules: rules.get(id) ?? [] };
      }),
    inApp = (app: string) => [...counted()].filter(([id]) => app === "all" || app === id).map(([, t]) => t),
    current = (q: Query) => ({ now, apps: inputs(), current: period(inApp(q.app), q) });

  return {
    origin: "https://glimpse.example.com",
    apps: (signal) => answer(signal, () => apps),
    setup: (signal) => answer(signal, () => ({ visitorSecret: true })),
    createApp: (input) =>
      answer(undefined, () => {
        const name = input.name.trim(),
          slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 36).replace(/-+$/, "") || "app",
          preset = input.preset ?? "visits";
        if (!name) throw new Error("Enter a name.");
        let id = slug;
        for (let n = 2; !APP_ID.test(id) || RESERVED_APP_IDS.includes(id) || isBuiltinApp(id) || apps.some((a) => a.id === id); n++) id = `${slug}-${n}`;
        const created: AppConfig = {
          id,
          name,
          siteKey: randomKey(),
          hosts: input.hosts,
          color: input.color ?? COLORS.find((c) => !apps.some((a) => a.color === c)) ?? COLORS[apps.length % COLORS.length]!,
          collecting: true,
          builtin: false,
          createdAt: new Date().toISOString(),
          lastSeen: null,
          policy: presetPolicy(preset),
          policyVersion: 1,
          pending: null,
          counted: false,
          refusals: [],
          refusedHost: null,
          link: null,
        };
        notices.set(id, preset === "ask" ? 1 : 0);
        applies(id, 0, created.policy);
        apps = [...apps, created];
        return created;
      }),
    updateApp: (id, patch) =>
      answer(undefined, () => {
        const app = { ...find(id), ...patch },
          { refusedHost: refused } = app;
        // A hostname that is on the list by now is no longer refused.
        return save({ ...app, refusedHost: refused && hostMatches(app.hosts, refused.host) ? null : refused });
      }),
    savePolicy: (id, { policy, version, erase }) =>
      answer(undefined, () => {
        const app = find(id),
          wrong = problem(policy);
        if (wrong) throw new Error(wrong);
        if (version !== app.policyVersion) throw new ServerError("Someone else changed this in the meantime. Reload the page and try again.", 409);
        for (const item of erase ?? []) {
          const name = item.startsWith("event:") ? item.slice(6) : null;
          if (name === null ? policy.fields[item as Field] !== "off" : Object.hasOwn(policy.events, name)) throw new Error(`Turn ${name ?? item} off before you delete its totals.`);
        }
        const next = change(app, policy, !!erase?.length),
          own = erase?.length ? counted().get(id) : undefined;
        if (own) for (const item of erase!) eraseFrom(own, item);
        return next;
      }),
    decideEvents: (id, decision) =>
      answer(undefined, () => {
        const app = find(id);
        return save({ ...app, link: decideLink(app.link, decision) });
      }),
    rotateKey: (id) => answer(undefined, () => save({ ...find(id), siteKey: randomKey() })),
    deleteApp: (id) =>
      answer(undefined, () => {
        if (find(id).builtin) throw new Error("Built-in apps cannot be deleted.");
        counted().delete(id);
        apps = apps.filter((a) => a.id !== id);
      }),
    overview: (range, signal) =>
      answer(signal, () => buildOverview({ ...current({ app: "all", ...range }), previous: period(inApp("all"), comparisonOf(range, now)), ...range })),
    report: (query, signal) => answer(signal, () => buildReport({ ...current(query), previous: period(inApp(query.app), comparisonOf(query, now)), query })),
    breakdown: (query, dim, limit, signal) => answer(signal, () => buildBreakdown({ ...current(query), query }, dim, limit)),
    event: (query, name, signal) =>
      answer(signal, () => {
        const mine = inApp(query.app);
        return buildEvent({ ...current(query), query, name, events: eventRows(mine, name, query), previousEvents: eventRows(mine, name, comparisonOf(query, now)) });
      }),
    live: (app, signal) => answer(signal, () => buildLive({ app, apps: inputs(), now })),
  };
}
