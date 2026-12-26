// @vitest-environment node
// App diagnostics on the Issues page, checked as pure logic and static HTML.
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BUILTIN_APPS, type BuiltinApp, type Row } from "../src/contract";
import type { Loaded } from "../web/data";
import { demoStats } from "../web/demo-data";
import { appFailures, cloudRows, codeRows, Diagnostics } from "../web/diagnostics";

const html = (node: ReactElement) => renderToStaticMarkup(node);
const now = new Date("2026-11-13T12:00:00Z");
const load = (app: string): Loaded => {
  const range = { app, from: "2026-11-01", to: "2026-11-13" };
  return { basic: demoStats({ ...range, level: "basic" }, now), optional: demoStats({ ...range, level: "optional" }, now) };
};
/** The page's data with only these rows in it. */
const only = (basic: Row[], optional: Row[]): Loaded => {
  const data = load("all");
  return { basic: { ...data.basic, rows: basic }, optional: { ...data.optional, rows: optional } };
};
const row = (app: BuiltinApp, event: string, count: number, bucket = "none", level: Row["level"] = "optional"): Row => ({ day: "2026-11-12", app, level, event, bucket, count });
const basicRow = (app: BuiltinApp, event: string, count: number) => row(app, event, count, "none", "basic");
const page = (data: Loaded, apps: BuiltinApp[]) => html(<Diagnostics data={data} apps={apps} demo onApp={() => {}} />);
const tiles = (out: string) => [...out.matchAll(/class="tile-label">([^<]+)</g)].map((m) => m[1]);
const headings = (out: string) => [...out.matchAll(/<h2[^>]*>([^<]+)</g)].map((m) => m[1]);

describe("one app", () => {
  it("shows only what the app reports", () => {
    const own: Record<BuiltinApp, string> = {
      openzcad: "Failed cloud requests",
      "openzcad-stable": "Failed cloud requests",
      openfea: "Failed solver runs",
      openlattice3d: "Failed generations",
    };
    for (const app of BUILTIN_APPS) {
      const out = page(load(app), [app]);
      expect(tiles(out)).toEqual(["Server errors", "Diagnostic codes", "Failed exports", own[app]]);
      expect(headings(out).includes("Failed cloud requests")).toBe(app.startsWith("openzcad"));
      expect(out).not.toContain("N/A");
      // Its name is in the page header; nothing here compares apps.
      expect(out).not.toContain("Failures by app");
      expect(out).not.toMatch(/<th[^>]*><button[^>]*>App</);
    }
  });
  it("lists OpenLattice3D diagnostics, not cloud or solver rows", () => {
    const out = page(load("openlattice3d"), ["openlattice3d"]);
    expect(out).toContain("Out of memory");
    expect(out).not.toContain(">Mesh<");
    expect(out).not.toContain(">Cloud save<");
    // Timing is on Performance.
    expect(out).not.toContain("Slow operations");
  });
  it("says who the figures are about: all users, or those who opted in", () => {
    const out = page(load("openfea"), ["openfea"]);
    expect(out).toContain("of requests, all users");
    expect(out).toContain("Server errors · all users");
    expect(out).toContain("Diagnostic codes · opted-in users");
    expect(out).toMatch(/Failed solver runs<\/span><strong[^>]*>\d+<\/strong><span[^>]*>[\d.]+% of [\d,]+, opted-in users</);
    expect(out).toContain("Detailed · opted-in");
  });
  it("tells no data from no failures", () => {
    const nothing = page(only([], []), ["openfea"]);
    expect(nothing).toMatch(/Server errors<\/span><strong[^>]*>—</);
    expect(nothing).toContain("No requests received");
    expect(nothing).toContain("Nothing received from opted-in users");
    expect(tiles(nothing)).toEqual(["Server errors", "Diagnostic codes"]);
    const fine = page(only([basicRow("openfea", "api_request", 40)], [row("openfea", "export_completed", 3)]), ["openfea"]);
    expect(fine).toMatch(/Server errors<\/span><strong[^>]*>0</);
    expect(fine).toMatch(/Failed exports<\/span><strong[^>]*>0<\/strong><span[^>]*>0\.0% of 3, opted-in users</);
    expect(fine).toMatch(/Failed solver runs<\/span><strong[^>]*>—<\/strong><span[^>]*>No solver runs, opted-in users</);
    // Without failures there are no empty charts or tables either.
    for (const out of [nothing, fine]) expect(headings(out)).toEqual(["App diagnostics"]);
  });
});

