import {
  DAY,
  emptyData,
  isoDay,
  type CloudflareData,
} from "../src/cloudflare/model";
/** Made-up daily requests, and rows written for each, per app with a Worker and a database. */
const traffic = [
  { id: "openzcad-stable", requests: 41000, writes: 0.09 },
  { id: "openzcad-beta", requests: 24000, writes: 0.14 },
  { id: "openfea", requests: 13000, writes: 0.06 },
  { id: "openlattice3d", requests: 17500, writes: 0.03 },
  { id: "sample-status", requests: 2900, writes: 0.02 },
  // A gateway in front of every app.
  { id: "shared", requests: 9000, writes: 0.01 },
];
export function cloudflareDemo(now = new Date()): CloudflareData {
  const current = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1),
  );
  const previous = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1),
  );
  const end = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1),
  );
  const data: CloudflareData = {
    ...emptyData(true, now),
    budget: 100e6,
    periods: [
      { start: current.toISOString(), end: end.toISOString() },
      { start: previous.toISOString(), end: current.toISOString() },
    ],
    apps: [
      { id: "openzcad-beta", name: "OpenZCAD Beta", visibility: "public", budget: 30e6 },
      { id: "openzcad-stable", name: "OpenZCAD Stable", visibility: "public", budget: 40e6 },
      { id: "openfea", name: "OpenFEA", visibility: "public", budget: null },
      { id: "openlattice3d", name: "OpenLattice3D", visibility: "public", budget: null },
      { id: "sample-status", name: "Internal status", visibility: "private", budget: 5e6 },
      { id: "shared", name: "Shared infrastructure", visibility: "unknown", budget: null },
      { id: "unassigned", name: "Unassigned", visibility: "unknown", budget: null },
    ],
    resources: [],
    usage: [],
    charges: [],
    subscriptions: [
      {
        id: "sample-paid-plan",
        name: "Workers Paid · sample",
        amount: 5e6,
        currency: "USD",
        frequency: "monthly",
        renews: end.toISOString(),
      },
    ],
    coverage: [
      "Billing",
      "Subscriptions",
      "Cloudflare connection",
      "Workers inventory",
      "D1 inventory",
      "R2 inventory",
      "Workers usage · workersInvocationsAdaptive",
    ].map((source) => ({
      source,
      status: "ok",
      message: "Fictional data · no Cloudflare connection",
      checkedAt: now.toISOString(),
      lastSuccess: now.toISOString(),
    })),
  };
  for (const { id } of traffic) {
    const { name } = data.apps.find((app) => app.id === id)!;
    data.resources.push(
      { id: `Workers:${id}`, nativeId: id, name: `${name} · sample Worker`, kind: "Workers", app: id, active: true },
      { id: `D1:sample-${id}`, nativeId: `sample-${id}`, name: `${name} · sample database`, kind: "D1", app: id, active: true },
    );
  }
  data.resources.push(
    { id: "Containers:sample-solver", nativeId: "sample-solver", name: "Solver · sample container", kind: "Containers", app: "openfea", active: true },
    { id: "R2:sample-assets", nativeId: "sample-assets", name: "Shared assets · sample bucket", kind: "R2", app: "shared", active: true },
  );
  for (let time = previous.getTime(); time <= now.getTime(); time += DAY) {
    const day = isoDay(new Date(time)),
      at = Math.round(time / DAY),
      period = time < current.getTime() ? data.periods[1]! : data.periods[0]!,
      dayEnd = new Date(time + DAY).toISOString(),
      // Quieter at weekends, with some variation, the same on every load.
      busy = ([0, 6].includes(new Date(time).getUTCDay()) ? 0.62 : 1) * (1 + 0.16 * Math.sin(at * 1.7) + 0.1 * Math.sin(at * 0.45));
    let requests = 0,
      writes = 0;
    const measure = (resource: string, metric: string, value: number, unit: string, aggregation: "sum" | "max" = "sum") =>
      data.usage.push({ day, resource, metric, value, unit, aggregation });
    traffic.forEach(({ id, requests: daily, writes: rate }, i) => {
      const count = Math.round(daily * busy),
        writeCount = Math.round(count * rate);
      requests += count;
      writes += writeCount;
      measure(`Workers:${id}`, "workerRequests", count, "requests");
      measure(`Workers:${id}`, "workerErrors", i + 1, "errors");
      measure(`Workers:${id}`, "workerCpuUs", count * 1300, "microseconds");
      measure(`D1:sample-${id}`, "rowsWritten", writeCount, "rows");
      measure(`D1:sample-${id}`, "databaseSizeBytes", (200 + i * 50) * 2 ** 20, "bytes", "max");
    });
    const solving = Math.round(5200 * busy);
    measure("Containers:sample-solver", "containerCpuSeconds", solving, "seconds");
    measure("R2:sample-assets", "r2StorageBytes", 12 * 2 ** 30, "bytes", "max");
    // Billing quantities use Cloudflare's units: CPU time in milliseconds and
    // storage in GB-months (12 GB held for a day ≈ 0.4 GB-month); other rows
    // carry the generic "Count" unit, as the collector stores them.
    for (const [family, description, quantity, unit, cost] of [
      ["Workers", "Workers Standard requests", requests, "Count", requests * 4.2],
      ["Workers", "Workers Standard CPU time", requests * 1.3, "Count", requests * 7.1],
      ["D1", "D1 Rows Written", writes, "Count", writes * 105],
      ["Containers", "Containers vCPU", solving, "seconds", solving * 86],
      ["R2", "R2 Storage", 0.4, "GB-month", 190000],
    ] as const)
      data.charges.push({
        id: `sample-${day}-${description}`,
        subscription: "sample-subscription",
        periodStart: period.start,
        periodEnd: period.end,
        start: `${day}T00:00:00Z`,
        end: dayEnd,
        family,
        description,
        quantity,
        cost: Math.round(cost),
        currency: "USD",
        unit,
      });
  }
  return data;
}
export const loadCloudflareDemo = async (_signal: AbortSignal) =>
  cloudflareDemo();
