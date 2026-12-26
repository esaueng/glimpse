// Sorting for every table and list with columns: one header, one order, one way to keep it.
import { useState } from "react";
import { useQueryParam } from "./hooks";

export type Direction = "asc" | "desc";
export type Sort = { key: string; dir: Direction };
export type Sortable = string | number | null | undefined;

/** "cost.desc" and back. Anything a page has no column for is its default order. */
export const sortText = ({ key, dir }: Sort) => `${key}.${dir}`;
export function readSort(text: string, keys: readonly string[], fallback: Sort): Sort {
  const at = text.lastIndexOf("."),
    key = text.slice(0, at),
    dir = text.slice(at + 1);
  return keys.includes(key) && (dir === "asc" || dir === "desc") ? { key, dir } : fallback;
}
/** Pressing the sorted column turns it round; another one starts with its own first direction. */
export const nextSort = (sort: Sort, key: string, first: Direction = "desc"): Sort =>
  sort.key === key ? { key, dir: sort.dir === "asc" ? "desc" : "asc" } : { key, dir: first };

/** The sort of a page's main table, kept in the URL as `sort=`. */
export function useUrlSort(keys: readonly string[], fallback: Sort): [Sort, (sort: Sort) => void] {
  const [text, setText] = useQueryParam("sort", sortText(fallback));
  return [readSort(text, keys, fallback), (next) => setText(sortText(next))];
}
/** The sort of a table that opens and closes, such as one in a dialog. */
export const useLocalSort = (initial: Sort) => useState<Sort>(initial);

/**
 * Rows in order. Rows without a value come last in both directions, because "no data" is neither
 * the most nor the least; equal rows keep the order they arrive in.
 */
export function sortRows<T>(rows: readonly T[], { key, dir }: Sort, by: Record<string, (row: T) => Sortable>): T[] {
  const of = by[key];
  if (!of) return [...rows];
  const sign = dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = of(a) ?? null,
      y = of(b) ?? null;
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    return typeof x === "string" && typeof y === "string"
      ? sign * x.localeCompare(y, undefined, { numeric: true, sensitivity: "base" })
      : sign * (Number(x) - Number(y));
  });
}

/** A column heading that sorts. Text columns start at A, figures at the largest. */
export function SortHeader({
  id,
  children,
  sort,
  onSort,
  numeric = false,
  first = numeric ? "desc" : "asc",
  className = "",
  title,
  as: Tag = "th",
}: {
  id: string;
  children: string;
  sort: Sort;
  onSort: (sort: Sort) => void;
  numeric?: boolean;
  first?: Direction;
  className?: string;
  title?: string;
  /** "span" for the heading row of a list that is not a table; the button then says the order. */
  as?: "th" | "span";
}) {
  const on = sort.key === id,
    order = sort.dir === "asc" ? "ascending" : "descending";
  return (
    <Tag
      {...(Tag === "th" ? { scope: "col", "aria-sort": on ? order : undefined } : {})}
      className={["sortable", numeric && "numeric", className].filter(Boolean).join(" ")}
    >
      <button type="button" title={title} data-on={on || undefined} onClick={() => onSort(nextSort(sort, id, first))}>
        {children}
        {Tag === "span" && on && <span className="sr-only">, sorted {order}</span>}
        <svg viewBox="0 0 12 12" aria-hidden="true">
          <path d={on && sort.dir === "asc" ? "M6 9.5v-7M3 5.5l3-3 3 3" : "M6 2.5v7M3 6.5l3 3 3-3"} />
        </svg>
      </button>
    </Tag>
  );
}
