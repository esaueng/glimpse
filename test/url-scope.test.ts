import { describe, expect, it } from "vitest";
import { MAX_FILTER_VALUES, MAX_FILTERS, type Filter } from "../src/analytics/contract";
import {
  customRangeError,
  portableFilters,
  readFilters,
  readScope,
  scopeSearch,
  timeframeLabel,
  validScope,
} from "../web/ranges";
import { bucketLabel, eventLabel } from "../web/labels";
import { bytes, signed } from "../web/data";
import { readReport, sampleReport } from "../web/ReportInspector";
const now = new Date("2026-10-19T12:00:00Z");
describe("scope from the URL", () => {
  it("ignores keys the dashboard does not own", () => {
    expect(readScope("?app=openfea&range=7d&utm_source=x&cf_app=openzcad", now)).toEqual({
      scope: { app: "openfea", from: "2026-10-13", to: "2026-10-19", preset: "7d" },
      notice: "",
    });
    expect(readScope("?app=openzcad&from=2026-10-01&to=2026-10-10&view=issues&level=bogus", now).scope)
      .toEqual({ app: "openzcad", from: "2026-10-01", to: "2026-10-10" });
  });
  it("opens links from when OpenZCAD had a channel at the right app", () => {
    const app = (search: string) => readScope(search, now).scope.app;
    expect(app("?app=openzcad&channel=stable")).toBe("openzcad-stable");
    expect(app("?app=openzcad&channel=beta")).toBe("openzcad");
    expect(app("?app=openzcad")).toBe("openzcad");
    // The channel said nothing about other apps, and all apps now include both.
    expect(app("?app=openfea&channel=stable")).toBe("openfea");
    expect(app("?app=all&channel=stable")).toBe("all");
    expect(scopeSearch(readScope("?app=openzcad&channel=stable&range=7d", now).scope, "usage", "?app=openzcad&channel=stable&range=7d")).toBe(
      "?app=openzcad-stable&range=7d&view=usage",
    );
  });
  it("defaults to all apps and the past 30 days without a notice", () => {
    expect(readScope("", now)).toEqual({
      scope: { app: "all", from: "2026-09-20", to: "2026-10-19", preset: "30d" },
      notice: "",
    });
  });
  it("resets invalid ranges and apps with a notice, keeping what is valid", () => {
    const tooLong = readScope("?app=openfea&from=2026-01-01&to=2026-10-01", now);
    expect(tooLong.scope).toEqual({ app: "openfea", from: "2026-09-20", to: "2026-10-19", preset: "30d" });
    expect(tooLong.notice).toMatch(/reset to the past 30 days/);
    expect(readScope("?from=2026-13-40&to=bad", now).notice).toMatch(/not a valid range/);
    expect(readScope("?from=2026-10-01&to=2026-10-25", now).notice).not.toBe("");
    expect(readScope("?range=999d", now).notice).toMatch(/unknown/);
    const app = readScope("?app=Not_an_id!&range=14d", now);
    expect(app.scope).toMatchObject({ app: "all", preset: "14d" });
    expect(app.notice).toMatch(/app/);
  });
  it("accepts any well-formed app id, since the registry decides which exist", () => {
    expect(readScope("?app=field-guide&range=14d", now)).toMatchObject({
      scope: { app: "field-guide", preset: "14d" },
      notice: "",
    });
    expect(validScope({ app: "field-guide", from: "2026-10-01", to: "2026-10-10" }, now)).toBe(true);
    expect(validScope({ app: "../x", from: "2026-10-01", to: "2026-10-10" }, now)).toBe(false);
  });
  it("writes a canonical query and preserves foreign keys", () => {
    expect(
      scopeSearch({ app: "openfea", from: "a", to: "b", preset: "7d" }, "issues", "?utm_source=x&from=old&view=storage&cf_app=openzcad"),
    ).toBe("?app=openfea&range=7d&view=issues&utm_source=x&cf_app=openzcad");
    expect(scopeSearch({ app: "all", from: "2026-10-01", to: "2026-10-02" }, "overview")).toBe(
      "?app=all&from=2026-10-01&to=2026-10-02&view=overview",
    );
  });
  it("writes the event being looked at and drops an old one", () => {
    const scope = { app: "docs", from: "a", to: "b", preset: "7d" } as const;
    expect(scopeSearch(scope, "events", "?event=Old&utm_source=x", [], "Sign up")).toBe("?app=docs&range=7d&view=events&event=Sign+up&utm_source=x");
    expect(scopeSearch(scope, "traffic", "?event=Old")).toBe("?app=docs&range=7d&view=traffic");
  });
  it("round-trips every scope it writes", () => {
    for (const search of ["?app=openfea&range=7d", "?app=openzcad&from=2026-08-01&to=2026-10-19"]) {
      const { scope } = readScope(search, now);
      expect(validScope(scope, now)).toBe(true);
      expect(readScope(scopeSearch(scope, "overview"), now)).toEqual({ scope, notice: "" });
    }
  });
});
describe("filters in the URL", () => {
  it("reads valid filters, splitting at the first colon", () => {
    expect(readFilters("?f=country:DE&f=page:/a:b&app=x")).toEqual({
      filters: [
        { dim: "country", values: ["DE"] },
        { dim: "page", values: ["/a:b"] },
      ],
      notice: "",
    });
  });
  it("joins values of one dimension, and reads what is left out", () => {
    expect(readFilters("?f=country:DE&f=browser!:Safari&f=country:FR")).toEqual({
      filters: [
        { dim: "country", values: ["DE", "FR"] },
        { dim: "browser", values: ["Safari"], not: true },
      ],
      notice: "",
    });
  });
  it("drops unknown, empty, contradictory and surplus filters and says so", () => {
    const read = readFilters("?f=country:DE&f=shoe:44&f=page:&f=country!:FR");
    expect(read.filters).toEqual([{ dim: "country", values: ["DE"] }]);
    expect(read.notice).toMatch(/^3 filters .* were ignored/);
    const many = ["channel", "source", "referrer", "medium", "campaign", "page", "entry", "exit", "country"]
      .map((dim) => `f=${dim}:x`)
      .join("&");
    expect(readFilters(`?${many}`).filters).toHaveLength(MAX_FILTERS);
    expect(readFilters(`?${many}`).notice).toMatch(/^One filter .* was ignored/);
    const values = Array.from({ length: MAX_FILTER_VALUES + 2 }, (_, i) => `f=page:/${i}`).join("&");
    expect(readFilters(`?${values}`).filters[0]!.values).toHaveLength(MAX_FILTER_VALUES);
    expect(readFilters(`?${values}`).notice).toMatch(/^2 filters/);
  });
  it("reads back exactly what it writes", () => {
    const filters: Filter[] = [
      { dim: "page", values: ["/a:b", "/c d", "/!"] },
      { dim: "country", values: ["DE"], not: true },
    ];
    expect(readFilters(scopeSearch({ app: "docs", from: "a", to: "b", preset: "7d" }, "traffic", "", filters))).toEqual({ filters, notice: "" });
  });
  it("writes only the filters it is given and never keeps old ones", () => {
    const scope = { app: "docs", from: "a", to: "b", preset: "7d" } as const;
    expect(scopeSearch(scope, "traffic", "?f=country:DE&utm_source=x", [{ dim: "page", values: ["/a b"] }])).toBe(
      "?app=docs&range=7d&view=traffic&f=page%3A%2Fa+b&utm_source=x",
    );
    expect(scopeSearch(scope, "costs", "?f=country:DE")).toBe("?app=docs&range=7d&view=costs");
  });
  it("keeps only filters that make sense in another app", () => {
    expect(
      portableFilters([
        { dim: "page", values: ["/"] },
        { dim: "country", values: ["DE"] },
        { dim: "event", values: ["signup"] },
      ]),
    ).toEqual([{ dim: "country", values: ["DE"] }]);
  });
});
describe("timeframe names", () => {
  it("names a preset, and a custom range by its dates", () => {
    expect(timeframeLabel({ from: "2026-10-13", to: "2026-10-19", preset: "7d" })).toBe("Past 7 days");
    expect(timeframeLabel({ from: "2026-10-01", to: "2026-10-10" })).toMatch(/2026/);
  });
});
describe("custom range validation", () => {
  it("allows up to 90 inclusive days ending by today", () => {
    expect(customRangeError("2026-07-22", "2026-10-19", now)).toBe("");
    expect(customRangeError("2026-07-21", "2026-10-19", now)).toMatch(/91 days/);
    expect(customRangeError("2026-10-10", "2026-10-01", now)).toMatch(/before/);
    expect(customRangeError("2026-10-10", "2026-10-20", now)).toMatch(/today/);
    expect(customRangeError("", "2026-10-01", now)).toMatch(/both/);
  });
});
describe("readable labels and formats", () => {
  it("names report codes and buckets", () => {
    expect(eventLabel("error_mesh")).toBe("Mesh error");
    expect(eventLabel("error_unresponsive")).toBe("Page unresponsive (5 s or more)");
    expect(eventLabel("error_gpu_lost")).toBe("GPU device lost");
    expect(eventLabel("error_out_of_memory")).toBe("Out of memory");
    expect(eventLabel("error_worker")).toBe("Background worker error");
    expect(eventLabel("mesh_latency")).toBe("Meshing time");
    expect(bucketLabel("mesh_latency", "1s_10s")).toBe("1–10 s");
    expect(bucketLabel("project_size", "gte_100mib")).toBe("≥100 MiB");
    expect(bucketLabel("feature_operation", "sketch.add")).toBe("Add sketch");
    expect(bucketLabel("solver_backend", "webgpu")).toBe("WebGPU");
    expect(bucketLabel("part_count", "2_10")).toBe("2–10 parts");
    expect(eventLabel("lattice_cells")).toBe("Cells per generated lattice");
    expect(bucketLabel("lattice_cells", "lt_1k")).toBe("<1k cells");
    expect(bucketLabel("lattice_cells", "gte_100k")).toBe("≥100k cells");
    expect(bucketLabel("lattice_cells", "gte_1m")).toBe("gte_1m");
  });
  it("uses one byte precision and true minus signs", () => {
    expect(bytes(7 * 2 ** 30)).toBe("7.0 GiB");
    expect(bytes(6.94 * 2 ** 30)).toBe("6.9 GiB");
    expect(bytes(512 * 2 ** 20)).toBe("512 MiB");
    expect(signed(-3 * 2 ** 20, bytes)).toBe("−3.0 MiB");
    expect(signed(12)).toBe("+12");
  });
});
describe("report inspector parsing", () => {
  it("separates empty input, JSON syntax and schema errors", () => {
    expect(readReport("  ")).toEqual({ error: expect.stringMatching(/empty/) });
    expect(readReport("{bad")).toEqual({ error: expect.stringMatching(/not valid JSON/) });
    expect(readReport('{"schema":1}')).toEqual({ error: expect.stringMatching(/not a Glimpse v2 report/) });
    const ok = readReport(JSON.stringify({ schema: 2, app: "openfea", rows: [{ event: "error_mesh", bucket: "none", count: 7 }] }));
    expect("report" in ok && ok.report.rows).toHaveLength(1);
  });
  it("loads a valid demo sample for the selected app, including OpenLattice3D", () => {
    for (const [app, expected] of [
      ["all", "openfea"],
      ["openzcad", "openfea"],
      ["openlattice3d", "openlattice3d"],
    ]) {
      const result = readReport(JSON.stringify(sampleReport(app!)));
      expect("report" in result && result.report.app).toBe(expected);
    }
  });
});
