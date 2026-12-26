// What stays in reach on every page: the app, its pages, and settings behind the gear.
import { useEffect, useRef } from "react";
import type { AppConfig } from "../../src/analytics/contract";
import { AppSwitcher } from "./AppSwitcher";
import { applies, isSettings, pages, type Page, type View } from "./nav";

const all = pages as readonly (Page & { id: View })[];

function Tabs({ items, view, onView, label, className }: { items: readonly (Page & { id: View })[]; view: View; onView: (view: View) => void; label: string; className: string }) {
  const nav = useRef<HTMLElement>(null);
  // On narrow screens the row scrolls sideways: the current page is always in it.
  useEffect(() => {
    const list = nav.current!,
      tab = list.querySelector<HTMLElement>("[aria-current]");
    if (tab) list.scrollLeft = tab.offsetLeft - (list.clientWidth - tab.offsetWidth) / 2;
  }, [view, items.length]);
  return (
    <nav className={className} aria-label={label} ref={nav}>
      <ul>
        {items.map((p, i) => (
          <li key={p.id} className={i > 0 && items[i - 1]!.group !== p.group ? "starts-group" : undefined}>
            <button type="button" aria-current={view === p.id ? "page" : undefined} onClick={() => onView(p.id)}>
              {p.title}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}
export const SettingsTabs = (props: { view: View; onView: (view: View) => void }) => (
  <Tabs items={all.filter((p) => p.group === "settings")} label="Settings" className="settings-tabs" {...props} />
);

export function TopBar({
  view,
  app,
  apps,
  onView,
  onApp,
  onOpenApps,
}: {
  view: View;
  /** Selected app id, or "all". */
  app: string;
  apps: AppConfig[];
  onView: (view: View) => void;
  onApp: (app: string) => void;
  onOpenApps?: () => void;
}) {
  const current = apps.find((a) => a.id === app),
    settings = isSettings(view);
  return (
    <div className="topbar">
      <a
        href="?"
        className="brand"
        title="Overview"
        onClick={(e) => {
          e.preventDefault();
          onView("home");
        }}
      >
        <img className="brand-mark" src={`${import.meta.env.BASE_URL}brand/mark.svg`} alt="Glimpse" width="24" height="24" />
      </a>
      <AppSwitcher apps={apps} app={app} onOpen={onOpenApps} onChoose={onApp} />
      {/* Pages without data for this app are left out; one opened by a link stays visible. */}
      <Tabs
        items={all.filter((p) => p.group !== "settings" && (applies(p, current) || p.id === view))}
        view={view}
        onView={onView}
        label="Main navigation"
        className="page-tabs"
      />
      <button
        type="button"
        className="icon-button settings-button"
        aria-label="Settings"
        title="Settings: apps, connections, privacy"
        aria-current={settings ? "page" : undefined}
        onClick={() => onView("apps")}
      >
        <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M4 7h9M19 7h1M4 17h1M11 17h9" />
          <circle cx="16" cy="7" r="2.5" />
          <circle cx="8" cy="17" r="2.5" />
        </svg>
      </button>
    </div>
  );
}
