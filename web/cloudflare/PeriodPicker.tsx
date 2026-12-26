// The timeframe of costs: a billing period, or dates of one's own. It looks and works like the
// other pages' RangePicker, whose choices do not follow billing.
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { DAY, isoDay, validDay, validRange, type CloudflareData } from "../../src/cloudflare/model";
import { usePopover } from "../hooks";
import { shortRange } from "../ranges";
import { currentPeriod, selectedDates, type Filters } from "./filters";
import { formatDayRange } from "./format";

type Dates = Pick<Filters, "period" | "from" | "to">;
const MAX_DAYS = 400;

/** Why these dates cannot be shown, or "" when they can. */
export function datesProblem(from: string, to: string, now = new Date()) {
  if (!validDay(from) || !validDay(to)) return "Choose both dates.";
  if (from > to) return "From must be on or before To.";
  if (to > isoDay(now)) return "To cannot be later than today (UTC).";
  return validRange(from, to, now) ? "" : `Choose at most ${MAX_DAYS} days.`;
}
/** The choices, newest first. The current one is in the link by name, so it moves on by itself. */
export function periodChoices(data: Pick<CloudflareData, "periods">, now = new Date()) {
  const current = currentPeriod(data, now),
    days = (p: { start: string; end: string }) => formatDayRange(p.start.slice(0, 10), isoDay(new Date(Date.parse(p.end) - DAY)));
  return [
    { value: "current", label: current ? "This billing period" : "Past 30 days", dates: current && days(current) },
    ...data.periods
      .filter((p) => p !== current)
      .sort((a, b) => b.start.localeCompare(a.start))
      .map((p) => ({ value: p.start, label: days(p), dates: undefined })),
  ];
}

export function PeriodPicker({ data, value, onChange }: { data: CloudflareData; value: Dates; onChange: (next: Dates) => void }) {
  const [open, setOpen] = useState(false),
    [custom, setCustom] = useState(false),
    now = new Date(),
    dates = selectedDates(value, data, now),
    [draft, setDraft] = useState({ from: "", to: "" }),
    root = useRef<HTMLDivElement>(null),
    trigger = useRef<HTMLButtonElement>(null),
    panel = useRef<HTMLDivElement>(null),
    id = useId();
  const close = (focus = true) => {
    setOpen(false);
    setCustom(false);
    if (focus) trigger.current?.focus();
  };
  usePopover(open, root, close);
  useEffect(() => {
    if (!open) return;
    setDraft({ from: dates.from, to: dates.to });
    panel.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
  }, [open]);
  const navigate = (e: KeyboardEvent) => {
    const options = [...(panel.current?.querySelectorAll<HTMLButtonElement>(".range-option") ?? [])],
      at = options.indexOf(e.target as HTMLButtonElement),
      next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: -1 }[e.key];
    if (at < 0 || next === undefined) return;
    e.preventDefault();
    options.at(next % options.length)?.focus();
  };
  const choices = periodChoices(data, now),
    chosen = choices.find((c) => c.value === value.period),
    problem = datesProblem(draft.from, draft.to, now);
  const option = (pressed: boolean, label: string, onClick: () => void, dates?: string) => (
    <button key={label} type="button" className="range-option" aria-pressed={pressed} onClick={onClick}>
      <span className="range-label">
        {label}
        {dates && <span className="cell-hint">{dates}</span>}
      </span>
      {pressed && (
        <svg className="check" viewBox="0 0 24 24" aria-hidden="true">
          <path d="m5 12 5 5 9-10" />
        </svg>
      )}
    </button>
  );
  return (
    <div className="range-picker cf-period" ref={root}>
      <button
        ref={trigger}
        type="button"
        className="range-trigger is-chosen"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <span className="sr-only">Timeframe: </span>
        {value.period === "current" && <span className="range-name">{chosen?.label}</span>}
        <span className={value.period === "current" ? "range-dates" : undefined}>{shortRange(dates.from, dates.to, now)}</span>
        <svg className="chevron" viewBox="0 0 24 24" aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {open && (
        <div className="range-panel" id={id} ref={panel} role="dialog" aria-label="Choose a timeframe" onKeyDown={navigate}>
          <div className="range-list">
            {choices.map((c) =>
              option(
                c.value === value.period,
                c.label,
                () => {
                  onChange({ period: c.value, from: "", to: "" });
                  close();
                },
                c.dates,
              ),
            )}
            {!custom && option(value.period === "custom", "Custom dates…", () => setCustom(true))}
          </div>
          {custom && (
            <form
              className="range-custom"
              onSubmit={(e) => {
                e.preventDefault();
                if (problem) return;
                onChange({ period: "custom", ...draft });
                close();
              }}
            >
              {(["from", "to"] as const).map((key) => (
                <label key={key}>
                  <span>{key === "from" ? "From" : "To"}</span>
                  <input
                    autoFocus={key === "from"}
                    required
                    type="date"
                    value={draft[key]}
                    min={key === "to" ? draft.from || undefined : undefined}
                    max={key === "from" ? draft.to || isoDay(now) : isoDay(now)}
                    aria-invalid={problem ? true : undefined}
                    aria-describedby={`${id}-hint`}
                    onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
                  />
                </label>
              ))}
              <p id={`${id}-hint`} className={problem ? "range-hint range-error" : "range-hint"} aria-live="polite">
                {problem || `UTC days, up to ${MAX_DAYS}`}
              </p>
              <button className="primary" type="submit" disabled={!!problem}>
                Apply
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
