// @vitest-environment node
// Render paths of shared dashboard components, checked as static HTML so no
// DOM library is needed.
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APP_NAMES, type BuiltinApp } from "../src/contract";
import { LineChart, RangeBars, RankBars, shortDay } from "../web/charts";
import { HeaderActions, PageActions, Panel, Skeleton, Tile } from "../web/ui";
import { CoverageTable, ProductUsage } from "../web/cloudflare/tables";
import { DailySpend } from "../web/cloudflare/chart";
import { AccountActivity, SlowOperations, Storage, Usage } from "../web/views";
import { Home, issueAttention, Performance } from "../web/pages";
import { demoStats } from "../web/demo-data";
import type { Loaded } from "../web/data";
import { RETENTION_SOURCE } from "../src/cloudflare/model";

const html = (node: ReactElement) => renderToStaticMarkup(node);
/** The page's address: sorting and the charted figure are read from it. */
const at = (search: string) => vi.stubGlobal("location", { search });
beforeEach(() => at(""));
afterEach(() => vi.unstubAllGlobals());

describe("Tile", () => {
  it("renders label, value and note", () => {
    const out = html(
      <Tile label="Saved revisions" value="1,204">
        3.1 per project
      </Tile>,
    );
    expect(out).toBe(
      '<div class="tile"><span class="tile-label">Saved revisions</span>' +
        '<strong class="tile-value">1,204</strong>' +
        '<span class="tile-note">3.1 per project</span></div>',
    );
  });

  it("omits the note when there is none", () => {
    const out = html(<Tile label="Projected metered cost" value="—" />);
    expect(out).not.toContain("tile-note");
    expect(out).toContain('class="tile"');
  });
});

describe("Panel", () => {
  it("shows its note and content", () => {
    const out = html(
      <Panel title="Cloud growth" note="Opted-in accounts">
        <p>chart</p>
      </Panel>,
    );
    expect(out).toContain('<section class="panel ">');
    expect(out).toContain("<h2>Cloud growth</h2>");
    expect(out).toContain('<span class="panel-meta">Opted-in accounts</span>');
    expect(out).toContain("<p>chart</p>");
  });
});

describe("AccountActivity", () => {
  const row = {
    day: "2026-11-12",
    app: "openzcad",
    generation: 9,
    accounts: 80,
    projects: 0,
    revisions: 0,
    storedBytes: 0,
    logicalBytes: 0,
    unknownArtifacts: 0,
    lt1mib: 0,
    mib1to10: 0,
    mib10to100: 0,
    gte100mib: 0,
  } as const;

  it("shows counts with their share, and withheld counts as withheld", () => {
    const out = html(
      <AccountActivity row={{ ...row, active7d: 20, active30d: 44, idle90d: null }} />,
    );
    expect(out).toContain("Saved in the last 7 days");
    expect(out).toContain('<span class="numeric big">20</span>');
    expect(out).toContain("25.0% of accounts");
    expect(out).toContain('<span class="gap-value">Withheld</span>');
    // Few accounts on either side are held back, so the note does not say which.
    expect(out).toContain("Fewer than 5 accounts are in or outside this count");
    expect(out).not.toContain("Not collected");
    expect(out).not.toContain("—");
  });

  it("never shows a small stored value, even if one reaches the browser", () => {
    const out = html(
      <AccountActivity row={{ ...row, active7d: 3, active30d: 77, idle90d: 0 }} />,
    );
    expect(out.match(/>Withheld</g)).toHaveLength(3);
    expect(out).not.toContain('<span class="numeric big">');
  });

  it("marks fields absent from the snapshot as not collected, naming a pending migration", () => {
    expect(html(<AccountActivity row={row} />).match(/Not collected/g)).toHaveLength(3);
    expect(html(<AccountActivity row={row} />)).toContain("Not sent by OpenZCAD");
    expect(html(<AccountActivity row={row} pending />)).toContain(
      "Glimpse migration 0005 not applied",
    );
  });
});

