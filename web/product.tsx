// Shared by Usage, Performance and Storage: every app side by side, and one app's figures above
// the chart they drive.
import "./analytics/analytics.css";
import "./product.css";
import type { ReactNode } from "react";
import { BUILTIN_APPS, type BuiltinApp } from "../src/contract";
import { MiniTrend, TrendChart } from "./analytics/TrendChart";
import { LineChart, TableScroll } from "./charts";
import { appName, number, percent } from "./data";
import { useQueryParam } from "./hooks";
import { appTone } from "./shell/tones";
import { SortHeader, sortRows, useLocalSort, useUrlSort, type Sort } from "./table";
import { HeaderControls, LevelBadge } from "./ui";

export type OpenApp = (id: string) => void;
type Level = "basic" | "detailed";

/** Which people a page's figures cover, beside the timeframe they cover. */
export const PageLevel = ({ level }: { level: Level }) => (
  <HeaderControls>
    <LevelBadge level={level} />
  </HeaderControls>
);

// ---- All apps ---------------------------------------------------------------------------

export type Column = { id: string; label: string } & (
  | {
      /** null where the app has no such figure: it shows as "—" and sorts last. */
      of: (app: BuiltinApp) => number | null;
      format?: (value: number, app: BuiltinApp) => ReactNode;
    }
  | { trend: (app: BuiltinApp) => number[] }
);

