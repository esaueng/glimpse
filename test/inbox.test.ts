import { describe, expect, it } from "vitest";
import { ago, countIssues, findIssues, issueFiltersSearch, moved, readIssueFilters, readTab, sortIssues } from "../web/inbox";
import { criticalApps, type Issue } from "../web/issues-api";
import { demoIssues } from "../web/issues-demo";
import { issueAttention } from "../web/pages";

const issue = (id: string, over: Partial<Issue> = {}): Issue => ({
  id,
  source: "src_test",
  app: "openzcad",
  service: "openzcad",
  category: "error",
  severity: "warning",
  title: `Problem ${id}`,
  detail: {},
  url: null,
  status: "open",
  first_seen: "2026-12-01T00:00:00Z",
  last_seen: "2026-12-20T00:00:00Z",
  occurrences: 1,
  deliveries: 1,
  note: null,
  updated_at: "2026-12-20T00:00:00Z",
  status_at: "2026-12-20T00:00:00Z",
  ...over,
});
const ids = (issues: Issue[]) => issues.map((i) => i.id).join("");

describe("inbox helpers", () => {
  it("marks and filters every known app in a shared critical issue once", () => {
    const shared = issue("s", { app: null, service: null, severity: "critical", detail: { affectedApps: ["openzcad", "openfea"] } });
    const list = { issues: [shared], counts: { open: 1, acknowledged: 0, resolved: 0, ignored: 0 } };
    expect(criticalApps(list)).toEqual(new Set(["openzcad", "openfea"]));
    expect(findIssues([shared], [{ field: "apps", values: ["openfea"] }])).toEqual([shared]);
    expect(findIssues([shared], [{ field: "apps", values: ["openzcad-stable"] }])).toEqual([]);
    expect([...countIssues([shared], "apps")]).toEqual([["openfea", 1], ["openzcad", 1]]);
    expect(issueAttention(list)[0]?.detail).toContain("Shared across Workers");
  });
  it("formats time since last seen", () => {
    const now = Date.parse("2026-11-15T12:00:00Z");
    expect(ago("2026-11-15T11:59:40Z", now)).toBe("now");
    expect(ago("2026-11-15T11:20:00Z", now)).toBe("40 min");
    expect(ago("2026-11-15T07:00:00Z", now)).toBe("5 h");
    expect(ago("2026-11-12T12:00:00Z", now)).toBe("3 d");
  });
  it("lists open errors as attention items and folds low-risk issues into one", async () => {
    const list = await demoIssues().list({ status: "active", app: "all", category: "" });
    const items = issueAttention(list);
    expect(items[0]).toMatchObject({ severity: "critical", app: "openfea", view: "issues" });
    // The acknowledged D1 timeout is not repeated; five low-risk scans become one note.
    expect(items.map((i) => i.id)).toEqual(["issue:iss_0000000000000001", "issue:iss_0000000000000004", "issue:low"]);
    expect(items[1]).toMatchObject({ severity: "warning", app: "openzcad-stable" });
    expect(items[2]!.title).toBe("5 low-risk issues open");
    expect(issueAttention(null)).toEqual([]);
  });
});

describe("inbox filters in the URL", () => {
  it("reads one key per field, with its values separated by commas, in the order of the link", () => {
    expect(readIssueFilters("?app=all&view=issues&severity=critical,warning&apps=openzcad,openzcad-stable&service=api")).toEqual([
      { field: "severity", values: ["critical", "warning"] },
      { field: "apps", values: ["openzcad", "openzcad-stable"] },
      { field: "service", values: ["api"] },
    ]);
    expect(readIssueFilters("?category=security")).toEqual([{ field: "category", values: ["security"] }]);
  });
  it("leaves out what no issue can have, repeats and empty values", () => {
    expect(readIssueFilters("?severity=urgent&category=&apps=docs,all&service=,,")).toEqual([]);
    expect(readIssueFilters("?severity=urgent,info,info,toString&severity=critical")).toEqual([{ field: "severity", values: ["info"] }]);
    expect(readIssueFilters(`?service=${"x".repeat(101)}`)).toEqual([]);
    expect(readIssueFilters("")).toEqual([]);
  });
  it("shows the active issues for a status that is not a tab", () => {
    expect(readTab("resolved")).toBe("resolved");
    for (const text of ["", "open", "RESOLVED", "nope"]) expect(readTab(text)).toBe("active");
  });
  it("replaces its own keys and keeps the others", () => {
    const search = issueFiltersSearch([{ field: "severity", values: ["critical", "info"] }], "?app=all&view=issues&category=error&q=mesh&sort=seen.asc");
    expect(Object.fromEntries(new URLSearchParams(search))).toEqual({
      app: "all",
      view: "issues",
      q: "mesh",
      sort: "seen.asc",
      severity: "critical,info",
    });
    expect(issueFiltersSearch([], "?view=issues&severity=info&apps=openfea&service=a&category=error")).toBe("?view=issues");
  });
  it("keeps a service whose name has a comma or a percent sign", () => {
    const filters = [{ field: "service", values: ["Errors, all Workers", "50%2C", "api"] }];
    expect(readIssueFilters(issueFiltersSearch(filters, ""))).toEqual(filters);
    // A link that was cut off or edited by hand still opens.
    expect(readIssueFilters("?service=50%25")).toEqual([{ field: "service", values: ["50%"] }]);
  });
});