describe("LineChart", () => {
  it("draws no line for a single UTC day and says so in text", () => {
    const out = html(
      <LineChart
        label="Requests"
        days={["2026-11-05"]}
        series={[{ name: "Requests", values: [42], tone: "accent" }]}
        peak
      />,
    );
    expect(out).toContain('class="chart-single"');
    expect(out).toContain(`Single day · ${shortDay("2026-11-05")} · Requests 42`);
    expect(out).toContain('class="point"');
    expect(out).not.toContain('class="series');
    expect(out).not.toContain('class="x-labels"');
    expect(out).not.toContain('class="peak');
    expect(out).toContain('aria-label="Requests. Requests 42. Exact values');
  });

  it("labels the peak of the first series", () => {
    const days = ["2026-11-01", "2026-11-02", "2026-11-03", "2026-11-04"];
    const out = html(
      <LineChart
        label="Requests"
        days={days}
        series={[
          { name: "Requests", values: [3, 18, 7, 4], tone: "accent" },
          { name: "Errors", values: [50, 0, 0, 0], tone: "error" },
        ]}
        peak
      />,
    );
    expect(out).toContain(`Peak · ${shortDay("2026-11-02")} · 18`);
    // Below the plot, where it cannot cover the line.
    expect(out.indexOf('class="chart-peak"')).toBeGreaterThan(out.indexOf('class="x-labels"'));
    expect(out).toContain('class="x-labels"');
    expect(out).not.toContain("chart-single");
    expect(out).toContain('aria-label="Requests. Requests from 3 to 4; Errors from 50 to 0.');
  });

  it("omits the peak label when every value is zero", () => {
    const out = html(
      <LineChart
        label="Requests"
        days={["2026-11-01", "2026-11-02"]}
        series={[{ name: "Requests", values: [0, 0], tone: "accent" }]}
        peak
      />,
    );
    expect(out).not.toContain("Peak ·");
    expect(out).toContain("No data in this range.");
  });

  it("keys several series with a text legend and one series without", () => {
    const days = ["2026-11-01", "2026-11-02"];
    const several = html(
      <LineChart
        label="Requests"
        days={days}
        series={[
          { name: "OpenZCAD", values: [1, 2], tone: "accent" },
          { name: "OpenFEA", values: [3, 4], tone: "fea" },
        ]}
      />,
    );
    expect(several).toContain('<ul class="legend">');
    expect(several).toContain("OpenZCAD</li>");
    expect(several).toContain("OpenFEA</li>");
    // The pointer readout only exists while hovering.
    expect(several).not.toContain("chart-tip");
    const one = html(
      <LineChart label="Errors" days={days} series={[{ name: "Errors", values: [1, 2], tone: "error" }]} />,
    );
    expect(one).not.toContain('class="legend"');
  });
});

describe("LineChart gaps", () => {
  const days = ["2026-11-01", "2026-11-02", "2026-11-03", "2026-11-04"];
  const chart = (values: (number | null)[], partial = false) =>
    html(
      <LineChart
        label="Error rate"
        days={days}
        series={[{ name: "OpenFEA", values, tone: "app-openfea" }]}
        partial={partial}
        format={(v) => `${v}%`}
      />,
    );
  it("leaves a gap on a day without a value, and says so in the table", () => {
    const out = chart([2, 3, null, 4]);
    // Two strokes: two joined days, and one day on its own.
    expect(out.match(/class="series" d="([^"]*)"/)![1]!.match(/M/g)).toHaveLength(2);
    expect(out).toContain('2026-11-03</td><td class="numeric">—</td>');
    expect(chart([0, 0, 0, 1])).toContain('2026-11-03</td><td class="numeric">0%</td>');
  });
  it("steps small counts by whole numbers", () => {
    const axis = (values: number[], format?: (v: number) => string) =>
      [
        ...html(<LineChart label="Errors" days={days} series={[{ name: "a", values, tone: "accent" }]} format={format} />)
          .match(/class="tick-labels"[^>]*>(.*?)<\/div>/)![1]!
          .matchAll(/>([^<]+)</g),
      ].map((m) => m[1]);
    expect(axis([0, 1, 0, 1])).toEqual(["0", "1", "2"]);
    // Rates do have halves.
    expect(axis([0, 1, 0, 1], (v) => `${v}%`)).toContain("0.5%");
  });
  it("draws a day that is still being counted apart from the finished ones", () => {
    const out = chart([2, 3, 4, 1], true);
    expect(out).toContain('class="series partial"');
    expect(out).toContain("Today, so far");
    expect(out).toContain("2026-11-04, so far");
    expect(chart([2, 3, 4, 1])).not.toContain("so far");
  });
});

describe("RangeBars", () => {
  it("states the share above the mark in words, and the counts in a table", () => {
    const out = html(
      <RangeBars
        label="Response times"
        column="App"
        ranges={[
          { name: "Fast", tone: "accent" },
          { name: "Slow", tone: "warn" },
        ]}
        above={{ from: 1, text: "slow" }}
        rows={[
          { key: "a", name: "OpenZCAD Beta", app: "openzcad", values: [30, 10] },
          { key: "b", name: "OpenFEA", app: "openfea", values: [0, 0] },
        ]}
      />,
    );
    expect(out).toContain('<span class="numeric">25.0%</span> <span class="muted small">slow</span>');
    expect(out).toContain('aria-label="OpenZCAD Beta: Fast 75.0%, Slow 25.0%"');
    // Nothing measured is neither fast nor 0% slow.
    expect(out).toContain('aria-label="OpenFEA: no data"');
    expect(out).toContain('<span class="numeric">—</span> <span class="muted small">slow</span>');
    expect(out).toContain('<td>OpenZCAD Beta</td><td class="numeric">30</td><td class="numeric">10</td><td class="numeric">40</td>');
  });
});

