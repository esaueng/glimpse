// The promise "what is switched off is not sent". The real built script runs with many policies, and
// the Worker's own filter must find nothing to remove from what it sends. Never weaken this test.
import { beforeAll, describe, expect, it } from "vitest";
import { bundleTracker } from "../scripts/tracker-plugin.mjs";
import { parseMessage } from "../src/analytics/payload";
import { accept, FIELDS, pathFor, presetPolicy, problem, WHO, type Field, type Message, type Policy, type Who } from "../src/analytics/policy";
import { KEY, load as loadScript, MINUTE, OFF, STORE, type Options } from "./tracker-page";

let SCRIPT = "";
beforeAll(async () => void (SCRIPT = await bundleTracker()));

/** "earlier": they said yes to notice 2 on an earlier visit. */
type Answer = "none" | "yes" | "no" | "off" | "earlier";
const NOTICE = 2,
  PATHS = ["/", "/pricing", "/u/jane", "/u/jane@example.com/orders/123456", "/admin", "/%61dmin/users", "/docs/start"];

/** Arrives with a referrer and a campaign, answers, moves about, sends events, stays and leaves. */
function session(policy: Policy, answer: Answer, options: Options = {}) {
  const t = loadScript(SCRIPT, {
    policy,
    url: `https://app.example.com${PATHS[0]}?utm_source=mail&utm_medium=email&utm_campaign=launch&secret=1`,
    referrer: "https://jane.blog.example.net/post/1?q=secret",
    ...(answer === "earlier" && { storage: new Map([[STORE, JSON.stringify({ yes: NOTICE, asked: NOTICE, until: "2027-01-01" })]]) }),
    ...options,
  });
  const act = () => {
    t.glimpse.count("signup", "pro");
    t.glimpse.count("signup", "jane@example.com");
    t.glimpse.count("download");
    t.glimpse.count("undeclared", "x");
    t.pass(4 * MINUTE);
    t.fire("window", "keydown");
    t.pass(10_000);
    t.visibility("hidden");
    t.visibility("visible");
  };
  act();
  const before = answer === "earlier" ? 0 : t.sent.length;
  if (answer === "yes") t.glimpse.allow();
  if (answer === "no") t.glimpse.refuse();
  if (answer === "off") t.glimpse.off();
  act();
  for (const path of PATHS.slice(1)) {
    t.push(path);
    act();
  }
  return { before, messages: t.sent.map((s) => ({ body: s.body, message: JSON.parse(s.body) as Message })), t };
}

/** What may be sent, said again without the code under test. */
function check(policy: Policy, answer: Answer, { before, messages }: ReturnType<typeof session>, note: string) {
  const may = (item: string, who: Who | undefined, yes: number | undefined) => who === "all" || (who === "ask" && yes !== undefined && policy.since[item]! <= yes);
  const agreed = answer === "yes" || answer === "earlier",
    about = FIELDS.filter((f) => f !== "time"),
    sendable = (yes: number | undefined) => about.some((f) => may(f, policy.fields[f], yes)),
    // Sent without a yes, and then a yes to more than that.
    waited = answer === "yes" && sendable(undefined) && about.some((f) => policy.fields[f] === "ask" && may(f, "ask", NOTICE));
  messages.forEach(({ body, message }, i) => {
    const where = `${note} ${answer} ${body}`,
      { yes } = message;
    expect(accept(policy, message), where).toEqual({ ok: true, message, removed: [] });
    expect(parseMessage(body), where).toEqual(message);
    expect(message.site).toBe(KEY);
    // A yes is never made up, and nothing from before it says one.
    expect(yes, where).toBe(agreed && i >= before && Object.values(policy.since).some((n) => n <= NOTICE) ? NOTICE : undefined);
    if (answer === "off") expect(i, where).toBeLessThan(before);
    expect(body, where).not.toMatch(/jane(?:@|%40|\.blog)|secret|123456|undeclared|dmin/);
    if (policy.group.includes("/u/*")) expect(body, where).not.toContain("jane");
    if (message.kind === "view") {
      for (const field of ["page", "source", "campaign"] as const) if (message[field] !== undefined) expect(may(field, policy.fields[field], yes), where).toBe(true);
      expect(sendable(yes), where).toBe(true);
      // The same page a second time: only at the answer, and only when the yes made more of it possible.
      if (message.again) expect([i, waited], where).toEqual([before, true]);
    } else if (message.kind === "time") expect(may("time", policy.fields.time, yes), where).toBe(true);
    else expect(may(`event:${message.event}`, policy.events[message.event]?.who, yes), where).toBe(true);
  });
  // And what may be sent is sent, or the test above would prove nothing.
  const after = answer === "off" ? [] : PATHS.slice(1).filter((p) => pathFor(policy, p) !== null),
    yes = agreed ? NOTICE : undefined,
    late = messages.slice(before).map((m) => m.message),
    counts = sendable(yes),
    open = pathFor(policy, "/") !== null,
    // The page they were on when they answered: for the first time, or again for what waited.
    first = open && answer !== "off" && counts && (answer === "earlier" || !sendable(undefined) || waited);
  expect(late.filter((m) => m.kind === "view"), `${note} ${answer} views`).toHaveLength(counts ? after.length + Number(first) : 0);
  expect(late.filter((m) => m.kind === "view" && m.again), `${note} ${answer} again`).toHaveLength(Number(open && waited));
  expect(late.some((m) => m.kind === "time"), `${note} ${answer} time`).toBe(after.length > 0 && may("time", policy.fields.time, yes));
  expect(late.some((m) => m.kind === "event" && m.event === "signup"), `${note} ${answer} event`).toBe(after.length > 0 && may("event:signup", policy.events.signup?.who, yes));
}

