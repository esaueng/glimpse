// Usage and Storage: what people do in the built-in apps, and what they keep in the cloud.
import { BUILTIN_APPS, isBuiltinApp, productOf, type AdoptionRow, type BuiltinApp, type Row } from "../src/contract";
import {
  ACTIVITY_MIN_COUNT,
  CELLS,
  EXPANDED,
  LIBRARY_EVENTS,
  LIBRARY_MODELS,
  libraryMetric,
  expandedMetric,
  PARTS,
  SIZES,
  TIMINGS,
  type ActivityField,
  type CensusRow,
} from "../src/expanded";
import { Columns, RangeBars, RankBars, TableScroll, shortDay, sizeLabels, timingLabels, type Tone } from "./charts";
import {
  activityValue,
  appName,
  bucketCounts,
  bytes,
  byteUnit,
  censusHistory,
  dailyTotals,
  grouped,
  hasSnapshots,
  isUnfinished,
  latestAdoption,
  latestCensus,
  number,
  percent,
  ratio,
  signed,
  total,
  utcDays,
  type Loaded,
} from "./data";
import { bucketLabel, capitalize, cellLabels, label, operationLabels, partLabels } from "./labels";
import {
  AppsChart,
  CompareTable,
  FigureChart,
  PageLevel,
  ShareTable,
  type Column,
  type Figure,
  type FigureGroup,
  type Measure,
  type OpenApp,
} from "./product";
import { senders, timingTones } from "./scope";
import { SortHeader, sortRows, useLocalSort } from "./table";
import { LevelBadge, Panel } from "./ui";

type PageProps = { data: Loaded; app: string; /** Opens the same page for one app. */ onApp?: OpenApp };

/** An app as a row of RangeBars. */
const appRow = (app: BuiltinApp) => ({ key: app, app, name: appName(app) });
const sum = (values: number[]) => values.reduce((n, v) => n + v, 0);
const sizeRanges = sizeLabels.map((name, i) => ({ name, tone: (["accent", "tone-2", "tone-3", "warn"] as Tone[])[i]! }));
const partRanges = partLabels.map((name, i) => ({ name, tone: (["tone-3", "tone-2", "accent", "fea", "warn"] as Tone[])[i]! }));
const timingRanges = timingLabels.map((name, i) => ({ name, tone: timingTones[i]! }));

/** Values of one event for the apps that send it; null for the others, which is not the same as zero. */
const countOf = (data: Loaded, event: string) => {
  const apps = senders(event);
  return (app: BuiltinApp) => (apps.includes(app) ? total(data.optional.rows, event, app) : null);
};
const dailyOf = (data: Loaded, event: string) => {
  const apps = senders(event);
  return (app: BuiltinApp) => (apps.includes(app) ? dailyTotals(data.optional, event, app).map((d) => d.value) : null);
};
/** A snapshot figure on every day of the range; null on days without a snapshot. */
function snapshotDays<T extends { day: string }>(data: Loaded, rows: T[], key: (row: T) => number) {
  const days = new Map(rows.map((r) => [r.day, key(r)]));
  return utcDays(data.basic.range).map((day) => days.get(day) ?? null);
}
/** "+12 since 26 Nov", from the first snapshot in the range to the latest. */
function since<T extends { day: string }>(rows: T[], key: (row: T) => number, format = number) {
  const first = rows[0],
    last = rows.at(-1);
  return first && last && first !== last ? `${signed(key(last) - key(first), format)} since ${shortDay(first.day)}` : "";
}
const adoptionOf = (data: Loaded, app: string): AdoptionRow[] => data.basic.adoption?.filter((r) => r.app === app) ?? [];
const NO_SNAPSHOT = "No snapshot received in this range.";

// ---- Usage --------------------------------------------------------------------------------

const activityRows: [ActivityField, string][] = [
  ["active7d", "Saved in the last 7 days"],
  ["active30d", "Saved in the last 30 days"],
  ["idle90d", "No save for 90 days or more"],
];
/**
 * Activity counts from the latest OpenZCAD snapshot. "Withheld" (k-threshold) and
 * "Not collected" (older OpenZCAD, or migration 0005 pending) stay distinct from "—".
 */
