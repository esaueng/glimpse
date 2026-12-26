// @vitest-environment node
// Connections: one line per source with its latest data, as static HTML.
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { APP_NAMES, BUILTIN_APPS } from "../src/contract";
import { Sources } from "../web/connections";
import type { Loaded } from "../web/data";
import { demoStats } from "../web/demo-data";
import type { IssuesClient } from "../web/issues-api";

const now = new Date("2026-11-15T12:00:00Z"),
  range = { app: "all", from: "2026-10-17", to: "2026-11-15" },
  loaded: Loaded = {
    basic: demoStats({ ...range, level: "basic" }, now),
    optional: demoStats({ ...range, level: "optional" }, now),
  };
/** The same data as if nothing had arrived after a day. */
const until = (day: string): Loaded => {
  const cut = (s: Loaded["basic"]) => ({ ...s, rows: s.rows.filter((r) => r.day <= day), census: s.census.filter((r) => r.day <= day) });
  return { basic: cut(loaded.basic), optional: cut(loaded.optional) };
};

afterEach(() => vi.unstubAllGlobals());
const page = (data = loaded, props: Partial<Parameters<typeof Sources>[0]> = {}, search = "") => {
  vi.stubGlobal("location", { search, origin: "https://glimpse.example.com" });
  return renderToStaticMarkup(<Sources data={data} navigate={() => {}} {...props} />);
};
const row = (out: string, name: string) => {
  const line = [...out.matchAll(/<div class="set-row">(.*?)<\/div>/g)].map((m) => m[1]!).find((l) => l.includes(`>${name}</strong>`));
  return line?.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
};
const names = (out: string) => [...out.matchAll(/<strong class="set-name">(.*?)<\/strong>/g)].map((m) => m[1]);

describe("Connections", () => {
  it("lists connected sources with their latest data and planned ones as planned", () => {
    const out = page();
    for (const app of BUILTIN_APPS)
      expect(row(out, APP_NAMES[app])).toBe(`${APP_NAMES[app]} API totals and opted-in usage, by service binding Today Usage of ${APP_NAMES[app]}`);
    for (const app of ["OpenZCAD Beta", "OpenZCAD Stable"])
      expect(row(out, `${app} cloud`)).toContain("Account and storage totals, by service binding every hour Today");
    const [connected, planned] = out.split("<details");
    expect(planned).toContain("<summary>Planned connections</summary>");
    // Closed until asked for.
    expect(planned!.slice(0, planned!.indexOf(">"))).not.toContain("open");
    expect(planned!.match(/<li>/g)!.length).toBeGreaterThanOrEqual(5);
    for (const name of ["Workers Issues", "GitHub", "Uptime checks"]) {
      expect(planned).toContain(`<b>${name}</b>`);
      expect(connected).not.toContain(name);
    }
  });
  it("tells fresh, old and missing data apart in words", () => {
    expect(row(page(until("2026-11-14")), "OpenFEA")).toContain("Yesterday");
    const old = page(until("2026-11-03"));
    expect(row(old, "OpenFEA")).toMatch(/Nov 3|3 Nov/);
    expect(old).not.toContain('class="source-state live"');
    expect(row(page(until("2026-10-01")), "OpenZCAD Stable")).toContain("None in 30 days");
  });
  it("sorts by name or by what arrived last, without a date last", () => {
    expect(names(page())).toEqual([
      "Cloudflare",
      "OpenFEA",
      "OpenLattice3D",
      "OpenZCAD Beta",
      "OpenZCAD Beta cloud",
      "OpenZCAD Stable",
      "OpenZCAD Stable cloud",
    ]);
    const mixed = until("2026-11-15");
    mixed.basic.rows = mixed.basic.rows.filter((r) => r.app !== "openfea" || r.day < "2026-11-10");
    mixed.optional.rows = mixed.optional.rows.filter((r) => r.app !== "openfea" || r.day < "2026-11-10");
    expect(names(page(mixed, {}, "?sort=last.asc")).at(0)).toBe("OpenFEA");
    for (const dir of ["asc", "desc"]) expect(names(page(mixed, {}, `?sort=last.${dir}`)).at(-1)).toBe("Cloudflare");
  });
  it("offers to connect Workers Issues, but not in the demo", () => {
    const issues = {} as IssuesClient;
    expect(page(loaded, { issues })).toContain(">Connect Workers Issues</button>");
    expect(page(loaded, { issues })).not.toContain("<b>Workers Issues</b>");
    expect(page(loaded, { issues, demo: true })).not.toContain("Connect Workers Issues");
  });
  it("gives agents the address of this installation", () => {
    expect(page()).toContain("https://glimpse.example.com/mcp");
  });
});
