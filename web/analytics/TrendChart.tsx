// One measure over time against the period before it. The line is read by pointing, touching or
// with the arrow keys; the data table below holds the same values.
import { useId, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { DataTable, useEscape, useHeldReadout } from "../charts";
import { number } from "../data";
import { change, pointLabel, pointTitle } from "./format";
import { Tick, type Compare } from "./parts";

/** `value` is null where the measure does not exist, e.g. a ratio on a day without visits. */
export type TrendPoint = { at: string; value: number | null };

export function scale(values: number[], whole: boolean) {
  const high = Math.max(...values, whole ? 1 : 0) || 1,
    // The finest round step (1, 2 or 5 times a power of ten) that needs at most four gridlines.
    power = 10 ** (Math.floor(Math.log10(high)) - 1),
    step = [1, 2, 5, 10, 20, 50].map((n) => n * power).find((s) => high / s <= 4 && (!whole || s >= 1))!;
  const top = Math.max(step, Math.ceil(high / step) * step),
    ticks: number[] = [];
  for (let t = 0; t <= top + step / 2; t += step) ticks.push(t);
  return { top, ticks };
}

/** Positions of about `most` evenly spaced axis labels: every fourth hour, or days up to the newest. */
export function axisLabels(length: number, hourly = false, most = 7): number[] {
  if (length <= 1) return length ? [0] : [];
  if (hourly) return Array.from({ length: Math.ceil(length / 4) }, (_, i) => i * 4);
  const every = [1, 2, 3, 4, 5, 6, 7, 10, 14, 15, 21, 30].find((n) => (length - 1) / n <= most - 1) ?? length - 1,
    out: number[] = [];
  // Counted back from the end, so the newest day is always named.
  for (let i = length - 1; i > every * 0.6; i -= every) out.unshift(i);
  return [0, ...out];
}

const WIDTH = 1000,
  HEIGHT = 200;

export function TrendChart({
  label,
  current,
  previous: earlier,
  compare,
  names,
  format = number,
  whole = true,
  partial = false,
  height = 240,
  empty = "No visits in this range.",
  detail,
  columns = [],
  onPick,
}: {
  /** What is charted, e.g. "Visitors". */
  label: string;
  current: TrendPoint[];
  previous?: TrendPoint[] | null;
  /** Lets the key switch the earlier period on and off. Without it the line is always drawn. */
  compare?: Compare;
  /** The two periods in words, for the key and the table. */
  names: { current: string; previous?: string };
  format?: (value: number) => string;
  /** Counts have no fractional gridlines. */
  whole?: boolean;
  /** The last point is still being counted. */
  partial?: boolean;
  height?: number;
  empty?: string;
  /** More for the readout at a point, e.g. its split by app. */
  detail?: (index: number) => ReactNode;
  /** Further table columns, aligned with `current`. */
  columns?: { name: string; values: (number | null)[] }[];
  /** Opens a day: by click, Enter, the button a touch brings up, or from the table. */
  onPick?: (day: string) => void;
}) {
  const [at, setAt] = useState<number | null>(null),
    [touch, setTouch] = useState(false),
    plot = useRef<HTMLDivElement>(null),
    id = useId();
  useEscape(at !== null, () => setAt(null));
  useHeldReadout(touch && at !== null, plot, () => setAt(null));
  const previous = compare?.on === false ? null : earlier,
    hourly = current[0]?.at.length === 13,
    // A day keeps its full width while it is running, so the line grows into it.
    length = hourly ? 24 : Math.max(current.length, earlier?.length ?? 0),
    values = [...current, ...(previous ?? [])].flatMap((p) => (p.value === null ? [] : [p.value])),
    { top, ticks } = scale(values, whole),
    // Also with the earlier line switched off: the key that brings it back stays.
    blank = ![...current, ...(earlier ?? [])].some((p) => (p.value ?? 0) > 0),
    x = (i: number) => (length > 1 ? (i / (length - 1)) * WIDTH : WIDTH / 2),
    y = (v: number) => HEIGHT - (v / top) * HEIGHT,
    left = (i: number) => `${x(i) / (WIDTH / 100)}%`,
    topOf = (v: number) => `${y(v) / (HEIGHT / 100)}%`;
  const line = (points: TrendPoint[], from = 0, to = points.length - 1) => {
    let d = "",
      pen = false;
    for (let i = from; i <= to; i++) {
      const v = points[i]?.value ?? null;
      if (v !== null) d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      pen = v !== null;
    }
    return d;
  };
  const last = current.length - 1,
    solidEnd = partial ? last - 1 : last,
    lone = current.length === 1 || (partial && last === 0),
    known = current.every((p) => p.value !== null),
    index = at === null ? null : Math.min(at, length - 1);
  // The hour or day a position stands for, also where the current line has not arrived yet.
  const when = (i: number) =>
    current[i]?.at ?? (hourly ? `${current[0]!.at.slice(0, 10)}T${String(i).padStart(2, "0")}` : "");
  // A range of one day is already open, and an hour is not a range.
  const canPick = !!onPick && !hourly && !blank && current.length > 1,
    pick = (i: number) => {
      const day = current[i]?.at;
      if (!canPick || !day) return;
      setAt(null);
      onPick(day);
    };
  const soFar = (i: number) => (partial && i === last ? ", so far" : "");

  const track = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    setTouch(e.pointerType === "touch");
    setAt(Math.min(length - 1, Math.max(0, Math.round(((e.clientX - box.left) / Math.max(1, box.width)) * (length - 1)))));
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === "Enter" && e.target === e.currentTarget && canPick) {
      e.preventDefault();
      pick(index ?? last);
      return;
    }
    const from = index ?? last,
      to = {
        ArrowLeft: from - 1,
        ArrowRight: from + 1,
        PageUp: from - 7,
        PageDown: from + 7,
        Home: 0,
        End: length - 1,
      }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    setAt(Math.min(length - 1, Math.max(0, to)));
  };
  const readout = (i: number) => {
    const now = current[i]?.value ?? null,
      before = previous?.[i]?.value ?? null;
    return [
      `${pointTitle(when(i))}${soFar(i)}: ${now === null ? "no data" : format(now)}`,
      before !== null && `previous period, ${pointTitle(previous![i]!.at)}: ${format(before)}`,
    ]
      .filter(Boolean)
      .join("; ");
  };
  const moved = index === null || (partial && index === last) ? null : change(current[index]?.value ?? null, previous?.[index]?.value),
    // A change is not named between two figures that read the same.
    differs = moved && moved.direction !== "same" && format(current[index!]!.value!) !== format(previous![index!]!.value!);
  const labels = axisLabels(length, hourly);

  return (
    <figure className="an-chart">
      <div className="an-chart-frame" style={{ "--gutter": `${Math.max(...ticks.map((t) => format(t).length))}ch` } as React.CSSProperties}>
        <div className="an-ticks" style={{ height }} aria-hidden="true">
          {!blank && ticks.map((t) => (
            <span key={t} style={{ top: topOf(t) }}>
              {format(t)}
            </span>
          ))}
        </div>
        <div
          ref={plot}
          className={canPick ? "an-plot can-pick" : "an-plot"}
          style={{ height }}
          tabIndex={blank ? undefined : 0}
          role={blank ? "img" : "slider"}
          aria-label={blank ? `${label}: ${empty}` : `${label} over time. Use the arrow keys to read each value${canPick ? ", Enter to open that day" : ""}`}
          aria-orientation={blank ? undefined : "horizontal"}
          aria-valuemin={blank ? undefined : 0}
          aria-valuemax={blank ? undefined : length - 1}
          aria-valuenow={blank ? undefined : (index ?? last)}
          aria-valuetext={blank ? undefined : readout(index ?? last)}
          onKeyDown={blank ? undefined : key}
          onFocus={(e) => {
            // Only for the keyboard: a click already set the position under the pointer.
            if (!blank && e.currentTarget.matches(":focus-visible")) setAt((i) => i ?? last);
          }}
          onBlur={() => setAt(null)}
          onPointerDown={blank ? undefined : track}
          onPointerMove={blank ? undefined : track}
          onPointerLeave={(e) => {
            if (e.pointerType !== "touch") setAt(null);
          }}
          onClick={() => {
            // A tap only reads; the readout then has a button.
            if (!touch && index !== null) pick(index);
          }}
        >
          <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden="true">
            {ticks.map((t) => (
              <line key={t} className={t ? "an-grid" : "an-base"} x1="0" x2={WIDTH} y1={y(t)} y2={y(t)} />
            ))}
            {!blank && (
              <>
                {known && !lone && (
                  <path className="an-area" d={`${line(current)}L${x(last).toFixed(1)},${HEIGHT}L0,${HEIGHT}Z`} />
                )}
                {previous && <path className="an-line previous" d={line(previous)} />}
                <path className="an-line" d={line(current, 0, solidEnd)} />
                {partial && last > 0 && <path className="an-line partial" d={line(current, last - 1, last)} />}
              </>
            )}
          </svg>
          {!blank && (partial || lone) && index === null && current[last]?.value != null && (
            <i className="an-dot open" style={{ left: left(last), top: topOf(current[last].value) }} aria-hidden="true" />
          )}
          {index !== null && !blank && (
            <div className={x(index) < WIDTH / 2 ? "an-cursor" : "an-cursor end"} style={{ left: left(index) }} aria-hidden="true">
              {previous?.[index]?.value != null && <i className="an-dot previous" style={{ top: topOf(previous[index].value) }} />}
              {current[index]?.value != null && <i className="an-dot" style={{ top: topOf(current[index].value) }} />}
              <div className="an-tip">
                <span className="an-tip-row">
                  <i className="an-key" />
                  <strong>{current[index]?.value == null ? (index > last ? "Not yet" : "—") : format(current[index].value)}</strong>
                  <span>
                    {pointTitle(when(index))}
                    {soFar(index)}
                  </span>
                </span>
                {previous?.[index]?.value != null && (
                  <span className="an-tip-row">
                    <i className="an-key previous" />
                    <strong>{format(previous[index].value)}</strong>
                    <span>{pointTitle(previous[index].at)}</span>
                  </span>
                )}
                {differs && (
                  <span className="an-tip-note">
                    {moved.direction === "up" ? "↑" : "↓"} {moved.text}
                  </span>
                )}
                {detail?.(index)}
                {canPick &&
                  current[index] &&
                  (touch ? (
                    <button
                      type="button"
                      tabIndex={-1}
                      // The press must neither move the reading nor take focus, which would close it.
                      onPointerDown={(e) => e.stopPropagation()}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={(e) => {
                        e.stopPropagation();
                        pick(index);
                      }}
                    >
                      Open this day
                    </button>
                  ) : (
                    <span className="an-tip-action">Open this day</span>
                  ))}
              </div>
            </div>
          )}
          {blank && <p className="an-chart-empty">{empty}</p>}
        </div>
        <div className="an-axis" aria-hidden="true">
          {labels.map((i, n) => (
            <span
              key={i}
              className={[i === 0 && length > 1 ? "first" : i === length - 1 && length > 1 ? "last" : "", n % 2 && i !== length - 1 ? "minor" : ""].join(" ").trim() || undefined}
              style={{ left: left(i) }}
            >
              {partial && i === last && current[last]!.at.length === 10 ? (
                <>
                  Today<span className="an-axis-more">, so far</span>
                </>
              ) : (
                pointLabel(when(i))
              )}
            </span>
          ))}
        </div>
      </div>
      <div className="an-chart-foot">
        {names.previous && earlier && !blank ? (
          <ul className="an-keys" id={`${id}-keys`}>
            <li>
              <i className="an-key" />
              {names.current}
            </li>
            <li>
              {compare ? (
                <button type="button" className="an-key-switch" aria-pressed={compare.on} onClick={() => compare.set(!compare.on)}>
                  <Tick on={compare.on} />
                  <i className="an-key previous" />
                  <span className="sr-only">Compare with </span>
                  {names.previous}
                </button>
              ) : (
                <>
                  <i className="an-key previous" />
                  {names.previous}
                </>
              )}
            </li>
          </ul>
        ) : (
          <span />
        )}
        <DataTable label={label}>
          <table>
            <thead>
              <tr>
                <th>{hourly ? "Hour" : "Date"}</th>
                <th className="numeric">{label}</th>
                {previous && <th className="numeric">Previous period</th>}
                {columns.map((c) => (
                  <th key={c.name} className="numeric">
                    {c.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {current.map((p, i) => (
                <tr key={p.at}>
                  <td className="nowrap">
                    {canPick ? (
                      <button type="button" className="link-button" onClick={() => pick(i)}>
                        <span className="sr-only">Open </span>
                        {p.at}
                      </button>
                    ) : (
                      p.at.replace("T", " ")
                    )}
                    {p.at.length === 13 && ":00"}
                    {soFar(i)}
                  </td>
                  <td className="numeric">{p.value === null ? "—" : format(p.value)}</td>
                  {previous && <td className="numeric">{previous[i]?.value == null ? "—" : format(previous[i].value)}</td>}
                  {columns.map((c) => (
                    <td key={c.name} className="numeric">
                      {c.values[i] == null ? "—" : number(c.values[i])}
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

/** Shape only, from zero, so rows compare fairly by form. The figure stands beside it. */
export function MiniTrend({ values, tone, label }: { values: number[]; tone: string; label: string }) {
  if (values.length < 2 || !values.some((v) => v > 0)) return <span className="an-mini" aria-hidden="true" />;
  const high = Math.max(...values),
    points = values.map((v, i) => `${((i / (values.length - 1)) * 100).toFixed(2)},${(29 - (v / high) * 26).toFixed(2)}`),
    d = `M${points.join("L")}`;
  return (
    <svg className="an-mini" viewBox="0 0 100 30" preserveAspectRatio="none" role="img" aria-label={label}>
      <path className="an-mini-area" d={`${d}L100,30L0,30Z`} style={{ fill: `var(--${tone})` }} />
      <path className="an-mini-line" d={d} style={{ stroke: `var(--${tone})` }} />
    </svg>
  );
}
