// Shared presentational components for the dashboard and the Cloudflare page.
import { createContext, useContext, useId, useRef, useState, type ReactNode, type Ref } from "react";
import { createPortal } from "react-dom";
import type { AppConfig } from "../src/analytics/contract";
import { usePopover } from "./hooks";

/** The page header's action area, for pages that bring their own controls. */
export const PageActions = createContext<HTMLElement | null>(null);

/** Renders into the page header when one is available, otherwise in place. */
export function HeaderActions({ children }: { children: ReactNode }) {
  const slot = useContext(PageActions);
  return slot ? createPortal(children, slot) : <>{children}</>;
}

/** Placeholder layout shown while a page's first data loads. */
export function Skeleton({ label }: { label: string }) {
  return (
    <div className="skeleton" role="status" aria-label={label}>
      <div className="skeleton-strip">
        {[0, 1, 2, 3].map((i) => (
          <i key={i} />
        ))}
      </div>
      <div className="skeleton-row">
        <i className="wide" />
        <i />
      </div>
      <i className="skeleton-block" />
    </div>
  );
}

/**
 * One stat in a `.strip`: label, value and an optional note (the children).
 * `gap` marks a figure Glimpse deliberately does not collect, such as total
 * users, and renders it in the muted "Not collected" style.
 */
export function Tile({
  label,
  value,
  children,
  gap = false,
}: {
  label: string;
  value: ReactNode;
  children?: ReactNode;
  gap?: boolean;
}) {
  return (
    <div className={gap ? "tile tile-gap" : "tile"}>
      <span className="tile-label">{label}</span>
      <strong className="tile-value">{value}</strong>
      {children && <span className="tile-note">{children}</span>}
    </div>
  );
}

export function Panel({
  title,
  note,
  children,
  className = "",
  level = 2,
  na,
  headingRef,
}: {
  title: string;
  note?: ReactNode;
  children?: ReactNode;
  className?: string;
  level?: 2 | 3;
  /** Set when the app filter excludes the owning app: the panel collapses to one N/A row. */
  na?: string;
  /** Makes the heading a focus target, for a panel that opens in answer to an action. */
  headingRef?: Ref<HTMLHeadingElement>;
}) {
  const Heading = level === 2 ? "h2" : "h3";
  if (na)
    return (
      <section className={`panel panel-na ${className}`}>
        <div className="panel-heading">
          <Heading>{title}</Heading>
          <span className="panel-meta">
            <strong className="na">N/A</strong> · {na}
          </span>
        </div>
      </section>
    );
  return (
    <section className={`panel ${className}`}>
      <div className="panel-heading">
        <Heading ref={headingRef} tabIndex={headingRef ? -1 : undefined}>
          {title}
        </Heading>
        {note && <span className="panel-meta">{note}</span>}
      </div>
      {children}
    </section>
  );
}

/** An app's identity colour, always beside its name. Without an app: the "All apps" outline. */
export function AppSwatch({ app }: { app?: Pick<AppConfig, "color"> }) {
  return (
    <span
      className={app ? "swatch" : "swatch all"}
      style={app && { background: `var(--app-${app.color})` }}
      aria-hidden="true"
    />
  );
}

/** Opens the Privacy page; the shell provides it. */
export const OpenPrivacy = createContext<(() => void) | null>(null);

/** The two levels of data. These words are used everywhere, so they always mean the same. */
export const levels = {
  basic: {
    name: "Basic",
    label: "Basic · all visitors",
    text: "Counted for every visitor, with nothing stored in their browser. Detailed data needs an opt-in.",
  },
  detailed: {
    name: "Detailed",
    label: "Detailed · opted-in",
    text: "Only from people who opted in on the site or app. Everyone else appears in basic data only.",
  },
} as const;

/** Which visitors a figure covers. Pressing it says what the level means. */
export function LevelBadge({ level }: { level: keyof typeof levels }) {
  const [open, setOpen] = useState(false),
    root = useRef<HTMLSpanElement>(null),
    trigger = useRef<HTMLButtonElement>(null),
    privacy = useContext(OpenPrivacy),
    id = useId();
  usePopover(open, root, (escape) => {
    setOpen(false);
    if (escape) trigger.current?.focus();
  });
  return (
    <span className="level" ref={root}>
      <button
        ref={trigger}
        type="button"
        className={`badge ${level}`}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        {levels[level].label}
      </button>
      {open && (
        <span className="level-pop" id={id} role="note">
          {levels[level].text}
          {privacy && (
            <button type="button" className="link-button" onClick={privacy}>
              What each level collects
            </button>
          )}
        </span>
      )}
    </span>
  );
}

/** A labelled on/off setting that applies as soon as it is pressed. */
export function Switch({
  label,
  children,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  /** What the setting does, read out with it. */
  children?: ReactNode;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="switch-row">
      <div className="switch-text">
        <span id={`${id}-label`}>{label}</span>
        {children && (
          <p id={`${id}-text`} className="muted small">
            {children}
          </p>
        )}
      </div>
      <button
        type="button"
        role="switch"
        className="switch"
        aria-checked={checked}
        aria-labelledby={`${id}-label`}
        aria-describedby={children ? `${id}-text` : undefined}
        aria-disabled={disabled || undefined}
        onClick={() => {
          if (!disabled) onChange(!checked);
        }}
      >
        <i aria-hidden="true" />
      </button>
    </div>
  );
}

/** Text to copy: a URL, secret or (with `block`) a code snippet. */
export function Copy({ value, label, block = false }: { value: string; label: string; block?: boolean }) {
  const [state, setState] = useState<"" | "done" | "failed">(""),
    code = useRef<HTMLElement>(null);
  const text = <code ref={code}>{value}</code>;
  return (
    <span className={block ? "copy-field block" : "copy-field"}>
      {block ? <pre tabIndex={0} aria-label={label}>{text}</pre> : text}
      <button
        type="button"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setState("done");
            setTimeout(() => setState(""), 1500);
          } catch {
            // Clipboard access can be refused: select the text so the keyboard shortcut works.
            setState("failed");
            if (code.current) getSelection()?.selectAllChildren(code.current);
          }
        }}
      >
        {state === "done" ? "Copied" : state === "failed" ? "Press Ctrl/⌘ C" : "Copy"}
        <span className="sr-only"> {label}</span>
      </button>
    </span>
  );
}
