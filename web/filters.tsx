// The one way to filter: a "Filter" button that asks what and then which, and a chip per filter
// that opens the same menu to change it. Traffic, Issues and Costs all use it; they only differ
// in their fields.
import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { number } from "./data";
import { useLoader, usePopover, type HistoryMode } from "./hooks";

export type FilterOption = {
  value: string;
  label: string;
  /** How much there is of it, shown beside it. */
  count?: number;
  /** Before the label, e.g. an app's colour. */
  mark?: ReactNode;
};
export type FilterField = {
  id: string;
  label: string;
  /** Fields of one group stand together under its name. */
  group?: string;
  /** Values to choose from, or how to load them. Loaded each time the field is opened. */
  options: FilterOption[] | ((signal: AbortSignal) => Promise<FilterOption[]>);
  /** The most options that are ever loaded. With that many, a value that is missing may still exist. */
  most?: number;
  /** Only one value at a time. */
  single?: boolean;
  /** Why no further value can be chosen; the chosen ones can still be switched off. */
  full?: string;
  /** "is not" can be chosen. */
  negatable?: boolean;
  /** What to know about this field, shown under its values. */
  note?: string;
  /** The words for a value whose options are not loaded. */
  valueLabel?: (value: string) => string;
};
export type ActiveFilter = { field: string; values: string[]; not?: boolean };

/** Turns one value of a field on or off. Without values the field's filter is gone. */
export function toggleValue(active: ActiveFilter[], field: string, value: string, single = false): ActiveFilter[] {
  const now = active.find((f) => f.field === field);
  if (!now) return [...active, { field, values: [value] }];
  const values = now.values.includes(value) ? now.values.filter((v) => v !== value) : single ? [value] : [...now.values, value];
  return values.length ? active.map((f) => (f === now ? { ...f, values } : f)) : active.filter((f) => f !== now);
}
/** "Germany", "Germany, France" or "Germany, France +2". */
export const shortList = (labels: string[]) =>
  labels.length > 2 ? `${labels.slice(0, 2).join(", ")} +${labels.length - 2}` : labels.join(", ");

/** Focus for when the control that cleared the filters is gone with them. */
export const focusFilters = () => document.querySelector<HTMLElement>(".filter-add")?.focus({ preventScroll: true });

type Item = { id: string; label: string; on?: boolean; off?: boolean; count?: number; mark?: ReactNode; hint?: string; group?: string };

