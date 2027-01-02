// The public page that says what a site collects, and the privacy text its owner can paste. Every
// sentence is a promise: change one only together with the code that keeps it and docs/PRIVACY.md.
import { CHOICE_MONTHS, OTHER, RETENTION_MONTHS, SMALL_GROUP, noticePath } from "./contract";
import { isBuiltinApp, type BuiltinApp } from "../contract";
import { accept, allowed, changes, counted, fieldNames, FIELDS, sendsAnything, type Field, type Policy, type Who } from "./policy";

export interface NoticeApp {
  id?: string;
  name: string;
  siteKey: string;
  /** The site's main address: its first full hostname, or "*.example.com" when it has no other. */
  host: string;
  collecting: boolean;
  policy: Policy;
  pending: { policy: Policy; starts: string } | null;
  /** Every version that ever applied, oldest first, with the ISO time it started. */
  history: { starts: string; policy: Policy }[];
}

const STYLE = `:root{color-scheme:light dark;--page:#f6f8fb;--card:#fff;--text:#10151f;--soft:#4a5870;--line:#d9e0eb;--link:#1f56a8;--mark:#60718a}
@media(prefers-color-scheme:dark){:root{--page:#090e17;--card:#0f1724;--text:#eef3fb;--soft:#a9b9d2;--line:#213049;--link:#a9c9fa;--mark:#a9c9fa}}
*{box-sizing:border-box}
body{margin:0;background:var(--page);color:var(--text);font:1rem/1.55 ui-sans-serif,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;overflow-wrap:anywhere}
main{max-width:44rem;margin:0 auto;padding:2.5rem 1.25rem 4rem}
h1{font-size:1.75rem;line-height:1.2;margin:0 0 .75rem;letter-spacing:-.01em}
h2{font-size:1.125rem;line-height:1.3;margin:2.25rem 0 .5rem}
p{margin:.5rem 0}
ul{margin:.5rem 0;padding:0;list-style:none}
li{padding:.5rem 0;border-top:1px solid var(--line)}
li:first-child{border-top:0}
li span,.soft,footer{color:var(--soft)}
li span{display:block;font-size:.9375rem}
a{color:var(--link);text-underline-offset:.15em}
a:focus-visible{outline:2px solid var(--link);outline-offset:3px;border-radius:2px}
.box{background:var(--card);border:1px solid var(--line);border-left:4px solid var(--mark);border-radius:8px;padding:.75rem 1rem;margin:1.25rem 0}
.box p:first-child{margin-top:0}.box p:last-child{margin-bottom:0}
.lead{font-size:1.0625rem}
code{font:.9em ui-monospace,Menlo,monospace}
footer{margin-top:2.5rem;padding-top:1rem;border-top:1px solid var(--line);font-size:.875rem}`;
/**
 * The hash of STYLE. A fixed text, because the dashboard shares this module and has no synchronous
 * hash; test/notice.test.ts computes it and names the right one when STYLE changes.
 */