describe("RankBars", () => {
  const items = [
    { label: "Edit", value: 6 },
    { label: "Create", value: 3 },
    { label: "Mesh", value: 1 },
  ];
  it("keeps the rest one press away, with shares of the whole list", () => {
    const [shown, rest] = html(<RankBars items={items} share limit={2} rest="All 3 kinds" />).split("<details");
    expect(shown).toContain("60.0%");
    expect(shown).toContain("30.0%");
    expect(shown).not.toContain("Mesh");
    expect(rest).toContain("<summary>All 3 kinds</summary>");
    expect(rest).toContain("10.0%");
  });
  it("shows everything, without shares, unless asked", () => {
    const out = html(<RankBars items={items} />);
    expect(out).toContain("Mesh");
    expect(out).not.toContain("<details");
    expect(out).not.toContain("%<");
  });
});

describe("HeaderActions", () => {
  it("renders in place when no page header slot is provided", () => {
    expect(html(<HeaderActions><button type="button">Refresh</button></HeaderActions>)).toBe(
      '<button type="button">Refresh</button>',
    );
    expect(
      html(
        <PageActions.Provider value={null}>
          <HeaderActions>
            <span>Updated</span>
          </HeaderActions>
        </PageActions.Provider>,
      ),
    ).toBe("<span>Updated</span>");
  });
});

describe("Skeleton", () => {
  it("announces what is loading", () => {
    const out = html(<Skeleton label="Loading analytics…" />);
    expect(out).toContain('role="status"');
    expect(out).toContain('aria-label="Loading analytics…"');
  });
});

describe("CoverageTable", () => {
  it("renders the analytics retention heartbeat as a row", () => {
    const out = html(
      <CoverageTable
        coverage={[
          {
            source: RETENTION_SOURCE,
            status: "ok",
            message: "Deleted 3 expired daily rows.",
            checkedAt: "2026-11-12T03:10:00.000Z",
            lastSuccess: "2026-11-12T03:10:00.000Z",
          },
          {
            source: "Billing",
            status: "unavailable",
            message: "Token lacks billing read.",
            checkedAt: "2026-11-12T03:10:00.000Z",
            lastSuccess: null,
          },
        ]}
      />,
    );
    expect(RETENTION_SOURCE).toBe("Analytics retention");
    expect(out).toContain("Analytics retention");
    expect(out).toContain("Deleted 3 expired daily rows.");
    expect(out).toMatch(/Nov 12, 2026,? 03:10/);
    // A failing source is highlighted and shows it never succeeded.
    expect(out).toContain("Never");
    expect(out).toContain('<td class="warn-text">Unavailable</td>');
    // A healthy heartbeat is not highlighted.
    expect(out).toContain("<td>Analytics retention</td><td>OK</td>");
    // Problems come first, whatever order the sources arrive in.
    expect(out).toMatch(/aria-sort="descending"[^>]*><button[^>]*>Status/);
    expect(out.indexOf("Token lacks billing read.")).toBeLessThan(out.indexOf("Deleted 3 expired daily rows."));
  });
});

const now = new Date("2026-11-13T12:00:00Z");
const load = (app: string, from = "2026-11-01"): Loaded => {
  const range = { app, from, to: "2026-11-13" };
  return {
    basic: demoStats({ ...range, level: "basic" }, now),
    optional: demoStats({ ...range, level: "optional" }, now),
  };
};
const APPS = Object.keys(APP_NAMES) as BuiltinApp[];
/** The first table of a page: its headings, and the cells of each row by app name. */
function comparison(out: string) {
  const text = (cell: string) => cell.split(/<[^>]+>/).join(""),
    table = out.slice(out.indexOf("<table>"), out.indexOf("</table>")),
    cells = (row: string) => [...row.matchAll(/<t[hd][^>]*>(.*?)<\/t[hd]>/g)].map((m) => text(m[1]!)),
    [head, ...rows] = [...table.matchAll(/<tr>(.*?)<\/tr>/g)].map((m) => cells(m[1]!));
  return {
    columns: head!,
    order: rows.map((r) => r[0]!),
    of: (app: BuiltinApp, column: string) => rows.find((r) => r[0] === APP_NAMES[app])![head!.indexOf(column)],
  };
}
/** The titles of a page's panels. */
const panels = (out: string) => [...out.matchAll(/<h2[^>]*>([^<]+)</g)].map((m) => m[1]);
/** The key figures of one app's page, as label: value. */
const figures = (out: string) =>
  Object.fromEntries(
    [...out.matchAll(/class="an-metric-label">([^<]+)<\/span><strong class="an-metric-value">([^<]+)</g)].map((m) => [m[1], m[2]]),
  );

