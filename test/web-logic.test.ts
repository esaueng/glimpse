// @vitest-environment node
// Pure display logic behind the dashboard: report parsing, Cloudflare URL
// filters and unit formatting.
import { afterEach, describe, expect, it, vi } from "vitest";
import { writeSearch } from "../web/hooks";
import { readReport } from "../web/ReportInspector";
import { allocate, type Charge, type CloudflareData } from "../src/cloudflare/model";
import { costFields } from "../web/cloudflare/CostFilters";
import {
  appOfGroup,
  currencyOptions,
  defaultFilters,
  filterSearch,
  fromActive,
  groupOfApp,
  placeOfGroup,
  productOptions,
  readFilters,
  sameFilters,
  sanitizeFilters,
  selectedDates,
  toActive,
} from "../web/cloudflare/filters";
import {
  formatAxisMoney,
  formatDuration,
  formatMoney,
  formatQuantity,
  formatUsage,
  isCurrency,
} from "../web/cloudflare/format";
import { sortKeys } from "../web/cloudflare/groups";
import { datesProblem, periodChoices } from "../web/cloudflare/PeriodPicker";
import { budgetSpend, matchesProduct, monthlySubscriptions, shareOfCharges, shownAlerts, totalCost, usageByGroup } from "../web/cloudflare/usage";
import { cloudflareDemo } from "../web/cloudflare-demo";
import { builtinApps } from "../web/shell/nav";
import { readSort, sortRows } from "../web/table";

describe("readReport", () => {
  const valid = JSON.stringify({
    schema: 2,
    app: "openfea",
    rows: [{ event: "error_mesh", bucket: "none", count: 7 }],
  });

  it("accepts a Glimpse v2 report", () => {
    const result = readReport(valid);
    expect("report" in result && result.report.app).toBe("openfea");
  });

  it("says how many rows it left out", () => {
    const result = readReport(
      JSON.stringify({
        schema: 2,
        app: "openfea",
        rows: [
          { event: "error_mesh", bucket: "none", count: 7 },
          { event: "from_a_newer_app", bucket: "none", count: 1 },
        ],
      }),
    );
    expect(result).toMatchObject({ skipped: 1 });
    expect("report" in result && result.report.rows).toHaveLength(1);
  });

  it("describes empty input", () => {
    for (const text of ["", "   \n\t"]) {
      const result = readReport(text);
      expect("error" in result && result.error).toMatch(/this one is empty/);
    }
  });

  it("describes JSON syntax errors separately", () => {
    const result = readReport("{bad json");
    expect("error" in result && result.error).toMatch(
      /^Report rejected: this is not valid JSON.*Check that the whole file was pasted\.$/,
    );
  });

  it("describes valid JSON that is not a report", () => {
    for (const text of ['{"schema":1}', "[]", "42", '{"schema":2,"app":"nope","rows":[]}']) {
      const result = readReport(text);
      expect("error" in result && result.error).toMatch(
        /the JSON is valid but is not a Glimpse v2 report/,
      );
    }
  });

  it("rejects oversized reports before parsing", () => {
    const result = readReport(`"${"x".repeat(65536)}"`);
    expect("error" in result && result.error).toMatch(/maximum size is 64 KiB/);
  });
});