const STYLE_HASH = "sha256-QXA38Q2kJqIfg9lT68A3T6rZwZSFd7P3uF4r9EpXK9Y=";
export const NOTICE_CSP = `default-src 'none'; style-src '${STYLE_HASH}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (text: string) => text.replace(/[&<>"']/g, (c) => ESCAPES[c]!);
const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const date = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(iso));
const list = (items: string[]) => `<ul>${items.map((item) => `<li>${item}</li>`).join("")}</ul>`;

const details: Record<Field, string> = {
  page: "Only its address on this site, such as /pricing. Parts that look like an ID, a long number or an email address are replaced first. A name in an address is not recognised.",
  source: "Only the website’s name, such as example.com. Never which page there.",
  campaign: "The labels in a link’s address (utm_source, utm_medium, utm_campaign, ref and source), such as “newsletter”.",
  country: "Looked up from your IP address. No region and no city.",
  client: "Such as Firefox, Linux, desktop. No version numbers.",
  time: "Seconds, added up for the whole site.",
  visitor: "Each visitor once a day, with a nameless code that is explained below.",
};
// Only where the website is counted at all is there a name to replace.
const detailOf = (policy: Policy, f: Field) => details[f] + (f === "campaign" && policy.fields.source !== "off" ? " A label can take the place of the website’s name." : "");
/** Any of these makes a pageview, so the number of pageviews is counted too. */
const VIEW: readonly Field[] = FIELDS.filter((f) => f !== "time");
const has = (policy: Policy, who: Who, fields: readonly Field[] = FIELDS) => fields.some((f) => policy.fields[f] === who);

/** What is counted for `who`, as [words, detail]. */
function items(policy: Policy, who: "all" | "ask"): [string, string][] {
  const fields = FIELDS.filter((f) => policy.fields[f] === who),
    // Counted from everyone already, it is not something a yes adds.
    views = has(policy, who, VIEW) && (who === "all" || !has(policy, "all", VIEW));
  return [
    ...(views ? ([["how many pages are viewed", "In total, by the hour."]] as [string, string][]) : []),
    ...counted(policy, who).map((words, i): [string, string] => [words, fields[i] ? detailOf(policy, fields[i]) : ""]),
  ];
}
const rows = (policy: Policy, who: "all" | "ask") =>
  list(items(policy, who).map(([words, detail]) => esc(upper(words)) + (detail && `<span>${esc(detail)}</span>`)));

/** What the address and the browser string are looked at for. Both limits and the robot check see every message. */
const uses = (policy: Policy) => {
  const why = (f: Field, text: string) => (policy.fields[f] === "off" ? [] : [policy.fields[f] === "ask" ? `${text} if you said yes` : text]);
  return {
    ip: ["to limit floods of requests", ...why("country", "to look up the country"), ...why("visitor", "to make the nameless code")],
    browser: ["to leave out robots and limit floods", ...why("client", "to tell the kind of browser, system and device"), ...why("visitor", "to make the nameless code")],
  };
};
const and = (parts: string[]) => (parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`);

function history(app: NoticeApp): string {
  const first = app.history[0];
  if (!first) return "";
  // Version 1 of an app from before policies existed has no date.
  const when = (iso: string) => (Date.parse(iso) > Date.parse("2020-01-01") ? date(iso) : "At first");
  const start = (["all", "ask"] as const)
    .filter((who) => items(first.policy, who).length)
    .map((who) => `${who === "all" ? "Counted from everyone" : "Counted only with a yes"}: ${items(first.policy, who).map(([words]) => words).join("; ")}.`);
  const entries = [`<strong>${when(first.starts)}</strong><span>${esc(start.join(" ") || "Nothing was counted.")}</span>`];
  for (let i = 1; i < app.history.length; i++) {
    const list = changes(app.history[i - 1]!.policy, app.history[i]!.policy);
    if (list.length) entries.push(`<strong>${when(app.history[i]!.starts)}</strong>${list.map((c) => `<span>${esc(c.text)}</span>`).join("")}`);
  }
  return `<h2>What has changed</h2>${list(entries.reverse())}`;
}

// These apps post a single fixed view after their own opt-in. They never
// load the site script, and no tracker banner or hash switch exists there.
export const visitSetting: Record<BuiltinApp, string> = {
  openfea: "Project menu → Storage → Count visits",
  openlattice3d: "OpenLattice3D menu → Privacy & data → Count visits",
  openzcad: "Settings → Privacy & data → Count visits",
  "openzcad-stable": "Settings → Privacy & data → Count visits",
};

export const acceptsAppView = (policy: Policy) => accept(policy, { v: 2, kind: "view", site: "", page: "/" }).ok;