describe("all apps", () => {
  const data = load("all"),
    out = page(data, [...BUILTIN_APPS]);
  it("compares the apps in one table, the most server errors first", () => {
    expect(tiles(out)).toEqual([]);
    const table = out.slice(out.indexOf("Failures by app"), out.indexOf("</table>"));
    const names = [...table.matchAll(/class="swatch [^"]+"[^>]*><\/i>([^<]+)</g)].map((m) => m[1]);
    expect([...names].sort()).toEqual(["OpenFEA", "OpenLattice3D", "OpenZCAD Beta", "OpenZCAD Stable"]);
    const most = BUILTIN_APPS.map((a) => appFailures(data, a).errors ?? 0).sort((a, b) => b - a),
      shown = [...table.matchAll(/<\/button><\/td><td class="numeric">([\d,]+)</g)].map((m) => Number(m[1]!.replace(/,/g, "")));
    expect(shown).toEqual(most);
    expect(table).toMatch(/aria-sort="descending"[^>]*><button[^>]*>Server errors/);
    expect(out).toContain("Server errors: all users. The rest: opted-in users.");
  });
  it("gives OpenZCAD Beta and Stable a column each", () => {
    expect(out.match(/<button[^>]*>OpenZCAD Beta<svg/g)).toHaveLength(2);
    expect(out.match(/<button[^>]*>OpenZCAD Stable<svg/g)).toHaveLength(2);
    expect(out).not.toMatch(/channel/i);
  });
  it("covers only the apps that a filter leaves", () => {
    const two = page(data, ["openfea", "openlattice3d"]);
    expect(two).not.toContain("OpenZCAD Beta");
    expect(two).not.toContain("Failed cloud requests");
    expect(two).toContain("Failures by app");
    expect(tiles(page(data, ["openfea"]))).toContain("Failed solver runs");
  });
});

describe("failure figures", () => {
  it("counts an app's own rows only", () => {
    const data = only(
      [basicRow("openzcad", "api_request", 200), basicRow("openzcad", "api_error", 3), basicRow("openzcad-stable", "api_request", 1000), basicRow("openzcad-stable", "api_error", 1)],
      [row("openzcad", "error_import", 4), row("openzcad", "export_failed", 1), row("openzcad", "export_completed", 9), row("openzcad", "cloud_status", 5, "conflict"), row("openzcad-stable", "cloud_status", 7, "server")],
    );
    expect(appFailures(data, "openzcad")).toEqual({
      app: "openzcad",
      errors: 3,
      rate: 0.015,
      codes: 4,
      exports: { label: "exports", failed: 1, of: 10 },
      own: { label: "cloud requests", failed: 5, of: null },
    });
    expect(appFailures(data, "openzcad-stable")).toMatchObject({ errors: 1, rate: 0.001, codes: 0, own: { failed: 7 } });
    expect(appFailures(data, "openfea")).toEqual({ app: "openfea", errors: null, rate: null, codes: null, exports: null, own: null });
  });
  it("tells a code an app cannot send from one it did not send", () => {
    const rows = [row("openfea", "error_mesh", 6), row("openzcad", "error_import", 2)],
      codes = codeRows(rows, ["openzcad", "openfea", "openlattice3d"]);
    expect(codes.map(({ label, total, by }) => [label, total, by])).toEqual([
      ["Mesh", 6, [null, 6, null]],
      ["Import", 2, [2, 0, 0]],
    ]);
  });
  it("shows codes and values that only the app's own list has", () => {
    const rows = [row("openlattice3d", "error_disk_full", 7), row("openlattice3d", "error_import", 5, "stl"), row("openlattice3d", "error_import", 2)];
    expect(codeRows(rows, ["openfea", "openlattice3d"]).map(({ total, by }) => [total, by])).toEqual([[7, [null, 7]], [7, [0, 7]]]);
  });
  it("lists the cloud statuses that occurred", () => {
    const rows = [row("openzcad", "cloud_status", 5, "conflict"), row("openzcad-stable", "cloud_status", 7, "conflict"), row("openzcad-stable", "cloud_status", 1, "network")];
    expect(cloudRows(rows, ["openzcad", "openzcad-stable"]).map(({ label, total, by }) => [label, total, by])).toEqual([
      ["Conflict", 12, [5, 7]],
      ["Network", 1, [0, 1]],
    ]);
    expect(cloudRows([], ["openzcad"])).toEqual([]);
  });
});

describe("what is rarely needed", () => {
  it("is closed until it is asked for", () => {
    const out = page(load("openfea"), ["openfea"]);
    for (const name of ["All opt-in event buckets", "Open a report someone shared"]) expect(out).toMatch(new RegExp(`<details class="[^"]*"><summary>${name}`));
    expect(out).toContain("not uploaded");
  });
  it("names the app of each bucket only when there are several", () => {
    const buckets = (out: string) => out.slice(out.indexOf("All opt-in event buckets"));
    expect(buckets(page(load("openzcad-stable"), ["openzcad-stable"]))).not.toContain("OpenZCAD Stable");
    expect(buckets(page(load("all"), [...BUILTIN_APPS]))).toContain("<td>OpenZCAD Stable</td>");
  });
});