describe("all apps", () => {
  const pages = {
    Usage: (props: { onApp?: (id: string) => void }) => <Usage data={load("all")} app="all" {...props} />,
    Performance: (props: { onApp?: (id: string) => void }) => <Performance data={load("all")} app="all" {...props} />,
    Storage: (props: { onApp?: (id: string) => void }) => <Storage data={load("all")} app="all" {...props} />,
  };
  it("starts every page with a table of one row per app", () => {
    for (const page of Object.values(pages)) {
      const out = html(page({}));
      expect([...comparison(out).order].sort()).toEqual(Object.values(APP_NAMES).sort());
      // Nothing comes before it but the level of its figures.
      expect(out.indexOf("<section")).toBe(out.indexOf('<section class="panel pd-compare"'));
      expect(out).not.toContain("N/A");
    }
  });
  it("opens an app from its row only where the page can do so", () => {
    for (const page of Object.values(pages)) {
      expect(html(page({ onApp: () => {} }))).toContain('<button type="button">OpenZCAD Stable</button>');
      expect(html(page({}))).not.toContain('<button type="button">OpenZCAD Stable</button>');
    }
  });
  it("keeps OpenZCAD Beta and Stable apart, each with the figures of its own page", () => {
    const usage = comparison(html(pages.Usage({}))),
      performance = comparison(html(pages.Performance({}))),
      storage = comparison(html(pages.Storage({})));
    for (const app of ["openzcad", "openzcad-stable"] as const) {
      const used = figures(html(<Usage data={load(app)} app={app} />)),
        served = figures(html(<Performance data={load(app)} app={app} />)),
        stored = figures(html(<Storage data={load(app)} app={app} />));
      expect(usage.of(app, "Exports")).toBe(used["Exports completed"]);
      for (const column of ["Workspaces opened", "All cloud accounts", "Cloud projects"])
        expect(usage.of(app, column)).toBe(used[column]);
      for (const column of ["API requests", "Error rate", "Under 100 ms", "1 s or more"])
        expect(performance.of(app, column)).toBe(served[column]);
      for (const column of ["Stored in the cloud", "Cloud projects"]) expect(storage.of(app, column)).toBe(stored[column]);
    }
    for (const column of ["Workspaces opened", "All cloud accounts", "Cloud projects"])
      expect(usage.of("openzcad", column)).not.toBe(usage.of("openzcad-stable", column));
    expect(storage.of("openzcad", "Stored in the cloud")).not.toBe(storage.of("openzcad-stable", "Stored in the cloud"));
  });
  it("shows a dash where an app has no such figure, and zero where it has none yet", () => {
    const data = load("all"),
      quiet = { ...data, optional: { ...data.optional, rows: data.optional.rows.filter((r) => r.event !== "solver_completed") } };
    const table = comparison(html(<Usage data={quiet} app="all" />));
    expect(APPS.map((app) => table.of(app, "Solver runs"))).toEqual(["—", "—", "0", "—"]);
    expect(APPS.map((app) => table.of(app, "Lattices") === "—")).toEqual([true, true, true, false]);
    expect(APPS.map((app) => table.of(app, "All cloud accounts") === "—")).toEqual([false, false, true, true]);
    const storage = comparison(html(pages.Storage({})));
    expect(APPS.map((app) => storage.of(app, "Uploads") === "—")).toEqual([false, false, false, true]);
    expect(APPS.map((app) => storage.of(app, "Saves") === "—")).toEqual([false, false, false, false]);
  });
  it("sorts by the column in the address, apps without the figure last", () => {
    const order = (search: string, page: ReactElement) => {
      at(search);
      return comparison(html(page)).order;
    };
    // Most used first, unless asked otherwise.
    expect(order("", pages.Usage({}))).toEqual(["OpenZCAD Stable", "OpenZCAD Beta", "OpenFEA", "OpenLattice3D"]);
    expect(order("?sort=app.asc", pages.Usage({}))).toEqual(["OpenFEA", "OpenLattice3D", "OpenZCAD Beta", "OpenZCAD Stable"]);
    expect(order("?sort=accounts.asc", pages.Usage({})).slice(0, 2)).toEqual(["OpenZCAD Beta", "OpenZCAD Stable"]);
    expect(order("?sort=accounts.desc", pages.Usage({})).slice(0, 2)).toEqual(["OpenZCAD Stable", "OpenZCAD Beta"]);
    expect(order("?sort=lattices.asc", pages.Usage({}))[0]).toBe("OpenLattice3D");
    expect(order("?sort=errors.desc", pages.Performance({}))[0]).toBe("OpenZCAD Beta");
    expect(order("?sort=slow.desc", pages.Performance({}))[0]).toBe("OpenFEA");
    expect(order("?sort=uploads.asc", pages.Storage({})).at(-1)).toBe("OpenLattice3D");
    // A column of another page is not one of this table.
    expect(order("?sort=stored.asc", pages.Usage({}))[0]).toBe("OpenZCAD Stable");
  });
  it("says which column is sorted, on real buttons", () => {
    at("?sort=slow.asc");
    const out = html(pages.Performance({}));
    expect(out).toMatch(/aria-sort="ascending"[^>]*><button type="button"[^>]*>1 s or more</);
    // The table of slow operations keeps its own order.
    expect(out.match(/aria-sort=/g)).toHaveLength(2);
  });
  it("charts one measure with a line per app that has it", () => {
    const lines = (search: string) => {
      at(search);
      return html(pages.Usage({})).match(/aria-label="[^"]* per day by app\. [^"]*"/)![0];
    };
    expect(lines("")).toContain("Workspaces opened per day by app");
    for (const name of Object.values(APP_NAMES)) expect(lines("")).toContain(`${name} from`);
    expect(lines("?metric=accounts")).toContain("All cloud accounts per day by app");
    expect(lines("?metric=accounts")).not.toContain("OpenFEA from");
  });
  it("tells figures of everyone from those of people who opted in", () => {
    const out = html(pages.Usage({}));
    expect(out).toContain("All cloud accounts covers everyone with an account.");
    expect(out).toContain("Detailed · opted-in");
    const performance = html(pages.Performance({}));
    expect(performance.indexOf("Basic · all visitors")).toBeLessThan(performance.indexOf("<table>"));
    expect(performance.indexOf("Detailed · opted-in")).toBeGreaterThan(performance.indexOf("Slow operations"));
  });
  it("leaves out the trend and the chart of a single day", () => {
    const data = load("all", "2026-11-13"),
      out = html(<Performance data={data} app="all" />);
    expect(comparison(out).columns).not.toContain("Trend");
    expect(out).not.toContain("Per day");
    expect(comparison(html(pages.Performance({}))).columns).toContain("Trend");
  });
  it("tells a range without errors from one without requests", () => {
    const only = (app: string, keep: (event: string) => boolean) => {
        const data = load(app);
        return html(<Performance data={{ ...data, basic: { ...data.basic, rows: data.basic.rows.filter((r) => keep(r.event)) } }} app={app} />);
      },
      quiet = (event: string) => event !== "api_error";
    at("?metric=errors");
    for (const app of ["all", "openfea"]) {
      expect(only(app, quiet)).toContain("No server errors in this range.");
      expect(only(app, () => false)).toContain("No requests in this range.");
      expect(only(app, () => true)).not.toMatch(/No (server errors|requests) in this range/);
    }
  });
});

