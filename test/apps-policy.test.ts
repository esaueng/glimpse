// What the Apps page works out before anything is saved: the form, the plan and the sample.
import { describe, expect, it } from "vitest";
import type { AppConfig } from "../src/analytics/contract";
import { accept, presetPolicy, problem, PRESETS, revise, type Policy } from "../src/analytics/policy";
import { addEvent, applyPreset, draftOf, draftPreset, draftProblem, editEvent, keepEvent, policyOf, removeEvent, sameDraft } from "../web/analytics/apps/draft";
import { mergeHosts } from "../web/analytics/apps/hosts";
import { eventsToErase, nextMidnight, planOf } from "../web/analytics/apps/plan";
import { sampleOf, samplePages, type SampleVisitor } from "../web/analytics/apps/sample";
import { cspLine, installSnippet } from "../web/analytics/apps/snippet";
import { appHint, appState, lastSeen } from "../web/analytics/apps/status";
import { erasedWords, eraseWords, fieldWords, isRecent, presetWords, sends } from "../web/analytics/apps/words";

const NOW = new Date("2026-12-26T12:30:00Z"),
  MIDNIGHT = "2026-12-27T00:00:00.000Z";
const policy = (change: Partial<Omit<Policy, "fields">> & { fields?: Partial<Policy["fields"]> } = {}, id: (typeof PRESETS)[number] = "visits"): Policy => {
  const base = presetPolicy(id);
  return { ...base, ...change, fields: { ...base.fields, ...change.fields } };
};
const events: Policy["events"] = {
  signup: { who: "all", says: "Someone signs up" },
  plan: { who: "ask", says: "Someone picks a plan", values: ["free", "pro"] },
};
const app = (over: Partial<AppConfig> = {}) => ({ policy: policy(), pending: null, counted: true, ...over });

describe("the form", () => {
  it("gives back the policy it was filled from", () => {
    const from = policy({ events, skip: ["/admin/*"], group: ["/u/*", "/o/*/items"], limit: 5000, since: { "event:plan": 3 } });
    expect(policyOf(draftOf(from), from.since)).toEqual(from);
    expect(sameDraft(draftOf(from), draftOf(from))).toBe(true);
  });
  it("reads lists and numbers the way people write them", () => {
    const typed = { ...draftOf(policy({ events })), skip: " /admin/* \n\n/admin/*\n/me ", limit: "20 000" };
    const result = policyOf(editEvent(typed, 1, { values: "free,  pro\nteam; free" }));
    expect(result.skip).toEqual(["/admin/*", "/me"]);
    expect(result.limit).toBe(20_000);
    expect(result.events.plan!.values).toEqual(["free", "pro", "team"]);
    expect(sameDraft(draftOf(policy()), { ...draftOf(policy()), limit: "20,000", skip: "\n" })).toBe(true);
  });
  it("says what is wrong and where", () => {
    const start = draftOf(policy({ events }));
    expect(draftProblem(start)).toBeNull();
    expect(draftProblem(addEvent(start))).toEqual({ text: "Give every event a name.", part: "events" });
    expect(draftProblem(editEvent(start, 1, { name: "signup" }))).toEqual({ text: "The event signup is listed twice.", part: "events" });
    expect(draftProblem(editEvent(start, 0, { says: " " }))?.part).toBe("events");
    expect(draftProblem({ ...start, skip: "admin" })?.part).toBe("rules");
    expect(draftProblem({ ...start, limit: "" })?.part).toBe("rules");
  });
  it("makes every preset true for the whole site, events included, and can go back", () => {
    const start = draftOf(policy({ events }));
    for (const id of PRESETS) {
      const chosen = applyPreset(start, id);
      expect(draftPreset(chosen)).toBe(id);
      expect(problem(policyOf(chosen))).toBeNull();
    }
    expect(Object.values(policyOf(applyPreset(start, "ask")).events).map((e) => e.who)).toEqual(["ask", "ask"]);
    expect(policyOf(applyPreset(start, "none")).events).toEqual({});
    expect(policyOf(applyPreset(applyPreset(applyPreset(start, "ask"), "none"), "visits")).events).toEqual(events);
    // What a person removed stays removed.
    expect(Object.keys(policyOf(applyPreset(applyPreset(removeEvent(start, 0), "none"), "visits")).events)).toEqual(["plan"]);
  });
  it("calls it a mix as soon as one thing differs", () => {
    const start = draftOf(policy({}, "ask"));
    expect(draftPreset({ ...start, fields: { ...start.fields, page: "all" } })).toBeNull();
    expect(draftPreset(editEvent(addEvent(start), 0, { name: "a", who: "all" }))).toBeNull();
    expect(sends(policy({ events }, "ask")).name).toBe("Own choice");
    expect(sends(policy({ events }, "none")).name).toBe("Own choice");
    expect(sends(policy({ events })).name).toBe("Visits");
  });
  it("takes back every removal, also one that Nothing made and one after a changed name", () => {
    const start = draftOf(policy({ events })),
      none = applyPreset(start, "none");
    expect(policyOf(keepEvent(none, 0)).events).toEqual({ signup: events.signup });
    // Renamed and then removed: it was saved, so it stays in the list, and comes back as it was saved.
    const gone = removeEvent(editEvent(start, 0, { name: "sign-in" }), 0);
    expect(gone.events).toHaveLength(2);
    expect(Object.keys(policyOf(gone).events)).toEqual(["plan"]);
    expect(policyOf(keepEvent(gone, 0)).events).toEqual(events);
    // One that was never saved simply goes, also when it has the name of a saved one.
    const added = editEvent(addEvent(start), 2, { name: "signup" });
    expect(removeEvent(added, 2).events).toEqual(start.events);
  });
  it("adds to the hostnames being typed what was added elsewhere", () => {
    const before = ["a.example.com"],
      now = [...before, "preview.example.com"];
    expect(mergeHosts("a.example.com", before, now)).toBe("a.example.com\npreview.example.com");
    expect(mergeHosts("a.example.com\nnew.example.com\n", before, now)).toBe("a.example.com\nnew.example.com\npreview.example.com");
    // After the form's own save the text already holds them, and nothing is typed twice.
    expect(mergeHosts("a.example.com\nhttps://preview.example.com", before, now)).toBe("a.example.com\nhttps://preview.example.com");
    expect(mergeHosts("", before, now)).toBe("preview.example.com");
  });
  it("asks for a new event on a site that asks", () => {
    expect(addEvent(draftOf(policy({}, "ask"))).events[0]!.who).toBe("ask");
    expect(addEvent(draftOf(policy())).events[0]!.who).toBe("all");
  });
});