const ids = (...list: string[]) => list.map((id) => ({ id }));
describe("apps and their cost groups", () => {
  const apps = [...builtinApps, { ...builtinApps[0]!, id: "field-guide", name: "Field Guide" }];

  it("gives OpenZCAD Beta its own group once there is one, and the shared name before that", () => {
    expect(groupOfApp("openzcad", ids("openzcad", "openzcad-stable", "openzcad-beta"))).toBe("openzcad-beta");
    expect(groupOfApp("openzcad", ids("openzcad-stable", "openzcad-beta"))).toBe("openzcad-beta");
    expect(groupOfApp("openzcad", ids("openzcad", "openzcad-stable"))).toBe("openzcad");
    expect(groupOfApp("openzcad", ids("openzcad-stable"))).toBeNull();
  });

  it("gives OpenZCAD Stable only the group with its id", () => {
    expect(groupOfApp("openzcad-stable", ids("openzcad", "openzcad-stable"))).toBe("openzcad-stable");
    expect(groupOfApp("openzcad-stable", ids("openzcad", "openzcad-beta"))).toBeNull();
  });

  it("gives any other app the group with its id, and none when there is none", () => {
    expect(groupOfApp("openfea", ids("openfea", "shared"))).toBe("openfea");
    expect(groupOfApp("field-guide", ids("field-guide"))).toBe("field-guide");
    expect(groupOfApp("field-guide", ids("openfea", "shared", "unassigned"))).toBeNull();
  });

  it("finds the app of a group, and leaves an openzcad group beside Beta's own to nobody", () => {
    const both = ids("openzcad", "openzcad-beta", "openzcad-stable", "openfea", "shared", "unassigned", "custom:tools"),
      app = (group: string, groups = both) => appOfGroup(group, apps, groups)?.id ?? null;
    expect(app("openzcad-beta")).toBe("openzcad");
    expect(app("openzcad-stable")).toBe("openzcad-stable");
    expect(app("openzcad")).toBeNull();
    expect(app("openzcad", ids("openzcad", "openzcad-stable"))).toBe("openzcad");
    expect(app("openfea")).toBe("openfea");
    for (const group of ["shared", "unassigned", "custom:tools"]) expect(app(group)).toBeNull();
  });

  it("turns a link to an app's group into that app, and keeps other groups under all apps", () => {
    const groups = ids("openzcad", "openzcad-beta", "openfea", "shared");
    expect(placeOfGroup("openfea", "all", apps, groups)).toEqual({ app: "openfea", group: "all" });
    expect(placeOfGroup("openzcad-beta", "all", apps, groups)).toEqual({ app: "openzcad", group: "all" });
    // The cost group in a link is more specific than the app beside it.
    expect(placeOfGroup("openfea", "openlattice3d", apps, groups)).toEqual({ app: "openfea", group: "all" });
    expect(placeOfGroup("shared", "openfea", apps, groups)).toEqual({ app: "all", group: "shared" });
    expect(placeOfGroup("openzcad", "all", apps, groups)).toEqual({ app: "all", group: "openzcad" });
    expect(placeOfGroup("openzcad", "all", apps, ids("openzcad"))).toEqual({ app: "openzcad", group: "all" });
    expect(placeOfGroup("all", "openfea", apps, groups)).toEqual({ app: "openfea", group: "all" });
  });
});