const made = (fields: Partial<Record<Field, Who>>, more: Partial<Policy> = {}): Policy => {
  const policy = { ...presetPolicy("none"), ...more, fields: { ...presetPolicy("none").fields, ...fields } };
  policy.since = {
    ...Object.fromEntries(FIELDS.filter((f) => policy.fields[f] === "ask").map((f) => [f, 1])),
    ...Object.fromEntries(Object.entries(policy.events).filter(([, e]) => e.who === "ask").map(([name]) => [`event:${name}`, NOTICE])),
    ...more.since,
  };
  expect(problem(policy)).toBeNull();
  return policy;
};
const EVENTS: Policy["events"] = { signup: { who: "ask", says: "Sign-ups", values: ["free", "pro"] } },
  ANSWERS: Answer[] = ["none", "yes", "no", "off", "earlier"];

describe("what is switched off is not sent", () => {
  it.each(FIELDS)("%s, alone and as the only one missing", (field) => {
    for (const who of WHO)
      for (const rest of WHO) {
        const policy = made({ ...Object.fromEntries(FIELDS.map((f) => [f, rest])), [field]: who }, { events: EVENTS, skip: ["/admin/*"], group: ["/u/*"] });
        for (const answer of ANSWERS) check(policy, answer, session(policy, answer), `${field}=${who}, others ${rest}`);
      }
  });

  it("300 mixed policies", () => {
    let seed = 20261226;
    const random = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff,
      pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)]!,
      some = <T>(list: readonly T[]) => list.filter(() => random() < 0.4);
    for (let i = 0; i < 300; i++) {
      const events: Policy["events"] = {};
      if (random() < 0.7) events.signup = { who: pick(["all", "ask"]), says: "Sign-ups", values: ["free", "pro"] };
      if (random() < 0.5) events.download = { who: pick(["all", "ask"]), says: "Downloads" };
      const policy = made(Object.fromEntries(FIELDS.map((f) => [f, pick(WHO)])), {
        events,
        skip: ["/admin/*", ...some(["/pricing", "/docs/*", "/u/*/orders/*", "/"])],
        group: some(["/u/*", "/u/*/orders/*", "/*/start", "/docs/*", "/*"]),
      });
      policy.since = Object.fromEntries(Object.keys(policy.since).map((item) => [item, pick([1, NOTICE, NOTICE, NOTICE + 1])]));
      // A yes given here is to the newest question, so only an earlier one can be behind.
      const newest = Math.max(0, ...Object.values(policy.since)),
        answer = pick<Answer>(newest === NOTICE ? ["none", "yes", "no", "off", "earlier"] : ["none", "no", "off", "earlier", "earlier"]);
      check(policy, answer, session(policy, answer), `#${i} newest ${newest}`);
    }
  });

  it("nothing with a privacy signal, after Off, or where nothing is collected", () => {
    const all = made(Object.fromEntries(FIELDS.map((f) => [f, "all"])), { events: { signup: { ...EVENTS.signup!, who: "all" } } });
    for (const options of [
      { navigator: { globalPrivacyControl: true } },
      { navigator: { doNotTrack: "1" } },
      { storage: new Map([[OFF, "1"]]) },
      { collecting: false },
      { policy: { ...all, skip: ["/*"] } },
      { policy: made({}) },
    ] satisfies Options[])
      for (const answer of ANSWERS) expect(session(options.policy ?? all, answer, options).messages, JSON.stringify(options)).toEqual([]);
  });
});
