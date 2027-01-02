// The words of the Apps page for what a site sends: presets, fields, reasons and dates.
import type { Purpose } from "../../../packages/glimpse/src/file";
import type { AppConfig, Erasable, RefusalReason } from "../../../src/analytics/contract";
import { fieldNames, presetOf, sendsAnything, type Change, type Field, type Policy, type Preset, type Who } from "../../../src/analytics/policy";
import { DAY } from "../../../src/dates";

export const presetWords: Record<Preset, { name: string; text: string }> = {
  visits: { name: "Visits", text: "Visitors, visits, pages, referring sites, campaigns, country, browser and time in view of everyone, without cookies." },
  ask: { name: "Ask first", text: "Nothing is counted before a visitor says yes." },
  pages: { name: "Pages only", text: "Pages and referring sites of everyone. No visitors." },
  none: { name: "Nothing", text: "The site sends nothing." },
};
/** Advice, not a verdict: Glimpse cannot know which rules a site is under. */
export const CAREFUL = "For visitors in the EU, UK or Switzerland, Ask first is the careful choice.";

export const whoWords: Record<Who, string> = { all: "Everyone", ask: "With a yes", off: "Never" };
/** Keep event descriptions and page rules verbatim. Only field labels describe app consent. */
export const changeWords = ({ item, text }: Change, builtIn: boolean) =>
  builtIn && Object.hasOwn(fieldNames, item)
    ? text.replaceAll("from everyone", "on opted-in views").replaceAll("only with a yes", "tracker only")
    : text;
export const fieldWords: Record<Field, string> = {
  page: "The address on your site, such as /pricing. Never what follows a “?”, except campaign labels.",
  source: "The website a visit came from, such as google.com. Never which page there.",
  campaign: "The labels of a link: utm_source, utm_medium, utm_campaign, and also ref and source.",
  country: "Looked up from the network address, which is not kept.",
  client: "Such as Firefox, Linux, desktop. No version numbers.",
  time: "Seconds a page is in view, added up for the whole site.",
  visitor: "Counts each visitor once a day, with a nameless code that is deleted after midnight UTC.",
};

/** What a site sends, in one or two words for the list of apps. `rank` sorts it. */
export function sends(policy: Policy): { name: string; rank: number } {
  const id = presetOf(policy);
  // "Nothing" and "Ask first" are promises: one event for everyone breaks them.
  const kept = id === "none" ? !sendsAnything(policy) : id !== "ask" || Object.values(policy.events).every((e) => e.who === "ask");
  return id && kept ? { name: presetWords[id].name, rank: { visits: 4, ask: 2, pages: 1, none: 0 }[id] } : { name: "Own choice", rank: 3 };
}

/** Why a message was not counted, and what to do about it. */
export const refusalWords: Record<RefusalReason, { text: string; hint: string }> = {
  host: { text: "Sent from a hostname that is not on your list", hint: "Add the hostname if it is yours. If it is not, someone copied your code." },
  event: { text: "Named an event that is not declared", hint: "Add the event above, or remove it from your site’s code." },
  value: { text: "An event with a value that is not listed", hint: "List the value, or correct your site’s code. An event with listed values always needs one." },
  format: { text: "Could not be read", hint: "Usually an old or changed copy of the script." },
  limit: { text: "Came after the daily limit was reached", hint: "Raise the limit if the visits are real." },
  visitor: { text: "Pages counted without their visitor", hint: "The visitor’s network address or the secret VISITOR_SECRET was missing." },
};

/** What a checkbox in the review deletes. `earlier`: it was off already, so there may be nothing left. */
export function eraseWords(item: Erasable, from: Policy, earlier = false): string {
  const text = item.startsWith("event:")
    ? `the totals of “${from.events[item.slice(6)]?.says ?? item.slice(6)}”`
    : item === "visitor"
      ? "the numbers of visitors and visits, and today’s nameless codes"
      : item === "time"
        ? "the seconds in view"
        : `the totals of “${fieldNames[item as Field]}”`;
  return [
    earlier ? `Delete ${text}, if there are any` : `Also delete ${text}`,
    // While visits are counted, these lists hold nothing else, also where they stay switched on.
    item === "visitor" && "The past lists of referring sites, campaigns, countries, browsers and entry pages go too, as far as they counted visits",
  ]
    .filter(Boolean)
    .join(". ");
}
/** Names what was just deleted, so that a mistyped event name is noticed. */
export const erasedWords = (items: Erasable[]) =>
  `Deleted, if there was anything: ${items.map((item) => (item.startsWith("event:") ? `the event ${item.slice(6)}` : fieldNames[item as Field].toLowerCase())).join(", ")}.`;

export const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
/** "27 December, 00:00 UTC" */
export const moment = (iso: string) =>
  `${new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(iso))}, ${iso.slice(11, 16)} UTC`;
/** The hostname that used the key, while that is recent. Only the UTC day is known, so whole days are compared. */
export const DAYS_SHOWN = 7;
export const isRecent = (app: AppConfig, now = Date.now()) =>
  app.refusedHost !== null && Math.floor(now / DAY) - Math.floor(Date.parse(app.refusedHost.at) / DAY) < DAYS_SHOWN;

/** What each tick box of an app is about, for the person who approves. */
export const purposeWords: Record<Purpose, string> = {
  usage: "What people use",
  diagnostics: "What goes wrong",
  performance: "How long things take",
};
