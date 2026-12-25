// Fictional visits for the public demo, held in memory. Every page of the analytics section is
// computed from the same visits with the filter rules of the real API, so cards, lists and
// details agree and clicking a row really filters. Registry changes last until reload.
import { DAY, isoDay } from "../../src/dates";
import {
  APP_ID,
  BASIC_DIMENSIONS,
  BASIC_RETENTION_DAYS,
  BREAKDOWN_LIMIT,
  COLORS,
  comparisonOf,
  DETAILED_DIMENSIONS,
  DETAILED_RETENTION_DAYS,
  LIVE_SECONDS,
  RESERVED_APP_IDS,
  type AppConfig,
  type Audience,
  type BreakdownRow,
  type Dimension,
  type Filter,
  type Journey,
  type OverviewApp,
  type Point,
  type Query,
  type Totals,
} from "../../src/analytics/contract";
import { APP_NAMES, isBuiltinApp } from "../../src/contract";
import type { AnalyticsClient } from "./client";

/** 90 days and the 90 before them: the longest range with its comparison. */
export const DEMO_DAYS = 180;
type Props = Record<string, string | number | boolean>;
type Step = { at: number; name: string; path: string; props: Props | null };
type Visit = {
  app: string;
  day: string;
  started: number;
  last: number;
  /** One number per visitor, app and UTC day, like the daily hash. */
  visitor: number;
  person: number | null;
  channel: string;
  source: string;
  referrer: string | null;
  medium: string | null;
  campaign: string | null;
  country: string;
  browser: string;
  os: string;
  device: string;
  language: string | null;
  screen: string | null;
  version: string | null;
  region: string | null;
  steps: Step[];
  pageviews: number;
  events: number;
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

type Source = { channel: string; source: string; referrer?: string; medium?: string; campaign?: string };
const direct: Source = { channel: "Direct", source: "Direct" },
  google: Source = { channel: "Organic search", source: "Google", referrer: "google.com" },
  bing: Source = { channel: "Organic search", source: "Bing", referrer: "bing.com" },
  duck: Source = { channel: "Organic search", source: "DuckDuckGo", referrer: "duckduckgo.com" },
  github: Source = { channel: "Referral", source: "GitHub", referrer: "github.com" },
  hackerNews: Source = { channel: "Organic social", source: "Hacker News", referrer: "news.ycombinator.com" },
  reddit: Source = { channel: "Organic social", source: "Reddit", referrer: "reddit.com" },
  youtube: Source = { channel: "Organic social", source: "YouTube", referrer: "youtube.com" },
  linkedin: Source = { channel: "Organic social", source: "LinkedIn", referrer: "linkedin.com" },
  newsletter: Source = { channel: "Email", source: "newsletter", medium: "email", campaign: "monthly-update" },
  forum: Source = { channel: "Referral", source: "forum.example.org", referrer: "forum.example.org" },
  directory: Source = { channel: "Referral", source: "tools.example.net", referrer: "tools.example.net" },
  university: Source = { channel: "Referral", source: "courses.example.edu", referrer: "courses.example.edu" };

const places = w<[country: string, language: string, regions: string[]]>(
  [30, ["US", "en-US", ["US-CA", "US-NY", "US-TX", "US-WA", "US-MA"]]],
  [15, ["DE", "de-DE", ["DE-BY", "DE-BE", "DE-NW"]]],
  [9, ["GB", "en-GB", ["GB-ENG", "GB-SCT"]]],
  [7, ["FR", "fr-FR", ["FR-IDF", "FR-ARA"]]],
  [6, ["IN", "en-IN", ["IN-KA", "IN-MH"]]],
  [6, ["NL", "nl-NL", ["NL-NH", "NL-ZH"]]],
  [5, ["CA", "en-CA", ["CA-ON", "CA-BC"]]],
  [5, ["CH", "de-CH", ["CH-ZH", "CH-VD"]]],
  [4, ["JP", "ja-JP", ["JP-13", "JP-27"]]],
  [4, ["BR", "pt-BR", ["BR-SP", "BR-RJ"]]],
  [3, ["PL", "pl-PL", ["PL-14"]]],
  [3, ["SE", "sv-SE", ["SE-AB"]]],
  [2, ["AU", "en-AU", ["AU-NSW", "AU-VIC"]]],
  [2, ["ES", "es-ES", ["ES-MD", "ES-CT"]]],
  [1, ["KR", "ko-KR", ["KR-11"]]],
);
type Setup = [device: string, os: string, browser: string, screen: string];
const desktops: Weighted<Setup> = w<Setup>(
  [28, ["Desktop", "Windows", "Chrome", "xl"]],
  [9, ["Desktop", "Windows", "Edge", "lg"]],
  [6, ["Desktop", "Windows", "Firefox", "lg"]],
  [15, ["Desktop", "macOS", "Chrome", "xl"]],
  [12, ["Desktop", "macOS", "Safari", "lg"]],
  [5, ["Desktop", "Linux", "Firefox", "xl"]],
  [4, ["Desktop", "Linux", "Chrome", "lg"]],
);
const phones: Weighted<Setup> = w<Setup>(
  [14, ["Mobile", "iOS", "Safari", "xs"]],
  [12, ["Mobile", "Android", "Chrome", "xs"]],
  [2, ["Mobile", "Android", "Samsung Internet", "sm"]],
  [3, ["Tablet", "iOS", "Safari", "md"]],
);
// Weight of each UTC hour: a European day that overlaps an American one.
const hours = w(
  ...[5, 4, 3, 3, 3, 4, 6, 10, 15, 18, 19, 18, 17, 20, 23, 24, 23, 20, 17, 15, 13, 11, 9, 7].map(
    (weight, hour) => [weight, hour] as const,
  ),
);

type EventPlan = { name: string; chance: number; path?: string; props?: (r: Rng) => Props };
type Profile = {
  /** Visits on a recent weekday. */
  size: number;
  /** Share of that size 180 days ago. */
  start: number;
  weekend: number;
  /** A launch post: days ago, extra visits as a multiple, and where they came from. */
  launch?: { age: number; boost: number; source: Source };
  optIn: number;
  mobile: number;
  bounce: number;
  sources: Weighted<Source>;
  pages: Weighted<string>;
  events: EventPlan[];
  /** Days ago each version was released. */
  versions: [age: number, version: string][];
};
const format = (r: Rng) => pick(r, w([9, "step"], [7, "stl"], [4, "3mf"], [1, "obj"]));
const profiles: Record<string, Profile> = {
  openzcad: {
    size: 92,
    start: 0.42,
    weekend: 0.62,
    launch: { age: 19, boost: 2.6, source: hackerNews },
    optIn: 0.34,
    mobile: 0.14,
    bounce: 0.3,
    sources: w([30, direct], [27, google], [16, github], [6, reddit], [5, hackerNews], [4, youtube], [4, duck], [3, bing], [4, newsletter], [3, forum], [2, directory]),
    pages: w([30, "/"], [26, "/editor"], [11, "/gallery"], [9, "/docs/quick-start"], [6, "/gallery/gear-housing"], [5, "/docs/sketches"], [4, "/pricing"], [4, "/changelog"], [3, "/gallery/phone-stand"], [2, "/docs/keyboard-shortcuts"], [2, "/docs/import-step"], [1, "/about"]),
    events: [
      { name: "Export", chance: 0.2, path: "/editor", props: (r) => ({ format: format(r), parts: pick(r, w([5, "1"], [6, "2–10"], [2, "11–50"])) }) },
      { name: "Open template", chance: 0.13, path: "/gallery", props: (r) => ({ template: pick(r, w([5, "gear-housing"], [4, "phone-stand"], [2, "hinge"], [1, "enclosure"])) }) },
      { name: "Signup", chance: 0.055, path: "/", props: (r) => ({ method: pick(r, w([5, "github"], [4, "email"])) }) },
      { name: "Share link", chance: 0.05, path: "/editor", props: (r) => ({ access: r() < 0.7 ? "view" : "edit" }) },
      { name: "Start tour", chance: 0.04, path: "/editor" },
    ],
    versions: [[999, "2.8.0"], [71, "2.9.0"], [38, "2.10.0"], [12, "2.11.0"]],
  },
  "openzcad-stable": {
    size: 58,
    start: 0.55,
    weekend: 0.55,
    optIn: 0.28,
    mobile: 0.17,
    bounce: 0.33,
    sources: w([32, google], [28, direct], [11, github], [6, youtube], [6, university], [5, bing], [4, duck], [4, newsletter], [4, directory]),
    pages: w([32, "/"], [30, "/editor"], [9, "/docs/quick-start"], [8, "/gallery"], [6, "/pricing"], [5, "/docs/sketches"], [4, "/gallery/gear-housing"], [3, "/docs/import-step"], [2, "/changelog"], [1, "/about"]),
    events: [
      { name: "Export", chance: 0.24, path: "/editor", props: (r) => ({ format: format(r), parts: pick(r, w([6, "1"], [5, "2–10"], [2, "11–50"])) }) },
      { name: "Open template", chance: 0.1, path: "/gallery", props: (r) => ({ template: pick(r, w([5, "gear-housing"], [4, "phone-stand"], [2, "hinge"])) }) },
      { name: "Signup", chance: 0.07, path: "/", props: (r) => ({ method: pick(r, w([3, "github"], [5, "email"])) }) },
      { name: "Share link", chance: 0.06, path: "/editor", props: (r) => ({ access: r() < 0.8 ? "view" : "edit" }) },
    ],
    versions: [[999, "2.7.4"], [58, "2.8.2"], [21, "2.10.1"]],
  },
  openfea: {
    size: 42,
    start: 0.5,
    weekend: 0.45,
    optIn: 0.3,
    mobile: 0.08,
    bounce: 0.34,
    sources: w([32, direct], [30, google], [12, university], [9, github], [5, youtube], [4, linkedin], [4, duck], [2, reddit]),
    pages: w([28, "/"], [27, "/studio"], [10, "/examples/bracket"], [9, "/docs/first-study"], [8, "/docs/solvers"], [6, "/examples/bridge"], [5, "/docs/mesh"], [3, "/pricing"], [2, "/validation"]),
    events: [
      { name: "Run solver", chance: 0.27, path: "/studio", props: (r) => ({ study: pick(r, w([8, "static"], [3, "modal"], [2, "thermal"])), backend: r() < 0.72 ? "webgpu" : "wasm" }) },
      { name: "Import geometry", chance: 0.17, path: "/studio", props: (r) => ({ format: format(r) }) },
      { name: "Export", chance: 0.08, path: "/studio", props: (r) => ({ format: r() < 0.6 ? "csv" : "vtk" }) },
      { name: "Signup", chance: 0.04, path: "/" },
    ],
    versions: [[999, "1.3.0"], [55, "1.4.0"], [9, "1.4.1"]],
  },
  openlattice3d: {
    size: 27,
    start: 0.18,
    weekend: 0.85,
    launch: { age: 46, boost: 2.1, source: reddit },
    optIn: 0.24,
    mobile: 0.22,
    bounce: 0.38,
    sources: w([24, direct], [22, google], [15, reddit], [14, youtube], [8, github], [6, directory], [4, duck]),
    pages: w([32, "/"], [30, "/generator"], [12, "/gallery"], [9, "/docs/cells"], [5, "/docs/print-settings"], [3, "/about"]),
    events: [
      { name: "Generate lattice", chance: 0.38, path: "/generator", props: (r) => ({ cell: pick(r, w([8, "gyroid"], [5, "octet"], [3, "diamond"], [2, "bcc"])) }) },
      { name: "Export", chance: 0.16, path: "/generator", props: (r) => ({ format: r() < 0.7 ? "stl" : "3mf" }) },
    ],
    versions: [[999, "0.8.0"], [44, "0.9.0"]],
  },
  "field-guide": {
    size: 66,
    start: 0.66,
    weekend: 0.5,
    optIn: 0,
    mobile: 0.24,
    bounce: 0.46,
    sources: w([48, google], [20, direct], [10, bing], [8, duck], [7, github], [4, { channel: "AI assistant", source: "ChatGPT", referrer: "chatgpt.com" }], [2, forum]),
    pages: w([16, "/"], [14, "/start"], [11, "/guides/deploy"], [10, "/guides/authentication"], [9, "/reference/api"], [8, "/guides/webhooks"], [7, "/reference/cli"], [6, "/guides/testing"], [5, "/reference/errors"], [4, "/guides/migrations"], [3, "/changelog"], [2, "/reference/limits"], [2, "/guides/backups"]),
    events: [
      { name: "Search", chance: 0.18 },
      { name: "Copy snippet", chance: 0.14 },
      { name: "Page helpful", chance: 0.05 },
    ],
    versions: [],
  },
  studio: {
    size: 24,
    start: 0.8,
    weekend: 0.6,
    launch: { age: 6, boost: 1.4, source: { channel: "Email", source: "newsletter", medium: "email", campaign: "winter-launch" } },
    optIn: 0.21,
    mobile: 0.42,
    bounce: 0.52,
    sources: w([30, google], [24, direct], [14, linkedin], [8, { channel: "Paid search", source: "Google", referrer: "google.com", medium: "cpc", campaign: "brand-search" }], [8, newsletter], [5, bing], [4, directory]),
    pages: w([34, "/"], [15, "/work"], [12, "/services"], [9, "/contact"], [8, "/work/harbor-museum"], [6, "/journal/choosing-a-typeface"], [5, "/journal/slow-websites"], [4, "/about"]),
    events: [
      { name: "Contact form", chance: 0.22, path: "/contact", props: (r) => ({ topic: pick(r, w([5, "new project"], [2, "support"], [1, "press"])) }) },
      { name: "Newsletter signup", chance: 0.08, props: (r) => ({ placement: r() < 0.6 ? "footer" : "article" }) },
    ],
    versions: [],
  },
};

type Person = Pick<Visit, "country" | "region" | "language" | "device" | "os" | "browser" | "screen"> & {
  id: number;
  day: string;
  visitor: number;
};

function generate(now: number): Visit[] {
  const visits: Visit[] = [],
    midnight = Date.parse(isoDay(new Date(now)));
  let visitors = 0,
    people = 0;
  for (const [app, p] of Object.entries(profiles)) {
    const persons: Person[] = [];
    const visitor = (r: Rng, launch: boolean): Person => {
      const [country, language, regions] = pick(r, places),
        [device, os, browser, screen] = pick(r, r() < (launch ? p.mobile * 1.6 : p.mobile) ? phones : desktops);
      return { id: 0, day: "", visitor: ++visitors, country, language, region: regions[Math.floor(r() * regions.length)]!, device, os, browser, screen };
    };
    for (let age = DEMO_DAYS - 1; age >= -1; age--) {
      // The last round adds the people who are online at this moment.
      const live = age === -1,
        start = midnight - Math.max(age, 0) * DAY,
        day = isoDay(new Date(start)),
        r = seeded(`${app}:${live ? "live" : day}`),
        weekend = [0, 6].includes(new Date(start).getUTCDay()) ? p.weekend : 1,
        growth = p.start + (1 - p.start) * (1 - Math.max(age, 0) / DEMO_DAYS) ** 1.4,
        since = p.launch ? p.launch.age - age : -1,
        boost = p.launch && since >= 0 && since < 12 ? p.launch.boost * Math.exp(-since / 1.9) : 0,
        base = p.size * growth * weekend * (0.88 + r() * 0.24),
        count = live ? Math.max(2, Math.round(p.size / 16)) : Math.round(base * (1 + boost));
      const version = p.versions.filter(([released]) => released >= age).at(-1)?.[1] ?? null,
        today: Person[] = [];
      for (let i = 0; i < count; i++) {
        const launch = !live && r() < boost / (1 + boost),
          offset = live ? 0 : (pick(r, hours) * 3600 + Math.floor(r() * 3600)) * 1000;
        const started = live ? now - Math.floor(40 + r() * 600) * 1000 : start + offset;
        const detailed = age < DETAILED_RETENTION_DAYS && r() < (launch ? p.optIn * 0.6 : p.optIn);
        let who: Person;
        if (detailed) {
          // One person in nine becomes a regular; recent newcomers also come back.
          const back = persons.length > 12 && r() < 0.6,
            at = r() < 0.62 ? Math.floor((r() ** 1.3 * persons.length) / 9) * 9 : persons.length - 1 - Math.floor(-Math.log(1 - r()) * p.size * 0.4);
          who = (back && persons[at]) || visitor(r, launch);
          if (!who.id) {
            who.id = ++people;
            persons.push(who);
          } else if (who.day !== day) who.visitor = ++visitors;
          who.day = day;
        } else {
          who = today.length > 4 && r() < 0.11 ? today[Math.floor(r() * today.length)]! : visitor(r, launch);
          today.push(who);
        }
        const from = launch ? p.launch!.source : pick(r, p.sources),
          bounce = r() < p.bounce * (from.channel === "Organic social" ? 1.35 : who.device === "Desktop" ? 0.92 : 1.2);
        const steps: Step[] = [];
        let t = started,
          pages = 0,
          events = 0,
          path = "";
        const more = bounce ? 1 : 2 + Math.floor(-Math.log(1 - r()) * 1.9);
        for (let n = 0; n < more && n < 16; n++) {
          let next = n === 0 && launch ? "/" : pick(r, p.pages);
          if (next === path) next = p.pages.values[Math.floor(r() * p.pages.values.length)]!;
          if (next === path) continue;
          path = next;
          steps.push({ at: t, name: "pageview", path, props: null });
          pages++;
          t += Math.floor(6 + -Math.log(1 - r()) * (bounce ? 24 : 62)) * 1000;
          if (bounce) continue;
          for (const e of p.events) {
            // An event with a page fires there; its chance is spread over that page's visits.
            if (e.path ? e.path !== path || r() >= e.chance * 1.5 : r() >= e.chance / 2.6) continue;
            steps.push({ at: t, name: e.name, path, props: detailed && e.props ? e.props(r) : null });
            events++;
            t += Math.floor(4 + r() * 40) * 1000;
          }
        }
        if (started > now) continue;
        // A visit in progress has only the steps that already happened, and none spans midnight.
        const end = Math.min(now, (Math.floor(started / DAY) + 1) * DAY - 1000);
        while (steps.length > 1 && steps[steps.length - 1]!.at > end) steps.pop()!.name === "pageview" ? pages-- : events--;
        visits.push({
          app,
          day: live ? isoDay(new Date(started)) : day,
          started,
          last: Math.min(t, end),
          visitor: who.visitor,
          person: detailed ? who.id : null,
          channel: from.channel,
          source: from.source,
          referrer: from.referrer ?? null,
          medium: from.medium ?? null,
          campaign: from.campaign ?? null,
          country: who.country,
          browser: who.browser,
          os: who.os,
          device: who.device,
          language: detailed ? who.language : null,
          screen: detailed ? who.screen : null,
          version: detailed ? version : null,
          region: detailed ? who.region : null,
          steps,
          pageviews: pages,
          events,
        });
      }
    }
  }
  return visits;
}

// ---- Aggregation ----------------------------------------------------------------------

const isPage = (s: Step) => s.name === "pageview";
const pageOf = (v: Visit, last: boolean) => (last ? v.steps.filter(isPage).at(-1) : v.steps.find(isPage))?.path ?? null;
function field(v: Visit, dim: Exclude<Dimension, "page" | "event">): string | null {
  return dim === "entry" ? pageOf(v, false) : dim === "exit" ? pageOf(v, true) : v[dim];
}
const isDetailed = (dim: Dimension) => (DETAILED_DIMENSIONS as readonly Dimension[]).includes(dim);
/** The rules of Filter in src/analytics/contract.ts, as the API applies them. */
function matches(v: Visit, { dim, values, not }: Filter): boolean {
  if (dim === "page" || dim === "event")
    return v.steps.some((s) => isPage(s) === (dim === "page") && values.includes(dim === "page" ? s.path : s.name)) !== !!not;
  const value = field(v, dim);
  return value === null ? !!not && !isDetailed(dim) : values.includes(value) !== !!not;
}
/** What counts towards totals: everything, or with an "is" filter on pages or events only those. */
function only(filters: Filter[], dim: "page" | "event"): (value: string) => boolean {
  const f = filters.find((f) => f.dim === dim);
  return !f || f.not ? () => true : (value) => f.values.includes(value);
}

/** Pageviews and events that count: under a page or event filter, only the filtered ones. */
type Counted = (v: Visit) => { pageviews: number; events: number };
function counted(filters: Filter[]): Counted {
  const page = only(filters, "page"),
    event = only(filters, "event");
  return (v) => ({
    pageviews: v.steps.filter((s) => isPage(s) && page(s.path)).length,
    events: v.steps.filter((s) => !isPage(s) && event(s.name)).length,
  });
}
const bounced = (v: Visit) => v.pageviews <= 1 && v.events === 0;
const uniques = (visits: Visit[]) => new Set(visits.map((v) => v.visitor)).size;

function totals(visits: Visit[], count: Counted): Totals {
  let pageviews = 0,
    events = 0,
    bounces = 0,
    seconds = 0;
  for (const v of visits) {
    const c = count(v);
    pageviews += c.pageviews;
    events += c.events;
    if (bounced(v)) bounces++;
    seconds += (v.last - v.started) / 1000;
  }
  const n = visits.length;
  return {
    visitors: uniques(visits),
    visits: n,
    pageviews,
    events,
    bounceRate: n ? bounces / n : null,
    duration: n ? seconds / n : null,
  };
}

function series(visits: Visit[], range: { from: string; to: string }, filters: Filter[], now: number): Point[] {
  const count = counted(filters),
    page = only(filters, "page");
  const hourly = range.from === range.to,
    keys: string[] = [];
  if (hourly)
    for (let h = 0; h < 24 && Date.parse(range.from) + h * 3600_000 <= now; h++)
      keys.push(`${range.from}T${String(h).padStart(2, "0")}`);
  else for (let d = Date.parse(range.from); d <= Date.parse(range.to); d += DAY) keys.push(isoDay(new Date(d)));
  const points = new Map(keys.map((at) => [at, { seen: new Set<number>(), visits: 0, pageviews: 0 }]));
  // By hour, people and pageviews count in every hour they are active, visits where they begin.
  const hour = (time: number) => points.get(new Date(time).toISOString().slice(0, 13));
  for (const v of visits) {
    const point = hourly ? hour(v.started) : points.get(v.day);
    if (!point) continue;
    point.visits++;
    if (!hourly) {
      point.seen.add(v.visitor);
      point.pageviews += count(v).pageviews;
      continue;
    }
    for (const s of v.steps) {
      const active = hour(s.at);
      active?.seen.add(v.visitor);
      if (active && isPage(s) && page(s.path)) active.pageviews++;
    }
  }
  return keys.map((at) => {
    const p = points.get(at)!;
    return { at, visitors: p.seen.size, visits: p.visits, pageviews: p.pageviews };
  });
}

function rank(visits: Visit[], dim: Dimension, filters: Filter[]): BreakdownRow[] {
  const rows = new Map<string, { seen: Set<number>; count: number; bounces: number }>(),
    row = (value: string) => {
      let r = rows.get(value);
      if (!r) rows.set(value, (r = { seen: new Set(), count: 0, bounces: 0 }));
      return r;
    };
  if (dim === "page" || dim === "event") {
    const counts = only(filters, dim);
    for (const v of visits)
      for (const s of v.steps) {
        if (isPage(s) !== (dim === "page")) continue;
        const value = dim === "page" ? s.path : s.name;
        if (!counts(value)) continue;
        const r = row(value);
        r.seen.add(v.visitor);
        r.count++;
      }
  } else
    for (const v of visits) {
      const value = field(v, dim);
      if (value === null) continue;
      const r = row(value);
      r.seen.add(v.visitor);
      r.count++;
      if (bounced(v)) r.bounces++;
    }
  return [...rows]
    .map(([value, r]) => ({
      value,
      visitors: r.seen.size,
      count: r.count,
      ...(dim === "page" || dim === "event" ? {} : { bounceRate: r.bounces / r.count }),
    }))
    .sort((a, b) => b.visitors - a.visitors || b.count - a.count || a.value.localeCompare(b.value));
}

const monday = (time: number) => {
  const day = Math.floor(time / DAY);
  // 1 January 1970 was a Thursday.
  return (day - ((day + 3) % 7)) * DAY;
};

function audience(all: Visit[], visits: Visit[], query: Query, now: number): Audience {
  const opted = visits.filter((v) => v.person !== null),
    first = new Map<number, number>(),
    perPerson = new Map<number, number>();
  for (const v of all) if (v.person !== null) first.set(v.person, Math.min(first.get(v.person) ?? Infinity, v.started));
  for (const v of opted) perPerson.set(v.person!, (perPerson.get(v.person!) ?? 0) + 1);
  const from = Date.parse(query.from),
    // As on the server: without earlier details, new and returning people look the same.
    firstKept = Date.parse(isoDay(new Date(now - (DETAILED_RETENTION_DAYS - 1) * DAY))),
    returningKnown = from > firstKept,
    counts = [...perPerson.values()],
    between = (low: number, high: number) => counts.filter((n) => n >= low && n <= high).length;

  const cohorts = new Map<number, { people: Set<number>; seen: Set<number>[] }>(),
    lastWeek = monday(Date.parse(query.to));
  for (const v of opted) {
    const cohort = monday(first.get(v.person!)!);
    if (returningKnown ? first.get(v.person!)! < from : cohort <= monday(firstKept)) continue;
    let c = cohorts.get(cohort);
    if (!c) {
      const weeks = Math.round((lastWeek - cohort) / (7 * DAY)) + 1;
      cohorts.set(cohort, (c = { people: new Set(), seen: Array.from({ length: weeks }, () => new Set<number>()) }));
    }
    c.people.add(v.person!);
    c.seen[Math.round((monday(v.started) - cohort) / (7 * DAY))]!.add(v.person!);
  }

  const props = new Map<string, Map<string, number>>(),
    event = only(query.filters, "event");
  for (const v of opted)
    for (const s of v.steps.filter((s) => event(s.name)))
      for (const [key, value] of Object.entries(s.props ?? {})) {
        const id = JSON.stringify([s.name, key]),
          values = props.get(id) ?? new Map<string, number>();
        values.set(String(value), (values.get(String(value)) ?? 0) + 1);
        props.set(id, values);
      }

  const iso = (time: number) => new Date(time).toISOString();
  return {
    query,
    visits: opted.length,
    allVisits: visits.length,
    people: perPerson.size,
    returning: [...perPerson.keys()].filter((id) => first.get(id)! < from).length,
    returningKnown,
    frequency: [
      { label: "1", people: between(1, 1) },
      { label: "2–3", people: between(2, 3) },
      { label: "4–9", people: between(4, 9) },
      { label: "10+", people: between(10, Infinity) },
    ],
    retention: [...cohorts]
      .sort(([a], [b]) => a - b)
      .slice(-12)
      .map(([week, c]) => ({ week: isoDay(new Date(week)), size: c.people.size, weeks: c.seen.map((s) => s.size) })),
    breakdowns: Object.fromEntries(
      DETAILED_DIMENSIONS.map((dim) => [dim, rank(opted, dim, query.filters).slice(0, BREAKDOWN_LIMIT)]),
    ) as Audience["breakdowns"],
    properties: [...props]
      .map(([id, values]) => {
        const [event, key] = JSON.parse(id) as [string, string];
        return {
          event,
          key,
          total: [...values.values()].reduce((a, b) => a + b, 0),
          values: [...values]
            .map(([value, count]) => ({ value, count }))
            .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value))
            .slice(0, 5),
        };
      })
      .sort((a, b) => b.total - a.total || a.event.localeCompare(b.event) || a.key.localeCompare(b.key))
      .slice(0, 12),
    journeys: [...opted]
      .sort((a, b) => b.started - a.started)
      .slice(0, 20)
      .map((v): Journey => ({
        // A stable four-character label, as the server derives one from the random ID.
        person: `Visitor ${(Math.imul(v.person!, 2654435761) >>> 16).toString(16).padStart(4, "0")}`,
        app: v.app,
        started: iso(v.started),
        duration: Math.round((v.last - v.started) / 1000),
        source: v.source,
        country: v.country,
        device: v.device,
        browser: v.browser,
        version: v.version,
        steps: v.steps.slice(0, 30).map((s) => ({ at: iso(s.at), name: s.name, path: s.path, props: s.props })),
      })),
    receivedAt: iso(now),
  };
}

