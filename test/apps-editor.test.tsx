// @vitest-environment node
// The form, the sample and the review of "What this site sends", as static HTML.
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { AppConfig } from "../src/analytics/contract";
import { FIELDS, presetPolicy } from "../src/analytics/policy";
import { rotateWords } from "../web/analytics/apps/AppSettings";
import { addEvent, applyPreset, draftOf, editEvent, removeEvent, unsavedOf, type Draft } from "../web/analytics/apps/draft";
import { Events } from "../web/analytics/apps/Events";
import { MissingSecret } from "../web/analytics/apps/NotCounted";
import { planOf } from "../web/analytics/apps/plan";
import { PolicyEditor } from "../web/analytics/apps/PolicyEditor";
import { Review } from "../web/analytics/apps/Review";
import type { AnalyticsClient } from "../web/analytics/client";

const html = (node: ReactElement) => renderToStaticMarkup(node),
  words = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const app = (over: Partial<AppConfig> = {}): AppConfig => ({
  id: "shop", name: "Shop", siteKey: "gl_00112233445566aa", hosts: ["shop.example.com"], color: "teal", collecting: true, builtin: false,
  createdAt: "2026-12-01T00:00:00Z", lastSeen: null, policy: presetPolicy("visits"), policyVersion: 1, pending: null, counted: true, refusals: [], refusedHost: null, link: null,
  ...over,
});
const editor = (over: Partial<AppConfig> = {}, secret = true) =>
  html(
    <PolicyEditor client={{ origin: "https://glimpse.example.com" } as AnalyticsClient} app={app(over)} secret={secret} onChanged={() => {}} onApps={() => {}} />,
  );
const review = (from: AppConfig, to = presetPolicy("visits"), secret = true) =>
  html(<Review app={from} plan={planOf(from, to, new Date("2026-12-26T12:00:00Z"))} secret={secret} busy={false} error="" onSave={() => {}} onBack={() => {}} />);

