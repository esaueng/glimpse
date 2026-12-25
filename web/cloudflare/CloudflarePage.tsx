import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { AppConfig } from "../../src/analytics/contract";
import { loadErrorMessage } from "../api";
import { startPage, useLoader, useUrlState, type HistoryMode } from "../hooks";
import { Refresh } from "../shell/PageHead";
import { HeaderActions, HeaderControls, Skeleton } from "../ui";
import { allocate, DAY, emptyData, forecast, isoDay, type App, type CloudflareData } from "../../src/cloudflare/model";
import { AppEditor } from "./AppEditor";
import { BudgetForm } from "./BudgetForm";
import { DailySpend } from "./chart";
import { CostFilters } from "./CostFilters";
import { Figures } from "./Figures";
import {
  appOfGroup,
  currentPeriod,
  groupOfApp,
  placeOfGroup,
  productOptions,
  readFilters,
  sameFilters,
  sanitizeFilters,
  selectedDates,
  writeFilters,
  type Filters,
} from "./filters";
import { formatMoney } from "./format";
import { GroupsTable, isFixed, ResourceTable } from "./groups";
import { PeriodPicker } from "./PeriodPicker";
import { CoverageTable, ProductUsage, SubscriptionsTable } from "./tables";
import type { MonitorLoader, SettingsWriter } from "./types";
import { applyDemoSetting, budgetSpend, matchesProduct, monthlySubscriptions, shareOfCharges, shownAlerts, totalCost } from "./usage";
import "./cloudflare.css";

export type { MonitorLoader, SettingsWriter } from "./types";

export type CostScope = {
  /** Selected app id, or "all". */
  app: string;
  /** Apps the shell can select; costs also have groups of their own. */
  apps: AppConfig[];
  onApp: (app: string) => void;
};

export function CloudflarePage({
  load,
  write,
  demo = false,
  scope,
}: {
  load?: MonitorLoader;
  write?: SettingsWriter;
  demo?: boolean;
  scope: CostScope;
}) {
  const { data, setData, loading, error, refresh } = useLoader<CloudflareData>(
    (signal) => (load ? load(signal) : Promise.resolve(emptyData())),
    [load],
    { errorMessage: (e) => loadErrorMessage(e, "Costs could not be loaded. Try Refresh.") },
  );
  const save: SettingsWriter = async (value) => {
    if (demo) {
      setData((current) => current && applyDemoSetting(current, value));
      return;
    }
    if (!write) throw new Error("Settings unavailable");
    await write(value);
    refresh();
  };
  const refreshButton = <Refresh loading={loading} error={error} receivedAt={data?.receivedAt} onRefresh={refresh} />;
  return (
    <div className="content cf-page" aria-busy={loading}>
      {error && (
        <p role="alert" className="error-message">
          {error}
          {data ? " Showing stale results." : ""}
        </p>
      )}
      {loading && !data && <Skeleton label="Loading costs" />}
      {data && !data.configured && <NotConnected data={data} />}
      {data?.configured ? (
        <Costs data={data} scope={scope} save={save} refresh={refreshButton} />
      ) : (
        <HeaderActions>{refreshButton}</HeaderActions>
      )}
    </div>
  );
}

const NotConnected = ({ data }: { data: CloudflareData }) => (
  <section className="panel">
    <h2>Connect the {data.account} Cloudflare account</h2>
    <p>
      Costs need the database migration, the account ID, a read-only API token and the scheduled collector. Analytics work without them.
    </p>
    <p className="panel-note">The collector finds the account’s resources and stores billing and usage; this page only reads what is stored.</p>
    {data.coverage.length > 0 && (
      <>
        <h3>Scheduled jobs</h3>
        <CoverageTable coverage={data.coverage} />
      </>
    )}
  </section>
);

/** Things needed now and then, one press away at the end of the page. */
const More = ({ title, meta, children, ...details }: { title: string; meta?: ReactNode; children: ReactNode; id?: string; open?: boolean }) => (
  <details className="panel more-panel" {...details}>
    <summary>
      {title}
      {meta && <span className="muted small"> {meta}</span>}
    </summary>
    {children}
  </details>
);
const SOURCES = "cost-sources";

