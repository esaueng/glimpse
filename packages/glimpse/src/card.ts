// The card in which people read what is counted and give or change their answer. It has its own
// shadow root and a constructed style sheet, so the app's styles do not reach it and a strict Content
// Security Policy needs no exception. No innerHTML, so Trusted Types need none either.
import type { Glimpse } from "./api";
import { KEPT_DAYS, NONE, purposesOf, rangesOf, type EventRule, type Purpose } from "./file";

export interface CardOptions {
  /** "auto", the default, follows the system. */
  theme?: "light" | "dark" | "auto";
  /** The corner of the card that appears by itself. "right" by default. */
  side?: "left" | "right";
}

const TITLES: Record<Purpose, string> = { usage: "What I use", diagnostics: "What goes wrong", performance: "How long things take" };

const colours = (...[background, text, muted, line, button, accent]: string[]) =>
    Object.entries({ background, text, muted, line, button, accent })
      .map(([name, value]) => `--${name}:var(--glimpse-${name},${value})`)
      .join(";"),
  LIGHT = `color-scheme:light;${colours("#fff", "#17202e", "#536176", "#d5dce6", "#e9eef5", "#1f5fbf")}`,
  DARK = `color-scheme:dark;${colours("#121a27", "#eef3fb", "#a8b7cd", "#33425c", "#22304a", "#a9c9fa")}`,
  CSS = `
:host { all: initial !important }
.card { ${LIGHT} }
.dark { ${DARK} }
@media (prefers-color-scheme: dark) { .auto { ${DARK} } }
* { box-sizing: border-box }
.card { display: flex; flex-direction: column; width: 36em; max-width: calc(100vw - 24px); max-height: calc(100vh - 24px); max-height: calc(100dvh - 24px); padding: 0; overflow: hidden; font: .9375em/1.45 system-ui, sans-serif; color: var(--text); background: var(--background); border: 1px solid var(--line); border-radius: 14px; box-shadow: 0 10px 34px #0a122233; overflow-wrap: anywhere }
.asking { position: fixed; z-index: var(--glimpse-layer, 2147483647); bottom: var(--glimpse-bottom, max(12px, env(safe-area-inset-bottom))); width: 26em; max-height: min(44em, calc(100vh - var(--glimpse-top, 12px) - var(--glimpse-bottom, 12px))); overflow: auto }
/* Too low for the text and the buttons: then all of it scrolls. */
.asking .body { min-height: 9em }
@supports (height: 1dvh) { .asking { max-height: min(44em, calc(100dvh - var(--glimpse-top, 12px) - var(--glimpse-bottom, 12px))) } }
.left { left: max(12px, env(safe-area-inset-left)) }
.right { right: max(12px, env(safe-area-inset-right)) }
.wait { opacity: 0; pointer-events: none }
dialog::backdrop { background: #0a122280 }
.intro { padding: 16px 64px 0 20px }
.body { overflow: auto; padding: 0 20px }
.foot { padding: 10px 20px 16px; border-top: 1px solid var(--line) }
h2 { margin: 0 0 6px; font-size: 1.2em; line-height: 1.3 }
h3 { margin: 18px 0 4px; font-size: 1em }
details h3 { margin-top: 8px }
p { margin: 0 0 10px; color: var(--muted) }
fieldset { margin: 0; padding: 0; border: 0 }
label { display: flex; gap: 12px; align-items: flex-start; min-height: 44px; padding: 8px 0 2px; cursor: pointer }
input { flex: none; width: 22px; height: 22px; margin: 0; accent-color: var(--accent); cursor: pointer }
label span { display: block; color: var(--muted) }
summary { min-height: 44px; padding: 11px 0; color: var(--accent); cursor: pointer }
fieldset details { margin-left: 34px }
ul { margin: 0 0 10px; padding-left: 1.2em }
li { margin-bottom: 6px }
small { display: block; font-size: .93em; color: var(--muted) }
table { width: 100%; margin: 0 0 10px; border-collapse: collapse }
th, td { overflow-wrap: break-word; padding: 6px 12px 6px 0; text-align: left; vertical-align: top; border-bottom: 1px solid var(--line) }
th:last-child, td:last-child { padding-right: 0; text-align: right }
.note { margin: 0 0 10px; font-weight: 600; color: var(--text) }
.note:empty { display: none }
.buttons { display: flex; flex-wrap: wrap; gap: 8px }
.body .buttons { margin: 0 0 14px }
button { flex: 1 1 9em; min-height: 44px; padding: 8px 12px; font: inherit; font-weight: 600; color: var(--text); background: var(--button); border: 1px solid var(--muted); border-radius: 9px; cursor: pointer }
button:hover { box-shadow: inset 0 0 0 1px var(--muted) }
.close { position: absolute; top: 8px; right: 8px; width: 44px; padding: 0; background: none; border-color: transparent; font-weight: 400 }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px }
h2:focus { outline: 0 }
/* A low window, or a high zoom: everything scrolls, so that the buttons do not take all the room. */
@media (max-height: 30em) { .card { display: block; overflow: auto } .body { overflow: visible } }
@media (prefers-reduced-motion: no-preference) { .card { transition: opacity .2s } }
@media print { .card { display: none } }`;

