import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { NOTICE_CSP, noticeHtml, privacyText, type NoticeApp } from "../src/analytics/notice";
import { counted, fieldNames, FIELDS, presetPolicy, PRESETS, type Policy, type Preset } from "../src/analytics/policy";

const KEY = "gl_00112233445566aa",
  NOW = new Date("2026-12-26T12:00:00Z");
const with_ = (id: Preset, change: Partial<Omit<Policy, "fields">> & { fields?: Partial<Policy["fields"]> } = {}): Policy => {
  const base = presetPolicy(id);
  return { ...base, ...change, fields: { ...base.fields, ...change.fields } };
};
const app = (policy: Policy, more: Partial<NoticeApp> = {}): NoticeApp => ({
  name: "Example", siteKey: KEY, host: "example.com", collecting: true, policy, pending: null, history: [{ starts: "2026-12-01T10:00:00Z", policy }], ...more,
});
const page = (policy: Policy, more: Partial<NoticeApp> = {}) => noticeHtml(app(policy, more), NOW);
/** The page as someone reads it. */
const read = (html: string) =>
  html.replace(/<style>.*?<\/style>/s, "").replace(/<[^>]+>/g, " ").replaceAll("&quot;", '"').replaceAll("&#39;", "'").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&").replace(/\s+/g, " ");
const section = (text: string, from: string, to: string) => text.slice(text.indexOf(from), text.indexOf(to));
const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const event = { who: "all" as const, says: "Someone signs up" };