describe("the form", () => {
  it("previews only the opted-in root view and explains what blocks it", () => {
    const builtIn = { id: "openfea", builtin: true };
    const out = words(editor(builtIn));
    expect(out).toContain("Storage → Count visits");
    expect(out).toContain("daily visitors and visits");
    expect(out).not.toMatch(/the careful choice|\/pricing|LinkedIn|Try it: one visit|of everyone/);
    expect(words(editor({ ...builtIn, policy: presetPolicy("ask") }))).toContain("count no app pageviews");
    expect(words(editor({ ...builtIn, policy: { ...presetPolicy("visits"), skip: ["/"] } }))).toContain("count no app pageviews");
    expect(words(editor())).toContain("Ask first is the careful choice");
  });
  it("asks every question with a labelled group of radios, one of them chosen", () => {
    const out = editor(),
      groups = [...out.matchAll(/<fieldset class="choice-row"[^>]*>(.*?)<\/fieldset>/g)].map((m) => m[1]!);
    // One for each field, and the visitor of the sample.
    expect(groups).toHaveLength(FIELDS.length + 1);
    for (const group of groups) {
      expect(group).toMatch(/^<legend/);
      expect(group.match(/type="radio"/g)).toHaveLength(3);
      expect(group.match(/ checked=""/g)).toHaveLength(1);
    }
    const names = [...out.matchAll(/type="radio"[^>]*? name="([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(names).size).toBe(groups.length + 1);
  });
  it("shows the planned settings, and what applies until they start", () => {
    const out = editor({ policy: presetPolicy("none"), pending: { policy: presetPolicy("pages"), starts: "2026-12-27T00:00:00Z" } });
    expect(out).toMatch(/checked="" value="pages"|value="pages"[^>]*checked=""|checked=""[^>]*value="pages"/);
    expect(words(out)).toContain("Page: from everyone, was never");
  });
  it("shows a visitor who has not answered what a site that asks does: nothing", () => {
    const out = words(editor({ policy: presetPolicy("ask") }));
    expect(out).toContain("Leaves the browser Nothing yet. The site asks first, and nothing leaves before a yes.");
    expect(out).toContain("Kept about this visitor Nothing.");
  });
  it("shows the messages as they are sent and what is kept", () => {
    const out = editor().replaceAll("&quot;", '"');
    expect(out).toContain('"site": "gl_00112233445566aa"');
    expect(words(out)).toContain("A nameless code until just after midnight UTC");
    expect(words(editor({}, false))).toContain("Kept about this visitor Nothing.");
  });
  it("warns that page rules are public", () => {
    expect(words(editor())).toContain("Anyone can read these rules in the script and on the public page, where removed rules stay in the history");
  });
  it("has what was chosen before it was closed, until it is saved", () => {
    const client = { origin: "https://glimpse.example.com" } as AnalyticsClient,
      base = app(),
      open = (now = base) => html(<PolicyEditor client={client} app={now} secret onChanged={() => {}} onApps={() => {}} />);
    expect(open()).not.toContain("my-event");
    unsavedOf(client).set("shop", { base, draft: editEvent(addEvent(draftOf(base.policy)), 0, { name: "my-event" }) });
    expect(open()).toContain('value="my-event"');
    expect(words(open())).toContain("Not saved yet.");
    // Someone else saved while it was closed.
    expect(words(open(app({ policyVersion: 2 })))).toContain("Someone else changed this in the meantime.");
  });
  it("offers a way back for every removed event, under the name it was saved with", () => {
    const start = draftOf({ ...presetPolicy("visits"), events: { contact: { who: "all", says: "The form is sent" } } }),
      list = (draft: Draft) => words(html(<Events draft={draft} onChange={() => {}} />));
    expect(list(applyPreset(start, "none"))).toContain("Keep it : contact");
    const renamed = list(removeEvent(editEvent(start, 0, { name: "message" }), 0));
    expect(renamed).toContain("contact is no longer counted once you save.");
    expect(renamed).toContain("Keep it : contact");
  });
  it("can delete what was switched off earlier without another change, once something was counted", () => {
    expect(editor()).toContain("Delete earlier totals");
    expect(editor({ counted: false })).not.toContain("Delete earlier totals");
  });
});

describe("the review", () => {
  it("keeps app permission labels on scheduled changes and checks the visitor secret in review", () => {
    const from = app({ id: "openfea", builtin: true, policy: presetPolicy("none") });
    const pending = { policy: presetPolicy("visits"), starts: "2026-12-27T00:00:00Z" };
    const scheduled = words(editor({ ...from, pending }));
    expect(scheduled).toContain("Country: on opted-in views, was never");
    expect(scheduled).not.toContain("from everyone");
    expect(words(editor({ policy: from.policy, pending }))).toContain("Country: from everyone, was never");
    expect(words(review(from, pending.policy, false))).not.toContain("daily visitors and visits");
    expect(words(review(from, pending.policy, true))).toContain("daily visitors and visits");
  });
  it("explains the app's visit switch instead of promising a tracker banner", () => {
    const from = app({ id: "openfea", builtin: true, policy: presetPolicy("none") });
    expect(words(review(from))).toContain("Only people who enable Count visits");
    expect(words(review(from))).not.toContain("from everyone");
    expect(words(review(from, presetPolicy("ask")))).not.toContain("Asks visitors");
    expect(words(review(from, presetPolicy("ask")))).toContain("Ask first blocks all app pageviews");
  });
  it("leaves every deletion off, and says that it cannot be undone", () => {
    const out = review(app(), presetPolicy("pages"));
    expect(out.match(/type="checkbox"/g)).toHaveLength(5);
    expect(words(out)).toContain("The past lists of referring sites, campaigns, countries, browsers and entry pages go too");
    expect(out).not.toContain(' checked=""');
    expect(words(out)).toContain("Deleting cannot be undone");
    expect(words(out)).toContain("Applies now");
    expect(words(out)).not.toContain("Starts on");
  });
  it("names the midnight at which more is counted, and the new sentences", () => {
    const out = words(review(app({ policy: presetPolicy("pages") })));
    expect(out).toContain("Nothing changes today.");
    expect(out).toContain("Starts on 27 December, 00:00 UTC");
    expect(out).toContain("How many visitors and visits there are");
    expect(out).not.toContain("What was collected so far");
  });
  it("lists what was off before apart from what this change ends", () => {
    const out = review(app({ policy: presetPolicy("pages") }), { ...presetPolicy("pages"), limit: 500 });
    expect(out).toContain("<summary>Also delete totals of what was switched off before</summary>");
    expect(out.match(/type="checkbox"/g)).toHaveLength(5);
    expect(words(out)).toContain("Delete the totals of “Country”, if there are any");
    expect(words(out)).toContain("Events removed earlier, by their names in the code");
  });
  it("only deletes where nothing changes, and not before something is chosen", () => {
    const from = app({ policy: presetPolicy("pages") }),
      out = html(<Review app={from} plan={planOf(from, from.policy)} secret unchanged busy={false} error="" onSave={() => {}} onBack={() => {}} />);
    expect(out).toMatch(/<button type="submit" class="primary" disabled="">Delete<\/button>/);
    expect(words(out)).not.toMatch(/Applies now|Check before you save/);
    expect(words(out)).toContain("Deleting cannot be undone");
  });
  it("says whom it asks, and which plan it replaces", () => {
    expect(words(review(app(), presetPolicy("ask")))).toContain("None of this is counted before a visitor says yes.");
    const pending = { policy: presetPolicy("visits"), starts: "2026-12-27T00:00:00Z" };
    expect(words(review(app({ policy: presetPolicy("pages"), pending }), presetPolicy("pages")))).toContain(
      "This replaces the change that was planned for 27 December, 00:00 UTC.",
    );
  });
});

it("says what a new key means for visitors and for the public page", () => {
  const direct = rotateWords(app({ id: "openzcad", policy: presetPolicy("ask") }));
  expect(direct).toContain("update the app with the new key");
  expect(direct).not.toMatch(/paste|asked again/);
  const visits = rotateWords(app());
  expect(visits).toContain("The address of the public page changes too, so copy the privacy text again.");
  expect(visits).toContain("Visitors who switched counting off stay off.");
  expect(visits).not.toContain("asked again");
  expect(rotateWords(app({ policy: presetPolicy("ask") }))).toContain("Visitors who answered your question are asked again.");
});
it("says how to set a missing secret", () => {
  expect(words(html(<MissingSecret />))).toContain("wrangler secret put VISITOR_SECRET");
});