describe("the review", () => {
  it("splits a change into now and midnight as the server does", () => {
    const from = policy({ fields: { campaign: "off", country: "off" } }),
      to = policy({ fields: { client: "off", country: "ask" } }),
      plan = planOf(app({ policy: from }), to, NOW);
    expect(plan.now.changes.map((c) => c.item)).toEqual(["country", "client"]);
    expect(plan.next!.changes.map((c) => c.item)).toEqual(["campaign"]);
    expect(plan.next!.starts).toBe(MIDNIGHT);
    expect(plan.next!.sentences).toEqual(["which campaign link was used"]);
    expect(plan.asks).toEqual(["the country"]);
    expect(plan.again).toBe(false);
    expect(plan.ends).toEqual(["client"]);
    expect(plan.policy).toEqual(revise(from, to, 0).next);
  });
  it("waits for no day while nothing was counted, and offers nothing to delete", () => {
    const plan = planOf(app({ policy: policy({}, "pages"), counted: false }), policy({ fields: { source: "off" } }), NOW);
    expect(plan.next).toBeNull();
    expect(plan.now.changes.map((c) => c.item)).toEqual(["source", "campaign", "country", "client", "time", "visitor"]);
    expect(plan.ends).toEqual([]);
  });
  it("offers to delete only what the new settings no longer collect", () => {
    const from = policy({ events }),
      { signup: _, ...left } = events,
      plan = planOf(app({ policy: from }), policy({ events: left, fields: { visitor: "off", page: "ask" }, limit: 100, skip: ["/x"] }), NOW);
    expect(plan.ends).toEqual(["visitor", "event:signup"]);
  });
  it("offers what was switched off before as well, as something that may not be there", () => {
    const from = policy({ fields: { country: "off", time: "off" } }),
      plan = planOf(app({ policy: from }), policy({ fields: { time: "off", client: "off", country: "all" } }), NOW);
    expect(plan.ends).toEqual(["client"]);
    // Country is counted again, so only time is left from before.
    expect(plan.earlier).toEqual(["time"]);
    // Also when nothing else changes, and not where nothing was ever counted.
    expect(planOf(app({ policy: from }), from, NOW).earlier).toEqual(["country", "time"]);
    expect(planOf(app({ policy: from, counted: false }), from, NOW).earlier).toEqual([]);
  });
  it("reads the names of events that were removed before", () => {
    const now = policy({ events });
    expect(eventsToErase(" old-one, contact old-one", now)).toEqual({ items: ["event:old-one", "event:contact"], wrong: null });
    expect(eventsToErase("", now)).toEqual({ items: [], wrong: null });
    expect(eventsToErase("contact, signup", now).wrong).toBe("The event signup is still counted. Remove it from the events first.");
    expect(eventsToErase("Not_This", now).wrong).toBe("“Not_This” is not the name of an event.");
  });
  it("asks again for what is new only, and says so where someone may have said yes", () => {
    const from = policy({}, "ask"),
      plan = planOf(app({ policy: from }), policy({ events: { plan: events.plan! } }, "ask"), NOW);
    expect(plan.again).toBe(true);
    expect(plan.asks).toEqual(["Someone picks a plan (free, pro)"]);
    expect(plan.policy.since).toMatchObject({ page: 1, "event:plan": 2 });
    expect(plan.notice).toBe(2);
  });
  it("starts from what applies today, so going back to it only drops the plan", () => {
    const today = policy({}, "pages"),
      plan = planOf(app({ policy: today, pending: { policy: policy(), starts: MIDNIGHT } }), today, NOW);
    expect(plan.now.changes).toEqual([]);
    expect(plan.next).toBeNull();
    expect(plan.replaces).toBe(MIDNIGHT);
  });
  it("knows the next midnight, also at midnight", () => {
    expect(nextMidnight(NOW)).toBe(MIDNIGHT);
    expect(nextMidnight(new Date(MIDNIGHT))).toBe("2026-12-28T00:00:00.000Z");
  });
});

