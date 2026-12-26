import { useRef, useState, type CSSProperties } from "react";
import { DAY, isoDay, type CloudflareData } from "../../src/cloudflare/model";
import { scale } from "../analytics/TrendChart";
import { useEscape, useHeldReadout } from "../charts";
import { productOptions } from "./filters";
import { formatAxisMoney, formatDay, formatMoney } from "./format";
import { LocalTable } from "./table";

/** Series colours are token-based classes in cloudflare.css (cf-series-0…6), never used twice. */
const SERIES = 7,
  OTHER = "Other products";

type Day = { day: string; costs: Map<string, number> | undefined };
const sum = (costs: Day["costs"], value = (cost: number) => cost) => [...(costs?.values() ?? [])].reduce((n, c) => n + value(c), 0);
const positive = (cost: number) => Math.max(0, cost);

/** Daily costs stacked by product. Days without billing keep their place, so a gap shows as one. */
export function DailySpend({
  charges,
  currency,
  products = productOptions({ charges }),
  from,
  to,
  empty = "No billing received for these dates.",
  note,
}: {
  charges: CloudflareData["charges"];
  currency: string;
  /** Every product there is, in a fixed order: a product keeps its colour when others are filtered out. */
  products?: string[];
  from?: string;
  to?: string;
  empty?: string;
  /** What kind of numbers these are, beside the key. */
  note?: string;
}) {
  const [hover, setHover] = useState<string | null>(null),
    plot = useRef<HTMLDivElement>(null);
  useEscape(hover !== null, () => setHover(null));
  useHeldReadout(hover !== null, plot, () => setHover(null));
  if (!charges.length) return <p className="empty">{empty}</p>;

  const own = products.length > SERIES ? products.slice(0, SERIES - 1) : products,
    nameOf = (family: string) => (own.includes(family) ? family : OTHER),
    daily = new Map<string, Map<string, number>>();
  for (const c of charges) {
    const day = c.start.slice(0, 10),
      costs = daily.get(day) ?? new Map<string, number>(),
      name = nameOf(c.family);
    costs.set(name, (costs.get(name) ?? 0) + c.cost);
    daily.set(day, costs);
  }
  const billed = [...daily.keys()].sort(),
    days: Day[] = [];
  for (let t = Date.parse(from ?? billed[0]!); t <= Date.parse(to ?? billed.at(-1)!); t += DAY) {
    const day = isoDay(new Date(t));
    days.push({ day, costs: daily.get(day) });
  }
  // Products that cost nothing here are left out of the key and the table.
  const series = [...own, OTHER]
      .map((name, i) => ({ name, color: `cf-series-${i}` }))
      .filter(({ name }) => [...daily.values()].some((costs) => costs.get(name))),
    { top, ticks } = scale(days.map((d) => sum(d.costs, positive) / 1e6), false),
    labels = ticks.map((t) => formatAxisMoney(t, ticks[1]!, currency));
  return (
    <>
      <div
        className="cf-spend"
        role="img"
        aria-label="Daily costs stacked by product. Exact values and corrections are in the data table below."
        style={{ "--gutter": `${Math.max(...labels.map((l) => l.length))}ch` } as CSSProperties}
      >
        <div className="cf-spend-frame">
          {ticks.map((t, i) => (
            <span key={t} className="cf-tick" aria-hidden="true" style={{ bottom: `${(t / top) * 100}%` }}>
              {labels[i]}
            </span>
          ))}
          <div
            ref={plot}
            className="cf-spend-plot"
            aria-hidden="true"
            // Long ranges drop the gaps so every day fits the plot width.
            style={{ gap: days.length > 62 ? 0 : days.length > 31 ? 1 : 3 }}
            // A readout opened by touch stays when the finger lifts.
            onPointerLeave={(e) => e.pointerType !== "touch" && setHover(null)}
          >
            {days.map(({ day, costs }, i) => {
              const shown = series.filter((s) => (costs?.get(s.name) ?? 0) > 0);
              return (
                <div className={hover === day ? "cf-spend-col is-hovered" : "cf-spend-col"} key={day} onPointerEnter={() => setHover(day)}>
                  {shown.length > 0 && (
                    <div
                      className="cf-spend-stack"
                      style={{
                        height: `${(sum(costs, positive) / 1e6 / top) * 100}%`,
                        // Room for each charged product's 1px segment and the gaps between them.
                        minHeight: Math.max(2, shown.length * 2 - 1),
                      }}
                    >
                      {shown.map((s) => (
                        <i key={s.name} className={s.color} style={{ flexGrow: costs!.get(s.name) }} />
                      ))}
                    </div>
                  )}
                  {hover === day && (
                    <div className={i < days.length / 2 ? "cf-spend-tip" : "cf-spend-tip before"}>
                      <strong>{formatDay(day, false)}</strong>
                      {costs ? (
                        <dl>
                          {series
                            .filter((s) => costs.get(s.name))
                            .map((s) => (
                              <div key={s.name}>
                                <dt>
                                  <span className={`swatch ${s.color}`} />
                                  {s.name}
                                </dt>
                                <dd>{formatMoney(costs.get(s.name)!, currency)}</dd>
                              </div>
                            ))}
                          <div className="cf-total">
                            <dt>Total</dt>
                            <dd>{formatMoney(sum(costs), currency)}</dd>
                          </div>
                        </dl>
                      ) : (
                        "No billing received"
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
        <div className="x-labels" aria-hidden="true">
          {[...new Set([0, Math.floor((days.length - 1) / 2), days.length - 1])].map((i) => (
            <span key={i}>{formatDay(days[i]!.day, false)}</span>
          ))}
        </div>
      </div>
      <div className="cf-spend-foot">
        <ul className="legend">
          {series.map((s) => (
            <li key={s.name}>
              <span className={`swatch ${s.color}`} />
              {s.name}
            </li>
          ))}
        </ul>
        {note && <p className="panel-note">{note}</p>}
        <details className="data-disclosure">
          <summary>Data table · UTC</summary>
          <LocalTable
            label="Daily cost by product"
            className="tall"
            initial={{ key: "day", dir: "asc" }}
            rows={days}
            rowKey={(d) => d.day}
            columns={[
              { id: "day", label: "Day", by: (d) => d.day, cell: (d) => formatDay(d.day), className: () => "cf-nowrap" },
              ...series.map(({ name }) => ({
                id: name,
                label: name,
                numeric: true,
                by: (d: Day) => d.costs && (d.costs.get(name) ?? 0),
                cell: (d: Day) => (d.costs ? formatMoney(d.costs.get(name) ?? 0, currency) : "—"),
              })),
              {
                id: "total",
                label: "Total",
                numeric: true,
                by: (d) => d.costs && sum(d.costs),
                cell: (d) => (d.costs ? formatMoney(sum(d.costs), currency) : "—"),
              },
            ]}
          />
        </details>
      </div>
    </>
  );
}