describe("Cloudflare URL filters", () => {
  const now = new Date("2026-11-12T12:00:00Z"),
    data = cloudflareDemo(now),
    current = data.periods[0]!.start,
    previous = data.periods[1]!.start;

  it("reads cf_* parameters, one or several, and ignores the dashboard's own", () => {
    expect(readFilters("?view=cloudflare&app=openfea&range=7d")).toEqual(defaultFilters);
    // Links from when every filter was a menu with one value.
    expect(
      readFilters("?view=cloudflare&cf_app=shared&cf_visibility=private&cf_product=D1&cf_currency=EUR&cf_period=custom&cf_from=2026-10-01&cf_to=2026-10-31"),
    ).toEqual({
      app: "shared",
      visibility: ["private"],
      product: ["D1"],
      period: "custom",
      from: "2026-10-01",
      to: "2026-10-31",
      currency: "EUR",
    });
    expect(readFilters("?cf_product=D1&cf_product=R2&cf_product=D1&cf_visibility=all").product).toEqual(["D1", "R2"]);
    expect(readFilters("?cf_visibility=all")).toEqual(defaultFilters);
  });

  it("writes only what differs from the defaults and keeps everything else in the link", () => {
    const search = "?app=all&range=30d&view=cloudflare&sort=name.asc&cf_product=Workers&cf_currency=EUR";
    expect(filterSearch(defaultFilters, search)).toBe("?app=all&range=30d&view=costs&sort=name.asc");
    const filters = { ...defaultFilters, app: "shared", product: ["D1", "R2"], period: previous };
    expect(readFilters(filterSearch(filters, search))).toEqual(filters);
  });

  it("normalises values the loaded data cannot show", () => {
    const requested = readFilters(
      "?cf_currency=bogus&cf_app=nope&cf_visibility=secret&cf_visibility=toString&cf_product=Pages" +
        "&cf_period=1999-01-01T00:00:00.000Z&cf_from=2026-13-40&cf_to=bad",
    );
    const shown = sanitizeFilters(requested, data, now);
    expect(shown).toEqual(defaultFilters);
    expect(sameFilters(shown, requested)).toBe(false);
    // What is known stays when something beside it is not.
    expect(sanitizeFilters(readFilters("?cf_product=D1&cf_product=Pages"), data, now).product).toEqual(["D1"]);
  });

  it("rejects well-formed currencies with no data, and lowercase codes", () => {
    for (const currency of ["EUR", "usd", "<script>"])
      expect(sanitizeFilters({ ...defaultFilters, currency }, data, now).currency).toBe("USD");
  });

  it("keeps values present in the data", () => {
    const requested = {
      app: "sample-status",
      visibility: ["private", "unknown"],
      product: ["D1"],
      period: previous,
      from: "",
      to: "",
      currency: "USD",
    };
    const shown = sanitizeFilters(requested, data, now);
    expect(shown).toEqual(requested);
    expect(sameFilters(shown, requested)).toBe(true);
  });

  it("canonicalises the current period, and keeps custom dates only when they can be shown", () => {
    const dates = (over: Partial<typeof defaultFilters>) => {
      const { period, from, to } = sanitizeFilters({ ...defaultFilters, ...over }, data, now);
      return [period, from, to];
    };
    expect(dates({ period: current })).toEqual(["current", "", ""]);
    expect(dates({ period: "custom", from: "2026-10-05", to: "2026-11-02" })).toEqual(["custom", "2026-10-05", "2026-11-02"]);
    // The dates belong to custom only.
    expect(dates({ period: previous, from: "2026-10-05", to: "2026-11-02" })).toEqual([previous, "", ""]);
    for (const [from, to] of [["", ""], ["2026-11-02", "2026-10-05"], ["2026-11-01", "2026-11-13"], ["2025-01-01", "2026-11-01"]])
      expect(dates({ period: "custom", from, to })).toEqual(["current", "", ""]);
  });

  it("shows a billing period up to today, a past one in full, and 30 days without any", () => {
    expect(selectedDates(defaultFilters, data, now)).toEqual({ from: "2026-11-01", to: "2026-11-12", period: data.periods[0] });
    expect(selectedDates({ ...defaultFilters, period: previous }, data, now)).toMatchObject({ from: "2026-10-01", to: "2026-10-31" });
    expect(selectedDates(defaultFilters, { periods: [] }, now)).toEqual({ from: "2026-10-14", to: "2026-11-12", period: undefined });
    expect(selectedDates({ period: "custom", from: "2026-10-05", to: "2026-11-02" }, data, now).period).toBeUndefined();
  });

  it("offers the current period by name and earlier ones by date", () => {
    expect(periodChoices(data, now).map((c) => c.value)).toEqual(["current", previous]);
    expect(periodChoices(data, now)[0]!.label).toBe("This billing period");
    expect(periodChoices({ periods: [] }, now)).toEqual([{ value: "current", label: "Past 30 days", dates: undefined }]);
    expect(datesProblem("2026-10-05", "2026-11-02", now)).toBe("");
    expect(datesProblem("", "2026-11-02", now)).toMatch(/both/);
    expect(datesProblem("2026-11-02", "2026-10-05", now)).toMatch(/before/);
    expect(datesProblem("2026-11-02", "2026-11-13", now)).toMatch(/today/);
    expect(datesProblem("2025-01-01", "2026-11-02", now)).toMatch(/400/);
  });

  it("goes to the filter control and back", () => {
    const filters = { ...defaultFilters, app: "shared", visibility: ["public"], product: ["D1", "R2"], currency: "EUR", period: previous };
    expect(toActive(defaultFilters)).toEqual([]);
    expect({ ...filters, ...fromActive(toActive(filters)) }).toEqual(filters);
    expect({ ...filters, ...fromActive([]) }).toEqual({ ...defaultFilters, period: previous });
  });

  it("offers only the fields that change something", () => {
    const fields = (app: string, group: string | null, of = data) => costFields(of, builtinApps, app, group).map((f) => f.id);
    expect(fields("all", null)).toEqual(["app", "visibility", "product"]);
    expect(fields("all", "shared")).toEqual(["app", "product"]);
    expect(fields("openfea", "openfea")).toEqual(["product"]);
    const euro: CloudflareData = { ...data, subscriptions: [{ ...data.subscriptions[0]!, id: "eu", currency: "EUR" }] };
    expect(currencyOptions(euro)).toEqual(["USD", "EUR"]);
    expect(fields("all", null, euro)).toContain("currency");
    // Apps are chosen in the switcher, so only groups without one are listed.
    expect(costFields(data, builtinApps, "all", null)[0]!.options).toEqual([
      { value: "sample-status", label: "Internal status" },
      { value: "shared", label: "Shared infrastructure" },
      { value: "unassigned", label: "Unassigned" },
    ]);
  });
});

