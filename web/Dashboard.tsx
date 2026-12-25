// The application shell: URL state, navigation, page header and which page shows.
import "./style.css";
import "./shell/shell.css";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import type { AppConfig, Filter } from "../src/analytics/contract";
import { isBuiltinApp } from "../src/contract";
import { AppsPage } from "./analytics/AppsPage";
import { AudiencePage } from "./analytics/AudiencePage";
import type { AnalyticsClient } from "./analytics/client";
import { EventsPage } from "./analytics/EventsPage";
import { AnalyticsFilters } from "./analytics/filtering";
import { OverviewPage } from "./analytics/OverviewPage";
import type { AnalyticsPageProps } from "./analytics/props";
import { TrafficPage } from "./analytics/TrafficPage";
import type { MonitorLoader, SettingsWriter } from "./Cloudflare";
import { Sources } from "./connections";
import { missesStable, STABLE_TOTALS, type Loaded, type Range, type Stats } from "./data";
import { startPage, useLoader, useUrlState, writeSearch, type HistoryMode } from "./hooks";
import { IssuesPage } from "./inbox";
import type { IssuesClient } from "./issues-api";
import { Home, Performance } from "./pages";
import { RangePicker } from "./RangePicker";
import { formatRange, presetRange, refreshedTimeframe, scopeSearch, unknownApp, validScope, VIEW_KEYS } from "./ranges";
import { inScope } from "./scope";
import { ErrorBoundary } from "./shell/ErrorBoundary";
import {
  applies,
  builtinApps,
  carriedFilters,
  filtered,
  isSettings,
  isView,
  pageOf,
  readPlace,
  selection,
  viewForApp,
  withBuiltins,
  type Place,
  type View,
} from "./shell/nav";
import { NotForApp, RegistryUnavailable } from "./shell/notices";
import { Refresh } from "./shell/PageHead";
import { PrivacyPage } from "./shell/PrivacyPage";
import { SettingsTabs, TopBar } from "./shell/TopBar";
import { OpenPrivacy, PageActions, PageControls, Skeleton } from "./ui";
import { Storage, Usage } from "./views";
export { ErrorBoundary };

// The Cloudflare monitor is a separate page; load its code only when opened.
const CloudflarePage = lazy(() =>
  import("./Cloudflare").then((m) => ({ default: m.CloudflarePage })),
);
const message = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);
type WebStatus = Parameters<AnalyticsPageProps["onStatus"]>[0];