type Child = Node | string | false;
function element<Tag extends keyof HTMLElementTagNameMap>(tag: Tag, props: Record<string, unknown> = {}, ...children: Child[]): HTMLElementTagNameMap[Tag] {
  const made = document.createElement(tag);
  for (const [name, value] of Object.entries(props))
    if (name in made) (made as unknown as Record<string, unknown>)[name] = value;
    else made.setAttribute(name, String(value));
  fillIn(made, children);
  return made;
}
function fillIn(parent: Element, children: Child[]) {
  parent.replaceChildren(...children.filter((child) => child !== false));
}
type Button = [label: string, press: () => void];
const buttons = (list: Button[]) => list.map(([label, onclick]) => element("button", { type: "button", onclick }, label)),
  number = (value: number) => value.toLocaleString("en"),
  date = (day: string) => new Date(day).toLocaleDateString("en-GB", { dateStyle: "long", timeZone: "UTC" });

/** What goes with the sentence, in full. */
function values(rule: EventRule): string {
  if (rule.values) return `Sent as one of: ${rule.values.join(", ")}. This list can grow, but only with what the sentence covers.`;
  const ranges = rangesOf(rule).map(({ text }) => text);
  return ranges.length ? `Sent as one of these ranges, never the number itself: ${ranges.join("; ")}.` : "";
}
const sentences = (glimpse: Glimpse, events: string[]) =>
  element(
    "ul",
    {},
    ...events.map((event) => {
      const rule = glimpse.file.events[event]!,
        text = values(rule);
      return element("li", {}, rule.says, !!text && element("small", {}, text));
    }),
  );

/** The card on the page, and those a person closed without an answer. */
let open: { close(): void } | undefined;
const dismissed = new WeakSet<Glimpse>(),
  asks = (glimpse: Glimpse) => glimpse.state() === "ask" || glimpse.state() === "update";

/** Opens the card because the person wants to see it, from a menu or a privacy page. */
export function openCard(glimpse: Glimpse, options: CardOptions = {}): void {
  show(glimpse, options, false);
}
/**
 * Asks in a corner of the page, without taking the keyboard: only when there is something to ask,
 * nothing blocks counting, and the person has not closed the question on this page before.
 */
export function invite(glimpse: Glimpse, options: CardOptions = {}): void {
  if (!open && !dismissed.has(glimpse) && !glimpse.blocked() && asks(glimpse)) show(glimpse, options, true);
}

