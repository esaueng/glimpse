// The small card in which a visitor answers or changes their choice. It lives in a closed shadow
// root with a constructed style sheet, so the site's styles do not reach it and a strict Content
// Security Policy needs no exception. No innerHTML, so Trusted Types need none either.

export interface Card {
  title: string;
  /** Paragraphs, and lists as arrays. */
  text: (string | string[])[];
  buttons: [label: string, press: () => void][];
  /** The public page of this site. */
  link: string;
}

// Written for size: every visitor downloads it.
const CSS =
  ":host{all:initial!important}" +
  "#p{--b:#fff;--t:#17202e;--s:#536176;--l:#d5dce6;--k:#e9eef5;--h:#dbe3ee;--a:#1f5fbf;position:fixed;z-index:2147483647;right:max(12px,env(safe-area-inset-right));bottom:max(12px,env(safe-area-inset-bottom));box-sizing:border-box;width:24.5em;max-width:calc(100vw - 24px);max-height:calc(100vh - 24px);padding:18px 20px;overflow:auto;font:.9375em/1.45 system-ui,sans-serif;color:var(--t);background:var(--b);border:1px solid var(--l);border-radius:14px;box-shadow:0 10px 34px #0a122233;overflow-wrap:break-word}" +
  // Not display:none: assistive technology must know the live region before its text comes.
  "#p:empty{opacity:0;pointer-events:none;animation:none}" +
  "h2{margin:0 28px 8px 0;font-size:1.13em;line-height:1.3}" +
  "p,ul{margin:0 0 8px;color:var(--s)}" +
  "ul{padding-left:1.2em;font-size:.95em;line-height:1.35;color:var(--t)}" +
  // The answers stay in view when a low window or 200 % zoom makes the text scroll.
  "#b{position:sticky;bottom:-18px;padding:8px 0;background:var(--b);display:flex;flex-wrap:wrap;gap:8px;margin:6px 0 2px}" +
  "#b:empty{display:none}" +
  "button{flex:1 1 40%;min-height:44px;padding:8px 12px;font:inherit;font-weight:600;color:var(--t);background:var(--k);border:1px solid var(--s);border-radius:9px;cursor:pointer}" +
  "button:hover{background:var(--h)}" +
  "#x{position:absolute;top:8px;right:8px;width:36px;min-height:36px;padding:0;background:0 0;border-color:transparent;font-weight:400}" +
  "a{color:var(--a)}" +
  ":focus{outline:0}" +
  ":focus-visible{outline:2px solid var(--a);outline-offset:2px}" +
  "@media(prefers-color-scheme:dark){#p{--b:#121a27;--t:#eef3fb;--s:#a8b7cd;--l:#33425c;--k:#22304a;--h:#2c3d5c;--a:#a9c9fa}}" +
  "@media(prefers-reduced-motion:no-preference){#p{animation:i .2s}@keyframes i{0%{opacity:0;transform:translateY(8px)}}}" +
  "@media print{#p{display:none}}";

type Child = Node | string;
const element = (tag: string, props: object, ...children: Child[]) => {
  const made = Object.assign(document.createElement(tag), props);
  made.append(...children);
  return made;
};

let host: HTMLElement | undefined, box: HTMLElement, back: HTMLElement | null, closed: () => void, soon: ReturnType<typeof setTimeout> | undefined;
// Turbo, htmx and others replace the body when the page changes, and an unanswered question would be
// gone. Beside the body it would survive, but React 18 then renders the whole document anew.
const keep = new MutationObserver(() => {
  if (host && !host.isConnected) document.body?.append(host);
});

/**
 * Shows the card, or puts new text into the open one. `quiet` is the question that appears by
 * itself: it announces itself without taking the keyboard away from the page, and has no Close.
 */
export function show(card: Card, quiet: boolean, onClose: () => void) {
  if (host && !host.isConnected) host = undefined;
  if (!host) {
    host = element("glimpse-panel", { lang: "en", dir: "ltr" });
    const root = host.attachShadow({ mode: "closed" });
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(CSS);
      root.adoptedStyleSheets = [sheet];
    } catch {
      // Browsers from before 2023.
      root.append(element("style", { textContent: CSS }));
    }
    box = element("div", { id: "p", tabIndex: -1 });
    for (const [name, value] of [["role", "dialog"], ["aria-labelledby", "t"], ["aria-describedby", "d"]] as const) box.setAttribute(name, value);
    root.append(box);
    back = null;
    // Where the keyboard was before it came here.
    host.addEventListener("focusin", (e) => (back = (e.relatedTarget as HTMLElement | null) ?? back));
    host.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      hide();
    });
    document.body.append(host);
    keep.observe(document, { childList: true, subtree: true });
  }
  closed = onClose;
  const fill = () => {
    // The new text begins with what is now true, also when the old one was scrolled down.
    box.scrollTop = 0;
    box.replaceChildren(
      element("h2", { id: "t", textContent: card.title }),
      element("div", { id: "d" }, ...card.text.map((part) => (typeof part === "string" ? element("p", {}, part) : element("ul", {}, ...part.map((line) => element("li", {}, line)))))),
      element("div", { id: "b" }, ...card.buttons.map(([label, press]) => element("button", { type: "button", onclick: press }, label))),
      element("a", { href: card.link, target: "_blank", rel: "noopener" }, "What is collected"),
      ...(quiet ? [] : [element("button", { id: "x", type: "button", ariaLabel: "Close", onclick: hide }, "\u2715")]),
    );
  };
  clearTimeout(soon);
  if (quiet) {
    // Screen readers announce what is added to a live region that was already there.
    box.setAttribute("aria-live", "polite");
    soon = setTimeout(fill, 99);
  } else {
    box.removeAttribute("aria-live");
    fill();
    box.focus();
  }
}

export function hide() {
  if (!host) return;
  const had = document.activeElement === host;
  clearTimeout(soon);
  keep.disconnect();
  host.remove();
  host = undefined;
  if (had) back?.focus();
  closed();
}
