// The app switcher: which app every page is about. A button that opens a searchable listbox.
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import type { AppConfig } from "../../src/analytics/contract";
import { appHint, appState, toApprove } from "../analytics/apps/status";
import { AppSwatch } from "../ui";

type Option = { id: string; app?: AppConfig; name: string; hint: string };
/** With fewer apps than this the whole list is in view and a search box would only be in the way. */
const SEARCH_FROM = 9;
/** Said beside an app only when it is worth knowing before opening it. */
const hint = (app: AppConfig) => toApprove(app) || (["live", "waiting", "paused"].includes(appState(app)) ? appHint(app) : "");

export function matchApps(apps: AppConfig[], text: string): AppConfig[] {
  const query = text.trim().toLowerCase();
  return apps.filter((a) => [a.name, a.id, ...a.hosts].some((v) => v.toLowerCase().includes(query)));
}

export function AppSwitcher({
  apps,
  app,
  onChoose,
  onOpen,
}: {
  apps: AppConfig[];
  /** Selected app id, or "all". */
  app: string;
  onChoose: (app: string) => void;
  /** Called when the list opens, so its hints can be brought up to date. */
  onOpen?: () => void;
}) {
  const [open, setOpen] = useState(false),
    [text, setText] = useState(""),
    [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null),
    trigger = useRef<HTMLButtonElement>(null),
    input = useRef<HTMLInputElement>(null),
    list = useRef<HTMLUListElement>(null),
    id = useId();
  const current = apps.find((a) => a.id === app),
    searchable = apps.length >= SEARCH_FROM,
    typed = useRef({ text: "", at: 0 }),
    found = matchApps(apps, text),
    options: Option[] = [
      ...(text.trim() ? [] : [{ id: "all", name: "All apps", hint: "" }]),
      ...found.map((a) => ({ id: a.id, app: a, name: a.name, hint: hint(a) })),
    ];
  // Reset with the opening itself, so the first key press never acts on an earlier search.
  const show = () => {
    setText("");
    setActive(apps.findIndex((a) => a.id === app) + 1);
    setOpen(true);
    onOpen?.();
  };
  const close = (focus = true) => {
    setOpen(false);
    if (focus) trigger.current?.focus();
  };
  const choose = (option: Option | undefined) => {
    if (!option) return;
    // Choosing moves on to another page or app, which takes focus from here.
    close();
    onChoose(option.id);
  };
  useEffect(() => {
    if (!open) return;
    // On touch screens the keyboard would cover the list, so focus starts on the list itself.
    (matchMedia("(pointer: coarse)").matches || !input.current ? list : input).current?.focus();
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) close(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  useEffect(() => {
    if (open) document.getElementById(`${id}-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [open, active]);
  const onKeyDown = (e: KeyboardEvent) => {
    const last = options.length - 1,
      next =
        e.key === "ArrowDown"
          ? active >= last ? 0 : active + 1
          : e.key === "ArrowUp"
            ? active <= 0 ? last : active - 1
            : e.key === "Home" && e.target !== input.current
              ? 0
              : e.key === "End" && e.target !== input.current
                ? last
                : -1;
    if (next >= 0) {
      e.preventDefault();
      setActive(next);
    } else if (e.key === "Enter" || (e.key === " " && e.target === list.current)) {
      e.preventDefault();
      choose(options[active]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.target === list.current && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      // Without the search box, letters go to the app that starts with them.
      const key = e.key.toLowerCase(),
        soon = e.timeStamp - typed.current.at < 700,
        // The same letter again moves on to the next such app.
        text = soon && typed.current.text !== key ? typed.current.text + key : key,
        from = text === key ? active + 1 : active,
        to = options.map((_, i) => (from + i) % options.length).find((i) => options[i]!.name.toLowerCase().startsWith(text));
      typed.current = { text, at: e.timeStamp };
      if (to !== undefined) setActive(to);
    }
  };
  return (
    <div
      className="switcher"
      ref={root}
      onBlur={(e) => {
        const next = e.relatedTarget as Node | null;
        if (open && next && !root.current?.contains(next)) close(false);
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="switcher-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? `${id}-list` : undefined}
        onClick={() => (open ? close() : show())}
        onKeyDown={(e) => {
          if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            show();
          }
        }}
      >
        <AppSwatch app={current} />
        <span className="switcher-name">
          <span className="sr-only">App: </span>
          {current?.name ?? "All apps"}
        </span>
        <svg className="chevron" viewBox="0 0 24 24" aria-hidden="true">
          <path d="m8 9 4-4 4 4M8 15l4 4 4-4" />
        </svg>
      </button>
      {open && (
        <div className="switcher-panel" onKeyDown={onKeyDown}>
          {searchable && (
            <input
              ref={input}
              type="search"
              role="combobox"
              aria-expanded="true"
              aria-controls={`${id}-list`}
              aria-activedescendant={`${id}-${active}`}
              aria-autocomplete="list"
              aria-label="Find an app"
              placeholder="Find an app"
              autoComplete="off"
              spellCheck={false}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setActive(0);
              }}
            />
          )}
          <ul
            ref={list}
            id={`${id}-list`}
            role="listbox"
            aria-label="Apps"
            aria-activedescendant={`${id}-${active}`}
            tabIndex={-1}
          >
            {options.map((option, i) => (
              <li
                key={option.id}
                id={`${id}-${i}`}
                role="option"
                aria-selected={option.id === app}
                className={i === active ? "switcher-option is-active" : "switcher-option"}
                onPointerMove={() => setActive(i)}
                onClick={() => choose(option)}
              >
                <AppSwatch app={option.app} />
                <span className="switcher-name">{option.name}</span>
                {option.app && option.hint && (
                  <span className={toApprove(option.app) ? "switcher-hint" : `switcher-hint ${appState(option.app)}`}>{option.hint}</span>
                )}
                {option.id === app && (
                  <svg className="check" viewBox="0 0 24 24" aria-hidden="true">
                    <path d="m5 12 5 5 9-10" />
                  </svg>
                )}
              </li>
            ))}
          </ul>
          {!found.length && text.trim() && (
            <p className="switcher-empty" role="status">
              No app matches “{text.trim()}”.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