// ADR 0001 Option B: OpenLattice3D sends a subset. A page has only what its app sends.
describe("one app", () => {
  const nothingMissing = (out: string) => {
    for (const text of ["N/A", "only</span>", "panel-na", "not sent by"]) expect(out).not.toContain(text);
    expect(out).not.toContain("pd-compare");
  };
  it("shows on Usage only what the app sends", () => {
    const usage = (app: string) => {
      const out = html(<Usage data={load(app)} app={app} />);
      nothingMissing(out);
      return { panels: panels(out), figures: Object.keys(figures(out)) };
    };
    for (const app of ["openzcad", "openzcad-stable"])
      expect(usage(app)).toEqual({
        panels: ["Account activity", "Parts per saved model", "Top CAD operations", "What people work on", "Model library"],
        figures: [
          "All cloud accounts",
          "Signed-in accounts",
          "Workspace sessions",
          "Opted-in accounts",
          "Cloud projects",
          "Workspaces opened",
          "Exports completed",
        ],
      });
    expect(usage("openfea")).toEqual({
      panels: ["Simulation workflow", "What people work on", "Parts per saved model"],
      figures: ["Workspace sessions", "Workspaces opened", "Solver runs completed", "Exports completed", "Features used"],
    });
    expect(usage("openlattice3d")).toEqual({
      panels: ["What people work on", "Unit cells per generated lattice"],
      figures: ["Workspace sessions", "Workspaces opened", "Lattices generated", "Exports completed"],
    });
  });
  it("separates library actions by model, channel and range", () => {
    const data = load("openzcad");
    const day = data.optional.rows[0]!.day;
    data.optional = { ...data.optional, rows: [
      { day, app: "openzcad", level: "optional", event: "library_custom_export", bucket: "rack", count: 37 },
      { day, app: "openzcad-stable", level: "optional", event: "library_custom_export", bucket: "rack", count: 41 },
    ] };
    const output = html(<Usage data={data} app="openzcad" />);
    // The shared table style pins row headings during horizontal scrolling.
    expect(output).toMatch(/class="table-scroll pd-shares"[^>]*aria-label="Model library activity"/);
    const table = output.split("Model library activity").at(-1)!;
    expect(table).toContain('<th scope="row">Custom hammer holder</th>');
    expect(table).toContain("Edited exports");
    expect(table).toContain("Custom hammer holder");
    expect(table).toContain(">37</td>");
    expect(table).not.toContain(">41</td>");
    expect(html(<Usage data={data} app="openfea" />)).not.toContain("Model library");
  });
  it("lists only the kinds of work an app can send", () => {
    const out = html(<Usage data={load("openlattice3d")} app="openlattice3d" />);
    expect(out).toContain('<span class="rank-label">Create</span>');
    for (const kind of ["Edit", "Mesh", "Solve"]) expect(out).not.toContain(`<span class="rank-label">${kind}</span>`);
    expect(out).toContain("≥100k");
    // An app that lists its own events can send a kind that is new to Glimpse.
    const data = load("openlattice3d"),
      day = data.optional.rows[0]!.day;
    data.optional = { ...data.optional, rows: [{ day, app: "openlattice3d", level: "optional", event: "feature_category", bucket: "create", count: 10 }, { day, app: "openlattice3d", level: "optional", event: "feature_category", bucket: "repair", count: 30 }] };
    const more = html(<Usage data={data} app="openlattice3d" />);
    expect(more).toContain('<span class="rank-label">Repair</span>');
    expect(more).toContain("40 uses");
    expect(more).toContain("75.0%");
  });
  it("shows on Performance only the operations an app times", () => {
    const operations = (app: string) => {
      const out = html(<SlowOperations data={load(app)} app={app} />);
      return ["Cloud saves", "Exports", "Meshing", "Solving", "In-app operations"].filter((name) => out.includes(`<td>${name}</td>`));
    };
    expect(operations("openlattice3d")).toEqual(["Exports", "In-app operations"]);
    expect(operations("openzcad")).toEqual(["Cloud saves", "Exports", "In-app operations"]);
    expect(operations("openfea")).toEqual(["Cloud saves", "Exports", "Meshing", "Solving", "In-app operations"]);
    const page = html(<Performance data={load("openlattice3d")} app="openlattice3d" />);
    nothingMissing(page);
    expect(page).toContain("Slow operations");
    expect(page).not.toContain("OpenZCAD");
  });
  it("shows on Storage what is kept in the cloud, or the sizes that were saved", () => {
    const storage = (app: string) => {
      const out = html(<Storage data={load(app)} app={app} />);
      nothingMissing(out);
      return { panels: panels(out), figures: Object.keys(figures(out)), history: out.includes("Every daily snapshot") };
    };
    for (const app of ["openzcad", "openzcad-stable"])
      expect(storage(app)).toEqual({
        panels: ["Cloud project sizes", "Size of saves and transfers"],
        figures: ["Stored in the cloud", "Project data", "Cloud projects", "Opted-in accounts", "Saved revisions"],
        history: true,
      });
    expect(storage("openfea")).toEqual({
      panels: ["Size of saves and transfers"],
      figures: ["Projects saved", "Uploads", "Downloads"],
      history: false,
    });
    expect(storage("openlattice3d")).toEqual({
      panels: ["Size of saved projects"],
      figures: ["Projects saved"],
      history: false,
    });
  });
  it("charts the figure in the address, else the first one", () => {
    const pressed = (search: string) => {
      at(search);
      return html(<Usage data={load("openzcad")} app="openzcad" />).match(/aria-pressed="true"[^>]*><span class="an-metric-label">([^<]+)/)![1];
    };
    expect(pressed("")).toBe("All cloud accounts");
    expect(pressed("?metric=opened")).toBe("Workspaces opened");
    // Lattices are not a figure of OpenZCAD.
    expect(pressed("?metric=lattices")).toBe("All cloud accounts");
  });
  it("shows figures without a chart for a single day", () => {
    const out = html(<Performance data={load("openfea", "2026-11-13")} app="openfea" />);
    expect(Object.keys(figures(out))).toHaveLength(4);
    expect(out).not.toContain("aria-pressed");
    expect(out).not.toContain("an-chart");
  });
  it("never counts another app's rows, even when they are loaded", () => {
    const own = html(<Usage data={load("openzcad-stable")} app="openzcad-stable" />);
    expect(html(<Usage data={load("all")} app="openzcad-stable" />)).toBe(own);
    expect(html(<Storage data={load("all")} app="openzcad" />)).toBe(html(<Storage data={load("openzcad")} app="openzcad" />));
    expect(html(<SlowOperations data={load("all")} app="openzcad" />)).toBe(
      html(<SlowOperations data={load("openzcad")} app="openzcad" />),
    );
  });
});