describe("costs of a part of the account", () => {
  const now = new Date("2026-11-12T12:00:00Z"),
    data = cloudflareDemo(now),
    groups = data.apps.map((a) => a.id);

  it("has separate demo groups for OpenZCAD Beta and Stable, with shared and unassigned costs", () => {
    const allocation = allocate(data.charges, data.usage, data.resources);
    for (const id of ["openzcad-beta", "openzcad-stable", "shared", "unassigned"]) expect(allocation.get(id)).toBeGreaterThan(0);
    expect(groups).not.toContain("openzcad");
  });

  it("splits charges day by day into exactly what each group is allocated", () => {
    const allocation = allocate(data.charges, data.usage, data.resources),
      share = (...of: string[]) => shareOfCharges(new Set(of), data.charges, data.usage, data.resources);
    for (const id of groups) expect(totalCost(share(id))).toBe(allocation.get(id) ?? 0);
    expect(totalCost(share(...groups))).toBe(totalCost(data.charges));
    // A charge a group had no part in is left out.
    expect(share("openzcad-beta").some((c) => c.family === "Containers")).toBe(false);
  });

  it("keeps multi-day, unmeasured and credited charges in the split", () => {
    const base = data.charges.find((c) => c.family === "D1")!,
      charges: Charge[] = [
        { ...base, id: "week", start: "2026-11-01T00:00:00Z", end: "2026-11-08T00:00:00Z", cost: 7e6 },
        { ...base, id: "credit", cost: -1e6 },
        { ...base, id: "none", description: "Something else", cost: 3 },
      ],
      allocation = allocate(charges, data.usage, data.resources);
    for (const id of groups)
      expect(totalCost(shareOfCharges(new Set([id]), charges, data.usage, data.resources))).toBe(allocation.get(id) ?? 0);
  });

  it("counts budgets over the whole current period, whatever is shown", () => {
    const spend = budgetSpend(data, now)!,
      charges = data.charges.filter((c) => c.periodStart === data.periods[0]!.start);
    expect(spend.account).toBe(totalCost(charges));
    expect([...spend.groups.values()].reduce((a, b) => a + b, 0)).toBe(spend.account);
    expect(budgetSpend({ ...data, periods: [] }, now)).toBeNull();
  });

  it("adds up usage per group and tells none from zero", () => {
    const requests = usageByGroup("workerRequests", data.usage, data.resources);
    expect(requests.get("openzcad-stable")).toBeGreaterThan(requests.get("openzcad-beta")!);
    expect(requests.has("unassigned")).toBe(false);
  });

  it("turns yearly plans into a monthly amount, in one currency", () => {
    const plan = data.subscriptions[0]!,
      subscriptions = [plan, { ...plan, id: "y", amount: 120e6, frequency: "yearly" }, { ...plan, id: "e", currency: "EUR" }, { ...plan, id: "n", amount: null }];
    expect(monthlySubscriptions({ subscriptions }, "USD")).toBe(15e6);
  });

  it("matches a resource to any of the chosen products", () => {
    expect(matchesProduct("D1", [])).toBe(true);
    expect(matchesProduct("D1", ["R2", "D1"])).toBe(true);
    expect(matchesProduct("KV", ["Workers KV"])).toBe(true);
    expect(matchesProduct("Queues", ["Workers"])).toBe(false);
  });

  it("orders products by what they cost, so a filter does not change their colours", () => {
    const products = productOptions(data);
    expect(products[0]).toBe("Workers");
    expect([...products].sort()).toEqual(["Containers", "D1", "R2", "Workers"]);
  });
});

