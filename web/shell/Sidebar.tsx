// Brand, app switcher and grouped navigation: a sidebar on wide screens, a top bar with a
// menu on narrow ones. Same elements and order in both, so focus order never changes.
import { useEffect, useRef, useState } from "react";
import type { AppConfig } from "../../src/analytics/contract";
import { AppSwitcher } from "./AppSwitcher";
import { applies, pages, type Page, type View } from "./nav";

const groups = [...new Set(pages.map((p) => p.group))];

export function Sidebar({
  view,
  app,
  apps,
  demo,
  onView,
  onApp,
  onAdd,
  onOpenApps,
}: {
  view: View;
  /** Selected app id, or "all". */
  app: string;
  apps: AppConfig[];
  demo: boolean;
  onView: (view: View) => void;
  onApp: (app: string) => void;
  onAdd?: () => void;
  onOpenApps?: () => void;
}) {
  const [menu, setMenu] = useState(false),
    root = useRef<HTMLElement>(null),
    toggle = useRef<HTMLButtonElement>(null),
    current = apps.find((a) => a.id === app);
  useEffect(() => {
    if (!menu) return;
    const escape = (e: KeyboardEvent) => {
        if (e.key !== "Escape") return;
        setMenu(false);
        toggle.current?.focus();
      },
      outside = (e: PointerEvent) => {
        if (!root.current?.contains(e.target as Node)) setMenu(false);
      };
    document.addEventListener("keydown", escape);
    document.addEventListener("pointerdown", outside);
    return () => {
      document.removeEventListener("keydown", escape);
      document.removeEventListener("pointerdown", outside);
    };
  }, [menu]);
  const open = (next: View) => {
    setMenu(false);
    onView(next);
  };
  // Pages without data for this app are left out; one opened by a link stays visible.
  const shown = (pages as readonly (Page & { id: View })[]).filter(
    (p) => applies(p, current) || p.id === view,
  );
  return (
    <aside className="sidebar" ref={root}>
      <div className="sidebar-top">
        <a
          href="?"
          className="brand"
          onClick={(e) => {
            e.preventDefault();
            open("home");
          }}
        >
          <img
            className="brand-mark"
            src={`${import.meta.env.BASE_URL}brand/mark.svg`}
            alt=""
            width="24"
            height="24"
          />
          <span className="brand-name">Glimpse</span>
        </a>
        <AppSwitcher
          apps={apps}
          app={app}
          onOpen={() => {
            setMenu(false);
            onOpenApps?.();
          }}
          onChoose={onApp}
          onAdd={onAdd}
        />
        <button
          ref={toggle}
          type="button"
          className="menu-toggle"
          aria-expanded={menu}
          aria-controls="main-nav"
          onClick={() => setMenu(!menu)}
        >
          <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d={menu ? "M6 6l12 12M18 6 6 18" : "M4 8h16M4 16h16"} />
          </svg>
          <span className="sr-only">Menu</span>
        </button>
      </div>
      <nav id="main-nav" aria-label="Main navigation" className={menu ? "is-open" : undefined}>
        {groups.map((group) => {
          const items = shown.filter((p) => p.group === group);
          if (!items.length) return null;
          return (
            <div className="nav-group" key={group} data-group={group || "Overview"}>
              {group && (
                <span className="nav-group-title" aria-hidden="true">
                  {group}
                </span>
              )}
              <ul aria-label={group || undefined}>
                {items.map((p) => (
                  <li key={p.id}>
                    <button
                      type="button"
                      aria-current={view === p.id ? "page" : undefined}
                      onClick={() => open(p.id)}
                    >
                      <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
                        <path d={p.icon} />
                      </svg>
                      {p.title}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
        <p className="access-label">
          {demo ? "Public demo · sample data" : "Only you · Cloudflare Access"}
        </p>
      </nav>
    </aside>
  );
}
