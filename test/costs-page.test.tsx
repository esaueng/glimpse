// @vitest-environment node
// The Costs page for the app chosen in the switcher, from demo data, as static HTML.
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CloudflareData } from "../src/cloudflare/model";
import { Costs } from "../web/cloudflare/CloudflarePage";
import { cloudflareDemo } from "../web/cloudflare-demo";
import { builtinApps } from "../web/shell/nav";

const demo = cloudflareDemo(),
  apps = [...builtinApps, { ...builtinApps[0]!, id: "field-guide", name: "Field Guide", builtin: false }];
beforeEach(() => vi.stubGlobal("location", { search: "" }));
afterEach(() => vi.unstubAllGlobals());

const page = (app: string, search = "", data: CloudflareData = demo) => {
  vi.stubGlobal("location", { search });
  return renderToStaticMarkup(<Costs data={data} scope={{ app, apps, onApp: () => {} }} save={async () => {}} refresh={null} />);
};
/** The groups table's rows, in order. */
const rows = (out: string) => [...out.matchAll(/title="Show only ([^"]+)"/g)].map((m) => m[1]);
const headings = (out: string) => [...out.matchAll(/<(?:h2|summary)>([^<]+)/g)].map((m) => m[1]);

describe("Costs of all apps", () => {
  it("starts with the figures and the chart, then the groups by cost, and keeps rare things at the end", () => {
    const out = page("all");
    expect([...out.matchAll(/tile-label">([^<]+)/g)].map((m) => m[1])).toEqual(expect.arrayContaining(["Usage cost", "Subscriptions"]));
    expect(headings(out)).toEqual(["Data table · UTC", "Apps and cost groups", "Products", "Resources", "Subscriptions", "Budget and cost groups", "Data sources"]);
    expect(rows(out)).toHaveLength(demo.apps.length);
    expect(rows(out)[0]).toBe("OpenZCAD Stable");
    expect(out).toContain("Billed by Cloudflare");
  });

  it("orders the groups as the link says", () => {
    const sorted = demo.apps.map((a) => a.name).sort((a, b) => a.localeCompare(b));
    expect(rows(page("all", "?sort=name.asc"))).toEqual(sorted);
    expect(rows(page("all", "?sort=name.desc"))).toEqual(sorted.reverse());
  });

  it("applies visibility and products from the link", () => {
    const out = page("all", "?cf_visibility=private&cf_product=D1");
    expect(rows(out)).toEqual(["Internal status"]);
    expect(out).toContain("Usage cost, estimated");
    expect(out).not.toContain("Workers Standard requests");
  });

  it("does not offer to edit the groups that are always there", () => {
    const out = page("all");
    expect(out).toContain('Edit<span class="sr-only"> OpenFEA</span>');
    for (const name of ["Unassigned", "Shared infrastructure"]) expect(out).not.toContain(`Edit<span class="sr-only"> ${name}</span>`);
  });

  it("puts a failing source on top and names its place", () => {
    const failing = { ...demo, coverage: demo.coverage.map((c) => (c.source === "Billing" ? { ...c, status: "unavailable" as const, message: "Permission unavailable." } : c)) },
      out = page("all", "", failing);
    expect(out.indexOf("Billing: Permission unavailable.")).toBeLessThan(out.indexOf("Usage cost"));
    expect(out).toContain("Show data sources");
    expect(page("all")).not.toContain("Show data sources");
  });
});

describe("Costs of one app", () => {
  it("shows Beta its own group as an estimate, without other groups or account fees", () => {
    const out = page("openzcad");
    expect(rows(out)).toEqual([]);
    expect(out).toContain("Usage cost, estimated");
    expect(out).toContain("Estimated from measured usage");
    expect(out).toContain("Edit OpenZCAD Beta");
    expect(headings(out)).toEqual(["Data table · UTC", "Products", "Resources", "Budget and name", "Data sources"]);
    expect(out).toContain("OpenZCAD Beta · sample Worker");
    expect(out).not.toContain("OpenZCAD Stable · sample Worker");
  });

  it("shows a cost group without an app from its link", () => {
    const out = page("all", "?cf_app=shared");
    expect(rows(out)).toEqual([]);
    expect(out).toContain("Shared infrastructure · sample Worker");
    expect(out).toContain('aria-label="Cost group is Shared infrastructure. Change filter"');
  });

  it("says when an app has no costs of its own, with a way to all of them", () => {
    const out = page("field-guide");
    expect(out).toContain("No costs for Field Guide");
    expect(out).toContain("Show all costs");
    expect(out).not.toContain("$");
  });
});
