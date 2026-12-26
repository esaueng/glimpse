// @vitest-environment node
// The filter control and sorting, which every page shares.
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FilterBar, shortList, toggleValue, type ActiveFilter, type FilterField } from "../web/filters";
import { nextSort, readSort, SortHeader, sortRows, sortText } from "../web/table";

const html = (node: ReactElement) => renderToStaticMarkup(node);
const fields: FilterField[] = [
  { id: "country", label: "Country", negatable: true, options: [{ value: "DE", label: "Germany" }, { value: "FR", label: "France" }] },
  { id: "page", label: "Page", options: async () => [], valueLabel: (v) => v },
];

describe("switching values", () => {
  it("adds, joins, removes, and drops a filter without values", () => {
    const one = toggleValue([], "country", "DE");
    expect(one).toEqual([{ field: "country", values: ["DE"] }]);
    const two = toggleValue(one, "country", "FR");
    expect(two).toEqual([{ field: "country", values: ["DE", "FR"] }]);
    expect(toggleValue(two, "country", "DE")).toEqual([{ field: "country", values: ["FR"] }]);
    expect(toggleValue(one, "country", "DE")).toEqual([]);
  });
  it("replaces the value of a field that has only one, and keeps other filters and is not", () => {
    const active: ActiveFilter[] = [{ field: "currency", values: ["USD"] }, { field: "country", values: ["DE"], not: true }];
    expect(toggleValue(active, "currency", "EUR", true)).toEqual([{ field: "currency", values: ["EUR"] }, active[1]]);
    expect(toggleValue(active, "country", "FR")).toEqual([active[0], { field: "country", values: ["DE", "FR"], not: true }]);
  });
  it("shortens long lists but says how much is missing", () => {
    expect(shortList(["Germany"])).toBe("Germany");
    expect(shortList(["Germany", "France"])).toBe("Germany, France");
    expect(shortList(["Germany", "France", "Spain", "Italy"])).toBe("Germany, France +2");
  });
});

describe("FilterBar", () => {
  const bar = (active: ActiveFilter[]) => html(<FilterBar fields={fields} active={active} onChange={() => {}} />);
  it("is one button until something is filtered", () => {
    const out = bar([]);
    expect(out.match(/<button/g)).toHaveLength(1);
    expect(out).toContain('aria-haspopup="dialog"');
    expect(out).not.toContain("Clear all");
  });
  it("shows each filter in words, to change or to remove", () => {
    const out = bar([{ field: "country", values: ["DE", "FR"], not: true }]);
    expect(out).toContain('aria-label="Country is not Germany, France. Change filter"');
    expect(out).toContain('aria-label="Remove filter: Country is not Germany, France"');
    expect(out).not.toContain("Clear all");
  });
  it("clears several at once, and leaves out a field it does not know", () => {
    expect(bar([{ field: "country", values: ["DE"] }, { field: "page", values: ["/"] }])).toContain("Clear all");
    expect(bar([{ field: "gone", values: ["x"] }])).not.toContain("Remove filter");
  });
});

describe("sorting", () => {
  const rows = [
    { name: "b", n: 2 },
    { name: "A", n: null },
    { name: "c", n: 10 },
    { name: "a2", n: 2 },
  ];
  const by = { name: (r: (typeof rows)[number]) => r.name, n: (r: (typeof rows)[number]) => r.n };
  const names = (key: string, dir: "asc" | "desc") => sortRows(rows, { key, dir }, by).map((r) => r.name);
  it("keeps rows without a value last both ways, and equal rows in their order", () => {
    expect(names("n", "desc")).toEqual(["c", "b", "a2", "A"]);
    expect(names("n", "asc")).toEqual(["b", "a2", "c", "A"]);
    expect(names("name", "asc")).toEqual(["A", "a2", "b", "c"]);
    expect(names("nope", "asc")).toEqual(rows.map((r) => r.name));
    expect(rows[0]!.name).toBe("b");
  });
  it("reads a sort from the URL and ignores one it does not know", () => {
    const fallback = { key: "n", dir: "desc" } as const,
      read = (text: string) => readSort(text, ["n", "name"], fallback);
    expect(read(sortText({ key: "name", dir: "asc" }))).toEqual({ key: "name", dir: "asc" });
    for (const bad of ["", "name", "name.up", "nope.asc", ".asc"]) expect(read(bad)).toEqual(fallback);
  });
  it("turns the sorted column round and starts another in its own direction", () => {
    expect(nextSort({ key: "n", dir: "desc" }, "n")).toEqual({ key: "n", dir: "asc" });
    expect(nextSort({ key: "n", dir: "asc" }, "name", "asc")).toEqual({ key: "name", dir: "asc" });
  });
  it("says the order on the sorted heading only", () => {
    const head = (id: string, as?: "th" | "span") =>
      html(<SortHeader id={id} as={as} sort={{ key: "n", dir: "desc" }} onSort={() => {}} numeric>{"Visits"}</SortHeader>);
    expect(head("n")).toContain('aria-sort="descending"');
    expect(head("name")).not.toContain("aria-sort");
    // A list has no column headers to carry aria-sort, so the button says it.
    expect(head("n", "span")).toContain(", sorted descending");
  });
});