/** A search box over a list, moved through with the arrow keys while typing continues. */
function Choices({
  items,
  label,
  placeholder,
  multiple,
  onChoose,
  empty,
  loading,
  back,
}: {
  items: Item[];
  label: string;
  placeholder: string;
  /** Rows are switched on and off instead of opening something. */
  multiple?: boolean;
  onChoose: (item: Item) => void;
  /** Said when there is nothing to choose from. Without it nothing is said, as after a failed load. */
  empty: string;
  /** The items are on their way; what is typed meanwhile applies to them. */
  loading?: boolean;
  /** Backspace in an empty search box. */
  back?: () => void;
}) {
  const [text, setText] = useState(""),
    [active, setActive] = useState(0),
    input = useRef<HTMLInputElement>(null),
    list = useRef<HTMLUListElement>(null),
    id = useId(),
    choose = (item: Item) => {
      if (!item.off) onChoose(item);
    };
  const find = text.trim().toLowerCase(),
    found = find ? items.filter((i) => i.label.toLowerCase().includes(find) || i.id.toLowerCase().includes(find)) : items,
    at = Math.min(active, Math.max(0, found.length - 1));
  useEffect(() => {
    // On touch screens the keyboard would cover the list, so focus starts on the list itself.
    (matchMedia("(pointer: coarse)").matches ? list : input).current?.focus();
  }, []);
  const move = (next: number) => {
    setActive(next);
    document.getElementById(`${id}-${next}`)?.scrollIntoView({ block: "nearest" });
  };
  const key = (e: KeyboardEvent) => {
    const last = found.length - 1,
      typing = e.target === input.current,
      next = { ArrowDown: at >= last ? 0 : at + 1, ArrowUp: at <= 0 ? last : at - 1, Home: typing ? undefined : 0, End: typing ? undefined : last }[e.key];
    if (next !== undefined && last >= 0) {
      e.preventDefault();
      move(next);
    } else if ((e.key === "Enter" || (e.key === " " && !typing)) && found[at]) {
      e.preventDefault();
      choose(found[at]);
    } else if (e.key === "Backspace" && back && (!typing || !text)) {
      e.preventDefault();
      back();
    }
  };
  let group: string | undefined;
  return (
    <div className="choices" onKeyDown={key}>
      <input
        ref={input}
        type="search"
        role="combobox"
        aria-expanded="true"
        aria-controls={`${id}-list`}
        aria-activedescendant={found.length ? `${id}-${at}` : undefined}
        aria-autocomplete="list"
        aria-label={placeholder}
        placeholder={placeholder}
        autoComplete="off"
        spellCheck={false}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setActive(0);
        }}
      />
      <ul
        ref={list}
        id={`${id}-list`}
        role="listbox"
        aria-label={label}
        aria-multiselectable={multiple || undefined}
        aria-busy={loading || undefined}
        aria-activedescendant={found.length ? `${id}-${at}` : undefined}
        tabIndex={-1}
      >
        {found.map((item, i) => {
          const heading = !find && item.group !== group ? item.group : undefined;
          group = item.group;
          return (
            <Fragment key={item.id}>
              {heading && (
                <li className="choices-group" role="presentation">
                  {heading}
                </li>
              )}
              <li
              id={`${id}-${i}`}
              role="option"
              aria-selected={!!item.on}
              aria-disabled={item.off}
              className={i === at ? "choice is-active" : "choice"}
              onPointerMove={() => setActive(i)}
              onClick={() => choose(item)}
            >
              {multiple && (
                <svg className={item.on ? "tick on" : "tick"} viewBox="0 0 16 16" aria-hidden="true">
                  <rect x="1.5" y="1.5" width="13" height="13" rx="3.5" />
                  {item.on && <path d="m4.6 8.3 2.3 2.3 4.6-5" />}
                </svg>
              )}
              {item.mark}
              <span className="choice-label" title={item.label}>
                {item.label}
              </span>
              {item.hint && <span className="choice-hint">{item.hint}</span>}
              {item.count !== undefined && <span className="choice-hint numeric">{number(item.count)}</span>}
              </li>
            </Fragment>
          );
        })}
      </ul>
      {!found.length && (loading || empty) && (
        <p className="choices-empty" role="status">
          {loading ? "Loading…" : find ? `Nothing matches “${text.trim()}”.` : empty}
        </p>
      )}
    </div>
  );
}

