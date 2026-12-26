import type { CloudflareData, Coverage, Subscription } from "../../src/cloudflare/model";
import { formatDay, formatMoney, formatQuantity, formatStamp } from "./format";
import { LocalTable, type Column } from "./table";

type ProductRow = {
  key: string;
  family: string;
  description: string;
  unit: string;
  quantity: number;
  cost: number;
};
const productRows = (charges: CloudflareData["charges"]) => {
  const rows = new Map<string, ProductRow>();
  for (const c of charges) {
    const key = JSON.stringify([c.family, c.description, c.unit]),
      row = rows.get(key) ?? { key, family: c.family, description: c.description, unit: c.unit, quantity: 0, cost: 0 };
    rows.set(key, { ...row, quantity: row.quantity + c.quantity, cost: row.cost + c.cost });
  }
  return rows;
};

/** Charges by product and metric. With `share`, what part of each the shown app or groups caused. */
export function ProductUsage({
  charges,
  share,
  currency,
  empty,
}: {
  charges: CloudflareData["charges"];
  share?: CloudflareData["charges"];
  currency: string;
  empty: string;
}) {
  const account = productRows(charges),
    rows = [...(share ? productRows(share) : account).values()];
  if (!rows.length) return <p className="empty">{empty}</p>;
  const money = (id: string, label: string, of: (row: ProductRow) => number): Column<ProductRow> => ({
    id,
    label,
    numeric: true,
    by: of,
    cell: (r) => formatMoney(of(r), currency),
  });
  return (
    <LocalTable
      label="Cost by product"
      initial={{ key: "cost", dir: "desc" }}
      rows={rows}
      rowKey={(r) => r.key}
      columns={[
        { id: "product", label: "Product", by: (r) => r.family, cell: (r) => r.family },
        { id: "metric", label: "Charge", by: (r) => r.description, cell: (r) => r.description },
        ...(share
          ? [money("cost", "Estimated cost", (r) => r.cost), money("account", "Whole account", (r) => account.get(r.key)?.cost ?? 0)]
          : [
              money("cost", "Cost", (r) => r.cost),
              // Requests, rows and seconds have no common order, so this column does not sort.
              { id: "quantity", label: "Quantity", numeric: true, cell: (r: ProductRow) => formatQuantity(r.quantity, r.unit, r.description) },
            ]),
      ]}
    />
  );
}

export const SubscriptionsTable = ({ subscriptions }: { subscriptions: Subscription[] }) => (
  <LocalTable
    label="Subscriptions"
    initial={{ key: "amount", dir: "desc" }}
    rows={subscriptions}
    rowKey={(s) => s.id}
    columns={[
      { id: "plan", label: "Plan", by: (s) => s.name, cell: (s) => s.name },
      { id: "cycle", label: "Billed", by: (s) => s.frequency, cell: (s) => s.frequency },
      { id: "renews", label: "Renews", by: (s) => s.renews, cell: (s) => (s.renews ? formatDay(s.renews) : "—"), className: () => "cf-nowrap" },
      {
        id: "amount",
        label: "Amount",
        numeric: true,
        by: (s) => s.amount,
        cell: (s) => (s.amount === null ? "Unavailable" : formatMoney(s.amount, s.currency)),
      },
    ]}
  />
);

const statuses: Record<Coverage["status"], { label: string; rank: number }> = {
  ok: { label: "OK", rank: 0 },
  unsupported: { label: "Not supported", rank: 1 },
  unavailable: { label: "Unavailable", rank: 2 },
};
export const CoverageTable = ({ coverage }: { coverage: Coverage[] }) =>
  coverage.length ? (
    <LocalTable
      label="Data sources"
      // Problems first.
      initial={{ key: "status", dir: "desc" }}
      rows={coverage}
      rowKey={(c) => c.source}
      columns={[
        { id: "source", label: "Source", by: (c) => c.source, cell: (c) => c.source },
        {
          id: "status",
          label: "Status",
          first: "desc",
          by: (c) => statuses[c.status].rank,
          cell: (c) => statuses[c.status].label,
          className: (c) => (c.status === "ok" ? undefined : "warn-text"),
        },
        {
          id: "success",
          label: "Last collected (UTC)",
          first: "desc",
          by: (c) => c.lastSuccess,
          cell: (c) => (c.lastSuccess ? formatStamp(c.lastSuccess) : "Never"),
          className: () => "cf-nowrap",
        },
        { id: "details", label: "Details", cell: (c) => c.message },
      ]}
    />
  ) : (
    <p className="empty">Waiting for the first scheduled collection.</p>
  );
