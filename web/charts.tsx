import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode, type RefObject } from "react";
import { number, percent } from "./data";
import { sizeLabels, timingLabels } from "./labels";
export { sizeLabels, timingLabels };
export type Tone =
  | "accent"
  | "fea"
  | "lattice"
  | "tone-2"
  | "tone-3"
  | "warn"
  | "error"
  /** An app's identity colour: a contract colour name, or a built-in app's id. */
  | `app-${string}`;
export const color = (tone: Tone) => `var(--${tone})`;
const dayFormat = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
/** "12 Nov" for a UTC day such as 2026-11-12. */
export const shortDay = (day: string) =>
  dayFormat.format(new Date(`${day}T00:00:00Z`));
function niceStep(span: number) {
  const raw = Math.max(span, 1) / 3,
    power = 10 ** Math.floor(Math.log10(raw)),
    scaled = raw / power;
  return (scaled <= 1 ? 1 : scaled <= 2 ? 2 : scaled <= 5 ? 5 : 10) * power;
}
/** While `active`, Escape calls `dismiss` (pointer readouts, WCAG 1.4.13). */
export function useEscape(active: boolean, dismiss: () => void) {
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") dismiss();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [active]);
}
/**
 * A readout opened by touch stays when the finger lifts, so it can be read. It closes with a
 * press outside `inside` or when the page scrolls.
 */
export function useHeldReadout(held: boolean, inside: RefObject<HTMLElement | null>, dismiss: () => void) {
  useEffect(() => {
    if (!held) return;
    const outside = (e: Event) => {
      if (!inside.current?.contains(e.target as Node)) dismiss();
    };
    document.addEventListener("pointerdown", outside);
    window.addEventListener("scroll", dismiss, { passive: true });
    return () => {
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("scroll", dismiss);
    };
  }, [held]);
}
export type Series = {
  name: string;
  /** One value per day; null where the measure does not exist, e.g. a rate on a day without requests. */
  values: (number | null)[];
  tone: Tone;
};
/**
 * Scrolling region for a table. Marks the edge where more columns are hidden
 * and only takes keyboard focus when it actually scrolls.
 */
