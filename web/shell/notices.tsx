import type { AppConfig } from "../../src/analytics/contract";

/** Web analytics pages while the registry cannot be read, e.g. a pending migration. */
export function RegistryUnavailable({ error, retry }: { error: string; retry: () => void }) {
  return (
    <section className="panel message" role="alert">
      <h2>Web analytics could not load</h2>
      <p>{error}</p>
      <p className="muted">
        Health, product and cost pages for OpenZCAD, OpenFEA and OpenLattice3D do not depend on it.
      </p>
      <div className="actions">
        <button type="button" onClick={retry}>
          Try again
        </button>
      </div>
    </section>
  );
}

/** A link led to a page the selected app has no data for. */
export function NotForApp({
  page,
  app,
  onAll,
  onTraffic,
}: {
  page: string;
  app: AppConfig;
  onAll: () => void;
  onTraffic: () => void;
}) {
  return (
    <section className="panel message">
      <h2>{app.name} has no {page.toLowerCase()} data</h2>
      <p className="muted">
        {page} covers OpenZCAD, OpenFEA and OpenLattice3D, which report it from their own servers.
      </p>
      <div className="actions">
        <button type="button" className="primary" onClick={onTraffic}>
          {app.name} traffic
        </button>
        <button type="button" onClick={onAll}>
          {page} for all apps
        </button>
      </div>
    </section>
  );
}