describe("accounts of OpenZCAD", () => {
  it("keeps all accounts apart from opted-in accounts, each under its level", () => {
    const { basic, optional } = load("openzcad-stable"),
      out = html(<Usage app="openzcad-stable" data={{ basic, optional }} />);
    // The figures come before the chart that they drive.
    const [everyone, optedIn] = out.slice(0, out.indexOf("<figure")).split("Detailed · opted-in");
    expect(everyone).toContain("Basic · all visitors");
    for (const name of ["All cloud accounts", "Signed-in accounts", "Workspace sessions"]) {
      expect(everyone).toContain(name);
      expect(optedIn).not.toContain(name);
    }
    for (const name of ["Opted-in accounts", "Cloud projects", "Workspaces opened"]) {
      expect(optedIn).toContain(name);
      expect(everyone).not.toContain(name);
    }
    const last = basic.adoption!.at(-1)!;
    expect(figures(out)["All cloud accounts"]).toBe(String(last.accounts));
    expect(figures(out)["Opted-in accounts"]).toBe(String(optional.census[0]!.accounts));
  });
  it("compares app starts of every app, and shows none received as missing", () => {
    const data = load("all"),
      row = { day: data.basic.range.from, app: "openfea", level: "basic", event: "workspace_session", bucket: "none", count: 4321 } as const;
    at("?metric=sessions");
    const out = html(<Usage data={{ ...data, basic: { ...data.basic, rows: [row] } }} app="all" />),
      table = comparison(out),
      chart = out.match(/aria-label="Workspace sessions per day by app\. [^"]*"/)![0];
    expect(table.of("openfea", "Workspace sessions")).toBe("4,321");
    expect(chart).toContain("OpenFEA from");
    for (const app of ["openzcad", "openzcad-stable", "openlattice3d"] as const) {
      expect(table.of(app, "Workspace sessions")).toBe("—");
      expect(chart).not.toContain(`${APP_NAMES[app]} from`);
    }
  });
  it("tells sessions that were never sent from a count of zero", () => {
    const { basic, optional } = load("openzcad"),
      out = html(<Usage app="openzcad" data={{ basic: { ...basic, rows: [] }, optional }} />);
    expect(figures(out)["Workspace sessions"]).toBe("—");
    expect(out).toContain("No app starts received");
  });
  it("says that no snapshot arrived instead of showing zero", () => {
    const { basic, optional } = load("openzcad"),
      data = { basic: { ...basic, adoption: [] }, optional: { ...optional, census: [] } },
      usage = html(<Usage app="openzcad" data={data} />),
      storage = html(<Storage app="openzcad" data={data} />);
    expect(figures(usage)).toMatchObject({ "All cloud accounts": "—", "Opted-in accounts": "—", "Cloud projects": "—" });
    expect(usage).toContain("No snapshot received");
    expect(panels(usage)).not.toContain("Account activity");
    expect(figures(storage)).toMatchObject({ "Stored in the cloud": "—", "Saved revisions": "—" });
    expect(storage).toContain("No snapshot received in this range.");
    // The other release has snapshots, and they are not shown for this one.
    const both = load("all"),
      stableOnly = { ...both.optional, census: both.optional.census.filter((r) => r.app === "openzcad-stable") };
    expect(figures(html(<Storage app="openzcad" data={{ ...both, optional: stableOnly }} />))["Stored in the cloud"]).toBe("—");
  });
  it("passes on a pending migration of account activity", () => {
    const { basic, optional } = load("openzcad"),
      census = optional.census.map(({ active7d: _a, active30d: _b, idle90d: _c, ...row }) => row),
      out = html(
        <Usage app="openzcad" data={{ basic, optional: { ...optional, census, pendingMigrations: ["0005_census_activity.sql"] } }} />,
      );
    expect(out).toContain("Glimpse migration 0005 not applied");
  });
});