describe("cost alerts", () => {
  const now = new Date("2026-11-12T12:00:00Z"),
    data = { ...cloudflareDemo(now), budget: 1e6 },
    tight = { ...data, apps: data.apps.map((a) => (a.budget ? { ...a, budget: 1e6 } : a)) },
    failing = (...sources: string[]) => ({
      ...data,
      coverage: data.coverage.map((c) => (sources.includes(c.source) ? { ...c, status: "unavailable" as const, message: "Permission unavailable." } : c)),
    });

  it("leaves out the budgets of apps that are not shown, never the account's", () => {
    const about = (group: string | null) => shownAlerts(tight, group, now).alerts.map((a) => a.message.split(" has used")[0]);
    expect(about(null)).toEqual(expect.arrayContaining(["The Cloudflare account", "OpenZCAD Beta", "OpenZCAD Stable"]));
    expect(about("openzcad-beta")).toEqual(expect.arrayContaining(["The Cloudflare account", "OpenZCAD Beta"]));
    expect(about("openzcad-beta")).not.toContain("OpenZCAD Stable");
  });

  it("says one failing source in full and several as one line", () => {
    expect(shownAlerts(data, null, now).collection).toBeNull();
    expect(shownAlerts(failing("Billing"), "openfea", now).collection?.message).toBe("Billing: Permission unavailable.");
    const many = shownAlerts(failing("Billing", "D1 inventory", "R2 inventory"), null, now);
    expect(many.collection?.message).toMatch(/^3 data sources have problems.*Billing, D1 inventory \+1\.$/);
    expect(many.alerts.some((a) => a.id.startsWith("source:"))).toBe(false);
  });
});

describe("sorting costs", () => {
  it("reads the groups table's order from the link and refuses columns it does not have", () => {
    const fallback = { key: "cost", dir: "desc" } as const;
    expect(readSort("budget.asc", sortKeys, fallback)).toEqual({ key: "budget", dir: "asc" });
    for (const text of ["", "edit.asc", "cost.up", "cost"]) expect(readSort(text, sortKeys, fallback)).toEqual(fallback);
  });

  it("puts groups without a budget last in both directions", () => {
    const rows = [
        { id: "none", used: null },
        { id: "low", used: 0.1 },
        { id: "high", used: 0.9 },
        { id: "zero", used: 0 },
      ],
      order = (dir: "asc" | "desc") => sortRows(rows, { key: "budget", dir }, { budget: (r) => r.used }).map((r) => r.id);
    expect(order("desc")).toEqual(["high", "low", "zero", "none"]);
    expect(order("asc")).toEqual(["zero", "low", "high", "none"]);
  });
});

