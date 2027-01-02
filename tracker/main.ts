// The Glimpse tracker. No cookies, no ID. The browser stores one thing, the visitor's own choice,
// and only when they make one.
// <script defer src="https://your-glimpse-host/t/<site key>.js"></script>
//
// What may be sent is decided by src/analytics/policy.ts, which the Worker runs again on arrival.
// test/policy-tracker.test.ts holds the built script to that.
import { CHOICE_MONTHS } from "../src/analytics/contract";
import { accept, allowed, asked, MAX_SECONDS, pathFor, plain, sourceFor, type Campaign, type EventMessage, type Message, type TimeMessage, type ViewMessage } from "../src/analytics/policy";
import type { SiteConfig } from "../src/analytics/site";
import type { Choice, Glimpse, State } from "./api";
import { hide, show, type Card } from "./panel";

/** The settings of the site. The Worker puts them here when it serves the script. */
declare const __GLIMPSE_SITE__: SiteConfig;

/** What a site may put in place before the script has loaded. */
type Stub = { q?: ArrayLike<string>[] };

type Part = Omit<ViewMessage, "v" | "site" | "yes"> | Omit<TimeMessage, "v" | "site" | "yes"> | Omit<EventMessage, "v" | "site" | "yes">;

const w = window as unknown as Window & { glimpse?: Glimpse & Stub },
  d = document,
  loc = location,
  OPEN = "#glimpse",
  MINUTE = 60_000,
  // Nobody is looking any more after this long without a sign of them.
  IDLE = 5 * MINUTE,
  EVERY = 4 * MINUTE,
  // An address, five digits in a row, a UUID, a long hexadecimal or random word, or a whole text.
  // The Worker looks more closely; this only keeps the obvious ones in the browser.
  ID = /@|%40|\d{5}|[\da-f]{8}-([\da-f]{4}-){3}|[\da-f]{12}|[^\W_]{40}|^.{101}/i;

