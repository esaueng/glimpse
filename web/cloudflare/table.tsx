// The tables of the Costs page: columns with their values, sorted by pressing a heading.
import type { ReactNode } from "react";
import { TableScroll } from "../charts";
import { SortHeader, sortRows, useLocalSort, type Direction, type Sort, type Sortable } from "../table";

export type Column<T> = {
  id: string;
  label: string;
  numeric?: boolean;
  /** What the column sorts by. Left out where values have no order, such as amounts in different units. */
  by?: (row: T) => Sortable;
  first?: Direction;
  cell: (row: T) => ReactNode;
  className?: (row: T) => string | undefined;
};
type Props<T> = {
  label: string;
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  /** On TableScroll: "wide" keeps a minimum width on phones, "tall" limits the height. */
  className?: string;
};

export function SortedTable<T>({ label, columns, rows, rowKey, className, sort, onSort }: Props<T> & { sort: Sort; onSort: (sort: Sort) => void }) {
  const by = Object.fromEntries(columns.flatMap((c) => (c.by ? [[c.id, c.by]] : [])));
  return (
    <TableScroll label={label} className={className}>
      <table className="cf-table">
        <thead>
          <tr>
            {columns.map((c) =>
              c.by ? (
                <SortHeader key={c.id} id={c.id} sort={sort} onSort={onSort} numeric={c.numeric} first={c.first}>
                  {c.label}
                </SortHeader>
              ) : (
                <th key={c.id} scope="col" className={c.numeric ? "numeric" : undefined}>
                  {c.label}
                </th>
              ),
            )}
          </tr>
        </thead>
        <tbody>
          {sortRows(rows, sort, by).map((row) => (
            <tr key={rowKey(row)} data-row={rowKey(row)}>
              {columns.map((c) => (
                <td key={c.id} className={[c.numeric && "numeric", c.className?.(row)].filter(Boolean).join(" ") || undefined}>
                  {c.cell(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}
/** A secondary table, which keeps its order to itself. */
export function LocalTable<T>({ initial, ...props }: Props<T> & { initial: Sort }) {
  const [sort, setSort] = useLocalSort(initial);
  return <SortedTable {...props} sort={sort} onSort={setSort} />;
}