function Values({
  field,
  filter,
  onChange,
  onBack,
  onDone,
}: {
  field: FilterField;
  filter: ActiveFilter | undefined;
  onChange: (filter: ActiveFilter | null) => void;
  /** Absent when a chip opened this field directly. */
  onBack?: () => void;
  onDone: () => void;
}) {
  // "is not" is chosen before there is a value to apply it to.
  const [not, setNot] = useState(!!filter?.not),
    load = useLoader(
      (signal) => (typeof field.options === "function" ? field.options(signal) : Promise.resolve(field.options)),
      [field.id],
      { errorMessage: (e) => (e instanceof Error ? e.message : "These values could not be loaded.") },
    ),
    chosen = filter?.values ?? [],
    options = typeof field.options === "function" ? load.data : field.options,
    loading = !options && !load.error;
  // Values in use stay in the list, also when nothing else in this selection has them.
  const listed = options ?? [],
    // What a value that is not in the list counts: nothing, unless the list was cut.
    missing = listed.some((o) => o.count !== undefined) && listed.length < (field.most ?? Infinity) ? 0 : undefined,
    items: Item[] = [
      ...chosen.filter((v) => !listed.some((o) => o.value === v)).map((v) => ({ id: v, label: field.valueLabel?.(v) ?? v, on: true, count: missing })),
      ...listed.map((o) => {
        const on = chosen.includes(o.value);
        return { id: o.value, label: o.label, count: o.count, mark: o.mark, on, off: !!field.full && !on };
      }),
    ],
    note = field.full ?? field.note;
  const choose = (value: string) => {
    const [next] = toggleValue(filter ? [filter] : [], field.id, value, field.single);
    onChange(next ? { field: field.id, values: next.values, ...(not && { not }) } : null);
    if (field.single) onDone();
  };
  const turn = (next: boolean) => {
    setNot(next);
    if (filter && !!filter.not !== next) onChange({ field: field.id, values: filter.values, ...(next && { not: next }) });
  };
  return (
    <>
      <div className="filter-head">
        {onBack ? (
          <button type="button" className="filter-back" onClick={onBack}>
            <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
              <path d="m15 6-6 6 6 6" />
            </svg>
            <span className="sr-only">Back to all fields. </span>
            {field.label}
          </button>
        ) : (
          <strong className="filter-title">{field.label}</strong>
        )}
        {field.negatable && (
          <span className="segmented" role="group" aria-label="Condition">
            <button type="button" aria-pressed={!not} onClick={() => turn(false)}>
              is
            </button>
            <button type="button" aria-pressed={not} onClick={() => turn(true)}>
              is not
            </button>
          </span>
        )}
      </div>
      {load.error && (
        <p className="choices-empty error-message" role="alert">
          {load.error}
        </p>
      )}
      {/* There from the start, so the focus has a place and typing ahead is not lost. */}
      <Choices
        items={loading ? [] : items}
        loading={loading}
        label={field.label}
        placeholder={`Find ${field.label.toLowerCase()}`}
        multiple={!field.single}
        onChoose={(item) => choose(item.id)}
        empty={load.error ? "" : "Nothing in this selection."}
        back={onBack}
      />
      {(note || (!field.single && chosen.length > 0)) && (
        <div className="filter-foot">
          {note && <p className="muted small">{note}</p>}
          {!field.single && chosen.length > 0 && (
            <button type="button" className="primary" onClick={onDone}>
              Done
            </button>
          )}
        </div>
      )}
    </>
  );
}

/**
 * Where a popover goes: under what opened it, as far left as it needs, never past the left edge.
 * It is measured once per opening. Chips that come and go then do not move it under the pointer.
 */
function useAnchor(open: string | null, root: RefObject<HTMLElement | null>, panel: RefObject<HTMLElement | null>) {
  const [at, setAt] = useState<{ left: number; top?: number }>({ left: 0 });
  useLayoutEffect(() => {
    if (open === null || !root.current || !panel.current) return;
    const anchor = root.current.querySelector<HTMLElement>(`[data-anchor="${CSS.escape(open)}"]`),
      // On phones that is the whole row of controls, as wide as the page.
      within = panel.current.offsetParent?.getBoundingClientRect(),
      room = document.documentElement.clientWidth - 12 - root.current.getBoundingClientRect().left - panel.current.offsetWidth;
    if (!anchor || !within) return;
    setAt({ left: Math.max(0, Math.min(anchor.offsetLeft, room)), top: anchor.getBoundingClientRect().bottom - within.top + 6 });
  }, [open]);
  return at;
}