export function AccountActivity({ row, pending = false }: { row: CensusRow; pending?: boolean }) {
  return (
    <dl className="pd-rows">
      {activityRows.map(([key, name]) => {
        const shown = activityValue(row, key);
        return (
          <div key={key}>
            <dt>{name}</dt>
            {shown.state === "value" ? (
              <dd>
                <span className="numeric big">{number(shown.value)}</span>{" "}
                <span className="muted small">{percent(shown.value, row.accounts)} of accounts</span>
              </dd>
            ) : shown.state === "withheld" ? (
              <dd>
                <span className="gap-value">Withheld</span>{" "}
                <span className="muted small">Fewer than {ACTIVITY_MIN_COUNT} accounts are in or outside this count</span>
              </dd>
            ) : (
              <dd>
                <span className="gap-value">Not collected</span>{" "}
                <span className="muted small">
                  {pending ? "Glimpse migration 0005 not applied" : "Not sent by OpenZCAD for this snapshot"}
                </span>
              </dd>
            )}
          </div>
        );
      })}
    </dl>
  );
}

/** Feature categories an app can send: OpenLattice3D has no edit, mesh or solve. */
/** The categories an app can send, and those it did: an app that lists its own events can have more. */
const categoriesOf = (rows: Row[], app: BuiltinApp) => [
  ...new Set([
    ...EXPANDED.feature_category!.filter((bucket) => expandedMetric("feature_category", bucket, productOf(app))),
    ...rows.filter((r) => r.app === app && r.event === "feature_category").map((r) => r.bucket),
  ]),
];

export function Usage({ data, app, onApp }: PageProps) {
  return isBuiltinApp(app) ? <AppUsage data={data} app={app} /> : <AllUsage data={data} onApp={onApp} />;
}

function AllUsage({ data, onApp }: { data: Loaded; onApp?: OpenApp }) {
  const rows = data.optional.rows,
    census = data.optional.census;
  const columns: Column[] = [
    // None received is not zero: an app may not send them yet.
    { id: "sessions", label: "Workspace sessions", of: (a) => total(data.basic.rows, "workspace_session", a) || null },
    { id: "opened", label: "Workspaces opened", of: countOf(data, "workspace_opened") },
    { id: "exports", label: "Exports", of: countOf(data, "export_completed") },
    { id: "solves", label: "Solver runs", of: countOf(data, "solver_completed") },
    { id: "lattices", label: "Lattices", of: countOf(data, "generation_completed") },
    { id: "accounts", label: "All cloud accounts", of: (a) => (hasSnapshots(a) ? (latestAdoption(data.basic, a)?.accounts ?? null) : null) },
    { id: "projects", label: "Cloud projects", of: (a) => (hasSnapshots(a) ? (latestCensus(census, a)?.projects ?? null) : null) },
  ];
  const measures: Measure[] = [
    { id: "opened", label: "Workspaces opened", of: dailyOf(data, "workspace_opened") },
    {
      id: "sessions",
      label: "Workspace sessions",
      of: (a) => (total(data.basic.rows, "workspace_session", a) ? dailyTotals(data.basic, "workspace_session", a).map((d) => d.value) : null),
      empty: "No app starts received in this range.",
    },
    { id: "exports", label: "Exports", of: dailyOf(data, "export_completed") },
    {
      id: "accounts",
      label: "All cloud accounts",
      of: (a) => (hasSnapshots(a) ? snapshotDays(data, adoptionOf(data, a), (r) => r.accounts) : null),
    },
  ];
  const work = Object.fromEntries(
      BUILTIN_APPS.map((a) => {
        const buckets = categoriesOf(rows, a),
          counts = bucketCounts(rows, "feature_category", buckets, a);
        return [a, new Map(buckets.map((bucket, i) => [bucket, counts[i]!]))];
      }),
    ),
    kinds = [...new Set([...EXPANDED.feature_category!, ...BUILTIN_APPS.flatMap((a) => [...work[a]!.keys()])])];
  return (
    <>
      <PageLevel level="detailed" />
      <CompareTable
        label="Usage by app"
        columns={columns}
        initial={{ key: "opened", dir: "desc" }}
        note="Workspace sessions are the app starts received, with or without opt-in: reloads count again, and browsers with Do Not Track or Global Privacy Control send none. All cloud accounts covers everyone with an account. The other figures come from people who opted in. Exports and solver runs count completed ones."
        onApp={onApp}
      />
      <AppsChart days={utcDays(data.optional.range)} measures={measures} partial={isUnfinished(data.optional)} />
      <div className="split">
        <Panel title="What people work on" note="Share of each app's use" className="wide">
          <ShareTable
            label="What people work on"
            column="Work"
            apps={BUILTIN_APPS}
            rows={kinds.map((id) => ({ id, name: bucketLabel("feature_category", id) }))}
            of={(a, bucket) => {
              const all = sum([...work[a]!.values()]),
                count = work[a]!.get(bucket);
              return all && count !== undefined ? count / all : null;
            }}
          />
        </Panel>
        <Panel title="Parts per saved model" className="narrow">
          <RangeBars
            label="Parts per saved model"
            column="App"
            ranges={partRanges}
            above={{ from: 3, text: "11 or more" }}
            rows={BUILTIN_APPS.filter((a) => senders("part_count").includes(a)).map((a) => ({
              ...appRow(a),
              values: bucketCounts(rows, "part_count", PARTS, a),
            }))}
          />
        </Panel>
      </div>
    </>
  );
}