export function visitScope(policy: Policy, secret = true): string {
  if (!acceptsAppView(policy)) return "Glimpse is set to count no app pageviews.";
  const fields = ["pageviews"];
  if (secret && allowed(policy, "visitor", undefined)) fields.push("daily visitors and visits");
  if (allowed(policy, "country", undefined)) fields.push("country");
  if (allowed(policy, "client", undefined)) fields.push("browser, operating system and device type");
  return `With permission, Glimpse counts ${and(fields)}.`;
}

function visitNotice(id: BuiltinApp, policy: Policy): string[] {
  const cad = id === "openzcad" || id === "openzcad-stable";
  return [
    `Visit counting is off by default. Turn it on or off in ${visitSetting[id]}. Versions without this switch send no web visits. This choice stays in this browser on this site. Do Not Track and Global Privacy Control pause it.${cad ? " Turning off Cloud features also pauses it. Native apps send no pageviews." : ""}`,
    "When you opt in, the web app sends one pageview for / per visible load, including the load when you opt in. No project path, query, referrer, campaign, time in view or cookies are sent.",
    visitScope(policy),
    "Glimpse uses your IP address and browser information in memory to limit requests and filter out robots. It does not save either.",
    ...(acceptsAppView(policy) && allowed(policy, "country", undefined) ? ["Glimpse looks up your country from your IP address."] : []),
    ...(acceptsAppView(policy) && allowed(policy, "client", undefined) ? ["Browser information tells Glimpse your browser, operating system and device type."] : []),
    ...(acceptsAppView(policy) && allowed(policy, "visitor", undefined) ? [
      "To count daily visitors, Glimpse makes a code from the site, IP address and browser information using a daily random number and a secret key. It records the day, last five-minute time slot, visit count and whether a visit went beyond one page. The code and random number are deleted in the first hour after midnight UTC.",
    ] : []),
    `Visit totals are kept for ${RETENTION_MONTHS} months. Turning off Count visits stops future sends. Totals already counted stay. Cloudflare can restore earlier data for up to 7 or 30 days depending on the plan.`,
    "The app’s daily count of opens and its optional usage analytics are separate from these web visits.",
  ];
}