function show(glimpse: Glimpse, { theme = "auto", side = "right" }: CardOptions, asking: boolean) {
  if (typeof document === "undefined") return;
  open?.close();
  const { file } = glimpse,
    host = element("glimpse-card" as "div", { lang: "en", dir: "ltr" }),
    root = host.attachShadow({ mode: "open" }),
    title = element("h2", { id: "title", tabIndex: -1 }),
    lead = element("div"),
    // Screen readers announce what is added to a live region that was already there.
    intro = element("div", { class: "intro", ...(asking && { "aria-live": "polite" }) }, title, lead),
    body = element("div", { class: "body" }),
    note = element("p", { class: "note", role: "status" }),
    answers = element("div", { class: "buttons" }),
    card = element(asking ? "div" : "dialog", { class: `card ${theme}${asking ? ` asking wait ${side}` : ""}`, "aria-labelledby": "title", ...(asking && { role: "dialog" }) }, intro, body, element("div", { class: "foot" }, note, answers));
  let ticks: HTMLInputElement[] = [],
    /** The last day of the answer that is on the card. */
    shown: string | undefined,
    back: HTMLElement | null = null;

  const say = (text: string) => (note.textContent = text),
    saved = (more = "") => say(`${glimpse.stored ? "Saved." : "This holds until you close this page."}${more}`),
    /** Only what a person had in front of them: an answer that ended since then does not count as given. */
    current = () => {
      if (glimpse.choice()?.until === shown) return true;
      fill();
      return false;
    },
    /** For the buttons that need a tick. */
    save = (no: string) => {
      if (!current()) return;
      const chosen = ticks.filter((tick) => tick.checked).map((tick) => tick.value as Purpose);
      if (!chosen.length) return say(`Tick at least one, or choose ${no}.`);
      glimpse.choose(chosen);
      saved();
    },
    stop: Button = ["Stop sharing", () => (glimpse.choose([]), saved(" Nothing more is sent."))],
    more = (): Button[] => [
      ["Yes, these too", () => void (current() && (glimpse.agree(), saved()))],
      ...(glimpse.state() === "update" ? [["No, keep it as it is", () => void (current() && (glimpse.keep(), saved(" What you share stays as it is.")))] as Button] : []),
    ],
    neverList = () => element("ul", {}, ...file.never.map((line) => element("li", {}, line))),
    never = () => element("details", { open: !asking }, element("summary", {}, "What is never sent"), neverList()),
    /** Everything in one place, so that the question itself stays short. */
    everything = () =>
      element(
        "details",
        {},
        element("summary", {}, "Everything that can be sent, and what never is"),
        ...purposesOf(file).flatMap((purpose) => [element("h3", {}, TITLES[purpose]), sentences(glimpse, Object.keys(file.events).filter((event) => file.events[event]!.purpose === purpose))]),
        element("h3", {}, "Never sent"),
        neverList(),
      ),
    about = (kept: string | false) =>
      element(
        "p",
        {},
        `Each item goes to ${file.name}'s own server and is added to a daily total, kept for ${KEPT_DAYS} days. Totals already sent cannot be removed, because nothing says whose they are.${kept ? ` ${kept}` : ""}`,
      ),
    purposes = (yes: Partial<Record<Purpose, number>>, pending: string[]) => {
      ticks = [];
      return element(
        "fieldset",
        { "aria-label": "What you want to share" },
        ...purposesOf(file).flatMap((purpose): Child[] => {
          const tick = element("input", { type: "checkbox", value: purpose, checked: !!yes[purpose], onchange: () => say("") }),
            // Those that wait for an answer are in a part of their own.
            events = Object.keys(file.events).filter((event) => file.events[event]!.purpose === purpose && !pending.includes(event));
          ticks.push(tick);
          return [
            element("label", {}, tick, element("div", {}, element("b", {}, TITLES[purpose]), element("span", {}, file.purposes[purpose]!))),
            !asking && events.length ? element("details", {}, element("summary", {}, `Everything in "${TITLES[purpose]}" (${events.length})`), sentences(glimpse, events)) : false,
          ];
        }),
      );
    },
    sent = () => {
      const rows = glimpse.sent();
      return rows.length
        ? [
            element("h3", {}, "What this page has sent"),
            element("p", {}, "This list is only in the memory of this page. It is gone when you close or reload it."),
            element(
              "table",
              {},
              element("thead", {}, element("tr", {}, ...["What", "Value", "Times"].map((text) => element("th", { scope: "col" }, text)))),
              element("tbody", {}, ...rows.map(({ event, value, count }) => element("tr", {}, ...[file.events[event]!.says, value === NONE ? "" : (rangesOf(file.events[event]!).find((range) => range.value === value)?.text ?? value), number(count)].map((text) => element("td", {}, text))))),
            ),
            element("div", { class: "buttons" }, ...buttons([["Download this list", download]])),
          ]
        : [];
    },
    download = () => {
      const url = URL.createObjectURL(new Blob([JSON.stringify(glimpse.report(), null, 2)], { type: "application/json" }));
      element("a", { href: url, download: `${file.app}-glimpse-report.json` }).click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };

  const fill = () => {
      const state = glimpse.state(),
        blocked = glimpse.blocked(),
        choice = glimpse.choice(),
        yes = choice?.yes ?? {},
        { stored } = glimpse,
        until = choice && date(choice.until),
        pending = glimpse.pending(),
        texts: string[] = [],
        had = root.activeElement;
      shown = choice?.until;
      // An answer closes the question, unless there is something to add.
      if (asking && (blocked || (!asks(glimpse) && stored))) return close();

      if (blocked === "signal") texts.push("Your browser asks websites not to track you, so nothing is sent, whatever you choose here.");
      if (blocked === "off") texts.push("You switched counting off for this web address, so nothing is sent, whatever you choose here.");
      if (state === "no") texts.push(`You said no${blocked ? "" : ", so nothing is sent"}.${stored ? ` This holds until ${until}, and you can change it here.` : ""}`);
      else if (state === "ask") texts.push("Off until you say yes. Tick what you want to share.");
      else if (asking) texts.push(state === "update" ? "You already share something. You have not said yes to this:" : "Thank you.");
      else texts.push(`${blocked ? "What you chose is ticked." : "You share what is ticked."}${stored ? ` This holds until ${until}.${blocked ? "" : " After that, nothing is sent until you say yes again."}` : ""}`);
      if (!stored)
        texts.push(`Your browser does not store this choice, so it counts only in this tab and ends with this page.${state === "no" ? " If you said yes here before, that yes can come back. To prevent that, delete the data of this website in your browser." : ""}`);

      title.textContent = !asking ? `What you share with ${file.name}` : state === "ask" ? `Help develop ${file.name}` : state === "update" ? `Share more with ${file.name}?` : "Your choice";
      lead.replaceChildren(...texts.map((text) => element("p", {}, text)));
      const kept = stored && "Your choice is kept for six months.";
      if (asking) {
        const [parts, choices]: [Child[], Button[]] =
          state === "ask"
            ? [[purposes({}, []), everything(), about(kept)], [["Yes, share these", () => save("No")], ["No", stop[1]]]]
            : state === "update"
              ? [[sentences(glimpse, pending), never(), about(`What you share stays as you chose it until ${until}.`)], [...more(), stop]]
              : [[], [["Close", close]]];
        fillIn(body, parts);
        answers.replaceChildren(...buttons(choices));
      } else {
        const shares = state === "yes" || state === "update";
        fillIn(body, [
          purposes(yes, pending),
          ...(pending.length
            ? [element("h3", {}, "Not shared yet"), element("p", {}, `${file.name} can count more than you said yes to:`), sentences(glimpse, pending), element("div", { class: "buttons" }, ...buttons(more()))]
            : []),
          never(),
          about(kept),
          ...sent(),
        ]);
        answers.replaceChildren(...buttons(shares ? [["Save", () => save("Stop sharing")], stop] : [["Yes, share these", () => save("No")], ["No", stop[1]]]));
      }
      // The button that was pressed is gone. The new text begins with what is now true.
      if (had && !root.activeElement) {
        body.scrollTop = card.scrollTop = 0;
        title.focus();
      }
    },
    close = () => {
      if (open !== me) return;
      open = undefined;
      unsubscribe();
      clearTimeout(soon);
      const had = document.activeElement === host;
      // This gives the keyboard back to where it was.
      if (card instanceof HTMLDialogElement) card.close();
      host.remove();
      if (asking && had) back?.focus();
    },
    leave = () => {
      if (asking) dismissed.add(glimpse);
      close();
    },
    me = { close },
    unsubscribe = glimpse.subscribe(() => fill());

  intro.append(element("button", { type: "button", class: "close", "aria-label": "Close", onclick: leave }, "\u2715"));
  // The app's shortcuts are not meant for what is pressed in here.
  host.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (asking && e.key === "Escape") leave();
  });
  // Where the keyboard was before it came here.
  host.addEventListener("focusin", (e) => (back = (e.relatedTarget as HTMLElement | null) ?? back));
  card.addEventListener("close", close);
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    root.adoptedStyleSheets = [sheet];
  } catch {
    // Browsers from before 2023.
    root.append(element("style", {}, CSS));
  }
  root.append(card);
  document.body.append(host);
  open = me;
  let soon: ReturnType<typeof setTimeout> | undefined;
  if (card instanceof HTMLDialogElement) {
    fill();
    card.showModal();
    title.focus();
  } else
    soon = setTimeout(() => {
      fill();
      card.classList.remove("wait");
    }, 100);
}