describe("the sample", () => {
  const sample = (of: Policy, visitor: SampleVisitor = "none", page = "/pricing", secret = true) =>
      sampleOf({ policy: of, notice: Math.max(0, ...Object.values(of.since)), site: "gl_00112233445566aa", host: "example.com", visitor, page, secret }),
    totals = (s: ReturnType<typeof sample>) => s.totals.map(([name]) => name);
  it("shows only messages that the filter lets through unchanged", () => {
    for (const id of PRESETS)
      for (const visitor of ["none", "yes"] as const) {
        const of = policy({ skip: ["/admin/*"], group: ["/u/*"] }, id);
        for (const page of samplePages(of))
          for (const { body } of sample(of, visitor, page).messages) expect(accept(of, body)).toEqual({ ok: true, message: body, removed: [] });
      }
  });
  it("sends nothing and keeps nothing before a yes, after switching off and on a page left out", () => {
    const quiet = { messages: [], totals: [], code: false };
    expect(sample(policy({}, "ask"))).toMatchObject({ ...quiet, asks: true });
    expect(sample(policy(), "off")).toMatchObject(quiet);
    expect(sample(policy({}, "none"))).toMatchObject({ ...quiet, asks: false });
    // Also where the page itself is not sent, so the server could not know.
    expect(sample(policy({ skip: ["/admin/*"], fields: { page: "off" } }), "none", "/admin/jane")).toMatchObject({ ...quiet, skipped: true });
  });
  it("covers everything with a yes, and marks each message with it", () => {
    const s = sample(policy({ events: { plan: events.plan! }, since: { ...presetPolicy("ask").since, "event:plan": 2 } }, "ask"), "yes");
    expect(s.messages.map((m) => m.body.kind)).toEqual(["view", "time", "event"]);
    expect(s.messages.every((m) => m.body.yes === 2)).toBe(true);
    expect(s.code).toBe(true);
    expect(sample(policy(), "yes").messages[0]!.body.yes).toBeUndefined();
  });
  it("adds to the totals what the settings allow, the parts of the request included", () => {
    expect(totals(sample(policy()))).toEqual([
      "Pageviews this hour",
      "Visitors",
      "Visits",
      "Page /pricing",
      "From LinkedIn, organic social",
      "Campaign spring",
      "Country Germany",
      "Firefox, Linux, desktop",
      "Seconds in view this hour",
    ]);
    expect(totals(sample(policy({}, "pages")))).toEqual(["Pageviews this hour", "Page /pricing", "From LinkedIn, organic social"]);
    expect(sample(policy({}, "pages")).code).toBe(false);
  });
  it("counts no visitor without the secret", () => {
    const s = sample(policy(), "none", "/pricing", false);
    expect(s.code).toBe(false);
    expect(totals(s)).not.toContain("Visitors");
  });
  it("offers a page for every rule, sent under the pattern where pages are grouped", () => {
    const of = policy({ skip: ["/admin/*"], group: ["/u/*"] });
    expect(samplePages(of)).toEqual(["/pricing", "/admin/jane", "/u/jane"]);
    expect(sample(of, "none", "/u/jane").messages[0]!.body).toMatchObject({ page: "/u/*" });
    expect(totals(sample(of, "none", "/u/jane"))).toContain("Page /u/*");
  });
});