function start(tag: HTMLScriptElement) {
  const config = __GLIMPSE_SITE__,
    { policy } = config,
    data = tag.dataset,
    // A yes or no answers one site's question. Off is for the whole website address: it must outlive a
    // new site key, and covers every Glimpse site there.
    store = `glimpse:${config.site}`,
    OFF = "glimpse:off",
    manual = "manual" in data,
    local = /^(localhost|127[.\d]+|0\.0\.0\.0|\[::1\])$|\.local(host)?$/.test(loc.hostname) || loc.protocol === "file:",
    counting = config.on && !(local && !("local" in data)),
    notices = Object.values(asked(policy)).filter(Number.isFinite),
    // What a yes given now agrees to. 0 when nothing needs one.
    notice = Math.max(0, ...notices),
    visible = () => d.visibilityState === "visible" && !(d as Document & { prerendering?: boolean }).prerendering,
    signal = () => !!(navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl || navigator.doNotTrack === "1";

  // ---- The visitor's choice ---------------------------------------------------------------

  // Holds the choice for this page when the browser refuses to store it.
  let unsaved: Choice | Record<string, never> | undefined;
  // Read again each time, so a choice in another tab counts at once.
  const saved = (): { off?: true; yes?: number; asked?: number; until?: string } => {
      try {
        // A full store can still be read. Off replaces even a page-only answer.
        if (localStorage.getItem(OFF)) {
          unsaved = undefined;
          return { off: true };
        }
        return unsaved ?? (JSON.parse(localStorage.getItem(store)!) || {});
      } catch {
        return unsaved ?? {};
      }
    },
    day = (months: number) => {
      const at = new Date(Date.now());
      at.setUTCMonth(at.getUTCMonth() + months);
      return at.toISOString().slice(0, 10);
    },
    // Empty without an answer and once it has ended.
    answer = () => {
      const choice = saved();
      return !choice.off && choice.until! >= day(0) ? choice : {};
    },
    /** The notice agreed to, when it covers something that needs a yes. */
    yes = () => {
      const given = Number(answer().yes);
      return notices.some((asks) => asks <= given) ? given : undefined;
    },
    state = (): State => {
      const last = answer();
      return signal() ? "signal" : saved().off ? "off" : !notice ? null : !(last.asked! >= 0) || (last.yes && notice > last.asked!) ? "ask" : last.yes ? "yes" : "no";
    },
    save = (choice: Choice | null) => {
      const visitor = () => allowed(policy, "visitor", yes()),
        before = visitor();
      try {
        // One entry at a time: Off takes the place of every answer given at this address.
        const all = choice && "off" in choice;
        for (const name of Object.keys(localStorage)) if (name === store || (all && name.startsWith("glimpse:gl_"))) localStorage.removeItem(name);
        if (!choice) localStorage.removeItem(OFF);
        if (choice) localStorage.setItem(all ? OFF : store, all ? "1" : JSON.stringify(choice));
        unsaved = undefined;
      } catch {
        unsaved = choice ?? {};
      }
      // Their visit starts here, so it has the origin of this arrival.
      if (!before && visitor()) origin = { ...arrival, inside: (!arrival.source && !!sourceFor(d.referrer, "")) || undefined };
      tick();
      seen = 0;
      update();
      return !unsaved;
    },
    /** Off stays off until they switch it on themselves: a site's own banner cannot undo it. */
    reply = (agreed: number) => !!notice && !/signal|off/.test(state()!) && save({ yes: agreed, asked: notice, until: day(CHOICE_MONTHS) }),
    off = () => save({ off: true }),
    on = () => !saved().off || save(null);

  // ---- The page -----------------------------------------------------------------------------

  // A path given by the site, the page of the last view, and whether that view was sent.
  let given: string | undefined,
    here: string | undefined,
    done = true,
    // The yes that view was sent with.
    told: number | undefined,
    // The last hash route. #glimpse only opens the panel; the page under it stays the same.
    route = "";
  const address = () => {
      if ("hash" in data && loc.hash !== OPEN) route = loc.hash;
      const hash = route.replace(/^#!?\/?/, "").split(/[?#]/)[0];
      return hash ? `${loc.pathname.replace(/\/$/, "")}/${hash}` : loc.pathname;
    },
    mask = (path: string) =>
      path
        .split("/")
        .map((part) => ((part = part.split(";")[0]!), ID.test(plain(part)) ? ":id" : part))
        .join("/")
        .slice(0, 1000),
    // The rules see the page as it is. Afterwards they see what is left of it, as the Worker will.
    clean = (path: string) => {
      const ruled = pathFor(policy, path);
      return ruled === path ? pathFor(policy, mask(path)) : ruled;
    },
    skipped = () => [address(), given].some((path) => path !== undefined && clean(path) === null);

  const query = new URLSearchParams(loc.search),
    param = (name: string, code?: boolean) => {
      const value = (query.get(name) ?? "").replace(/\p{Cc}+/gu, " ").trim().slice(0, 100);
      // ?ref= often carries a personal referral code.
      return value && !(code ? ID : /@/).test(value) ? value : undefined;
    },
    campaign: Campaign = JSON.parse(JSON.stringify({ source: param("utm_source") ?? param("ref", true) ?? param("source", true), medium: param("utm_medium"), name: param("utm_campaign") })),
    arrival: Pick<ViewMessage, "source" | "campaign"> = {
      source: sourceFor(d.referrer, loc.hostname) ?? undefined,
      campaign: Object.keys(campaign).length ? campaign : undefined,
    };
  // How they arrived belongs to one view, and waits for the first that may say it.
  let origin: typeof arrival & Pick<ViewMessage, "inside"> = { ...arrival },
    // For the view that is sent again after a yes: without what the first one said already, the Worker
    // would take an arrival by a campaign link for a direct one. Once, so that it counts once.
    whole: typeof arrival | undefined = arrival;

  // ---- Sending --------------------------------------------------------------------------------

  const log: string[] = [],
    send = (part: Part): Message | undefined => {
      if (!counting || signal() || saved().off || skipped()) return;
      const result = accept(policy, { v: 2, site: config.site, yes: yes(), ...part } as Message);
      if (!result.ok) {
        // Only the site's developer can do something about this.
        if (result.refusal) console.warn("Glimpse: not a declared event or value", part);
        return;
      }
      const body = JSON.stringify(result.message);
      try {
        // A plain string is text/plain, which needs no preflight. The origin is always sent, whatever
        // the page's own referrer policy, because the server checks it.
        fetch(new URL("event", tag.src), { method: "POST", mode: "no-cors", credentials: "omit", keepalive: true, referrerPolicy: "strict-origin", body }).catch(() => {});
      } catch {}
      log.push(body);
      if (log.length > 100) log.shift();
      return result.message;
    },
    view = () => {
      // A yes given after the view was sent: once more, for what waited for it. The next page may be
      // a new document that no longer knows how they arrived. Never after a view that had a yes:
      // what that one covered would count twice.
      const again = done && here !== undefined && !told && !!yes();
      if ((done && !again) || !visible()) return;
      // skipped() looks at the address of now, which replaceState may have changed since.
      const page = clean(here!);
      if (page === null) return;
      const message = send({ kind: "view", page, ...origin, ...(again && whole), again: again || undefined }) as ViewMessage | undefined;
      if (!message) return;
      done = true;
      told = message.yes;
      if (told) whole = undefined;
      origin.inside = undefined;
      if (message.source) origin.source = undefined;
      if (message.campaign) origin.campaign = undefined;
    };

  // Calls from before the page was first seen. Nothing is counted for a tab nobody opened.
  let early: ArrayLike<string>[] | null = Array.from(w.glimpse?.q ?? []);
  const count = (event: string, value?: string) => {
      if (early) early.push(value === undefined ? [event] : [event, value]);
      else send({ kind: "event", event: `${event}`, value: value === undefined || value === null ? undefined : `${value}` });
    },
    // Whenever more may be possible than before: a new page, a new choice, or back in view.
    update = () => {
      if (!visible()) return;
      view();
      const calls = early ?? [];
      early = null;
      for (const call of Array.from(calls)) count(call[0]!, call[1]);
      // The question comes by itself only where its answer changes something.
      if (counting && data.ask !== "manual" && !dismissed && state() === "ask" && !skipped()) {
        if (!open) panel(true);
      } else if (open === "asking") {
        open = undefined;
        hide();
      }
    },
    navigate = (path?: string) => {
      if ("hash" in data && loc.hash === OPEN) return;
      tick();
      given = path;
      // Query-only changes and repeated pushState calls for one page are not new pageviews.
      if (manual || here !== (given ?? address())) {
        here = given ?? address();
        done = false;
      }
      tick();
      update();
    };

  // ---- Time in view ---------------------------------------------------------------------------

  let seen = 0,
    last = Date.now(),
    active = last,
    watching = false;
  const tick = () => {
      const now = Date.now(),
        until = Math.min(now, active + IDLE);
      // The timer runs every four minutes. A longer gap is a computer that slept.
      if (watching && until > last && now - last < EVERY + MINUTE / 2) seen += until - last;
      last = now;
      watching = visible() && !skipped() && !saved().off;
    },
    report = () => {
      tick();
      const seconds = Math.min(MAX_SECONDS, Math.floor(seen / 1000));
      // Kept for later on a page that sends nothing.
      if (seconds < 5 || skipped()) return;
      seen -= seconds * 1000;
      send({ kind: "time", seconds });
    };

  // ---- The panel --------------------------------------------------------------------------------

  // Dismissed without an answer: not again on this page.
  let open: "asking" | "opened" | undefined,
    dismissed = false;
  const card = (): Card => {
      const now = state(),
        { everyone, yes: more } = config,
        then = (press: () => unknown) => () => {
          press();
          // An answer closes the question. The panel someone opened shows what is now true.
          if (open === "opened") panel();
          else if (open) hide();
        },
        switchOff: Card["buttons"][number] = ["Switch off", then(off)],
        note = "No cookies. We keep daily totals, not a record of what you did.",
        make = (title: string, text: Card["text"], ...buttons: Card["buttons"]): Card => ({ title, text, buttons, link: new URL(config.site, tag.src).href }),
        remembers = unsaved ? "Your browser does not store this choice, so it ends with this page." : "This browser remembers your choice.";
      if (now === "signal") return make("Counting is off", ["Your browser asks websites not to track you, so nothing you do here is counted."]);
      if (now === "off") return make("Counting is off", ["Nothing you do here is counted.", remembers], ["Switch on", then(on)]);
      if (!counting) return make("Nothing is counted", ["This site counts no visits at the moment. You can switch counting off for later too."], switchOff);
      if (now === "ask")
        return make(
          "May we count your visit?",
          ["We would count:", more, ...(everyone.length ? ["Counted for everyone:", everyone] : []), note],
          ["Yes", then(() => reply(notice))],
          ["No", then(() => reply(0))],
          ...(everyone.length ? [["Switch everything off", then(off)] as Card["buttons"][number]] : []),
        );
      if (now === "no") {
        const agree = then(() => reply(notice));
        return everyone.length
          ? make("Your visit is counted", ["We count:", everyone, "You said no to:", more, note], switchOff, ["Allow the rest", agree])
          : make("Counting is off", ["You said no, so nothing you do here is counted.", remembers], ["Switch on", agree]);
      }
      return make("Your visit is counted", [now ? "You said yes. We count:" : "We count:", [...everyone, ...(now ? more : [])], note], switchOff);
    },
    panel = (asking = false) => {
      if (!d.body) return d.addEventListener("DOMContentLoaded", () => panel(asking), { once: true });
      open = asking ? "asking" : "opened";
      show(card(), asking, () => {
        // Closed by the visitor without an answer.
        if (open === "asking" && state() === "ask") dismissed = true;
        open = undefined;
        // So that the same link opens it again, and a hash route is where it was.
        if (loc.hash === OPEN) history.replaceState(history.state, "", loc.pathname + loc.search + route);
      });
    };

  // ---- Start --------------------------------------------------------------------------------------

  w.glimpse = {
    count,
    page(path) {
      try {
        navigate(path ? new URL(path, loc.href).pathname : undefined);
      } catch {}
    },
    choice: state,
    off,
    on,
    allow: () => reply(notice),
    refuse: () => reply(0),
    ask: () => panel(),
    sent: () => log.map((body) => JSON.parse(body) as Message),
  };
  const link = (e?: HashChangeEvent) => {
    if (loc.hash !== OPEN) return;
    // The router may have changed the route since the script last looked.
    if (e && "hash" in data) route = new URL(e.oldURL).hash;
    panel();
  };
  w.addEventListener("hashchange", link);

  if (counting && !signal()) {
    // Off may be switched on again before this tab next reads the choice.
    w.addEventListener("storage", (e) => {
      if (e.key === OFF && e.newValue && unsaved && "yes" in unsaved) unsaved = undefined;
    });
    const changed = () => {
      if (visible()) active = Date.now();
      report();
      update();
    };
    d.addEventListener("visibilitychange", changed);
    d.addEventListener("prerenderingchange", changed);
    if (!manual) {
      const push = history.pushState;
      history.pushState = function (...args) {
        const result = push.apply(this, args);
        try {
          navigate();
        } catch {}
        return result;
      };
      w.addEventListener("popstate", () => navigate());
      if ("hash" in data) w.addEventListener("hashchange", () => navigate());
      // Restored from the back/forward cache: the person is looking at the page again.
      w.addEventListener("pageshow", (e) => {
        if (!e.persisted) return;
        here = undefined;
        navigate();
      });
    }
    if (policy.fields.time !== "off") {
      // Not scroll: pages also scroll by themselves. Capturing, because editors and games often stop
      // these events.
      for (const type of ["pointerdown", "pointermove", "keydown", "wheel", "touchstart"])
        w.addEventListener(
          type,
          () => {
            // What passed before this sign of life was idle.
            if (Date.now() - active > IDLE) tick();
            active = Date.now();
          },
          { passive: true, capture: true },
        );
      setInterval(report, EVERY);
    }
    tick();
    manual ? update() : navigate();
  } else early = null;
  link();
}

const tag = (d.currentScript ?? d.querySelector('script[src*="/t/gl_"]')) as HTMLScriptElement | null;
// Once, also when the tag is there twice.
if (tag && (!w.glimpse?.count || w.glimpse.q)) start(tag);