export function Dashboard({
  loadStats,
  loadCloudflare,
  writeCloudflare,
  issues,
  analytics,
  demo = false,
}: {
  loadStats: (range: Range, signal: AbortSignal) => Promise<Stats>;
  issues?: IssuesClient;
  analytics: AnalyticsClient;
  loadCloudflare?: MonitorLoader;
  writeCloudflare?: SettingsWriter;
  demo?: boolean;
}) {
  const [place, setPlace] = useUrlState<Place>(
    () => readPlace(location.search),
    // Normalise an invalid or legacy link in place, without adding a history entry.
    (next) => {
      const query = new URLSearchParams(location.search),
        raw = query.get("view"),
        app = query.get("app");
      if (
        next.notice ||
        (raw !== null && raw !== next.view) ||
        (app !== null && app !== next.range.app) ||
        query.has("channel") ||
        query.get("event") !== next.event ||
        query.getAll("f").length !== next.filters.reduce((n, f) => n + f.values.length, 0)
      )
        writeSearch(scopeSearch(next.range, next.view, location.search, next.filters, next.event), "replace");
    },
  );
  const { view, range, filters, event, notice } = place,
    page = pageOf(view),
    // Connections asks what arrived lately, so it has no timeframe of its own to choose.
    { from, to } = view === "sources" ? presetRange("30d") : range;

  // The registry. When it cannot be read, the built-in apps' own pages keep working.
  const registry = useLoader<AppConfig[]>((signal) => analytics.apps(signal), [analytics], {
      errorMessage: (e) => message(e, "Apps unavailable. Try again."),
    }),
    // Pages load again when the list changes, so it must stay the same one until it does.
    apps = useMemo(() => (registry.data ? withBuiltins(registry.data) : builtinApps), [registry.data]),
    current = apps.find((a) => a.id === range.app),
    known = range.app === "all" || !!current;
  useEffect(() => {
    if (known || !registry.data) return;
    const next: Place = {
      ...place,
      range: { ...range, app: "all" },
      filters: [],
      event: null,
      notice: unknownApp(range.app),
    };
    setPlace(next);
    writeSearch(scopeSearch(next.range, view, location.search), "replace");
  }, [known, registry.data]);

  const app = isSettings(view) ? "all" : range.app,
    hasStats = !!page.stats && (app === "all" || isBuiltinApp(app));
  // Basic and opt-in aggregates stay separate queries; each panel names its source.
  const stats = useLoader<Loaded>(
      (signal) =>
        Promise.all([
          loadStats({ app, from, to, level: "basic" }, signal),
          loadStats({ app, from, to, level: "optional" }, signal),
        ]).then(([basic, optional]) => ({ basic, optional })),
      [app, from, to, loadStats],
      { enabled: hasStats, errorMessage: (e) => message(e, "Analytics unavailable.") },
    ),
    // A pending or failed switch must not show another app's totals.
    data = hasStats && stats.data?.basic.range.app === app ? stats.data : null;

  // Web analytics pages load their own data and report how it went.
  const [revision, setRevision] = useState(0),
    [web, setWeb] = useState<(WebStatus & { view: View }) | null>(null),
    onStatus = useCallback((status: WebStatus) => setWeb({ ...status, view }), [view]),
    webStatus = web?.view === view ? web : null;

  const [adding, setAdding] = useState(false),
    // Where a page puts controls of its own: beside the filters, and beside the timeframe.
    [controls, setControls] = useState<HTMLDivElement | null>(null),
    [actions, setActions] = useState<HTMLDivElement | null>(null);

  /**
   * Go to a scope and page. Pages, apps, filters and a day picked in a chart add a history entry,
   * so Back undoes each of them; the timeframe replaces the current one. An invalid range is never
   * applied or written to the URL.
   */
  function go(next: Partial<Place>, mode?: HistoryMode) {
    const target = { ...place, notice: "", ...next };
    if (!validScope(target.range)) {
      setPlace({
        ...place,
        notice: `${formatRange(target.range.from, target.range.to)} is not a valid range of at most 90 UTC days ending by today, so the timeframe was not changed.`,
      });
      return;
    }
    if (target.view !== "apps") setAdding(false);
    setPlace(target);
    const search = new URLSearchParams(location.search);
    // These choose among all apps or belong to one of them; under another app they would hide it.
    if (target.range.app !== range.app) for (const key of ["cf_app", "apps", "service"]) search.delete(key);
    if (target.view !== view) for (const key of VIEW_KEYS) search.delete(key);
    writeSearch(
      scopeSearch(target.range, target.view, `?${search}`, target.filters, target.event),
      mode ?? (target.view === view && target.range.app === range.app ? "replace" : "push"),
    );
  }
  const navigate = (to: string, nextApp = range.app, nextFilters?: Filter[]) => {
    if (!isView(to)) return;
    go({
      view: to,
      range: { ...range, app: nextApp },
      ...selection(
        to,
        nextFilters ?? carriedFilters(filters, place, to, nextApp),
        to === view && nextApp === range.app ? event : null,
      ),
    });
  };
  const openPage = (to: View) =>
    // From an app without such a page, e.g. by a link on Overview, it opens for all apps.
    navigate(to, isSettings(to) || applies(pageOf(to), apps.find((a) => a.id === range.app)) ? range.app : "all");
  const chooseApp = (id: string) => navigate(viewForApp(view, apps.find((a) => a.id === id)), id);
  /** Navigation from inside a page. The page can stay, e.g. from a table of apps to one of them. */
  const follow: typeof navigate = (to, nextApp, nextFilters) => {
    navigate(to, nextApp, nextFilters);
    if (to === view) startPage();
  };

  const heading = useRef<HTMLHeadingElement>(null),
    shownView = useRef(view),
    baseTitle = useRef(document.title);
  useEffect(() => {
    document.title = [page.title, !isSettings(view) && current?.name, baseTitle.current]
      .filter(Boolean)
      .join(" · ");
    // Move focus to the new page heading on navigation, not on first load.
    if (shownView.current !== view) {
      heading.current?.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    }
    shownView.current = view;
  }, [view, current?.name]);

  // The height of whatever sticks to the top, so that nothing focused ends up behind it.
  const head = useRef<HTMLElement>(null);
  useEffect(() => {
    const observer = new ResizeObserver(() =>
      document.documentElement.style.setProperty("--head", `${head.current!.offsetHeight}px`),
    );
    observer.observe(head.current!);
    return () => observer.disconnect();
  }, []);

  const refresh = () => {
    setPlace((p) => ({ ...p, range: { ...p.range, ...refreshedTimeframe(p.range) } }));
    setRevision((n) => n + 1);
    if (page.web) registry.refresh();
    if (hasStats) stats.refresh();
  };
  const usable = applies(page, current),
    // Pages built on the registry need it; the overview falls back to the built-in apps.
    blocked = !!page.web && !registry.data && !!registry.error,
    timed = usable && !isSettings(view) && view !== "costs",
    status = blocked
      ? { loading: stats.loading && hasStats, error: stats.error, receivedAt: data?.basic.receivedAt }
      : page.web
        ? {
            loading: !webStatus || webStatus.loading,
            error: webStatus?.error,
            receivedAt: webStatus?.receivedAt,
          }
        : {
            loading: hasStats && stats.loading,
            error: hasStats ? stats.error : "",
            receivedAt: data?.basic.receivedAt,
          };
  const pageProps: AnalyticsPageProps = {
    client: analytics,
    apps,
    app,
    from,
    to,
    filters,
    // On Events the link names the shown event as well, or a filter by one would read as that.
    setFilters: (next, mode = "push") => go({ filters: next, event: event ?? selection(view, next).event }, mode),
    event,
    setEvent: (name) => go({ event: name }, "push"),
    openDay: (day) => go({ range: { app: range.app, from: day, to: day } }, "push"),
    refreshApps: registry.refresh,
    navigate: follow,
    revision,
    onStatus,
    demo,
  };
  let content: ReactNode;
  if (!known && !registry.data && !registry.error) content = <Skeleton label="Loading apps…" />;
  else if (!known && registry.error && !isSettings(view))
    content = <RegistryUnavailable error={registry.error} retry={registry.refresh} />;
  else if (!usable)
    content = (
      <NotForApp
        page={page.title}
        app={current!}
        onAll={() => follow(view, "all")}
        onTraffic={() => navigate("traffic")}
      />
    );
  else if (blocked)
    content = (
      <>
        <RegistryUnavailable error={registry.error} retry={registry.refresh} />
        {view === "home" && data && <Home data={data} app={app} navigate={follow} issues={issues} />}
      </>
    );
  else if (page.web && !registry.data) content = <Skeleton label="Loading apps…" />;
  else if (view === "home") content = <OverviewPage {...pageProps} health={data} issues={issues} />;
  else if (view === "traffic") content = <TrafficPage {...pageProps} />;
  else if (view === "events") content = <EventsPage {...pageProps} />;
  else if (view === "audience") content = <AudiencePage {...pageProps} />;
  else if (view === "apps")
    content = (
      <AppsPage
        {...pageProps}
        // Stand-ins are not in the registry, so there is nothing to change about them yet.
        apps={registry.data ?? []}
        selected={range.app}
        adding={adding}
        setAdding={setAdding}
        onApps={registry.setData}
      />
    );
  else if (view === "privacy") content = <PrivacyPage />;
  else if (view === "costs")
    content = (
      <Suspense fallback={<Skeleton label="Loading costs…" />}>
        <CloudflarePage
          load={loadCloudflare}
          write={writeCloudflare}
          demo={demo}
          scope={{ app: range.app, apps, onApp: (id) => go({ range: { ...range, app: id } }, "push") }}
        />
      </Suspense>
    );
  else if (view === "issues")
    content = (
      <IssuesPage
        // The inbox and its filters start over with another app.
        key={app}
        client={issues}
        data={data}
        loading={hasStats && stats.loading}
        app={app}
        demo={demo}
        revision={revision}
        onConnect={() => navigate("sources")}
        onApp={(id) => follow("issues", id)}
      />
    );
  else if (!data)
    content = stats.loading ? (
      <Skeleton label="Loading analytics…" />
    ) : (
      <p className="notice">No data loaded.</p>
    );
  else if (view === "performance") content = <Performance data={data} app={app} onApp={(id) => follow(view, id)} />;
  else if (view === "usage") content = <Usage data={data} app={app} onApp={(id) => follow(view, id)} />;
  else if (view === "storage") content = <Storage data={data} app={app} onApp={(id) => follow(view, id)} />;
  else content = <Sources data={data} navigate={navigate} issues={issues} demo={demo} />;

  // Built-in apps' charts and swatches follow the colour chosen on the Apps page.
  const colors = Object.fromEntries(
    apps.filter((a) => a.builtin).map((a) => [`--app-${a.id}`, `var(--app-${a.color})`]),
  ) as CSSProperties;
  return (
    <div className="shell" style={colors}>
      <a
        className="skip-link"
        href="#content"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById("content")?.focus();
        }}
      >
        Skip to content
      </a>
      {demo && (
        <aside className="demo-banner" aria-label="Demo information">
          <strong>Demo</strong>
          <span>All numbers are made up.</span>
          <a href="https://github.com/esaueng/glimpse" target="_blank" rel="noreferrer">
            GitHub <span aria-hidden="true">↗</span>
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        </aside>
      )}
      <header className="head" ref={head}>
        <TopBar view={view} app={range.app} apps={apps} onView={openPage} onApp={chooseApp} onOpenApps={registry.refresh} />
        {/* One row for everything that changes what the page shows: filters, then timeframe. */}
        <div className="viewbar">
          {isSettings(view) && <SettingsTabs view={view} onView={openPage} />}
          {usable && !blocked && filtered(view) && known && (
            <AnalyticsFilters client={analytics} query={{ app, from, to, filters }} apps={apps} setFilters={pageProps.setFilters} />
          )}
          <div className="page-controls" ref={setControls} />
          <div className="controls">
            <div className="page-actions" ref={setActions} />
            {timed && <RangePicker value={range} onChange={(t) => go({ range: { ...t, app: range.app } })} />}
            {usable && (page.stats || page.web) && view !== "apps" && <Refresh {...status} onRefresh={refresh} />}
          </div>
        </div>
      </header>
      <main id="content" tabIndex={-1}>
        {/* The current tab shows the page's name; this says it to screen readers and takes focus. */}
        <h1 className="sr-only" ref={heading} tabIndex={-1}>
          {[page.title, !isSettings(view) && (current?.name ?? "All apps")].filter(Boolean).join(", ")}
        </h1>
        {notice && (
          <div className="range-notice" role="status" data-range-notice>
            <p>{notice}</p>
            <button
              type="button"
              className="quiet"
              onClick={() => {
                setPlace({ ...place, notice: "" });
                document.getElementById("content")?.focus({ preventScroll: true });
              }}
            >
              Dismiss
            </button>
          </div>
        )}
        {hasStats && usable && stats.error && (
          <p className="scope error-message" role="alert">
            {view === "home" ? "Health data: " : ""}
            {stats.error}
            {data ? " Showing the last successful results." : ""}
          </p>
        )}
        {hasStats && usable && inScope(app).includes("openzcad-stable") && data && missesStable(data) && (
          <p className="scope">OpenZCAD Stable’s totals are missing, not zero: migration {STABLE_TOTALS} is not applied yet.</p>
        )}
        <ErrorBoundary compact resetKey={`${view}:${app}:${from}:${to}`}>
          <PageControls.Provider value={controls}>
            <PageActions.Provider value={actions}>
              <OpenPrivacy.Provider value={view === "privacy" ? null : () => navigate("privacy")}>
                <div
                  key={view}
                  className={hasStats && !page.web && data && stats.loading ? "content is-loading" : "content"}
                  aria-busy={status.loading}
                >
                  {content}
                </div>
              </OpenPrivacy.Provider>
            </PageActions.Provider>
          </PageControls.Provider>
        </ErrorBoundary>
        {isSettings(view) && (
          <p className="access-label">{demo ? "Public demo · sample data" : "Only you can see this dashboard · Cloudflare Access"}</p>
        )}
      </main>
    </div>
  );
}