function AppUsage({ data, app }: { data: Loaded; app: BuiltinApp }) {
  const rows = data.optional.rows,
    days = utcDays(data.optional.range).length,
    sends = (event: string) => senders(event).includes(app),
    latest = hasSnapshots(app) ? latestCensus(data.optional.census, app) : undefined;
  const count = (id: string, name: string, event: string): Figure => {
    const n = total(rows, event, app);
    return {
      id,
      label: name,
      value: number(n),
      note: days > 1 ? `${number(Math.round(n / days))} per day` : "",
      days: dailyTotals(data.optional, event, app),
      partial: isUnfinished(data.optional),
    };
  };
  const detailed = [
    count("opened", "Workspaces opened", "workspace_opened"),
    ...(sends("solver_completed") ? [count("solves", "Solver runs completed", "solver_completed")] : []),
    ...(sends("generation_completed") ? [count("lattices", "Lattices generated", "generation_completed")] : []),
    count("exports", "Exports completed", "export_completed"),
    ...(sends("feature_used") && !hasSnapshots(app) ? [count("features", "Features used", "feature_used")] : []),
  ];
  const groups: FigureGroup[] = hasSnapshots(app)
    ? [
        { level: "basic", figures: accountFigures(data, app) },
        { level: "detailed", figures: [...optedInFigures(censusHistory(data.optional.census, app)), ...detailed] },
      ]
    : [
        { level: "basic", figures: [sessionFigure(data, app)] },
        { level: "detailed", figures: detailed },
      ];
  const operations = grouped(rows, (r) => r.event === "feature_operation" && r.app === app).map((r) => ({
    label: label(operationLabels, r.bucket),
    value: r.count,
    title: r.bucket,
  }));
  const categories = categoriesOf(rows, app),
    categoryCounts = bucketCounts(rows, "feature_category", categories, app),
    parts = sends("part_count") && (
      <Shares title="Parts per saved model" noun="saves" labels={["0", "1", "2–10", "11–100", "101+"]} values={bucketCounts(rows, "part_count", PARTS, app)} />
    );
  return (
    <>
      <FigureChart label="Usage over time" groups={groups} />
      <div className="pd-panels">
        {latest && (
          <Panel title="Account activity" note={`Opted-in accounts · snapshot ${shortDay(latest.day)} UTC`}>
            <AccountActivity row={latest} pending={(data.optional.pendingMigrations ?? []).includes("0005_census_activity.sql")} />
          </Panel>
        )}
        {latest && parts}
        {sends("feature_operation") && (
          <Panel title="Top CAD operations" note={`${number(operations.length)} kinds`}>
            <RankBars items={operations} share limit={8} rest={`All ${number(operations.length)} operations`} />
          </Panel>
        )}
        {productOf(app) === "openfea" && <Simulation data={data} app={app} />}
        <Panel title="What people work on" note={sum(categoryCounts) ? `${number(sum(categoryCounts))} uses` : undefined}>
          <RankBars
            share
            empty="No feature categories in this range."
            items={
              sum(categoryCounts)
                ? categories.map((bucket, i) => ({ label: bucketLabel("feature_category", bucket), value: categoryCounts[i]! })).sort((a, b) => b.value - a.value)
                : []
            }
          />
        </Panel>
        {!latest && parts}
        {sends("lattice_cells") && (
          <Shares
            title="Unit cells per generated lattice"
            noun="lattices"
            labels={CELLS.map((bucket) => cellLabels[bucket])}
            values={bucketCounts(rows, "lattice_cells", CELLS, app)}
            empty="No lattice sizes in this range. OpenLattice3D sends them only after opt-in."
          />
        )}
      </div>
      {productOf(app) === "openzcad" && <LibraryUsage rows={rows} app={app} />}
    </>
  );
}

