// The application shell: URL state, navigation, page header and which page shows.
import "./style.css";
import "./shell/shell.css";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import type { AppConfig, Filter } from "../src/analytics/contract";
import { APPS } from "../src/contract";
import { AppsPage } from "./analytics/AppsPage";
import { AudiencePage } from "./analytics/AudiencePage";
import type { AnalyticsClient } from "./analytics/client";
import { EventsPage } from "./analytics/EventsPage";
import { OverviewPage } from "./analytics/OverviewPage";
import type { AnalyticsPageProps } from "./analytics/props";
import { TrafficPage } from "./analytics/TrafficPage";
import type { MonitorLoader, SettingsWriter } from "./Cloudflare";
import type { Loaded, Range, Stats } from "./data";
import { useLoader, useUrlState, writeSearch, type HistoryMode } from "./hooks";
import { Inbox } from "./inbox";
import type { IssuesClient } from "./issues-api";
import { Home, Performance, Sources } from "./pages";
import { RangePicker } from "./RangePicker";
import { formatRange, presetRange, refreshedTimeframe, scopeSearch, unknownApp, validScope } from "./ranges";
import { ErrorBoundary } from "./shell/ErrorBoundary";
import {
  applies,
  builtinApps,
  carriedFilters,
  filtered,
  isView,
  pageOf,
  readPlace,
  selection,
  viewForApp,
  type Place,
  type View,
} from "./shell/nav";
import { NotForApp, RegistryUnavailable } from "./shell/notices";
import { ChannelToggle, Refresh } from "./shell/PageHead";
import { PrivacyPage } from "./shell/PrivacyPage";
import { Sidebar } from "./shell/Sidebar";
import { OpenPrivacy, PageActions, Skeleton } from "./ui";
import { Issues, Storage, Usage } from "./views";
export { ErrorBoundary };