export function TableScroll({
  label,
  className = "",
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null),
    [state, setState] = useState({ start: false, end: false, scrolls: false });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const max = el.scrollWidth - el.clientWidth,
        next = {
          start: max > 1 && el.scrollLeft > 1,
          end: max > 1 && el.scrollLeft < max - 1,
          scrolls: max > 1 || el.scrollHeight - el.clientHeight > 1,
        };
      setState((prior) =>
        prior.start === next.start &&
        prior.end === next.end &&
        prior.scrolls === next.scrolls
          ? prior
          : next,
      );
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => {
      el.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, []);
  return (
    <>
      {(state.start || state.end) && (
        <p className="scroll-hint" aria-hidden="true">
          Scroll sideways for more columns <span>→</span>
        </p>
      )}
      <div
        ref={ref}
        className={`table-scroll ${className}`.trim()}
        role="region"
        aria-label={label}
        tabIndex={state.scrolls ? 0 : undefined}
        data-more-start={state.start || undefined}
        data-more-end={state.end || undefined}
      >
        {children}
      </div>
    </>
  );
}
/** A collapsed table of exact values; the summary names the chart it belongs to. */
export function DataTable({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <details className="data-disclosure">
      <summary>
        Data table<span className="sr-only">: {label}</span> · UTC
      </summary>
      <TableScroll label={`${label}: exact values`}>{children}</TableScroll>
    </details>
  );
}
// Fluid SVG line chart. Values and labels stay in HTML; the table is the exact alternative.
export function LineChart({
  label,
  days,
  series,
  height = 220,
  peak = false,
  partial = false,
  format = number,
  unit = 1,
  empty = "No data in this range.",
}: {
  label: string;
  days: string[];
  series: Series[];
  /** Said when every value is zero or missing. */
  empty?: string;
  height?: number;
  peak?: boolean;
  /** The last day is still being counted. */
  partial?: boolean;
  format?: (value: number) => string;
  /** Tick steps are chosen in multiples of this unit, e.g. 2 ** 30 for GiB. */
  unit?: number;
}) {
  const all = series.flatMap((s) => s.values.filter((v) => v !== null)),
    high = Math.max(Math.min(1, unit), ...all),
    // Plain counts have no half: a chart of ones and twos steps by one.
    least = format === number && unit === 1 ? 1 : 0;
  let step = Math.max(least, niceStep(high / unit) * unit),
    top = 0;
  // At most four gridlines; a coarser step keeps small panels readable.
  do {
    top = Math.max(step, Math.ceil((high * 1.02) / step) * step);
  } while (top / step > 4 && (step *= 2));
  const ticks: number[] = [];
  for (let t = 0; t <= top + step / 2; t += step) ticks.push(t);
  const x = (i: number) =>
      days.length > 1 ? (i / (days.length - 1)) * 1000 : 500,
    y = (v: number) => 190 - (v / top) * 180,
    last = days.length - 1;
  /** A line with gaps where there is no value; a day between two gaps is a dot. */
  const path = (values: (number | null)[], from: number, to: number) => {
    let d = "",
      pen = false;
    for (let i = from; i <= to; i++) {
      const v = values[i] ?? null;
      if (v !== null) {
        const at = `${x(i).toFixed(1)},${y(v).toFixed(1)}`;
        d += `${d && " "}${pen ? "L" : "M"}${at}`;
        if (!pen && (values[i + 1] ?? null) === null) d += ` L${at}`;
      }
      pen = v !== null;
    }
    return d;
  };
  const text = (value: number | null | undefined) => (value === null || value === undefined ? "—" : format(value));
  const first = series[0],
    peakIndex = first
      ? first.values.reduce<number>((best, v, i, a) => ((v ?? 0) > (a[best] ?? 0) ? i : best), 0)
      : 0;
  const blank = !all.some((v) => v > 0),
    // One UTC day has no line to draw: show points and say so in text.
    single = days.length === 1;
  const [hover, setHover] = useState<number | null>(null),
    [touch, setTouch] = useState(false),
    plot = useRef<HTMLDivElement>(null);
  const track = (e: PointerEvent<HTMLDivElement>) => {
    if (single || blank || days.length < 2) return;
    setTouch(e.pointerType === "touch");
    const box = e.currentTarget.getBoundingClientRect(),
      at = Math.round(((e.clientX - box.left) / Math.max(1, box.width)) * last);
    setHover(Math.min(last, Math.max(0, at)));
  };
  useEscape(hover !== null, () => setHover(null));
  useHeldReadout(touch && hover !== null, plot, () => setHover(null));
  const peakText =
    first && days[peakIndex]
      ? `Peak · ${shortDay(days[peakIndex])} · ${text(first.values[peakIndex])}`
      : "";
  return (
    <figure
      className="line-chart"
      // The longest axis label, in characters: the room the axis takes.
      style={{ "--gutter": blank ? 0 : Math.max(...ticks.map((t) => format(t).length)) } as CSSProperties}
    >
      <div
        ref={plot}
        className={hover === null ? "chart-plot" : "chart-plot is-hovering"}
        style={{ height }}
        onPointerDown={track}
        onPointerMove={track}
        onPointerLeave={(e) => {
          if (e.pointerType !== "touch") setHover(null);
        }}
      >
        <svg
          viewBox="0 0 1000 200"
          preserveAspectRatio="none"
          role="img"
          aria-label={`${label}. ${series
            .map((s) =>
              single
                ? `${s.name} ${text(s.values[0])}`
                : `${s.name} from ${text(s.values[0])} to ${text(s.values.at(-1))}`,
            )
            .join("; ")}. Exact values are in the data table.`}
        >
          {ticks.slice(1).map((t) => (
            <line key={t} className="grid-line" x1="0" x2="1000" y1={y(t)} y2={y(t)} />
          ))}
          <line className="axis-line" x1="0" x2="1000" y1="190" y2="190" />
          {!single &&
            !blank &&
            series.map((s) => (
              <g key={s.name} style={{ stroke: color(s.tone) }}>
                <path className="series" d={path(s.values, 0, partial ? last - 1 : last)} />
                {partial && <path className="series partial" d={path(s.values, last - 1, last)} />}
              </g>
            ))}
        </svg>
        {!blank && (
          <div className="tick-labels" aria-hidden="true">
            {ticks.map((t) => (
              <span key={t} style={{ top: `${(y(t) / 200) * 100}%` }}>
                {format(t)}
              </span>
            ))}
          </div>
        )}
        {single &&
          !blank &&
          series.map(
            (s) =>
              s.values[0] != null && (
                <i
                  key={s.name}
                  className="point"
                  aria-hidden="true"
                  style={{
                    left: "50%",
                    top: `${(y(s.values[0]) / 200) * 100}%`,
                    borderColor: color(s.tone),
                  }}
                />
              ),
          )}
        {peak && first && !blank && !single && (
          <i
            className="point peak"
            aria-hidden="true"
            style={{
              left: `${x(peakIndex) / 10}%`,
              top: `${(y(first.values[peakIndex] ?? 0) / 200) * 100}%`,
              borderColor: color(first.tone),
            }}
          />
        )}
        {hover !== null && days[hover] && (
          // Pointer readout only; the data table below carries the same values.
          <div
            className={`chart-cursor ${x(hover) < 500 ? "start" : "end"}`}
            aria-hidden="true"
            style={{ left: `${x(hover) / 10}%` }}
          >
            {series.map(
              (s) =>
                s.values[hover] != null && (
                  <i
                    key={s.name}
                    className="point"
                    style={{ top: `${(y(s.values[hover]) / 200) * 100}%`, borderColor: color(s.tone) }}
                  />
                ),
            )}
            <div className="chart-tip">
              <strong>
                {shortDay(days[hover])}
                {partial && hover === last && ", so far"}
              </strong>
              {series.map((s) => (
                <span key={s.name}>
                  <span className="swatch" style={{ background: color(s.tone) }} />
                  {series.length > 1 && <span className="tip-name">{s.name}</span>}
                  <span className="numeric">{text(s.values[hover])}</span>
                </span>
              ))}
            </div>
          </div>
        )}
        {blank && !single && <p className="chart-empty">{empty}</p>}
      </div>
      {single ? (
        <p className="chart-single">
          Single day · {shortDay(days[0]!)} ·{" "}
          {series.map((s) => `${s.name} ${text(s.values[0])}`).join(" · ")}
        </p>
      ) : (
        <div className="x-labels" aria-hidden="true">
          {[...new Set([0, Math.floor(last / 2), last])]
            .filter((i) => i >= 0 && days[i])
            .map((i) => (
              <span key={i}>{partial && i === last ? "Today, so far" : shortDay(days[i]!)}</span>
            ))}
        </div>
      )}
      {/* Below the plot, where it cannot cover the line it describes. */}
      {peak && !blank && !single && peakText && <p className="chart-peak">{peakText}</p>}
      <div className="chart-foot">
        {series.length > 1 && <Legend items={series} />}
        <DataTable label={label}>
          <table>
            <thead>
              <tr>
                <th>Date</th>
                {series.map((s) => (
                  <th key={s.name} className="numeric">
                    {s.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {days.map((day, i) => (
                <tr key={day}>
                  <td className="nowrap">
                    {day}
                    {partial && i === last && ", so far"}
                  </td>
                  {series.map((s) => (
                    <td key={s.name} className="numeric">
                      {text(s.values[i])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </DataTable>
      </div>
    </figure>
  );
}
/** Colour key; it is real text so screen readers and forced colours keep it. */
function Legend({
  items,
  label,
}: {
  items: { name: string; tone: Tone }[];
  label?: string;
}) {
  return (
    <ul className="legend" aria-label={label}>
      {items.map((s) => (
        <li key={s.name}>
          <span className="swatch" style={{ background: color(s.tone) }} />
          {s.name}
        </li>
      ))}
    </ul>
  );
}
type Segment = { name: string; value: number; tone: Tone };
function StackBar({ label, segments }: { label: string; segments: Segment[] }) {
  const sum = segments.reduce((n, s) => n + s.value, 0);
  return (
    <div
      className="stack-bar"
      role="img"
      aria-label={
        sum
          ? `${label}: ${segments.map((s) => `${s.name} ${percent(s.value, sum)}`).join(", ")}`
          : `${label}: no data`
      }
    >
      {sum ? (
        segments.map((s) =>
          s.value ? <i key={s.name} style={{ flexGrow: s.value, background: color(s.tone) }} /> : null,
        )
      ) : (
        <i className="none" />
      )}
    </div>
  );
}
/** The same ranges for several rows, such as apps or operations: one bar each, its counts in the table. */
export function RangeBars({
  label,
  column,
  ranges,
  rows,
  above,
}: {
  label: string;
  /** What a row is, for the table's first heading. */
  column: string;
  ranges: { name: string; tone: Tone }[];
  rows: { key: string; name: string; /** An app's identity colour. */ app?: string; values: number[] }[];
  /** The share worth reading at a glance: every range from this index up. */
  above: { from: number; text: string };
}) {
  const shown = rows.map((r) => {
    const sum = r.values.reduce((n, v) => n + v, 0);
    return { ...r, sum, share: percent(r.values.slice(above.from).reduce((n, v) => n + v, 0), sum) };
  });
  return (
    <>
      <Legend label={`${label}: ranges`} items={ranges} />
      <ul className="range-bars">
        {shown.map((r) => (
          <li key={r.key}>
            <span className="range-name">
              {r.app && <span className={`swatch ${r.app}`} />}
              {r.name}
              <span className="numeric muted small">{number(r.sum)}</span>
            </span>
            <span className="range-share">
              <span className="numeric">{r.share}</span> <span className="muted small">{above.text}</span>
            </span>
            <StackBar label={r.name} segments={r.values.map((value, i) => ({ ...ranges[i]!, value }))} />
          </li>
        ))}
      </ul>
      <DataTable label={label}>
        <table>
          <thead>
            <tr>
              <th>{column}</th>
              {ranges.map((r) => (
                <th key={r.name} className="numeric">
                  {r.name}
                </th>
              ))}
              <th className="numeric">Total</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.key}>
                <td>{r.name}</td>
                {r.values.map((value, i) => (
                  <td key={ranges[i]!.name} className="numeric">
                    {number(value)}
                  </td>
                ))}
                <td className="numeric">{number(r.sum)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </DataTable>
    </>
  );
}
type Ranked = { label: string; value: number; title?: string };
export function RankBars({
  items,
  tone = "accent",
  empty = "No data in this range.",
  share = false,
  limit = items.length,
  rest,
}: {
  items: Ranked[];
  tone?: Tone;
  empty?: string;
  /** Adds each value's share of all of them. */
  share?: boolean;
  /** How many to show; the others open under `rest`. */
  limit?: number;
  rest?: string;
}) {
  const max = Math.max(1, ...items.map((i) => i.value)),
    sum = items.reduce((n, i) => n + i.value, 0);
  const bars = (part: Ranked[]) => (
    <ol className={share ? "rank-bars with-share" : "rank-bars"}>
      {part.map((item) => (
        <li key={item.label} title={item.title}>
          <span className="rank-label">{item.label}</span>
          <span className="track">
            <i style={{ width: `${(item.value / max) * 100}%`, background: color(tone) }} />
          </span>
          <span className="numeric">{number(item.value)}</span>
          {share && <span className="numeric muted">{percent(item.value, sum)}</span>}
        </li>
      ))}
    </ol>
  );
  return items.length ? (
    <>
      {bars(items.slice(0, limit))}
      {items.length > limit && (
        <details className="more">
          <summary>{rest}</summary>
          {bars(items.slice(limit))}
        </details>
      )}
    </>
  ) : (
    <p className="empty">{empty}</p>
  );
}
export function Columns({
  items,
  tone = "accent",
  show = "value",
  height = 88,
  empty = "No data in this range.",
}: {
  items: { label: string; value: number; tone?: Tone }[];
  tone?: Tone;
  show?: "value" | "share";
  height?: number;
  empty?: string;
}) {
  const max = Math.max(1, ...items.map((i) => i.value)),
    sum = items.reduce((n, i) => n + i.value, 0);
  return sum ? (
    <ol className="columns" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
      {items.map((item) => (
        <li key={item.label}>
          <span className="numeric">
            {show === "share" ? percent(item.value, sum) : number(item.value)}
          </span>
          <i
            style={{
              height: Math.max(3, (item.value / max) * height),
              background: color(item.tone ?? tone),
            }}
          />
          <span className="column-label">{item.label}</span>
        </li>
      ))}
    </ol>
  ) : (
    <p className="empty">{empty}</p>
  );
}
