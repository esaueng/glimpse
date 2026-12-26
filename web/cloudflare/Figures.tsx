import type { ReactNode } from "react";
import { percent } from "../data";
import { Tile } from "../ui";
import { formatDay, formatMoney } from "./format";

export type FiguresProps = {
  /** Cost of what is shown, or null when Cloudflare reported no billing. */
  cost: number | null;
  /** Set when only a part of the account is shown; its cost is then an estimate. */
  account: number | null;
  /** The same for the billing period before; null without one to compare with. */
  previous: number | null;
  /** By the end of a running billing period; null while too few days are in. Absent for other dates. */
  projection?: { cost: number | null; end: string };
  budget: { limit: number; spent: number } | null;
  /** Fixed fees a month, for the whole account only. Null when they could not be read. */
  subscriptions?: number | null;
  currency: string;
};

/** The numbers above the chart. One that does not apply to what is shown is left out. */
export function Figures({ cost, account, previous, projection, budget, subscriptions, currency }: FiguresProps) {
  const money = (value: number | null) => (value === null ? "—" : formatMoney(value, currency)),
    left = budget && budget.limit - budget.spent;
  const tiles: [label: string, value: ReactNode, note: ReactNode][] = [
    [
      account === null ? "Usage cost" : "Usage cost, estimated",
      money(cost),
      cost === null ? "No billing received" : previous !== null && `${money(previous)} in the full previous period`,
    ],
  ];
  if (account !== null && cost !== null) tiles.push(["Share of the account", percent(cost, account, 0), `of ${money(account)} billed`]);
  if (projection && cost !== null)
    tiles.push([
      "Projected usage cost",
      money(projection.cost),
      projection.cost === null ? "Needs 3 days of billing" : `Estimate for ${formatDay(projection.end, false)}`,
    ]);
  if (budget && left !== null)
    tiles.push([left < 0 ? "Over budget by" : "Budget left", formatMoney(Math.abs(left)), `of ${formatMoney(budget.limit)} this billing period`]);
  if (subscriptions !== undefined) tiles.push(["Subscriptions", money(subscriptions), "A month, on top of usage"]);
  return (
    <div className="cf-figures">
      {tiles.map(([label, value, note]) => (
        <Tile key={label} label={label} value={value}>
          {note}
        </Tile>
      ))}
    </div>
  );
}
