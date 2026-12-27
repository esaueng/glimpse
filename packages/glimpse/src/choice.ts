// A person's answer: what is stored, how long it holds and what it covers. Nothing is sent here.
import type { Blocked, Choice, Options, State } from "./api";
import { CHOICE_MONTHS, purposesOf, PURPOSES, ruleOf, type GlimpseFile, type Purpose } from "./file";

/** The Off switch of a Glimpse website tracker at this address. */
const OFF = "glimpse:off";
const isNotice = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 1;

/** null outside a browser, and where the person or the browser does not allow storage. */
function storage(): Storage | null {
  try {
    return globalThis.window?.localStorage ?? null;
  } catch {
    return null;
  }
}
const read = (key: string): string | null => {
  try {
    return storage()?.getItem(key) ?? null;
  } catch {
    return null;
  }
};
const remove = (key: string) => {
  try {
    storage()?.removeItem(key);
  } catch {}
};
/** A day in so many months (UTC). The last day of a shorter month, so that no answer holds for longer than it says. */
function day(months = 0): string {
  const at = new Date(),
    date = at.getUTCDate();
  at.setUTCMonth(at.getUTCMonth() + months);
  if (at.getUTCDate() !== date) at.setUTCDate(0);
  return at.toISOString().slice(0, 10);
}

/** The stored text as an answer that still holds, or null. */
function parse(text: string | null): Choice | null {
  try {
    const { v, yes, asked, until } = JSON.parse(text ?? "") as Choice;
    if (v !== 1 || !yes || typeof yes !== "object" || !isNotice(asked) || !/^\d{4}-\d\d-\d\d$/.test(until) || until < day()) return null;
    return { v, yes: Object.fromEntries(PURPOSES.filter((purpose) => Object.hasOwn(yes, purpose) && isNotice(yes[purpose])).map((purpose) => [purpose, yes[purpose]])), asked, until };
  } catch {
    return null;
  }
}

/** `changed` is called after every change of the answer, also from another tab. */
export function openChoice(file: GlimpseFile, carry: Options["carry"], changed: () => void) {
  const key = `glimpse:app:${file.app}`;
  // Holds the answer for this page when the browser refuses to store it.
  let unsaved: Choice | undefined;

  // Read again each time, so an answer in another tab counts at once.
  const choice = () => (unsaved ? parse(JSON.stringify(unsaved)) : parse(read(key))),
    store = (next: Choice) => {
      unsaved = undefined;
      try {
        storage()!.setItem(key, JSON.stringify(next));
      } catch {
        // A full storage can still delete. An older yes must not come back after a no.
        remove(key);
        unsaved = next;
      }
    },
    save = (next: Choice) => {
      store(next);
      changed();
      return stored();
    },
    stored = () => !unsaved && !!storage(),
    blocked = (): Blocked => {
      const browser = globalThis.navigator as (Navigator & { globalPrivacyControl?: boolean }) | undefined;
      return browser?.globalPrivacyControl || browser?.doNotTrack === "1" ? "signal" : read(OFF) !== null ? "off" : null;
    },
    pending = () => {
      const yes = choice()?.yes ?? {};
      return Object.entries(file.events).flatMap(([event, { purpose, notice }]) => (yes[purpose] && notice > yes[purpose] ? [event] : []));
    },
    state = (): State => {
      const now = choice();
      if (!now) return "ask";
      if (pending().some((event) => file.events[event]!.notice > now.asked)) return "update";
      return Object.keys(now.yes).length ? "yes" : "no";
    },
    allows = (event: string) => {
      const rule = ruleOf(file, event);
      return !!rule && !blocked() && (choice()?.yes[rule.purpose] ?? 0) >= rule.notice;
    },
    choose = (purposes: readonly Purpose[]) => {
      const before = choice()?.yes ?? {};
      return save({
        v: 1,
        yes: Object.fromEntries(purposesOf(file).flatMap((purpose) => (purposes.includes(purpose) ? [[purpose, before[purpose] ?? file.notice]] : []))),
        asked: file.notice,
        until: day(CHOICE_MONTHS),
      });
    },
    // `asked` never goes down: a tab with an older version of the app may be the one that answers.
    answer = (more: Partial<Record<Purpose, number>>) => {
      const now = choice();
      return now ? save({ ...now, yes: { ...now.yes, ...more }, asked: Math.max(now.asked, file.notice) }) : stored();
    },
    agree = () => answer(Object.fromEntries(pending().map((event) => [file.events[event]!.purpose, file.notice]))),
    keep = () => answer({});

  if (carry) {
    const old = read(carry.key);
    // Any record counts, also one that has ended: it is newer than the old answer.
    if (old !== null && read(key) === null && Object.hasOwn(carry.grants, old)) {
      const notice = Math.min(carry.grants[old]!, file.notice),
        purposes = purposesOf(file, notice);
      if (purposes.length) store({ v: 1, yes: Object.fromEntries(purposes.map((purpose) => [purpose, notice])), asked: notice, until: day(CHOICE_MONTHS) });
    }
    // An older version of the app in another tab stops with this. Better a gap than an answer it cannot see.
    if (old !== null) remove(carry.key);
  }
  globalThis.window?.addEventListener("storage", (e) => {
    if (e.key !== null && e.key !== key && e.key !== OFF) return;
    // The newest answer counts, and it was given in the other tab.
    if (e.key === key) unsaved = undefined;
    changed();
  });

  return { choice, state, blocked, allows, pending, choose, agree, keep, stored };
}