// ---- Client ---------------------------------------------------------------------------

const app = (
  id: string,
  name: string,
  color: AppConfig["color"],
  hosts: string[],
  detailed: boolean,
  days: number,
  key: string,
): Omit<AppConfig, "createdAt" | "lastSeen"> & { days: number } => ({
  id,
  name,
  siteKey: `gl_${key}`,
  hosts,
  color,
  collecting: true,
  detailed,
  builtin: isBuiltinApp(id),
  days,
});
const registry = [
  app("openzcad", APP_NAMES.openzcad, "blue", ["beta.cad.example.com"], true, 210, "3f6a1c92d4e80b57"),
  app("openzcad-stable", APP_NAMES["openzcad-stable"], "amber", ["cad.example.com"], true, 210, "6b0e84d1f39a27c5"),
  app("openfea", "OpenFEA", "green", ["fea.example.com"], true, 210, "91b7e05c4a2d3f68"),
  app("openlattice3d", "OpenLattice3D", "violet", ["lattice.example.com"], true, 210, "c4d80f3b7e1596a2"),
  app("field-guide", "Field Guide", "teal", ["docs.example.com"], false, 200, "5e2b9a7046fcd183"),
  app("studio", "Studio Website", "indigo", ["studio.example.com", "www.studio.example.com"], true, 190, "a80c63e5f1b7294d"),
  app("unit-converter", "Unit Converter", "coral", ["units.example.net"], true, 2, "07d94bf28a6ce315"),
];
const randomKey = () =>
  `gl_${[...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, "0")).join("")}`;