describe("finding issues", () => {
  const issues = [
    issue("a", { severity: "critical", app: "openfea", service: "openfea-api", title: "Cannot read 'mesh'", detail: { errorType: "TypeError" } }),
    issue("b", { app: "openzcad-stable", service: "openzcad-stable-api", title: "Revision is newer" }),
    issue("c", { severity: "info", category: "security", title: "Potential vulnerability scan" }),
    issue("d", { app: null, service: null, title: "Unknown Worker failed" }),
  ];
  it("needs every filter and any of its values", () => {
    expect(ids(findIssues(issues, []))).toBe("abcd");
    expect(ids(findIssues(issues, [{ field: "severity", values: ["critical", "info"] }]))).toBe("ac");
    expect(ids(findIssues(issues, [{ field: "severity", values: ["critical", "info"] }, { field: "category", values: ["security"] }]))).toBe("c");
    expect(ids(findIssues(issues, [{ field: "service", values: ["openfea-api"] }]))).toBe("a");
  });
  it("keeps OpenZCAD Beta and Stable apart, and an issue without an app out of both", () => {
    expect(ids(findIssues(issues, [{ field: "apps", values: ["openzcad"] }]))).toBe("c");
    expect(ids(findIssues(issues, [{ field: "apps", values: ["openzcad-stable"] }]))).toBe("b");
  });
  it("searches title, service and error type for every word, whatever the case", () => {
    expect(ids(findIssues(issues, [], "MESH"))).toBe("a");
    expect(ids(findIssues(issues, [], "typeerror"))).toBe("a");
    expect(ids(findIssues(issues, [], "stable-api"))).toBe("b");
    expect(ids(findIssues(issues, [], "  newer  revision "))).toBe("b");
    expect(ids(findIssues(issues, [], "newer mesh"))).toBe("");
    expect(ids(findIssues(issues, [{ field: "severity", values: ["info"] }], "mesh"))).toBe("");
    expect(ids(findIssues(issues, [], "   "))).toBe("abcd");
  });
  it("counts the values of a field, most first, without the issues that have none", () => {
    expect([...countIssues(issues, "category")]).toEqual([["error", 3], ["security", 1]]);
    expect([...countIssues(issues, "service")]).toEqual([["openfea-api", 1], ["openzcad", 1], ["openzcad-stable-api", 1]]);
  });
});

describe("sorting issues", () => {
  // As the server sends them: worst first, then latest.
  const issues = [
    issue("a", { severity: "critical", last_seen: "2026-12-10T00:00:00Z", occurrences: 5, title: "Zebra" }),
    issue("b", { severity: "warning", last_seen: "2026-12-20T00:00:00Z", occurrences: 90, title: "apple" }),
    issue("c", { severity: "warning", last_seen: "2026-12-12T00:00:00Z", occurrences: 7, title: "Mango" }),
    issue("d", { severity: "info", last_seen: "2026-12-21T00:00:00Z", occurrences: 90, title: "banana" }),
  ];
  it("starts with the worst, and the latest of those", () => {
    expect(ids(sortIssues(issues))).toBe("abcd");
    expect(ids(sortIssues(issues, { key: "severity", dir: "asc" }))).toBe("dbca");
  });
  it("sorts by the other columns, equal rows worst first", () => {
    expect(ids(sortIssues(issues, { key: "occurrences", dir: "desc" }))).toBe("bdca");
    expect(ids(sortIssues(issues, { key: "seen", dir: "desc" }))).toBe("dbca");
    expect(ids(sortIssues(issues, { key: "issue", dir: "asc" }))).toBe("bdca");
  });
});

describe("a status change", () => {
  const list = { issues: [issue("a"), issue("b", { status: "acknowledged" }), issue("c")], counts: { open: 2, acknowledged: 1, resolved: 4, ignored: 0 } };
  it("takes a finished issue out of the list and counts it where it went", () => {
    const next = moved(list, "active", "a", "resolved");
    expect(ids(next.issues)).toBe("bc");
    expect(next.counts).toEqual({ open: 1, acknowledged: 1, resolved: 5, ignored: 0 });
    // The list it came from is left as it was.
    expect(ids(list.issues)).toBe("abc");
  });
  it("keeps an acknowledged issue among the active ones", () => {
    const next = moved(list, "active", "a", "acknowledged");
    expect(next.issues.map((i) => i.status)).toEqual(["acknowledged", "acknowledged", "open"]);
    expect(next.counts).toEqual({ open: 1, acknowledged: 2, resolved: 4, ignored: 0 });
  });
  it("changes nothing for an issue that is not listed", () => {
    expect(moved(list, "active", "z", "ignored")).toEqual(list);
  });
});

describe("demo inbox", () => {
  it("filters by status, app and category and applies status changes", async () => {
    const client = demoIssues();
    const active = await client.list({ status: "active", app: "all", category: "" });
    expect(active.counts).toEqual({ open: 7, acknowledged: 1, resolved: 1, ignored: 0 });
    expect(active.issues[0]!.severity).toBe("critical");
    const security = await client.list({ status: "active", app: "openzcad", category: "security" });
    expect(security.issues).toHaveLength(5);
    await client.update(security.issues[0]!.id, "ignored", "Scanner noise");
    const after = await client.get(security.issues[0]!.id);
    expect(after.status).toBe("ignored");
    expect(after.activity[0]).toMatchObject({ kind: "ignored by dashboard", detail: "Scanner noise" });
    expect((await client.list({ status: "ignored", app: "all", category: "" })).issues).toHaveLength(1);
  });
  it("has open issues for both releases of OpenZCAD, each its own app", async () => {
    const client = demoIssues();
    for (const app of ["openzcad", "openzcad-stable"]) {
      const { issues } = await client.list({ status: "active", app, category: "" });
      expect(issues.length).toBeGreaterThan(0);
      expect(issues.every((i) => i.app === app)).toBe(true);
    }
  });
});