const models: Record<(typeof LIBRARY_MODELS)[number] | "catalog", string> = {
  catalog: "Catalog", rack: "Custom hammer holder", bin: "Gridfinity bin", holder: "Stock hammer holder",
  foot: "Walking stick foot", tv_mount: "Apple TV mount", filter: "Filter bracket", clothespin: "Clothespin",
  shield: "Camera shield", other: "Other models",
};
const actions: Record<(typeof LIBRARY_EVENTS)[number], string> = {
  library_view: "Views", library_printables: "From Printables", library_return: "Returns",
  library_customize: "Edited", library_stl: "STL", library_step: "STEP",
  library_custom_export: "Edited exports", library_editor: "Editor opens", library_order: "Shop clicks",
};
function LibraryUsage({ rows, app }: { rows: Row[]; app: BuiltinApp }) {
  const groups = ["catalog", ...LIBRARY_MODELS] as const;
  const counts = LIBRARY_EVENTS.map((event) => bucketCounts(rows, event, groups, app));
  return (
    <Panel title="Model library" note="Separate opt-in · event counts">
      {counts.some((series) => series.some(Boolean)) ? (
        <TableScroll label="Model library activity" className="wide">
          <table>
            <thead>
              <tr>
                <th scope="col">Model</th>
                {LIBRARY_EVENTS.map((key) => <th key={key} scope="col" className="numeric">{actions[key]}</th>)}
              </tr>
            </thead>
            <tbody>
              {groups.map((group, i) => (
                <tr key={group}>
                  <th className="nowrap" scope="row">{models[group]}</th>
                  {LIBRARY_EVENTS.map((key, j) => (
                    <td className="numeric" key={key}>{libraryMetric(key, group) ? number(counts[j]![i]!) : "—"}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
      ) : <p>No library counts received in this range.</p>}
      <p>Returns count the first visit on a later UTC day in the same browser. Printables requires a visible referrer.
      Edited counts the first successful change per page. Edited exports are a subset of STL and STEP saves.
      Shop clicks count trips to Esau Labs. Purchases and unique visitors are unknown.</p>
    </Panel>
  );
}

/** Every app start, whether or not the person opted in. */
const sessionFigure = (data: Loaded, app: BuiltinApp): Figure => {
  const sessions = total(data.basic.rows, "workspace_session", app);
  return {
    id: "sessions",
    label: "Workspace sessions",
    // Older versions of the apps do not send them, so none received is not a count of zero.
    value: sessions ? number(sessions) : "—",
    note: sessions ? "Includes reloads" : "No app starts received",
    days: dailyTotals(data.basic, "workspace_session", app),
    partial: isUnfinished(data.basic),
    empty: "No app starts received in this range.",
  };
};
/** Everyone with a cloud account, and every app start. */
function accountFigures(data: Loaded, app: BuiltinApp): Figure[] {
  const history = adoptionOf(data, app),
    latest = history.at(-1);
  return [
    {
      id: "accounts",
      label: "All cloud accounts",
      value: latest ? number(latest.accounts) : "—",
      note: latest ? since(history, (r) => r.accounts) : "No snapshot received",
      days: history.map((r) => ({ day: r.day, value: r.accounts })),
      empty: NO_SNAPSHOT,
    },
    {
      id: "signedin",
      label: "Signed-in accounts",
      value: latest ? number(latest.signedInAccounts) : "—",
      note: latest && `${number(latest.signInSessions)} sign-ins`,
      days: history.map((r) => ({ day: r.day, value: r.signedInAccounts })),
      empty: NO_SNAPSHOT,
    },
    sessionFigure(data, app),
  ];
}
function optedInFigures(history: CensusRow[]): Figure[] {
  const latest = history.at(-1);
  return [
    {
      id: "optedin",
      label: "Opted-in accounts",
      value: latest ? number(latest.accounts) : "—",
      note: latest ? since(history, (r) => r.accounts) : "No snapshot received",
      days: history.map((r) => ({ day: r.day, value: r.accounts })),
      empty: NO_SNAPSHOT,
    },
    {
      id: "projects",
      label: "Cloud projects",
      value: latest ? number(latest.projects) : "—",
      note: latest && `${ratio(latest.projects, latest.accounts)} per account`,
      days: history.map((r) => ({ day: r.day, value: r.projects })),
      empty: NO_SNAPSHOT,
    },
  ];
}

/** How often each range came up, as shares of all of them. */
function Shares({ title, noun, labels, values, empty }: { title: string; noun: string; labels: string[]; values: number[]; empty?: string }) {
  return (
    <Panel title={title} note={sum(values) ? `${number(sum(values))} ${noun}` : undefined}>
      <Columns show="share" empty={empty} items={labels.map((text, i) => ({ label: text, value: values[i] ?? 0 }))} />
    </Panel>
  );
}

function Simulation({ data, app }: { data: Loaded; app: BuiltinApp }) {
  const rows = data.optional.rows,
    backends = bucketCounts(rows, "solver_backend", EXPANDED.solver_backend!, app);
  return (
    <Panel title="Simulation workflow" note="Times each step was used">
      <Columns
        items={["model", "mesh", "setup", "run", "results"].map((step) => ({
          label: capitalize(step),
          value: total(rows, `workflow_${step}`, app),
        }))}
      />
      <div className="panel-foot">
        <span className="muted small">Solver backend, {number(sum(backends))} runs</span>
        <RankBars
          share
          empty="No solver runs in this range."
          items={sum(backends) ? ["CPU", "WebGPU", "Unknown"].map((name, i) => ({ label: name, value: backends[i]! })) : []}
        />
      </div>
    </Panel>
  );
}

// ---- Performance: what opted-in people wait for ----------------------------------------------

const operations: { id: string; name: string }[] = [
  { id: "save_latency", name: "Cloud saves" },
  { id: "export_latency", name: "Exports" },
  { id: "mesh_latency", name: "Meshing" },
  { id: "solver_latency", name: "Solving" },
  { id: "operation_latency", name: "In-app operations" },
];
/** Coarse timing ranges per operation, with the share at 10 s or more. */
export function SlowOperations({ data, app }: { data: Loaded; app: string }) {
  const rows = data.optional.rows;
  return (
    <Panel title="Slow operations" note={<LevelBadge level="detailed" />} className="wide">
      {isBuiltinApp(app) ? (
        <RangeBars
          label="Slow operations"
          column="Operation"
          ranges={timingRanges}
          above={{ from: 3, text: "10 s or more" }}
          rows={operations
            .filter((o) => senders(o.id).includes(app))
            .map((o) => ({ key: o.id, name: o.name, values: bucketCounts(rows, o.id, TIMINGS, app) }))}
        />
      ) : (
        <ShareTable
          label="Operations that took 10 s or more"
          column="10 s or more"
          apps={BUILTIN_APPS}
          rows={operations}
          of={(a, event) => {
            const values = bucketCounts(rows, event, TIMINGS, a);
            return sum(values) ? sum(values.slice(3)) / sum(values) : null;
          }}
        />
      )}
    </Panel>
  );
}

// ---- Storage ------------------------------------------------------------------------------

export function Storage({ data, app, onApp }: PageProps) {
  return isBuiltinApp(app) ? <AppStorage data={data} app={app} /> : <AllStorage data={data} onApp={onApp} />;
}

/** Share of the measured sizes that reach 10 MiB; null when nothing was measured. */
const largeShare = (values: number[]) => (sum(values) ? sum(values.slice(2)) / sum(values) : null);
const eachOf = (bytesTotal: number, count: number) => (count ? Math.round(bytesTotal / count) : null);

function AllStorage({ data, onApp }: { data: Loaded; onApp?: OpenApp }) {
  const rows = data.optional.rows,
    history = (a: BuiltinApp) => (hasSnapshots(a) ? censusHistory(data.optional.census, a) : []),
    latest = (a: BuiltinApp) => history(a).at(-1),
    sizes = (event: string) => (a: BuiltinApp) => (senders(event).includes(a) ? sum(bucketCounts(rows, event, SIZES, a)) : null),
    savers = BUILTIN_APPS.filter((a) => senders("project_size").includes(a));
  const columns: Column[] = [
    { id: "stored", label: "Stored in the cloud", of: (a) => latest(a)?.storedBytes ?? null, format: bytes },
    {
      id: "change",
      label: "Change",
      of: (a) => {
        const days = history(a);
        return days.length > 1 ? days.at(-1)!.storedBytes - days[0]!.storedBytes : null;
      },
      format: (value) => signed(value, bytes),
    },
    { id: "projects", label: "Cloud projects", of: (a) => latest(a)?.projects ?? null },
    {
      id: "each",
      label: "Per project",
      of: (a) => {
        const row = latest(a);
        return row ? eachOf(row.storedBytes, row.projects) : null;
      },
      format: bytes,
    },
    { id: "saves", label: "Saves", of: sizes("project_size") },
    { id: "uploads", label: "Uploads", of: sizes("transfer_upload") },
    { id: "downloads", label: "Downloads", of: sizes("transfer_download") },
  ];
  const daily = (id: string, name: string, key: "storedBytes" | "projects"): Measure => ({
    id,
    label: name,
    of: (a) => (hasSnapshots(a) ? snapshotDays(data, history(a), (r) => r[key]) : null),
  });
  return (
    <>
      <PageLevel level="detailed" />
      <CompareTable label="Storage by app" columns={columns} initial={{ key: "stored", dir: "desc" }} onApp={onApp} />
      <AppsChart
        days={utcDays(data.optional.range)}
        partial={false}
        measures={[
          {
            ...daily("stored", "Stored in the cloud", "storedBytes"),
            format: bytes,
            unit: byteUnit(Math.max(...BUILTIN_APPS.flatMap(history).map((r) => r.storedBytes))),
          },
          daily("projects", "Cloud projects", "projects"),
        ]}
      />
      <Panel title="Size of saved projects">
        <RangeBars
          label="Size of saved projects"
          column="App"
          ranges={sizeRanges}
          above={{ from: 2, text: "10 MiB or more" }}
          rows={savers.map((a) => ({ ...appRow(a), values: bucketCounts(rows, "project_size", SIZES, a) }))}
        />
      </Panel>
    </>
  );
}

const transfers = [
  { id: "saves", event: "project_size", name: "Projects saved" },
  { id: "uploads", event: "transfer_upload", name: "Uploads" },
  { id: "downloads", event: "transfer_download", name: "Downloads" },
] as const;

function AppStorage({ data, app }: { data: Loaded; app: BuiltinApp }) {
  const rows = data.optional.rows,
    history = hasSnapshots(app) ? censusHistory(data.optional.census, app) : [],
    latest = history.at(-1),
    sent = transfers.filter((t) => senders(t.event).includes(app)).map((t) => ({ ...t, values: bucketCounts(rows, t.event, SIZES, app) }));
  const figures = hasSnapshots(app)
    ? storedFigures(history)
    : sent.map((t): Figure => {
        const large = largeShare(t.values);
        return {
          id: t.id,
          label: t.name,
          value: number(sum(t.values)),
          note: large === null ? "" : `${percent(large, 1)} at 10 MiB or more`,
          days: dailyTotals(data.optional, t.event, app),
          partial: isUnfinished(data.optional),
        };
      });
  return (
    <>
      <FigureChart
        label="Storage over time"
        groups={[{ level: "detailed", figures }]}
        foot={
          latest && (
            <>
              Snapshot of {shortDay(latest.day)} UTC, opted-in accounts only. Not billed disk usage.
              {latest.unknownArtifacts > 0 && (
                <span className="warn-text">
                  {" "}
                  {number(latest.unknownArtifacts)} {latest.unknownArtifacts === 1 ? "artifact has" : "artifacts have"} an unknown size.
                </span>
              )}
            </>
          )
        }
      />
      <div className="pd-panels">
        {hasSnapshots(app) && (
          <Panel title="Cloud project sizes" note={latest && `${number(latest.projects)} projects`}>
            <Columns
              show="share"
              empty={NO_SNAPSHOT}
              items={(latest ? [latest.lt1mib, latest.mib1to10, latest.mib10to100, latest.gte100mib] : []).map((value, i) => ({
                label: sizeLabels[i]!,
                value,
              }))}
            />
            <p className="panel-note">Document size, without external assets.</p>
          </Panel>
        )}
        <Panel title={sent.length > 1 ? "Size of saves and transfers" : "Size of saved projects"}>
          <RangeBars
            label="Sizes"
            column="Operation"
            ranges={sizeRanges}
            above={{ from: 2, text: "10 MiB or more" }}
            rows={sent.map((t) => ({ key: t.id, name: t.name, values: t.values }))}
          />
        </Panel>
      </div>
      {history.length > 1 && <SnapshotHistory history={history} />}
    </>
  );
}

function storedFigures(history: CensusRow[]): Figure[] {
  const latest = history.at(-1);
  const figure = (id: string, name: string, key: "storedBytes" | "logicalBytes" | "projects" | "accounts" | "revisions", note: string): Figure => {
    const isBytes = key === "storedBytes" || key === "logicalBytes",
      format = isBytes ? bytes : number;
    return {
      id,
      label: name,
      value: latest ? format(latest[key]) : "—",
      note,
      days: history.map((r) => ({ day: r.day, value: r[key] })),
      format,
      unit: isBytes ? byteUnit(Math.max(...history.map((r) => r[key]))) : 1,
      empty: NO_SNAPSHOT,
    };
  };
  const each = (count: number) => {
    const value = latest && eachOf(latest.storedBytes, count);
    return value ? `${bytes(value)} each` : "";
  };
  return [
    figure("stored", "Stored in the cloud", "storedBytes", latest ? since(history, (r) => r.storedBytes, bytes) : "No snapshot received"),
    figure(
      "data",
      "Project data",
      "logicalBytes",
      latest ? `${percent(latest.storedBytes - latest.logicalBytes, latest.logicalBytes)} overhead` : "",
    ),
    figure("projects", "Cloud projects", "projects", latest ? each(latest.projects) : ""),
    figure("optedin", "Opted-in accounts", "accounts", latest ? each(latest.accounts) : ""),
    figure("revisions", "Saved revisions", "revisions", latest ? `${ratio(latest.revisions, latest.projects)} per project` : ""),
  ];
}

const historyColumns = [
  { id: "accounts", name: "Accounts", format: number },
  { id: "projects", name: "Projects", format: number },
  { id: "revisions", name: "Revisions", format: number },
  { id: "logicalBytes", name: "Project data", format: bytes },
  { id: "storedBytes", name: "Stored", format: bytes },
] as const;
function SnapshotHistory({ history }: { history: CensusRow[] }) {
  const [sort, setSort] = useLocalSort({ key: "day", dir: "desc" });
  return (
    <details className="panel more-panel pd-history">
      <summary>Every daily snapshot</summary>
      <TableScroll label="Every daily snapshot" className="tall wide">
        <table>
          <thead>
            <tr>
              <SortHeader id="day" sort={sort} onSort={setSort} first="desc">
                UTC day
              </SortHeader>
              {historyColumns.map((c) => (
                <SortHeader key={c.id} id={c.id} sort={sort} onSort={setSort} numeric>
                  {c.name}
                </SortHeader>
              ))}
            </tr>
          </thead>
          <tbody>
            {sortRows(history, sort, {
              day: (r) => r.day,
              ...Object.fromEntries(historyColumns.map((c) => [c.id, (r: CensusRow) => r[c.id]])),
            }).map((r) => (
              <tr key={r.day}>
                <td className="nowrap">{r.day}</td>
                {historyColumns.map((c) => (
                  <td key={c.id} className="numeric">
                    {c.format(r[c.id])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroll>
    </details>
  );
}