export function demoAnalytics(now = new Date()): AnalyticsClient {
  const clock = now.getTime(),
    iso = new Date(clock).toISOString(),
    today = isoDay(now);
  let visits = () => {
      const made = generate(clock);
      visits = () => made;
      return made;
    },
    apps: AppConfig[] = registry.map(({ days, ...a }) => ({
      ...a,
      hosts: [...a.hosts],
      createdAt: new Date(Date.parse(today) - days * DAY).toISOString(),
      lastSeen: a.id in profiles ? new Date(clock - 20_000).toISOString() : null,
    }));
  const find = (id: string) => {
      const found = apps.find((a) => a.id === id);
      if (!found) throw new Error("App not found.");
      return found;
    },
    save = (next: AppConfig) => {
      apps = apps.map((a) => (a.id === next.id ? next : a));
      return next;
    },
    inApp = (id: string) => (id === "all" ? visits() : visits().filter((v) => v.app === id)),
    select = (scope: Visit[], q: Pick<Query, "from" | "to" | "filters">) =>
      scope.filter((v) => v.day >= q.from && v.day <= q.to && q.filters.every((f) => matches(v, f))),
    online = (scope: Visit[]) => scope.filter((v) => v.last > clock - LIVE_SECONDS * 1000),
    firstDay = (scope: Visit[]) => scope.reduce<string | null>((min, v) => (min === null || v.day < min ? v.day : min), null);
  /** A resolved promise, unless the page has already moved on. */
  const answer = async <T>(signal: AbortSignal | undefined, make: () => T): Promise<T> => {
    await Promise.resolve();
    signal?.throwIfAborted();
    return make();
  };
  const keptFrom = (days: number) => isoDay(new Date(clock - (days - 1) * DAY)),
    detailedOnly = (q: Pick<Query, "filters">) => q.filters.some((f) => isDetailed(f.dim));
  const summary = (scope: Visit[], q: Query) => {
    const count = counted(q.filters),
      before = comparisonOf(q, now),
      // Apps known for the whole earlier period: these have had visits since the day they were added.
      // A newer app would show growth that never happened, and so would days whose details are erased.
      complete = new Set(
        apps
          .filter((a) => (q.app === "all" || a.id === q.app) && a.lastSeen !== null && a.createdAt.slice(0, 10) <= before.from)
          .map((a) => a.id),
      ),
      current = select(scope, q),
      kept = before.from >= keptFrom(detailedOnly(q) ? DETAILED_RETENTION_DAYS : BASIC_RETENTION_DAYS),
      earlier =
        kept && complete.size && current.every((v) => complete.has(v.app))
          ? select(scope, { ...before, filters: q.filters }).filter((v) => complete.has(v.app))
          : null,
      // While today is running, the last earlier day counts only up to the same time.
      cut = before.until ? Date.parse(`${before.to}T${before.until}:59Z`) : Infinity;
    return {
      current,
      first: firstDay(scope),
      comparison: before,
      totals: totals(current, count),
      previous:
        earlier &&
        totals(
          earlier.filter((v) => v.started <= cut).map((v) => (v.last > cut ? { ...v, last: cut } : v)),
          count,
        ),
      series: series(current, q, q.filters, clock),
      previousSeries: earlier && series(earlier, before, q.filters, clock),
      live: uniques(online(scope)),
    };
  };
  const top = (scope: Visit[], pick: (v: Visit) => string | null) => {
    const seen = new Map<string, Set<number>>();
    for (const v of scope) {
      const value = pick(v);
      if (value !== null) seen.set(value, (seen.get(value) ?? new Set()).add(v.visitor));
    }
    return [...seen]
      .map(([value, s]) => ({ value, visitors: s.size }))
      .sort((a, b) => b.visitors - a.visitors || a.value.localeCompare(b.value))
      .slice(0, BREAKDOWN_LIMIT);
  };

  return {
    origin: "https://glimpse.example.com",
    apps: (signal) => answer(signal, () => apps),
    createApp: (input) =>
      answer(undefined, () => {
        const name = input.name.trim(),
          slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 36).replace(/-+$/, "") || "app";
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
          detailed: input.detailed ?? false,
          builtin: false,
          createdAt: new Date().toISOString(),
          lastSeen: null,
        };
        apps = [...apps, created];
        return created;
      }),
    updateApp: (id, patch) => answer(undefined, () => save({ ...find(id), ...patch })),
    rotateKey: (id) => answer(undefined, () => save({ ...find(id), siteKey: randomKey() })),
    deleteApp: (id) =>
      answer(undefined, () => {
        if (find(id).builtin) throw new Error("Built-in apps cannot be deleted.");
        const kept = visits().filter((v) => v.app !== id);
        visits = () => kept;
        apps = apps.filter((a) => a.id !== id);
      }),
    overview: (range, signal) =>
      answer(signal, () => {
        const byApp = new Map<string, Visit[]>(apps.map((a) => [a.id, []]));
        for (const v of visits()) byApp.get(v.app)!.push(v);
        return {
          ...range,
          granularity: range.from === range.to ? "hour" : "day",
          comparison: comparisonOf(range, now),
          apps: apps.map((a): OverviewApp => {
            const s = summary(byApp.get(a.id)!, { ...range, app: a.id, filters: [] });
            return { id: a.id, totals: s.totals, previous: s.previous, series: s.series, live: s.live };
          }),
          receivedAt: iso,
        };
      }),
    report: (query, signal) =>
      answer(signal, () => {
        const { current, first, ...s } = summary(inApp(query.app), query);
        return {
          query,
          granularity: query.from === query.to ? "hour" : "day",
          ...s,
          breakdowns: Object.fromEntries(
            BASIC_DIMENSIONS.map((dim) => [dim, rank(current, dim, query.filters).slice(0, BREAKDOWN_LIMIT)]),
          ) as Record<(typeof BASIC_DIMENSIONS)[number], BreakdownRow[]>,
          detailedVisits: current.filter((v) => v.person !== null).length,
          firstDay: first,
          receivedAt: iso,
        };
      }),
    breakdown: (query, dim, limit, signal) =>
      answer(signal, () => {
        const rows = rank(select(inApp(query.app), query), dim, query.filters);
        return { dim, rows: rows.slice(0, limit), truncated: rows.length > limit };
      }),
    audience: (query, signal) =>
      answer(signal, () => {
        const scope = inApp(query.app);
        return audience(scope, select(scope, query), query, clock);
      }),
    live: (id, signal) =>
      answer(signal, () => {
        const now = online(inApp(id));
        return {
          visitors: uniques(now),
          pages: top(now, (v) => pageOf(v, true)),
          sources: top(now, (v) => v.source),
          countries: top(now, (v) => v.country),
          receivedAt: iso,
        };
      }),
  };
}
