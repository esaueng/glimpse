import type { AppConfig } from "../../src/analytics/contract";
import { APP_NAMES, BUILTIN_APPS } from "../../src/contract";

const senders = new Intl.ListFormat("en-GB", { type: "conjunction" }).format(BUILTIN_APPS.map((a) => APP_NAMES[a]));

/** Web analytics pages while the registry cannot be read, e.g. a pending migration. */
export function RegistryUnavailable({ error, retry }: { error: string; retry: () => void }) {
  return (
    <section className="panel message" role="alert">
      <h2>Web analytics could not load</h2>
      <p>{error}</p>
      <p className="muted">Usage, Performance, Storage, Issues and Costs do not depend on it.</p>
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
      <h2>
        {app.name} has no {page.toLowerCase()} data
      </h2>
      <p className="muted">Only {senders} send it.</p>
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