export function Costs({ data, scope, save, refresh }: { data: CloudflareData; scope: CostScope; save: SettingsWriter; refresh: ReactNode }) {
  const [requested, setRequested] = useUrlState(readFilters),
    [shownApp, setShownApp] = useState(scope.app),
    [editing, setEditing] = useState<{ group: App; invoker: HTMLElement } | null>(null);
  // The shell takes a cost group out of the URL when another app is chosen, so read it again.
  if (shownApp !== scope.app) {
    setShownApp(scope.app);
    setRequested(readFilters());
  }

  // URL values are untrusted: only values present in the data are used, and the URL is rewritten
  // in place to match what is shown.
  const valid = useMemo(() => sanitizeFilters(requested, data), [requested, data]),
    place = placeOfGroup(valid.app, scope.app, scope.apps, data.apps),
    // The one app or cost group shown; null for all, undefined for an app without costs of its own.
    group = place.app === "all" ? (place.group === "all" ? null : place.group) : (groupOfApp(place.app, data.apps) ?? undefined),
    // How visible an app is says nothing about a single one.
    filters: Filters = useMemo(
      () => ({ ...valid, app: place.group, visibility: group === null ? valid.visibility : [] }),
      [valid, place.group, group],
    );
  useEffect(() => {
    if (place.app !== scope.app) {
      // The entry that Back returns to must not lead here again.
      writeFilters({ ...filters, app: "all" }, "replace");
      scope.onApp(place.app);
    }
    if (!sameFilters(filters, requested) || place.app !== scope.app) {
      setRequested(filters);
      writeFilters(filters, "replace");
    }
  }, [filters, requested, place.app, scope.app]);
  const apply = (next: Filters, mode: HistoryMode = "push") => {
    setRequested(next);
    writeFilters(next, mode);
  };
  const chooseGroup = (id: string) => {
    const app = appOfGroup(id, scope.apps, data.apps);
    if (app) scope.onApp(app.id);
    else apply({ ...filters, app: id, visibility: [] });
    startPage();
  };

  const { from, to, period } = selectedDates(filters, data),
    { product, visibility, currency } = filters,
    running = period && period === currentPeriod(data);
  const products = useMemo(() => productOptions(data), [data]),
    alert = useMemo(() => shownAlerts(data, group ?? null), [data, group]),
    budget = useMemo(() => budgetSpend(data), [data]);
  const shown = useMemo(() => {
    const billed = data.charges.filter((c) => c.currency === currency && (!product.length || product.includes(c.family))),
      during = (start: string, end: string) => billed.filter((c) => c.start.slice(0, 10) >= start && c.start.slice(0, 10) <= end),
      groups = data.apps.filter((g) => (group === null ? !visibility.length || visibility.includes(g.visibility) : g.id === group)),
      ids = new Set(groups.map((g) => g.id)),
      partial = group !== null || visibility.length > 0,
      charges = during(from, to),
      usage = data.usage.filter((u) => u.day >= from && u.day <= to),
      part = (of: typeof billed, measured: typeof usage) => (partial ? shareOfCharges(ids, of, measured, data.resources) : of),
      before = data.periods.filter((p) => period && p.start < period.start).sort((a, b) => b.start.localeCompare(a.start))[0],
      previous = before && billed.filter((c) => c.periodStart === before.start);
    return {
      groups,
      partial,
      /** What Cloudflare billed, and the part of it that is shown. */
      charges,
      share: part(charges, usage),
      previous: previous?.length ? totalCost(part(previous, data.usage)) : null,
      allocation: allocate(charges, usage, data.resources),
      usage,
      resources: data.resources.filter((r) => ids.has(r.app) && matchesProduct(r.kind, product)),
    };
  }, [data, from, to, period, group, visibility, product, currency]);

  const collected = (source: string) => data.coverage.some((c) => c.source === source && c.lastSuccess),
    hasBilling = shown.charges.length > 0 && collected("Billing"),
    one = group ? data.apps.find((g) => g.id === group) : undefined,
    // Budgets are for all products of the running billing period, so they say nothing about other choices.
    spend = running && !product.length && currency === "USD" ? budget : null,
    limit = one ? one.budget : visibility.length ? null : data.budget,
    empty = hasBilling ? "None of the billed usage belongs to this selection." : "No billing received for these dates.",
    subscriptions = collected("Subscriptions") ? monthlySubscriptions(data, currency) : null;
  const edit = (target: App, invoker: HTMLElement) => setEditing({ group: target, invoker });

  if (group === undefined)
    return (
      <>
        <HeaderActions>{refresh}</HeaderActions>
        <section className="panel message">
          <h2>No costs for {scope.apps.find((a) => a.id === place.app)?.name ?? "this app"}</h2>
          <p>Costs are kept per Cloudflare Worker, and none of them belongs to this app.</p>
          <div className="actions">
            <button type="button" className="primary" onClick={() => {
                scope.onApp("all");
                startPage();
              }}
            >
              Show all costs
            </button>
          </div>
        </section>
      </>
    );
  return (
    <>
      <HeaderControls>
        <CostFilters data={data} apps={scope.apps} app={place.app} group={group} filters={filters} onChange={apply} />
      </HeaderControls>
      <HeaderActions>
        <PeriodPicker data={data} value={filters} onChange={(dates) => apply({ ...filters, ...dates }, "replace")} />
        {refresh}
      </HeaderActions>
      {(alert.alerts.length > 0 || alert.collection) && (
        <section className="panel cf-alerts" aria-label="Alerts">
          <ul>
            {alert.alerts.map((a) => (
              <li key={a.id} className={a.severity === "error" ? "error-message" : "warn-text"}>
                {a.message}
              </li>
            ))}
            {alert.collection && (
              <li className="warn-text">
                {alert.collection.message}{" "}
                <button
                  type="button"
                  className="link-button inline"
                  onClick={() => {
                    const sources = document.getElementById(SOURCES) as HTMLDetailsElement;
                    sources.open = true;
                    sources.querySelector("summary")!.focus();
                  }}
                >
                  Show data sources
                </button>
              </li>
            )}
          </ul>
        </section>
      )}
      <section className="panel cf-main" aria-label="Daily cost">
        <Figures
          cost={hasBilling ? totalCost(shown.share) : null}
          account={shown.partial ? totalCost(shown.charges) : null}
          previous={shown.previous}
          projection={running ? { cost: forecast(shown.share, period, undefined, data.charges), end: isoDay(new Date(Date.parse(period.end) - DAY)) } : undefined}
          budget={limit && spend ? { limit, spent: one ? (spend.groups.get(one.id) ?? 0) : spend.account } : null}
          subscriptions={shown.partial || product.length ? undefined : subscriptions}
          currency={currency}
        />
        <div className="cf-chart">
          <DailySpend
            charges={shown.share}
            currency={currency}
            products={products}
            from={from}
            to={to}
            empty={empty}
            note={`${shown.partial ? "Estimated from measured usage" : "Billed by Cloudflare, before tax"}. Billing can lag usage.`}
          />
        </div>
      </section>
      {group === null && (
        <section className="panel">
          <h2>Apps and cost groups</h2>
          {shown.groups.length ? (
            <GroupsTable
              groups={shown.groups}
              data={data}
              apps={scope.apps}
              allocation={hasBilling ? shown.allocation : null}
              account={totalCost(shown.charges)}
              spend={spend?.groups}
              usage={shown.usage}
              currency={currency}
              onChoose={chooseGroup}
              onEdit={edit}
            />
          ) : (
            <p className="empty">Nothing matches these filters.</p>
          )}
          <p className="panel-note">
            Estimates split each charge by measured usage. What cannot be split is under Unassigned, so the full cost of an app can be higher.
          </p>
        </section>
      )}
      <section className="panel">
        <h2>Products</h2>
        <ProductUsage charges={shown.charges} share={shown.partial ? shown.share : undefined} currency={currency} empty={empty} />
      </section>
      <div className="cf-more">
        <More key={group ?? ""} title="Resources" meta={shown.resources.length} open={group !== null}>
          <p className="panel-note">What Cloudflare measured, which can be sampled. Change the cost group to count a resource elsewhere.</p>
          <ResourceTable resources={shown.resources} groups={data.apps} usage={shown.usage} save={save} />
        </More>
        {!shown.partial && (
          <More title="Subscriptions" meta={subscriptions === null ? undefined : `${formatMoney(subscriptions, currency)} a month`}>
            <SubscriptionsTable subscriptions={data.subscriptions} />
            <p className="panel-note">Fixed fees for the account. Yearly ones count as a twelfth a month. Tax and one-time charges are not included.</p>
          </More>
        )}
        {group === null ? (
          <More title="Budget and cost groups" meta={data.budget === null ? "No account budget" : `${formatMoney(data.budget)} per billing period`}>
            <BudgetForm budget={data.budget} save={save} />
            <div className="cf-actions">
              <button
                type="button"
                onClick={(e) => edit({ id: "", name: "", visibility: "private", budget: null }, e.currentTarget)}
              >
                Add cost group
              </button>
              <span className="panel-note">A name to collect resources under. Budgets of apps and groups are set with Edit in the table above.</span>
            </div>
          </More>
        ) : (
          one &&
          !isFixed(one.id) && (
            <More title="Budget and name" meta={one.budget === null ? "No budget" : `${formatMoney(one.budget)} per billing period`}>
              <div className="cf-actions">
                <button type="button" onClick={(e) => edit(one, e.currentTarget)}>
                  Edit {one.name}
                </button>
              </div>
            </More>
          )
        )}
        <More id={SOURCES} title="Data sources" meta={alert.collection ? "Problems" : undefined}>
          <CoverageTable coverage={data.coverage} />
        </More>
      </div>
      {editing && (
        <AppEditor
          key={editing.group.id}
          app={editing.group}
          save={save}
          close={() => setEditing(null)}
          restoreFocus={() => (editing.invoker.isConnected ? editing.invoker : document.getElementById("content"))?.focus()}
        />
      )}
    </>
  );
}