// The Cloudflare monitor is a separate page; load its code only when opened.
const CloudflarePage = lazy(() =>
  import("./Cloudflare").then((m) => ({ default: m.CloudflarePage })),
);
const isBuiltin = (app: string) => (APPS as readonly string[]).includes(app);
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
        query.get("event") !== next.event ||
        query.getAll("f").length !== next.filters.length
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
    apps = registry.data ?? builtinApps,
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

  const app = page.allApps ? "all" : range.app,
    hasStats = !!page.stats && (app === "all" || isBuiltin(app)),
    showChannels = hasStats && (app === "all" || app === "openzcad"),
    channel = showChannels ? range.channel : undefined;
  // Basic and opt-in aggregates stay separate queries; each panel names its source.
  const stats = useLoader<Loaded>(
      (signal) =>
        Promise.all([
          loadStats({ app, from, to, ...(channel && { channel }), level: "basic" }, signal),
          loadStats({ app, from, to, ...(channel && { channel }), level: "optional" }, signal),
        ]).then(([basic, optional]) => ({ basic, optional })),
      [app, channel, from, to, loadStats],
      { enabled: hasStats, errorMessage: (e) => message(e, "Analytics unavailable.") },
    ),
    // A pending or failed switch must not show another app's or channel's totals.
    data =
      hasStats &&
      stats.data?.basic.range.app === app &&
      (stats.data.basic.range.channel ?? "beta") === (channel ?? "beta")
        ? stats.data
        : null;

  // Web analytics pages load their own data and report how it went.
  const [revision, setRevision] = useState(0),
    [web, setWeb] = useState<(WebStatus & { view: View }) | null>(null),
    onStatus = useCallback((status: WebStatus) => setWeb({ ...status, view }), [view]),
    webStatus = web?.view === view ? web : null;

  const [adding, setAdding] = useState(false),
    [actions, setActions] = useState<HTMLDivElement | null>(null),
    // Costs has its own list of apps: which of them exist there, and which one is shown.
    [costs, setCosts] = useState<{ apps: string[]; app: string } | null>(null),
    [costsPick, setCostsPick] = useState(0);
  // What the switcher names: the app the page really covers.
  const covered = view === "costs" ? (costs?.app ?? range.app) : app,
    shown = apps.some((a) => a.id === covered) ? covered : "all";

  /**
   * Go to a scope and page. Pages, apps, filters and a day picked in a chart add a history entry,
   * so Back undoes each of them; the timeframe menu and the channel replace the current one. An
   * invalid range is never applied or written to the URL.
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
    if (target.view === "home") target.range = { ...target.range, app: "all" };
    if (target.view !== "apps") setAdding(false);
    setPlace(target);
    const search = new URLSearchParams(location.search);
    // The app filter of Costs follows the app; one left from another app would contradict it.
    if (target.range.app !== range.app) search.delete("cf_app");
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
  // The overview always covers all apps; the menu then goes back to the app chosen before it.
  const lastApp = useRef(range.app);
  useEffect(() => {
    if (view !== "home") lastApp.current = range.app;
  }, [view, range.app]);
  const openPage = (to: View) => {
    const last = view === "home" ? lastApp.current : range.app,
      fits = shown !== "all" || applies(pageOf(to), apps.find((a) => a.id === last));
    navigate(to, fits ? last : "all");
  };
  const chooseApp = (id: string) => {
    lastApp.current = id;
    if (view === "costs" && (id === "all" || costs?.apps.includes(id))) {
      go({ range: { ...range, app: id } });
      setCostsPick((n) => n + 1);
    } else navigate(viewForApp(view, id === "all" ? undefined : apps.find((a) => a.id === id)), id);
  };

  const heading = useRef<HTMLHeadingElement>(null),
    shownView = useRef(view),
    baseTitle = useRef(document.title);
  useEffect(() => {
    document.title = [page.title, !page.allApps && current?.name, baseTitle.current]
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
  const shell = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const bar = shell.current!.querySelector<HTMLElement>(".sidebar-top")!,
      head = shell.current!.querySelector<HTMLElement>(".page-head")!,
      measure = () => {
        const height = getComputedStyle(head).position === "sticky" ? head.offsetHeight : bar.offsetHeight + 1;
        document.documentElement.style.setProperty("--head", `${height}px`);
      },
      observer = new ResizeObserver(measure);
    observer.observe(bar);
    observer.observe(head);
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
    timed = usable && (hasStats || filtered(view) || view === "home") && view !== "sources",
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
    setFilters: (next) => go({ filters: next }, "push"),
    event,
    setEvent: (name) => go({ event: name }, "push"),
    openDay: (day) =>
      go({ range: { app: range.app, from: day, to: day, ...(range.channel && { channel: range.channel }) } }, "push"),
    refreshApps: registry.refresh,
    navigate,
    revision,
    onStatus,
    demo,
  };
  const channels = showChannels && usable && (
    <ChannelToggle channel={channel ?? "beta"} onChange={(channel) => go({ range: { ...range, channel } })} />
  );

  let content: ReactNode;
  if (!known && !registry.data && !registry.error) content = <Skeleton label="Loading apps…" />;
  else if (!known && registry.error && !page.allApps)
    content = <RegistryUnavailable error={registry.error} retry={registry.refresh} />;
  else if (!usable)
    content = (
      <NotForApp
        page={page.title}
        app={current!}
        onAll={() => chooseApp("all")}
        onTraffic={() => navigate("traffic")}
      />
    );
  else if (blocked)
    content = (
      <>
        <RegistryUnavailable error={registry.error} retry={registry.refresh} />
        {view === "home" && data && <Home data={data} app="all" navigate={navigate} issues={issues} />}
      </>
    );
  else if (page.web && !registry.data) content = <Skeleton label="Loading apps…" />;
  else if (view === "home") content = <OverviewPage {...pageProps} health={data} issues={issues} channels={channels} />;
  else if (view === "traffic") content = <TrafficPage {...pageProps} />;
  else if (view === "events") content = <EventsPage {...pageProps} />;
  else if (view === "audience") content = <AudiencePage {...pageProps} />;
  else if (view === "apps")
    content = (
      <AppsPage
        {...pageProps}
        selected={range.app}
        adding={adding}
        setAdding={setAdding}
        onApps={registry.setData}
      />
    );
  else if (view === "privacy") content = <PrivacyPage />;
  else if (view === "costs")
    content = (
      <Suspense fallback={<Skeleton label="Loading Cloudflare monitor…" />}>
        <CloudflarePage
          load={loadCloudflare}
          write={writeCloudflare}
          demo={demo}
          scope={{
            app: range.app,
            known: apps.map((a) => a.id),
            pick: costsPick,
            onApp: (id) => go({ range: { ...range, app: id } }),
            onShown: setCosts,
          }}
        />
      </Suspense>
    );
  else if (view === "issues")
    content = (
      <>
        {issues && (
          <Inbox
            client={issues}
            app={app}
            revision={revision}
            onConnect={() => navigate("sources")}
          />
        )}
        {data ? (
          <>
            <h2 className="section-title">App diagnostics</h2>
            <Issues data={data} app={app} demo={demo} />
          </>
        ) : (
          hasStats && stats.loading && <Skeleton label="Loading diagnostics…" />
        )}
      </>
    );
  else if (!data)
    content = stats.loading ? (
      <Skeleton label="Loading analytics…" />
    ) : (
      <p className="notice">No data loaded.</p>
    );
  else if (view === "performance") content = <Performance data={data} app={app} />;
  else if (view === "usage") content = <Usage data={data} app={app} />;
  else if (view === "storage") content = <Storage data={data} app={app} />;
  else content = <Sources data={data} navigate={navigate} issues={issues} demo={demo} />;

  // Built-in apps' charts and swatches follow the colour chosen on the Apps page.
  const colors = Object.fromEntries(
    apps.filter((a) => a.builtin).map((a) => [`--app-${a.id}`, `var(--app-${a.color})`]),
  ) as CSSProperties;
  return (
    <div className="shell" style={colors} ref={shell}>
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
      <Sidebar
        view={view}
        app={shown}
        apps={apps}
        demo={demo}
        // From a page about every app, a page the last app has no data for opens for all apps.
        onView={openPage}
        onApp={chooseApp}
        onAdd={
          registry.data
            ? () => {
                navigate("apps");
                setAdding(true);
              }
            : undefined
        }
        onOpenApps={registry.refresh}
      />
      <main id="content" tabIndex={-1}>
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
        <div className="page-head">
          <h1 ref={heading} tabIndex={-1}>
            {page.title}
          </h1>
          <div className="controls">
            {/* Pages with actions of their own (Apps, Costs) put them here. */}
            <div className="page-actions" ref={setActions} />
            {/* On Overview it sits with what it changes: the built-in apps' health. */}
            {(view !== "home" || blocked) && channels}
            {timed && (
              <RangePicker
                value={range}
                onChange={(t) =>
                  go({ range: { ...t, app: range.app, ...(range.channel && { channel: range.channel }) } })
                }
              />
            )}
            {usable && (page.stats || page.web) && view !== "apps" && (
              <Refresh {...status} onRefresh={refresh} />
            )}
          </div>
        </div>
        {notice && (
          <div className="range-notice" role="status" data-range-notice>
            <p>{notice}</p>
            <button type="button" className="quiet" onClick={() => setPlace({ ...place, notice: "" })}>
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
        <ErrorBoundary compact resetKey={`${view}:${app}:${channel}:${from}:${to}`}>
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
        </ErrorBoundary>
      </main>
    </div>
  );
}