/** One row per app. OpenZCAD Beta and Stable are two apps, so nothing here adds them up. */
export function CompareTable({
  label,
  columns,
  apps = BUILTIN_APPS,
  initial,
  note,
  onApp,
}: {
  label: string;
  columns: Column[];
  apps?: readonly BuiltinApp[];
  initial: Sort;
  note?: ReactNode;
  /** Opens the same page for one app. */
  onApp?: OpenApp;
}) {
  // A single day has no trend.
  const shown = columns.filter((c) => "of" in c || apps.some((app) => c.trend(app).length > 1)),
    by = Object.fromEntries(columns.flatMap((c) => ("of" in c ? [[c.id, c.of]] : []))),
    [sort, setSort] = useUrlSort(["app", ...Object.keys(by)], initial);
  return (
    <section className="panel pd-compare" aria-label={label}>
      <TableScroll label={label}>
        <table>
          <thead>
            <tr>
              <SortHeader id="app" sort={sort} onSort={setSort}>
                App
              </SortHeader>
              {shown.map((c) =>
                "of" in c ? (
                  <SortHeader key={c.id} id={c.id} sort={sort} onSort={setSort} numeric>
                    {c.label}
                  </SortHeader>
                ) : (
                  <th key={c.id} scope="col" className="pd-trend">
                    {c.label}
                  </th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {sortRows(apps, sort, { ...by, app: appName }).map((app) => (
              <tr key={app}>
                <th scope="row">
                  <span className="pd-app">
                    <span className={`swatch ${app}`} />
                    {onApp ? (
                      <button type="button" onClick={() => onApp(app)}>
                        {appName(app)}
                      </button>
                    ) : (
                      appName(app)
                    )}
                  </span>
                </th>
                {shown.map((c) => {
                  if (!("of" in c))
                    return (
                      <td key={c.id} className="pd-trend">
                        <MiniTrend values={c.trend(app)} tone={appTone[app]} label={`${appName(app)}: ${c.label}`} />
                      </td>
                    );
                  const value = c.of(app);
                  return (
                    <td key={c.id} className={value === null ? "numeric muted" : "numeric"}>
                      {value === null ? "—" : (c.format ?? number)(value, app)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
      {note && <p className="panel-note">{note}</p>}
    </section>
  );
}

export type Measure = {
  id: string;
  label: string;
  /** One value per day, or null for an app without the measure. */
  of: (app: BuiltinApp) => (number | null)[] | null;
  format?: (value: number) => string;
  unit?: number;
  /** Said when every value is zero or missing. */
  empty?: string;
};

/**
 * One measure over time, a line per app. The choice is the same one that the page of an app has.
 * A single day has no line, and the table above already has its figures.
 */
export function AppsChart({ days, measures, partial }: { days: string[]; measures: Measure[]; partial: boolean }) {
  const [chosen, choose] = useQueryParam("metric", ""),
    measure = measures.find((m) => m.id === chosen) ?? measures[0]!;
  if (days.length < 2) return null;
  return (
    <section className="panel" aria-label="Apps over time">
      <div className="an-card-head">
        <h2>Per day</h2>
        <div className="an-tabs" role="group" aria-label="Measure">
          {measures.map((m) => (
            <button key={m.id} type="button" aria-pressed={m === measure} onClick={() => choose(m === measures[0] ? "" : m.id)}>
              {m.label}
            </button>
          ))}
        </div>
      </div>
      <LineChart
        key={measure.id}
        label={`${measure.label} per day by app`}
        days={days}
        partial={partial}
        format={measure.format}
        unit={measure.unit}
        empty={measure.empty}
        series={BUILTIN_APPS.flatMap((app) => {
          const values = measure.of(app);
          return values ? [{ name: appName(app), values, tone: appTone[app] }] : [];
        })}
      />
    </section>
  );
}

/** Shares side by side: a row per kind of use, a column per app. */
export function ShareTable({
  label,
  column,
  apps,
  rows,
  of,
}: {
  label: string;
  /** What a row is. */
  column: string;
  apps: readonly BuiltinApp[];
  rows: { id: string; name: string }[];
  /** A share from 0 to 1; null where the app has no such figure. */
  of: (app: BuiltinApp, id: string) => number | null;
}) {
  const [sort, setSort] = useLocalSort({ key: apps[0]!, dir: "desc" });
  return (
    <TableScroll label={label} className="pd-shares">
      <table>
        <thead>
          <tr>
            <SortHeader id="name" sort={sort} onSort={setSort}>
              {column}
            </SortHeader>
            {apps.map((app) => (
              <SortHeader key={app} id={app} sort={sort} onSort={setSort} numeric>
                {appName(app)}
              </SortHeader>
            ))}
          </tr>
        </thead>
        <tbody>
          {sortRows(rows, sort, {
            name: (r) => r.name,
            ...Object.fromEntries(apps.map((app) => [app, (r: { id: string }) => of(app, r.id)])),
          }).map((r) => (
            <tr key={r.id}>
              <th scope="row">{r.name}</th>
              {apps.map((app) => {
                const value = of(app, r.id);
                return (
                  <td key={app} className={value === null ? "numeric muted" : "numeric"}>
                    {value === null ? "—" : percent(value, 1)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}

// ---- One app ----------------------------------------------------------------------------

export type Figure = {
  id: string;
  label: string;
  value: string;
  note?: ReactNode;
  days: { day: string; value: number | null }[];
  /** Charted values are counted in this unit, so that the axis steps in round numbers of it. */
  unit?: number;
  format?: (value: number) => string;
  /** The last day is still being counted. */
  partial?: boolean;
  /** Said when every value is zero or missing. */
  empty?: string;
};
export type FigureGroup = { level: Level; figures: Figure[] };

/**
 * An app's key figures. Pressing one charts it; a single day has nothing to chart. Groups keep
 * all accounts apart from opted-in people.
 */
export function FigureChart({ label, groups, foot }: { label: string; groups: FigureGroup[]; foot?: ReactNode }) {
  const figures = groups.flatMap((g) => g.figures),
    [chosen, choose] = useQueryParam("metric", ""),
    shown = figures.find((f) => f.id === chosen) ?? figures[0]!,
    charted = figures.some((f) => f.days.length > 1),
    { unit = 1, format = number } = shown;
  return (
    <section className="panel an-main" aria-label={label}>
      {groups.length === 1 && <PageLevel level={groups[0]!.level} />}
      <div className="pd-figures">
        {groups.map(({ level, figures: group }) => (
          <div key={level} className={`pd-group of-${group.length}`}>
            {groups.length > 1 && <LevelBadge level={level} />}
            <div role="group" aria-label={level === "basic" ? "Everyone" : "Opted-in"}>
              {group.map((f) => {
                const body = (
                  <>
                    <span className="an-metric-label">{f.label}</span>
                    <strong className="an-metric-value">{f.value}</strong>
                    <span className="an-change">{f.note}</span>
                  </>
                );
                return charted ? (
                  <button
                    key={f.id}
                    type="button"
                    className="an-metric"
                    aria-pressed={f === shown}
                    title={`Chart ${f.label.toLowerCase()}`}
                    onClick={() => choose(f === figures[0] ? "" : f.id)}
                  >
                    {body}
                  </button>
                ) : (
                  <div key={f.id} className="an-metric">
                    {body}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      {charted && (
        <TrendChart
          key={shown.id}
          label={shown.label}
          current={shown.days.map(({ day, value }) => ({ at: day, value: value === null ? null : value / unit }))}
          names={{ current: shown.label }}
          format={(value) => format(value * unit)}
          whole={unit === 1}
          partial={shown.partial}
          empty={shown.empty ?? "No data in this range."}
        />
      )}
      {foot && <p className="panel-note pd-foot">{foot}</p>}
    </section>
  );
}