function documentHtml(name: string, out: string[]): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>What ${name} counts</title>
<style>${STYLE}</style>
</head>
<body><main>
${out.filter(Boolean).join("\n")}
</main></body>
</html>
`;
}

export function noticeHtml(app: NoticeApp, now: Date): string {
  const { policy } = app,
    name = esc(app.name),
    any = sendsAnything(policy),
    everyone = items(policy, "all"),
    yes = items(policy, "ask"),
    // "*.example.com" names no page that could be opened.
    address = app.host.startsWith("*.") ? "" : `https://${esc(app.host)}/#glimpse`,
    pending = app.pending && Date.parse(app.pending.starts) > now.getTime() ? app.pending : null,
    coming = pending ? changes(policy, pending.policy) : [],
    off = any ? FIELDS.filter((f) => policy.fields[f] === "off").map((f) => fieldNames[f].toLowerCase()) : [],
    visitor = policy.fields.visitor,
    use = uses(policy);
  if (isBuiltinApp(app.id)) {
    return documentHtml(name, [
      `<h1>Web visits in ${name}</h1>`,
      ...(!app.collecting ? ["<p><strong>Visit counting is paused.</strong></p>"] : []),
      ...visitNotice(app.id, policy).map((paragraph) => `<p>${esc(paragraph)}</p>`),
      ...(pending ? [`<h2>From ${date(pending.starts)}</h2><p>${esc(visitScope(pending.policy))}</p>`] : []),
      ...(app.history.length ? ["<h2>Visit settings over time</h2>", list(app.history.slice().reverse().map((h) =>
        `<strong>${date(h.starts)}</strong><span>${esc(visitScope(h.policy))}</span>`))] : []),
    ]);
  }
  const out: string[] = [
    `<h1>What ${name} counts</h1>`,
    `<p class="lead">${name} uses Glimpse to count how it is used. Glimpse keeps daily totals and no record of what a single person did.</p>`,
  ];
  if (!app.collecting) out.push(`<div class="box"><p><strong>Counting is paused. Nothing is collected now.</strong></p>${any ? "<p>This page describes what is counted when it is switched on again.</p>" : ""}</div>`);
  else if (!any) out.push(`<div class="box"><p><strong>This site is set to count nothing.</strong></p></div>`);
  if (pending && coming.length)
    out.push(`<div class="box"><p><strong>This changes on ${date(pending.starts)}</strong>, at 00:00 UTC:</p>${list(coming.map((c) => esc(c.text)))}</div>`);
  if (any) {
    out.push(
      "<h2>Counted from everyone</h2>",
      everyone.length ? rows(policy, "all") : "<p>Nothing. Without your yes, nothing is counted.</p>",
      ...(yes.length
        ? ["<h2>Counted only if you say yes</h2>", rows(policy, "ask"), `<p class="soft">Without an answer, or with a no, none of this is counted. An answer lasts ${CHOICE_MONTHS} months. You can change it at any time.</p>`]
        : []),
      `<p>Each of these is added to a total of its own. Nothing says which pages visitors from one country saw.</p>`,
    );
    if (policy.skip.length) out.push(`<p>These pages send nothing: ${policy.skip.map((r) => `<code>${esc(r)}</code>`).join(", ")}</p>`);
    if (policy.group.length && policy.fields.page !== "off")
      out.push(`<p>These are counted under the pattern, not the single page: ${policy.group.map((r) => `<code>${esc(r)}</code>`).join(", ")}</p>`);
  }
  out.push(
    "<h2>Switch counting off</h2>",
    address
      ? `<p><a href="${address}">Open the switch on ${esc(app.host)}</a>, or add <code>#glimpse</code> to the address of any page of the site. Off holds for that website address in this browser until you switch counting on again or clear the browser’s data for it.</p>`
      : "<p>Add <code>#glimpse</code> to the address of any page of the site. Off holds for that website address in this browser until you switch counting on again or clear the browser’s data for it.</p>",
    "<p>If your browser sends Global Privacy Control or Do Not Track, counting is off already, whatever you choose on the site.</p>",
    "<p>Totals that were already counted stay, because nothing in them says which part came from you.</p>",
    "<h2>Never collected</h2>",
    list([
      `Your IP address<span>Every request on the internet carries it. ${any ? `Glimpse uses it in memory for a moment, ${esc(and(use.ip))}, and does not store it.` : "Loading the site’s counting script is such a request too. Glimpse does not store it."}</span>`,
      `Your browser’s identification text<span>${any ? `Used in memory for a moment, ${esc(and(use.browser))}. Not stored.` : "Not used and not stored."}</span>`,
      `The full address of a page<span>${policy.fields.page === "off" ? "Not sent" : "Only the path is sent, and what follows a “#” if the site names its pages that way. What follows a “?” is left out"}${policy.fields.campaign === "off" ? "." : `${policy.fields.page === "off" ? "" : ","} except the campaign labels named above${policy.fields.campaign === "ask" ? ", and those only if you say yes" : ""}.`}</span>`,
      "Your name, your email address or anything you type<span>Not read and not sent.</span>",
      "Page titles, language, screen size, or an ID for you or your browser<span>Not used.</span>",
    ]),
  );
  if (off.length) out.push(`<p>Also switched off on this site: ${esc(off.join("; "))}.</p>`);
  if (visitor !== "off")
    out.push(
      "<h2>The nameless code</h2>",
      `<p>To count ${visitor === "ask" ? "someone who said yes" : "a visitor"} once and not on every page, Glimpse turns the IP address, the browser’s identification text and this site into a code. A random number that is new every day and a secret key go into it too, so only someone who has both, and your address, could recognise it.</p>`,
      `<p>Beside the code stand only the day, the five minutes in which it was last seen, how many visits it made that day, and whether the visit went beyond its first page${yes.length ? " or came with a yes" : ""}. Not which pages.</p>`,
      "<p>The code and that day’s random number are deleted in the first hour after midnight UTC. The next day you get a different code, and nothing links the two.</p>",
    );
  out.push(
    "<h2>How long totals are kept</h2>",
    `<p>${any ? "" : "Earlier totals, if there are any, follow the same rule. "}Daily totals are kept for ${RETENTION_MONTHS} months. A page, website, campaign, country or browser that was counted fewer than ${SMALL_GROUP} times in a month is merged into “${OTHER}” about a month after that month ends.</p>`,
    "<p>“Deleted” means deleted from the live database. Cloudflare, where Glimpse runs, can restore an earlier state of a database for up to 7 days on its Free plan and 30 days on its Paid plan. Cloudflare also handles every request and keeps its own security records for a limited time.</p>",
    "<h2>Cookies and storage</h2>",
    `<p>No cookies. Your browser saves something only when you make a choice: that you switched counting off${yes.length ? ", or your yes or no" : ""}. It is not an ID.</p>`,
    history(app),
    `<footer>The people who run ${name} decide what is counted and can answer questions about it. This page is made from the settings that are in force.</footer>`,
  );
  return documentHtml(name, out);
}