describe("Home without the app registry", () => {
  it("shows the health of each app in scope, the worst first", () => {
    const { basic, optional } = load("all"),
      failing = basic.rows.map((r) => (r.app === "openzcad-stable" && r.event === "api_error" ? { ...r, count: r.count * 50 } : r)),
      out = html(<Home data={{ basic: { ...basic, rows: failing }, optional }} app="all" navigate={() => {}} />);
    expect(comparison(out).order).toEqual(["OpenZCAD Stable", "OpenZCAD Beta", "OpenFEA", "OpenLattice3D"]);
    expect(comparison(out).of("openzcad-stable", "Health")).toBe("Failing");
    expect(comparison(out).of("openzcad", "Health")).toBe("Healthy");
    expect(out).toContain("Needs attention");
    const one = html(<Home data={load("openfea")} app="openfea" navigate={() => {}} />);
    expect(comparison(one).order).toEqual(["OpenFEA"]);
  });
  it("names the app of an issue for both OpenZCAD apps, and none for other apps", () => {
    const issue = (app: string) => ({
      id: `github:${app}`,
      app,
      title: "TypeError",
      severity: "critical",
      status: "open",
      category: "error",
      service: "",
      occurrences: 3,
      last_seen: new Date().toISOString(),
    });
    const list = { issues: ["openzcad", "openzcad-stable", "docs"].map(issue) } as unknown as Parameters<typeof issueAttention>[0];
    expect(issueAttention(list).map((i) => i.app)).toEqual(["openzcad", "openzcad-stable", undefined]);
    expect(issueAttention(null)).toEqual([]);
  });
});