describe("the public page", () => {
  it.each(["openfea", "openlattice3d", "openzcad", "openzcad-stable"])("explains %s's direct opt-in instead of the script", (id) => {
    const config = app(presetPolicy("visits"), { id, name: "<test>" });
    for (const text of [read(noticeHtml(config, NOW)), privacyText(config, "https://example.com")]) {
      expect(text).toContain("off by default");
      expect(text).toContain("looks up your country from your IP address");
      expect(text).toContain("Browser information tells Glimpse");
      expect(text).toContain(id === "openfea" ? "Storage → Count visits" : "Privacy & data → Count visits");
      expect(text).toContain("25 months");
      expect(text).not.toMatch(/#glimpse|from everyone|counted from everyone/i);
    }
    expect(noticeHtml(config, NOW)).not.toContain("<test>");
    expect(read(page(presetPolicy("none"), { id, collecting: false }))).toContain("Visit counting is paused");
    expect(privacyText({ ...config, policy: presetPolicy("ask") }, "")).toContain("count no app pageviews");
    expect(privacyText({ ...config, policy: presetPolicy("pages") }, "")).not.toMatch(/looks up your country|Browser information tells/);
  });
  it("allows its own style and nothing else", () => {
    const html = page(presetPolicy("visits")),
      style = /<style>(.*?)<\/style>/s.exec(html)![1]!;
    expect(NOTICE_CSP).toBe(
      `default-src 'none'; style-src 'sha256-${createHash("sha256").update(style).digest("base64")}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    );
    expect(html).toMatch(/^<!doctype html>/);
    expect(html).toContain('<html lang="en">');
    // No script, no style attribute, no handler and nothing to load.
    expect(html).not.toMatch(/<(?:script|link|img|iframe|object|base|form)\b|\sstyle=|\son\w+=|\ssrc=|url\(|@import/i);
    expect(html.match(/href="[^"]*"/g)).toEqual(['href="https://example.com/#glimpse"']);
  });

  it("lists exactly what each preset counts, and for whom", () => {
    for (const id of PRESETS) {
      const policy = presetPolicy(id),
        text = read(page(policy)),
        everyone = text.includes("Counted from everyone") ? section(text, "Counted from everyone", id === "ask" ? "Counted only if" : "Each of these") : "",
        yes = text.includes("Counted only if") ? section(text, "Counted only if", "Each of these") : "";
      for (const f of FIELDS) {
        const words = upper(counted(with_("none", { fields: { [f]: "all" } }), "all")[0]!);
        expect(everyone.includes(words), `${id} ${f} everyone`).toBe(policy.fields[f] === "all");
        expect(yes.includes(words), `${id} ${f} yes`).toBe(policy.fields[f] === "ask");
      }
    }
    expect(read(page(presetPolicy("ask")))).toContain("Without your yes, nothing is counted.");
    expect(read(page(presetPolicy("pages")))).toContain("Also switched off on this site: campaign; country; browser, system and device; time in view; visitors and visits.");
  });

  it("says that pageviews are counted whenever one of the fields of a pageview is", () => {
    const views = "How many pages are viewed";
    expect(read(page(with_("none", { fields: { country: "all" } })))).toContain(views);
    expect(read(page(with_("none", { fields: { time: "all" } })))).not.toContain(views);
    expect(read(page(with_("none", { events: { signup: event } })))).not.toContain(views);
    // Once, in the list where it starts.
    const both = read(page(with_("ask", { fields: { page: "all" } })));
    expect(both.split(views)).toHaveLength(2);
    expect(both.indexOf(views)).toBeLessThan(both.indexOf("Counted only if"));
  });

  it("lists events with their values, and page rules", () => {
    const text = read(page(with_("pages", { events: { signup: event, export: { who: "ask", says: "The format of an export", values: ["step", "stl"] } }, skip: ["/admin/*"], group: ["/u/*"] })));
    expect(section(text, "Counted from everyone", "Counted only if")).toContain("Someone signs up");
    expect(section(text, "Counted only if", "Each of these")).toContain("The format of an export (step, stl)");
    expect(text).toContain("These pages send nothing: /admin/*");
    expect(text).toContain("not the single page: /u/*");
  });

  it("says what the address and the browser string are used for, and only that", () => {
    const never = (policy: Policy) => section(read(page(policy)), "Never collected", "The full address");
    expect(never(presetPolicy("visits"))).toContain("uses it in memory for a moment, to limit floods of requests, to look up the country and to make the nameless code, and does not store it");
    expect(never(presetPolicy("pages"))).toContain("uses it in memory for a moment, to limit floods of requests, and does not store it");
    expect(never(presetPolicy("pages"))).not.toMatch(/country|code|kind of browser/);
    expect(never(presetPolicy("ask"))).toContain("to look up the country if you said yes and to make the nameless code if you said yes");
  });

  it("names every label of a link that is read, and what it can replace", () => {
    const labels = "(utm_source, utm_medium, utm_campaign, ref and source)",
      replaces = "A label can take the place of the website’s name.",
      full = (policy: Policy) => section(read(page(policy)), "The full address of a page", "Your name, your email");
    expect(read(page(presetPolicy("visits")))).toContain(`${labels}, such as “newsletter”. ${replaces}`);
    expect(full(presetPolicy("visits"))).toContain("What follows a “?” is left out, except the campaign labels named above.");
    expect(full(presetPolicy("ask"))).toContain("except the campaign labels named above, and those only if you say yes.");
    // Without the website there is no name to replace, and without campaigns no label is sent.
    const alone = read(page(with_("visits", { fields: { source: "off" } })));
    expect(alone).toContain(labels);
    expect(alone).not.toContain(replaces);
    expect(read(page(presetPolicy("pages")))).not.toMatch(/utm_|campaign labels|A label can/);
  });

  it("says for how long Off holds, and for what", () => {
    // Whatever the site key: test/tracker.test.ts holds the script to that.
    for (const host of ["example.com", "*.example.com"])
      expect(read(page(presetPolicy("visits"), { host }))).toContain("Off holds for that website address in this browser until you switch counting on again or clear the browser’s data for it.");
  });

  it("explains the nameless code only where there is one", () => {
    const text = read(page(presetPolicy("visits")));
    expect(text).toContain("deleted in the first hour after midnight UTC");
    expect(text).not.toContain("came with a yes");
    expect(read(page(presetPolicy("ask")))).toContain("came with a yes");
    for (const id of ["pages", "none"] as const) expect(read(page(presetPolicy(id)))).not.toMatch(/nameless code/i);
  });

  it("names the retention, the merging, backups, storage and the switch", () => {
    const text = read(page(presetPolicy("visits")));
    for (const words of [
      "kept for 25 months", "fewer than 5 times in a month is merged into “Other”", "“Deleted” means deleted from the live database", "7 days on its Free plan and 30 days on its Paid plan",
      "No cookies.", "Global Privacy Control or Do Not Track", "add #glimpse to the address of any page", "no record of what a single person did",
    ])
      expect(text).toContain(words);
    expect(text).not.toMatch(/anonym|GDPR|complian/i);
  });

  it("links no page for a wildcard hostname", () => {
    const html = page(presetPolicy("visits"), { host: "*.example.com" });
    expect(html).not.toContain("href=");
    expect(read(html)).toContain("Add #glimpse to the address of any page");
  });

  it("says that a paused site collects nothing now", () => {
    expect(read(page(presetPolicy("visits"), { collecting: false }))).toContain("Counting is paused. Nothing is collected now.");
    expect(read(page(presetPolicy("visits")))).not.toContain("paused");
    const none = read(page(presetPolicy("none")));
    expect(none).toContain("This site is set to count nothing.");
    expect(none).not.toContain("Counted from everyone:");
    expect(none).not.toContain("Each of these");
  });

  it("announces a coming change with its date, until it has come", () => {
    const pending = { policy: presetPolicy("visits"), starts: "2026-12-27T00:00:00.000Z" },
      coming = app(presetPolicy("pages"), { pending });
    expect(read(noticeHtml(coming, NOW))).toContain("This changes on 27 December 2026 , at 00:00 UTC: Campaign: from everyone, was never");
    expect(read(noticeHtml(coming, new Date("2026-12-27T00:00:00Z")))).not.toContain("This changes on");
  });

  it("dates every change, newest first, and leaves out versions that changed nothing", () => {
    const a = presetPolicy("pages"),
      b = with_("pages", { events: { signup: event } }),
      text = read(
        page(b, { history: [{ starts: "1970-01-01T00:00:00.000Z", policy: a }, { starts: "2026-12-02T09:00:00Z", policy: { ...a } }, { starts: "2026-12-03T23:30:00Z", policy: b }] }),
      ).split("What has changed")[1]!;
    expect(text.trim()).toMatch(
      /^3 December 2026 Counts "Someone signs up" from everyone At first Counted from everyone: how many pages are viewed; which page is viewed; which website a visit came from\. The people/,
    );
    expect(text).not.toMatch(/1970|2 December/);
    expect(read(page(a, { history: [{ starts: "2026-12-01T00:00:00Z", policy: presetPolicy("none") }, { starts: "2026-12-02T00:00:00Z", policy: a }] }))).toContain("1 December 2026 Nothing was counted.");
  });

  it("escapes everything that someone typed", () => {
    const evil = `<img src=x onerror="a()">'&`,
      policy = with_("visits", { events: { signup: { who: "all", says: evil } }, skip: [`/${evil}`], group: [`/${evil}/*`] }),
      html = page(policy, {
        name: evil, host: `"><script>`, pending: { policy: with_("visits", { skip: [`/${evil}2`] }), starts: "2026-12-27T00:00:00Z" },
        history: [{ starts: "2026-12-01T00:00:00Z", policy: presetPolicy("none") }, { starts: "2026-12-02T00:00:00Z", policy }],
      });
    expect(html).not.toMatch(/<img|<script|onerror="|'&(?!(?:amp|lt|gt|quot|#39);)/);
    expect(html).toContain("&lt;img src=x onerror=&quot;a()&quot;&gt;&#39;&amp;");
  });
});

describe("the privacy text", () => {
  const text = (policy: Policy) => privacyText({ name: "Example", siteKey: KEY, policy }, "https://glimpse.example.net/");

  it("has three to five paragraphs and ends with the public page and the switch", () => {
    for (const id of PRESETS) {
      const parts = text(presetPolicy(id)).split("\n\n");
      expect(parts.length).toBeGreaterThanOrEqual(3);
      expect(parts.length).toBeLessThanOrEqual(5);
      expect(parts.at(-1)).toContain(`https://glimpse.example.net/t/${KEY}\n`);
      expect(parts.at(-1)).toContain("#glimpse");
      expect(parts.join()).toMatch(/Cloudflare|count nothing/);
      expect(parts.join()).not.toMatch(/undefined|false|[<>]|&\w+;/);
    }
  });

  it("is true for the policy at hand", () => {
    for (const id of PRESETS) {
      const policy = presetPolicy(id),
        words = text(policy);
      for (const f of FIELDS) {
        const item = counted(with_("none", { fields: { [f]: "all" } }), "all")[0]!;
        expect(words.includes(item), `${id} ${fieldNames[f]}`).toBe(policy.fields[f] !== "off");
      }
      expect(words.includes("nameless code")).toBe(policy.fields.visitor !== "off");
      expect(words.includes("say yes")).toBe(id === "ask");
      expect(words.includes("25 months")).toBe(id !== "none");
    }
    expect(text(presetPolicy("ask"))).toContain("We count nothing unless you say yes. Only if you say yes, we count: how many pages are viewed;");
    expect(text(with_("pages", { events: { signup: { who: "ask", says: "Someone signs up." } } }))).toContain("Only if you say yes, we also count: “Someone signs up”. Your answer");
  });
});