/** Paragraphs for the site's own privacy page, as plain text. `origin` is the Glimpse address. */
export function privacyText(app: Pick<NoticeApp, "id" | "name" | "siteKey" | "policy">, origin: string): string {
  const { name, policy } = app,
    any = sendsAnything(policy),
    // Without a detail it is an event, in the owner's own words: quoted.
    words = (who: "all" | "ask") => items(policy, who).map(([text, detail]) => (detail ? text : `“${text.replace(/[.;\s]+$/, "")}”`)),
    everyone = words("all"),
    yes = words("ask"),
    visitor = policy.fields.visitor,
    use = uses(policy),
    link = `${origin.replace(/\/+$/, "")}${noticePath(app.siteKey)}`,
    last = `What is counted now, and what has changed: ${link}\nTo switch counting off, add #glimpse to the address of any page of this website. Global Privacy Control and Do Not Track in your browser also switch it off.`;
  if (isBuiltinApp(app.id)) return [`Web visits in ${name}`, ...visitNotice(app.id, policy), link].join("\n\n");
  if (!any)
    return [
      `${name} has the statistics tool Glimpse built in, but it is set to count nothing.`,
      "Your browser still loads its small script. That request carries your IP address, as every request does. Glimpse does not store it and sets no cookies.",
      last,
    ].join("\n\n");
  const what = [
    `We count how ${name} is used with the statistics tool Glimpse. It keeps daily totals and no record of what a single person did.`,
    everyone.length ? `From everyone we count: ${everyone.join("; ")}.` : "We count nothing unless you say yes.",
    yes.length && `Only if you say yes, we ${everyone.length ? "also " : ""}count: ${yes.join("; ")}. Your answer lasts ${CHOICE_MONTHS} months, and you can change it at any time.`,
  ];
  const how = [
    `Your IP address is used in memory for a moment, ${and(use.ip)}. Your browser’s identification text is used in the same way, ${and(use.browser)}. Neither is stored.`,
    visitor !== "off" &&
      `The nameless code lets us count each visitor${visitor === "ask" ? " who said yes" : ""} only once a day. It is made with a random number that changes every day. Both are deleted in the first hour after midnight UTC, and nothing links one day to the next.`,
  ];
  const kept = [
    "Glimpse sets no cookies. It saves something in your browser only when you make a choice about counting.",
    `The totals are kept for ${RETENTION_MONTHS} months. “Deleted” means deleted from the live database: our provider, Cloudflare, can restore an earlier state for up to 7 or 30 days, depending on the plan.`,
  ];
  return [what, how, kept].map((part) => part.filter(Boolean).join(" ")).concat(last).join("\n\n");
}