describe("DailySpend", () => {
  const charge = (day: string, family: string, cost: number) =>
    ({ start: `${day}T00:00:00Z`, family, cost }) as Parameters<typeof DailySpend>[0]["charges"][number];
  const days = (n: number) =>
    Array.from({ length: n }, (_, i) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10));

  it("drops column gaps on long ranges so the plot never overflows", () => {
    const long = html(<DailySpend currency="USD" charges={days(200).map((d) => charge(d, "D1", 1e6))} />);
    expect(long).toContain('class="cf-spend-plot" aria-hidden="true" style="gap:0"');
    const month = html(<DailySpend currency="USD" charges={days(30).map((d) => charge(d, "D1", 1e6))} />);
    expect(month).toContain('style="gap:3px"');
  });

  it("keeps room for every charged product on a small day", () => {
    const out = html(
      <DailySpend
        currency="USD"
        charges={[
          charge("2026-01-01", "Workers", 100e6),
          charge("2026-01-02", "D1", 0.25e6),
          charge("2026-01-02", "R2", 0.25e6),
          charge("2026-01-02", "Workers", 0.25e6),
        ]}
      />,
    );
    // Three 1px segments and two 1px gaps.
    expect(out).toContain("min-height:5px");
    // The day readout appears only while pointing at a column.
    expect(out).not.toContain("cf-spend-tip");
  });

  it("keeps the place of a day without billing, and its cells apart from zero", () => {
    const out = html(<DailySpend currency="USD" from="2026-01-01" to="2026-01-04" charges={[charge("2026-01-01", "D1", 1e6), charge("2026-01-03", "R2", 2e6)]} />);
    expect(out.match(/class="cf-spend-col"/g)).toHaveLength(4);
    expect(out.match(/class="cf-spend-stack"/g)).toHaveLength(2);
    // January 1 had billing but none for R2; January 2 had none at all.
    expect(out).toContain('<td class="numeric">$0.00</td><td class="numeric">$1.00</td><td class="numeric">$1.00</td>');
    expect(out).toContain('<td class="numeric">—</td><td class="numeric">—</td><td class="numeric">—</td>');
  });

  it("keeps a product's colour when others are filtered out, and puts the smallest together", () => {
    const products = ["A", "B", "C", "D", "E", "F", "G", "H"],
      out = html(<DailySpend currency="USD" products={products} charges={[charge("2026-01-01", "B", 1e6), charge("2026-01-01", "G", 1e6), charge("2026-01-01", "H", 1e6)]} />);
    expect(out).toContain('<span class="swatch cf-series-1"></span>B');
    expect(out).toContain('<span class="swatch cf-series-6"></span>Other products');
    expect(out).toContain('<td class="numeric">$1.00</td><td class="numeric">$2.00</td><td class="numeric">$3.00</td>');
  });
});