const ALL = "";
export function FilterBar({
  fields,
  active,
  onChange,
  children,
  label = "Filter",
}: {
  fields: FilterField[];
  active: ActiveFilter[];
  /** One opening of the menu is one step back in the browser, however many values it changes. */
  onChange: (next: ActiveFilter[], mode: HistoryMode) => void;
  /** After the chips. */
  children?: ReactNode;
  label?: string;
}) {
  // Which menu is open: ALL for the button's, otherwise the field of a chip.
  const [open, setOpen] = useState<string | null>(null),
    [picked, setPicked] = useState<string | null>(null),
    root = useRef<HTMLDivElement>(null),
    panel = useRef<HTMLDivElement>(null),
    // The address after the menu's own last change.
    wrote = useRef<string | null>(null),
    id = useId();
  const labelOf = (field: FilterField, value: string) =>
    (Array.isArray(field.options) ? field.options.find((o) => o.value === value)?.label : undefined) ?? field.valueLabel?.(value) ?? value;
  const show = (next: string) => {
    wrote.current = null;
    setPicked(next === ALL ? null : next);
    setOpen(next);
  };
  const close = (focus = true) => {
    const from = open;
    setOpen(null);
    if (!focus || from === null) return;
    // The chip that opened the menu is gone when its last value was switched off.
    const target = root.current?.querySelector<HTMLElement>(`[data-anchor="${CSS.escape(from)}"]`) ?? root.current?.querySelector<HTMLElement>("[data-anchor]");
    target?.focus();
  };
  usePopover(open !== null, root, (escape) => close(escape));
  const at = useAnchor(open, root, panel);
  const change = (next: ActiveFilter[]) => {
    // After a step back the entry is another one, which must not be overwritten.
    onChange(next, wrote.current === location.search ? "replace" : "push");
    wrote.current = location.search;
  };
  const drop = (next: ActiveFilter[]) => {
    setOpen(null);
    onChange(next, "push");
    root.current?.querySelector<HTMLElement>("[data-anchor]")?.focus({ preventScroll: true });
  };
  const field = picked === null ? undefined : fields.find((f) => f.id === picked),
    current = active.find((f) => f.field === picked);
  return (
    <div className="filter-bar" role="group" aria-label="Filters" ref={root}>
      <button
        type="button"
        className="filter-add"
        data-anchor={ALL}
        aria-haspopup="dialog"
        aria-expanded={open === ALL}
        aria-controls={open === ALL ? id : undefined}
        onClick={() => (open === ALL ? close() : show(ALL))}
      >
        <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M4 6h16M7 12h10M10 18h4" />
        </svg>
        {label}
      </button>
      {active.map((f) => {
        const of = fields.find((d) => d.id === f.field);
        if (!of) return null;
        const names = f.values.map((v) => labelOf(of, v)),
          verb = f.not ? "is not" : "is";
        return (
          <span className={f.not ? "chip not" : "chip"} key={f.field}>
            <button
              type="button"
              className="chip-main"
              data-anchor={f.field}
              title={`${of.label} ${verb} ${names.join(", ")}`}
              aria-haspopup="dialog"
              aria-expanded={open === f.field}
              aria-controls={open === f.field ? id : undefined}
              aria-label={`${of.label} ${verb} ${names.join(", ")}. Change filter`}
              onClick={() => (open === f.field ? close() : show(f.field))}
            >
              <span className="chip-field">
                {of.label}
                {f.not && " is not"}
              </span>
              <span className="chip-value">{shortList(names)}</span>
            </button>
            <button
              type="button"
              className="chip-remove"
              aria-label={`Remove filter: ${of.label} ${verb} ${names.join(", ")}`}
              onClick={() => drop(active.filter((o) => o !== f))}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M7 7l10 10M17 7 7 17" />
              </svg>
            </button>
          </span>
        );
      })}
      {active.length > 1 && (
        <button type="button" className="link-button filter-clear" onClick={() => drop([])}>
          Clear all
        </button>
      )}
      {children}
      {open !== null && (
        <div className="filter-panel" id={id} ref={panel} role="dialog" aria-label={field ? `Filter by ${field.label.toLowerCase()}` : "Add a filter"} style={at}>
          {field ? (
            <Values
              key={field.id}
              field={field}
              filter={current}
              onChange={(next) =>
                change(
                  !next
                    ? active.filter((f) => f !== current)
                    : current
                      ? active.map((f) => (f === current ? next : f))
                      : [...active, next],
                )
              }
              onBack={open === ALL ? () => setPicked(null) : undefined}
              onDone={() => close()}
            />
          ) : (
            <Choices
              key="fields"
              items={fields.map((f) => {
                const now = active.find((a) => a.field === f.id);
                return {
                  id: f.id,
                  label: f.label,
                  group: f.group,
                  hint: now && `${now.not ? "not " : ""}${shortList(now.values.map((v) => labelOf(f, v)))}`,
                };
              })}
              label="What to filter by"
              placeholder="Filter by…"
              onChoose={(item) => setPicked(item.id)}
              empty="Nothing to filter by."
            />
          )}
        </div>
      )}
    </div>
  );
}