describe("Cloudflare formatting", () => {
  it("formats micro-units of money and never throws on a bad code", () => {
    expect(formatMoney(1_500_000, "USD")).toMatch(/\$1\.50/);
    expect(formatMoney(12_345_670_000)).toMatch(/\$12,345\.67/);
    expect(formatMoney(2_000_000, "bogus")).toBe("2 bogus");
    expect(formatMoney(2_500_000, "usd")).toBe("2.5 usd");
    expect(isCurrency("USD")).toBe(true);
    expect(isCurrency("usd")).toBe(false);
    expect(isCurrency("US")).toBe(false);
  });

  it("labels the cost axis with as many decimals as a step needs", () => {
    expect(formatAxisMoney(2, 1, "USD")).toBe("$2");
    expect(formatAxisMoney(0.5, 0.5, "USD")).toBe("$0.50");
    expect(formatAxisMoney(0.002, 0.001, "USD")).toBe("$0.002");
  });

  it("formats durations by magnitude", () => {
    expect(formatDuration(250)).toBe("250 ms");
    expect(formatDuration(1500)).toBe("1.5 s");
    expect(formatDuration(1_908_000)).toBe("31.8 min");
    expect(formatDuration(1_907_280_000)).toBe("529.8 h");
  });

  it("formats usage by the collector's unit names", () => {
    expect(formatUsage(12 * 2 ** 30, "bytes")).toMatch(/^12(\.0)? GiB$/);
    expect(formatUsage(90_000_000, "microseconds")).toBe("1.5 min");
    expect(formatUsage(2500, "ms")).toBe("2.5 s");
    expect(formatUsage(120, "seconds")).toBe("2 min");
    expect(formatUsage(2 ** 30 * 3600 * 2, "byte-seconds")).toBe("2 GiB-hours");
    expect(formatUsage(1234.5, "requests")).toBe("1,234.5 requests");
  });

  it("reads generic billing quantities from the charge description", () => {
    expect(formatQuantity(5000, "Count", "Workers Standard CPU time")).toBe("5 s");
    expect(formatQuantity(1200, "Count", "Workers Standard requests")).toBe(
      "1,200 requests",
    );
    expect(formatQuantity(30, "Count", "D1 Rows Written")).toBe("30 rows");
    expect(formatQuantity(7, "", "Queue operations")).toBe("7 operations");
    expect(formatQuantity(0.4, "GB-month", "R2 Storage")).toBe("0.4 GB-month");
    expect(formatQuantity(3, "Count", "Something else")).toBe("3");
  });
});

describe("writeSearch", () => {
  afterEach(() => vi.unstubAllGlobals());
  function stub(search: string) {
    const history = { state: null, pushState: vi.fn(), replaceState: vi.fn() };
    vi.stubGlobal("location", { search });
    vi.stubGlobal("history", history);
    return history;
  }

  it("pushes page changes and replaces filter tweaks", () => {
    const pushed = stub("?view=overview");
    writeSearch("?view=issues", "push");
    expect(pushed.pushState).toHaveBeenCalledWith(null, "", "?view=issues");
    expect(pushed.replaceState).not.toHaveBeenCalled();
    const replaced = stub("?view=cloudflare");
    writeSearch("?view=cloudflare&cf_app=openfea", "replace");
    expect(replaced.replaceState).toHaveBeenCalledWith(
      null,
      "",
      "?view=cloudflare&cf_app=openfea",
    );
    expect(replaced.pushState).not.toHaveBeenCalled();
  });

  it("leaves an unchanged URL alone", () => {
    const history = stub("?view=storage");
    writeSearch("?view=storage", "push");
    writeSearch("?view=storage", "replace");
    expect(history.pushState).not.toHaveBeenCalled();
    expect(history.replaceState).not.toHaveBeenCalled();
  });
});
