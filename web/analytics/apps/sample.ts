// One made-up visit, put through the same functions that the script runs in a visitor's browser.
// Nothing here decides what is sent: accept() does, and this file only names the result.
import { acquisition } from "../../../src/analytics/acquisition";
import { cleanPath } from "../../../src/analytics/paths";
import { accept, allowed, asked, pathFor, sourceFor, type Message, type Policy } from "../../../src/analytics/policy";

export const VISITORS = ["none", "yes", "off"] as const;
/** Has not answered, said yes, or switched counting off. */
export type SampleVisitor = (typeof VISITORS)[number];

/** Pages to try: an ordinary one, and one for every rule. */
export const samplePages = (policy: Pick<Policy, "skip" | "group">) => [
  ...new Set(["/pricing", ...[...policy.skip, ...policy.group].map((rule) => rule.replaceAll("*", "jane"))]),
];

const REFERRER = "https://www.linkedin.com/feed/",
  CAMPAIGN = { source: "linkedin", medium: "social", name: "spring" },
  SECONDS = 42;

export interface Sample {
  /** The page sends nothing, whoever opens it. */
  skipped: boolean;
  /** The site asks this visitor. */
  asks: boolean;
  /** Something here needs a yes. Without that, an answer changes nothing. */
  questions: boolean;
  messages: { when: string; body: Message }[];
  /** What this visit adds, as [total, amount]. */
  totals: [string, string][];
  /** A nameless code is kept until the day is over. */
  code: boolean;
}

export function sampleOf({
  policy,
  notice,
  site,
  host,
  visitor,
  page,
  secret = true,
}: {
  /** Numbered, so with a notice for everything that needs a yes. */
  policy: Policy;
  /** The newest notice: what a yes given today covers. */
  notice: number;
  site: string;
  host: string;
  visitor: SampleVisitor;
  page: string;
  /** VISITOR_SECRET is set; without it no visitor is counted. */
  secret?: boolean;
}): Sample {
  const questions = Object.keys(asked(policy)).length > 0,
    skipped = pathFor(policy, page) === null,
    quiet: Sample = { skipped, asks: false, questions, messages: [], totals: [], code: false };
  // The script itself stops here: a skipped page and a visitor who switched it off send nothing at all.
  if (skipped || visitor === "off") return quiet;
  const yes = visitor === "yes" && questions ? notice : undefined,
    envelope = { v: 2 as const, site, ...(yes !== undefined && { yes }) },
    source = sourceFor(REFERRER, host),
    [name, rule] = Object.entries(policy.events).find(([n]) => n) ?? [],
    tries: [string, Message][] = [
      ["When the page opens", { ...envelope, kind: "view", page, ...(source && { source }), campaign: CAMPAIGN }],
      ["When they leave it", { ...envelope, kind: "time", seconds: SECONDS }],
    ];
  if (name && rule) tries.push([`On the event ${name}`, { ...envelope, kind: "event", event: name, ...(rule.values && { value: rule.values[0] }) }]);
  const messages = tries.flatMap(([when, message]) => {
    const result = accept(policy, message);
    return result.ok ? [{ when, body: result.message }] : [];
  });
  const totals: [string, string][] = [],
    may = (field: "country" | "client" | "visitor") => allowed(policy, field, yes);
  let code = false;
  for (const { body } of messages) {
    if (body.kind === "view") {
      totals.push(["Pageviews this hour", "+1"]);
      if (may("visitor") && secret) {
        code = true;
        totals.push(["Visitors", "+1"], ["Visits", "+1"]);
      }
      const from = acquisition(body, [host]);
      if (body.page !== undefined) totals.push([`Page ${cleanPath(body.page)}`, "+1"]);
      if (body.source !== undefined) totals.push([`From ${from.source}, ${from.channel.toLowerCase()}`, "+1"]);
      if (from.campaign) totals.push([`Campaign ${from.campaign}`, "+1"]);
      // Not in the message: the server reads these from the request itself.
      if (may("country")) totals.push(["Country Germany", "+1"]);
      if (may("client")) totals.push(["Firefox, Linux, desktop", "+1"]);
    } else if (body.kind === "time") totals.push(["Seconds in view this hour", `+${body.seconds}`]);
    else totals.push([`Event ${body.event}${body.value === undefined ? "" : `: ${body.value}`}`, "+1"]);
  }
  return { skipped, asks: questions && visitor === "none", questions, messages, totals, code };
}