describe("words", () => {
  it("say what goes with the visits, because those lists hold nothing else", () => {
    for (const earlier of [false, true]) expect(eraseWords("visitor", policy(), earlier)).toMatch(/lists of referring sites, campaigns, countries, browsers and entry pages go too/);
    expect(eraseWords("country", policy())).toBe("Also delete the totals of “Country”");
    expect(eraseWords("country", policy(), true)).toBe("Delete the totals of “Country”, if there are any");
    expect(erasedWords(["country", "event:signup"])).toBe("Deleted, if there was anything: country, the event signup.");
  });
  it("name everything that the Visits preset counts, and every label of a link that is read", () => {
    for (const part of ["Visitors", "visits", "pages", "referring sites", "campaigns", "country", "browser", "time in view"]) expect(presetWords.visits.text).toContain(part);
    for (const label of ["utm_source", "utm_medium", "utm_campaign", "ref", "source"]) expect(fieldWords.campaign).toMatch(new RegExp(`\\b${label}\\b`));
    expect(fieldWords.page).toContain("except campaign labels");
  });
  it("call a refused hostname recent for seven UTC days, with only its day known", () => {
    const on = (day: string) => isRecent({ refusedHost: { host: "x.example.com", at: day } } as AppConfig, NOW.getTime());
    expect([on("2026-12-26"), on("2026-12-20"), on("2026-12-19")]).toEqual([true, true, false]);
  });
  const at = NOW.getTime(),
    seen = (iso: string | null, over: Partial<AppConfig> = {}) =>
      ({ hosts: ["example.com"], collecting: true, lastSeen: iso, policy: policy(), ...over }) as AppConfig;
  it("never says more about the last page than its hour", () => {
    expect(lastSeen(seen("2026-12-26T12:00:00Z"), at)).toBe("This hour");
    expect(lastSeen(seen("2026-12-26T11:00:00Z"), at)).toBe("Last hour");
    expect(lastSeen(seen("2026-12-26T09:00:00Z"), at)).toBe("3 h ago");
    expect(lastSeen(seen("2026-12-23T12:00:00Z"), at)).toBe("3 d ago");
    expect(appHint(seen("2026-12-26T12:00:00Z"), at)).toBe("This hour");
  });
  it("does not wait for a page that the settings hold back", () => {
    expect(appState(seen(null), at)).toBe("waiting");
    expect(appState(seen(null, { policy: policy({}, "none") }), at)).toBe("off");
    expect(appState(seen(null, { policy: policy({ events, fields: { time: "all" } }, "none") }), at)).toBe("off");
  });
  it("installs with one tag, and names one address for the content policy", () => {
    const origin = "https://glimpse.example.com",
      siteKey = "gl_00112233445566aa";
    expect(installSnippet(origin, { siteKey })).toBe(
      '<script defer crossorigin="anonymous" src="https://glimpse.example.com/t/gl_00112233445566aa.js"></script>',
    );
    expect(installSnippet(origin, { siteKey }, true)).toContain('.js" data-ask="manual"></script>');
    expect(cspLine(origin)).toBe("script-src https://glimpse.example.com; connect-src https://glimpse.example.com;");
  });
});
