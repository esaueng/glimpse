import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { build } from "esbuild";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { acquisition } from "../src/analytics/acquisition";
import { isBot, parseAgent } from "../src/analytics/agent";
import { track } from "../src/analytics/collect";
import { hostMatches, normalizeHost } from "../src/analytics/hosts";
import { NOTICE_CSP } from "../src/analytics/notice";
import { cleanPath } from "../src/analytics/paths";
import { BODY_LIMIT, parseMessage, siteOf } from "../src/analytics/payload";
import { accept, MAX_SECONDS, presetPolicy, WHO, type Campaign, type Message, type Policy, type ViewMessage, type Who } from "../src/analytics/policy";
import { appsApi } from "../src/analytics/registry";
import { PLACEHOLDER, siteConfig } from "../src/analytics/site";
import { cleanName, cleanText } from "../src/analytics/text";
import { network, visitorValue } from "../src/analytics/visitor";
import { applyMigrations, MIGRATION_FILES } from "./d1-migrations";
import { readJsonConfig } from "./json-config";
import { sqliteD1 } from "./sqlite-d1";

const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36",
  SAFARI_IOS = "Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1";
const KEY = "gl_00112233445566aa",
  OTHER_KEY = "gl_00112233445566bb",
  UUID = "3f2a9c1e-1b2c-4d5e-8f90-123456789abc",
  IP = "203.0.113.77",
  SECRET = "a-made-up-secret-of-enough-characters";

describe("hostnames", () => {
  it("accepts names, pasted URLs and subdomain wildcards", () => {
    for (const [input, host] of [
      ["Example.com", "example.com"],
      ["https://App.Example.com:8443/a?b#c", "app.example.com"],
      ["example.com.", "example.com"],
      ["*.example.com", "*.example.com"],
      ["bücher.example", "xn--bcher-kva.example"],
      ["localhost:3000", "localhost"],
      ["tauri.localhost", "tauri.localhost"],
    ])
      expect(normalizeHost(input!)).toBe(host);
    for (const bad of ["", "*", "*.com", "com", "a.*.com", "*.*.com", "*.localhost", "203.0.113.9", "[::1]", "a b.com", "me@example.com", "http://", "-a.com"])
      expect(normalizeHost(bad), bad).toBeNull();
  });
  it("matches exactly, and wildcards only for subdomains", () => {
    const hosts = ["example.com", "*.example.org"];
    for (const good of ["example.com", "a.example.org", "a.b.example.org"]) expect(hostMatches(hosts, good)).toBe(true);
    for (const bad of ["www.example.com", "example.org", ".example.org", "evilexample.org", "example.com.evil.test"])
      expect(hostMatches(hosts, bad), bad).toBe(false);
  });
});

describe("user agents", () => {
  it("names browsers, systems and devices without versions", () => {
    const cases: [string, string, string, string][] = [
      [CHROME, "Chrome", "Windows", "Desktop"],
      [SAFARI_IOS, "Safari", "iOS", "Mobile"],
      [`${CHROME} Edg/143.0.0.0`, "Edge", "Windows", "Desktop"],
      [`${CHROME} OPR/120.0.0.0`, "Opera", "Windows", "Desktop"],
      ["Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0", "Firefox", "Linux", "Desktop"],
      ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Safari/605.1.15", "Safari", "macOS", "Desktop"],
      ["Mozilla/5.0 (Linux; Android 16; SM-S931B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/29.0 Chrome/136.0.0.0 Mobile Safari/537.36", "Samsung Internet", "Android", "Mobile"],
      ["Mozilla/5.0 (Linux; Android 16; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36", "Chrome", "Android", "Tablet"],
      ["Mozilla/5.0 (iPad; CPU OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/143.0 Mobile/15E148 Safari/604.1", "Chrome", "iOS", "Tablet"],
      ["Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36", "Chrome", "ChromeOS", "Desktop"],
      ["Mozilla/5.0 (PlayStation 5)", "Other", "Other", "Desktop"],
    ];
    for (const [ua, browser, os, device] of cases) {
      expect(parseAgent(ua), ua).toEqual({ browser, os, device });
      expect(isBot(ua), ua).toBe(false);
    }
    expect(isBot("Mozilla/5.0 (Linux; Android 14; CUBOT KINGKONG) AppleWebKit/537.36 Chrome/143.0.0.0 Mobile Safari/537.36")).toBe(false);
  });
  it("recognises bots, headless browsers and link previewers", () => {
    for (const ua of [
      "",
      "curl/8.9.1",
      "python-requests/2.32",
      "WhatsApp/2.23.20.0",
      "facebookexternalhit/1.1",
      "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
      "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)",
      "Mozilla/5.0 (compatible; YandexBot/3.0)",
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/143.0.0.0 Safari/537.36",
      "Mozilla/5.0 (Windows NT 6.1) AppleWebKit/534 BingPreview/1.0b",
    ])
      expect(isBot(ua), ua).toBe(true);
  });
});

describe("paths", () => {
  it("replaces identifiers and keeps words", () => {
    for (const [path, clean] of [
      ["/", "/"],
      ["", "/"],
      ["/pricing/", "/pricing"],
      ["//docs///intro", "/docs/intro"],
      ["/blog/how-to-install-the-app-on-windows-11", "/blog/how-to-install-the-app-on-windows-11"],
      ["/docs/v1.2.3/getting_started", "/docs/v1.2.3/getting_started"],
      ["/2026/12/22/release-notes", "/2026/12/22/release-notes"],
      ["/caf%C3%A9", "/café"],
      ["/orders/1234", "/orders/1234"],
      ["/orders/12345", "/orders/:id"],
      ["/orders/order-123456", "/orders/:id"],
      [`/p/${UUID}/edit`, "/p/:id/edit"],
      ["/p/3f2a9c1e1b2c4d5e8f90", "/p/:id"],
      ["/p/507f1f77bcf86cd799439011", "/p/:id"],
      ["/n/V1StGXR8_Z5jdHi6B-myT", "/n/:id"],
      ["/n/cjld2cjxh0000qzrmn831i7rn", "/n/:id"],
      ["/n/01ARZ3NDEKTSV4RRFFQ69G5FAV", "/n/:id"],
      ["/n/kJhGfDsAqWeRtYuIoPzXcV", "/n/:id"],
      ["/u/jane%40example.com", "/u/:id"],
      ["/u/jane%2540example.com", "/u/:id"],
      ["/u/jane%25252540example.com", "/u/:id"],
      ["/u/jane%40example.com%ZZ", "/u/:id"],
      ["/u/%E0%A4%A-jane%40b%C3%BCcher.example", "/u/:id"],
      ["/caf%C3%A9%ZZ", "/café%ZZ"],
      ["/reset/token=hunter2", "/reset/:id"],
      ["/from/203.0.113.9", "/from/:id"],
      ["/a;jsessionid=ABC123/b", "/a/b"],
      ["/bad/%E0%A4%A", "/bad/%E0%A4%A"],
      ["/a%2Fb", "/a%2Fb"],
      ["/docs/key%20concepts", "/docs/key concepts"],
      ["/docs/auth%20flow", "/docs/auth flow"],
      ["/help/Password%2520reset", "/help/Password reset"],
      ["/docs/key%C2%A0concepts", "/docs/key\u00a0concepts"],
      ["/reset/token%20abc123def", "/reset/:id"],
      ["/reset/token%09abc123def", "/reset/:id"],
      ["/reset/password%C2%A0hunter2", "/reset/:id"],
      ["/reset/password%3A%20letmein", "/reset/:id"],
      ["/reset/bearer%20abcdef", "/reset/:id"],
      // A handle names a person.
      ["/@jane", "/:id"],
      ["/@jane/posts", "/:id/posts"],
      ["/u/%2540jane", "/u/:id"],
      ["/u/jane%EF%BC%A0example.com", "/u/:id"],
      ["/a%2F@jane", "/:id"],
      // A query or a fragment stays one when it is encoded, with everything after it.
      ["/search%3Fq=jane", "/search"],
      ["/search%253Fq=jane/smith", "/search"],
      ["/docs%23jane/smith", "/docs"],
      ["/%3Femail=jane@example.com", "/"],
      ["/a;x\u2028jane", "/a"],
      ["/orders/:id", "/orders/:id"],
      ["/u/*", "/u/*"],
      ["/half\ud83d", "/half"],
    ])
      expect(cleanPath(path!), path).toBe(clean);
    expect(cleanPath("/word".repeat(200))).toHaveLength(300);
    // The cut does not leave half a character.
    expect(cleanPath(`/${"é".repeat(298)}🎉`)).toBe(`/${"é".repeat(298)}`);
  });
});

describe("text", () => {
  it("replaces addresses in any script or encoding, and keeps ordinary text", () => {
    for (const [text, clean] of [
      ["/invite/jane%40example.com", "/invite/[email]"],
      ["jane%2540example.com", "[email]"],
      ["jane@bücher.example", "[email]"],
      ["jane@b%C3%BCcher.example", "[email]"],
      ["jürgen@example.com now", "[email] now"],
      ["mail <jane@example.com>, thanks", "mail [email] thanks"],
      ["go token%3Dhunter2", "go [secret]"],
      ["50% off, 100%25 fun", "50% off, 100%25 fun"],
      ["Export finished", "Export finished"],
      ["OnboardingWizardCompletedStep", "[id]"],
      [`${"%25".repeat(300)}40`, `${"%25".repeat(300)}40`.slice(0, 59) + "…"],
    ])
      expect(cleanText(text!, 60), text).toBe(clean);
  });
  it("ends the text at a word of more than 1000 characters", () => {
    expect(cleanText(`go ${"a.".repeat(600)} password hunter2`, 60)).toBe("go [id]");
  });
  it("replaces identifiers and keeps other words", () => {
    for (const id of [["sk", "live", "51Habcdefghijklmnop"].join("_"), "AKIAIOSFODNN7EXAMPLE", "abcDEF123ghiJKL456mnoPQR", "user1234567", UUID, "12345"])
      expect(cleanText(`for ${id} only`, 120), id).toBe("for [id] only");
    for (const words of ["step", "1.4.0-beta", "2026-12-22", "/docs/getting-started", "1920x1080", "Export as STEP (AP214)"]) expect(cleanText(words, 120)).toBe(words);
  });
  it("keeps ordinary names with a word such as password, token or key", () => {
    const names = [
      "Password reset", "Password changed", "Token created", "Token revoked", "Key pressed", "Auth success", "Auth failed", "Secret found", "API key created",
      "API key deleted", "key accounts", "key accounts-2026", "key accounts-q4", "key 2", "Token v2", "Token v1.2.3", "Key F5", "Key Ctrl+S", "Key ArrowLeft",
      "Auth GitHub", "Auth GitHubHTTPS", "Auth JavaScript", "KEY CONFIGURATION", "Token $SOL", "key OpenStreetMap", "Password reset: step 2", "Password reset!", "password token key", "Key größer", "Token создан",
      "Key 2026年12月の設定", "key caf%C3%A9", "Token %D1%81%D0%BE%D0%B7%D0%B4%D0%B0%D0%BD", "Password%20reset",
    ];
    for (const name of names) expect(cleanText(name, 60), name).toBe(name);
    // INSTALL.md and PRIVACY.md name these limits: nothing tells such secrets from words.
    for (const missed of ["password letmein", "password letmein!", "password Summer-2024", "password 8245", "password 14-02-1987", "token qwzxkvbnmasdfghj", "key OVYZF-WXSCN-CJWGB"])
      expect(cleanText(missed, 60), missed).toBe(missed);
    expect(cleanText("Password \t reset", 60)).toBe("Password reset");
    expect(cleanText("Password\u00a0reset", 60)).toBe("Password reset");
  });
  it("replaces what looks like a secret after such a word", () => {
    for (const [text, clean] of [
      ["password hunter2", "[secret]"],
      ["Login password hunter2 failed", "Login [secret] failed"],
      ["Password reset2", "[secret]"],
      ["secret santa2026", "[secret]"],
      ["token abcDEFghiJKL", "[secret]"],
      ["token hQzTTmbWkeRp", "[secret]"],
      ["key AB12-CD34-EF56", "[secret]"],
      ["key AKIAIOSFODNN7EXAMPLE", "[secret]"],
      ["password pa$$word", "[secret]"],
      ["token YWJjZGVmZw==", "[secret]"],
      ["password пароль1", "[secret]"],
      ['token "abc123def"', "[secret]"],
      ["password BvNnCmRE", "[secret]"],
      ["key 1234-5678-9012-3456", "[secret]"],
      // Access keys and Base32 secrets do not always hold a digit. Invented, and split for the secret scan.
      ["key AKIA" + "ROKUMEXSFPAMVEER", "[secret]"],
      ["key JBSWYDPEHPKPXPAB", "[secret]"],
      ["Bearer abcdef", "[secret]"],
      ["auth bearer abcdef", "auth [secret]"],
      // An explicit assignment is replaced whatever the value looks like.
      ["password: hunter2", "[secret]"],
      ["auth: login", "[secret]"],
      ["Key=F5", "[secret]"],
      ["key  =  value", "[secret]"],
      ["user-key : value", "user-[secret]"],
      ["password %3Dletmein", "[secret]"],
      ["password\u00a0=\u00a0letmein", "[secret]"],
      // Any whitespace, encoding or a label before the label.
      ["password   hunter2", "[secret]"],
      ["password\thunter2", "[secret]"],
      ["password\u00a0hunter2", "[secret]"],
      ["password\u2003hunter2", "[secret]"],
      ["password%20hunter2", "[secret]"],
      ["password hunter%32", "[secret]"],
      ["password token abc123def", "password [secret]"],
      // The later rules still see the next word.
      ["Password jane@example.com", "Password [email]"],
      ["Token for 203.0.113.9", "Token for [ip]"],
      ["Key 203.0.113.9", "[secret]"],
      ["Password reset 123456", "Password reset [n]"],
      ["auth 123456", "[secret]"],
      [`Token created ${UUID}`, "Token created [id]"],
      ["key concepts/3f2a9c1e1b2c4d5e8f90", "[secret]"],
    ])
      expect(cleanText(text!, 60), text).toBe(clean);
  });
  it("cleans long hostile text quickly", () => {
    for (const part of ["key ", "key  ", "password token ", "key=", "key a1", "key%20", "token abcDEF ", "key $a", "Aa", "a-", "1.", `${"a.".repeat(490)} `]) {
      const text = part.repeat(16384 / part.length),
        start = performance.now();
      cleanName(text);
      cleanPath(`/${text}`);
      expect(performance.now() - start, part).toBeLessThan(250);
    }
  });
  it("leaves out of a name what could be a person or a code", () => {
    for (const [text, clean] of [
      ["winter-launch", "winter-launch"],
      ["Black Friday 2026", "Black Friday 2026"],
      ["spring2026 web3summit v2.1 b2b", "spring2026 web3summit v2.1 b2b"],
      ["50%25 off", "50% off"],
      ["日本語 🎉", "日本語 🎉"],
      ["🎉", "🎉"],
      ["Hello jane@example.com", "Hello"],
      ["Hello jane%2540example.com again", "Hello again"],
      ["by @jane", "by"],
      ["by %40jane", "by"],
      ["＠jane", null],
      [UUID, null],
      ["12345678", null],
      ["launch 12345678", "launch"],
      ["launch-12345678", null],
      ["aB3dE9xYz1Q", null],
      ["friend x7k9q2", "friend"],
      ["password hunter2", null],
      ["from 203.0.113.9 now", "from now"],
      ["promo?email=jane", "promo"],
      ["- 12345678 -", null],
      ["", null],
      ["  \u0000 ", null],
      ["half\ud83d", "half"],
    ] as const)
      expect(cleanName(text), text).toBe(clean);
  });
});

describe("acquisition", () => {
  const hosts = ["app.example.com", "*.example.org", "localhost"],
    from = (source?: string, campaign?: Campaign) => acquisition({ ...(source && { source }), ...(campaign && { campaign }) }, hosts);
  it("maps referring sites to a source and a channel", () => {
    for (const [referrer, source, channel] of [
      [undefined, "Direct", "Direct"],
      ["google.co.uk", "Google", "Organic search"],
      ["mail.google.com", "Gmail", "Email"],
      ["duckduckgo.com", "DuckDuckGo", "Organic search"],
      ["yahoo.com", "Yahoo", "Organic search"],
      ["mail.yahoo.com", "Yahoo Mail", "Email"],
      ["yahoo.co.jp", "Yahoo", "Organic search"],
      ["reddit.com", "Reddit", "Organic social"],
      ["news.ycombinator.com", "Hacker News", "Organic social"],
      ["t.co", "X", "Organic social"],
      ["github.com", "GitHub", "Referral"],
      ["chatgpt.com", "ChatGPT", "AI assistant"],
      ["claude.ai", "Claude", "AI assistant"],
      ["perplexity.ai", "Perplexity", "AI assistant"],
      ["example.net", "example.net", "Referral"],
      ["com.google.android.gm", "Gmail", "Email"],
      // The app's own hosts, and their main domain.
      ["app.example.com", "Direct", "Direct"],
      ["example.com", "Direct", "Direct"],
      ["docs.example.org", "Direct", "Direct"],
      ["example.org", "Direct", "Direct"],
      ["d41d8cd98f00b204e9800998ecf8427e.com", "Direct", "Direct"],
    ] as const)
      expect(from(referrer), referrer).toEqual({ source, channel, campaign: null });
  });
  it("lets a campaign name the source and the channel", () => {
    for (const [campaign, referrer, source, channel] of [
      [{ source: "google", medium: "cpc" }, undefined, "Google", "Paid search"],
      [{ source: "facebook", medium: "paid-social" }, undefined, "Facebook", "Paid"],
      [{ source: "launch", medium: "email" }, undefined, "launch", "Email"],
      [{ source: "newsletter" }, undefined, "newsletter", "Email"],
      [{ source: "producthunt.com" }, undefined, "Product Hunt", "Referral"],
      [{ source: "aB3dE9xYz1Q" }, undefined, "Direct", "Direct"],
      [{ source: "jane@example.com" }, undefined, "Direct", "Direct"],
      [{ source: "@jane" }, "github.com", "GitHub", "Referral"],
      [{ source: "reddit" }, "github.com", "Reddit", "Organic social"],
      [{ medium: "email" }, undefined, "Direct", "Email"],
      [{ medium: "Social" }, "example.net", "example.net", "Organic social"],
      [{ source: "", medium: "", name: "" }, "github.com", "GitHub", "Referral"],
    ] as const)
      expect(from(referrer, campaign), JSON.stringify([campaign, referrer])).toEqual({ source, channel, campaign: null });
    expect(from("github.com", { source: "x", medium: "Social", name: "Hello jane@example.com" })).toEqual({ source: "X", channel: "Organic social", campaign: "Hello" });
    expect(from(undefined, { name: UUID }).campaign).toBeNull();
  });
});

describe("message validation", () => {
  const view = { v: 2, site: KEY, kind: "view" },
    parses = (value: unknown) => parseMessage(JSON.stringify(value)) !== null;
  it("accepts the documented messages only", () => {
    for (const ok of [
      view,
      { ...view, yes: 3, page: "/", source: "example.com", campaign: { source: "a", medium: "b", name: "c" } },
      { ...view, page: "/caf%C3%A9", campaign: {} },
      { ...view, page: "/", yes: 1, again: true },
      { ...view, page: "/", yes: 1, inside: true },
      { v: 2, site: KEY, kind: "time", seconds: 1 },
      { v: 2, site: KEY, kind: "time", seconds: MAX_SECONDS },
      { v: 2, site: KEY, kind: "event", event: "signup" },
      { v: 2, site: KEY, kind: "event", event: "export", value: "step", yes: 1 },
    ])
      expect(parseMessage(JSON.stringify(ok)), JSON.stringify(ok)).toEqual(ok);
    for (const bad of [
      null, [], "x", {},
      { ...view, v: 1 },
      { v: 1, k: KEY, n: "pageview", u: "https://app.example.com/" },
      { ...view, extra: 1 },
      { ...view, again: false },
      { ...view, again: 1 },
      { ...view, inside: false },
      { v: 2, site: KEY, kind: "time", seconds: 5, again: true },
      { ...view, site: "gl_nope" },
      { ...view, site: undefined },
      { ...view, kind: "constructor" },
      { ...view, kind: "leave" },
      { ...view, kind: ["view"] },
      { ...view, yes: 0 },
      { ...view, yes: 1.5 },
      { ...view, yes: "1" },
      { ...view, page: "pricing" },
      { ...view, page: "https://app.example.com/" },
      { ...view, page: "/a?b=c" },
      { ...view, page: "/a#b" },
      { ...view, page: `/${"a".repeat(1000)}` },
      { ...view, page: null },
      { ...view, source: "https://github.com/" },
      { ...view, source: "jane@example.com" },
      { ...view, source: "" },
      { ...view, source: "a".repeat(254) },
      { ...view, campaign: "spring" },
      { ...view, campaign: { name: "a".repeat(101) } },
      { ...view, campaign: { term: "shoes" } },
      { ...view, seconds: 5 },
      { ...view, event: "signup" },
      { v: 2, site: KEY, kind: "time" },
      { v: 2, site: KEY, kind: "time", seconds: 0 },
      { v: 2, site: KEY, kind: "time", seconds: 1.5 },
      { v: 2, site: KEY, kind: "time", seconds: MAX_SECONDS + 1 },
      { v: 2, site: KEY, kind: "time", seconds: 5, page: "/" },
      { v: 2, site: KEY, kind: "event" },
      { v: 2, site: KEY, kind: "event", event: "a".repeat(101) },
      { v: 2, site: KEY, kind: "event", event: "signup", value: 3 },
      { v: 2, site: KEY, kind: "event", event: "signup", props: { plan: "pro" } },
    ])
      expect(parses(bad), JSON.stringify(bad)).toBe(false);
    expect(parseMessage("{")).toBeNull();
  });
  it("names the site of a message it cannot use", () => {
    expect(siteOf(JSON.stringify({ site: KEY, kind: "nonsense" }))).toBe(KEY);
    for (const body of ["{", "[]", "{}", JSON.stringify({ site: "gl_nope" }), JSON.stringify({ site: [KEY] })]) expect(siteOf(body), body).toBeNull();
  });
  it("leaves room for the longest message, and little more", () => {
    // Half an emoji and a control character take six bytes each in JSON, more than any other character.
    for (const wide of ["\ud83d", "\u0001"]) {
      const part = wide.repeat(100),
        longest = JSON.stringify({ v: 2, site: KEY, yes: Number.MAX_SAFE_INTEGER, kind: "view", page: `/${wide.repeat(999)}`, source: "a".repeat(253), campaign: { source: part, medium: part, name: part }, inside: true, again: true });
      expect(parseMessage(longest)).not.toBeNull();
      const bytes = new TextEncoder().encode(longest).length;
      expect(bytes).toBeLessThanOrEqual(BODY_LIMIT);
      expect(bytes).toBeGreaterThan(BODY_LIMIT - 300);
    }
  });
});

type Tables = "counts" | "seen" | "refusals";
const LISTED = {
  signup: { who: "all" as const, says: "Creates an account" },
  export: { who: "all" as const, says: "Exports a file", values: ["step", "stl"] },
};
const visitsPolicy: Policy = { ...presetPolicy("visits"), events: LISTED };

// Counting itself, at any time of any day, without a network in between.
describe("counting", () => {
  const site = "https://app.example.com",
    NOW = "2026-12-22T10:00:00Z";
  let mf: Miniflare, real: D1Database, db: D1Database, version = 1;
  type Post = { at?: string; headers?: Record<string, string | null>; country?: string; secret?: string | null; raw?: string };
  const post = async (message: Record<string, unknown>, { at = NOW, headers = {}, country = "CH", secret = SECRET, raw }: Post = {}) => {
    const all = { Origin: site, "User-Agent": CHROME, "CF-Connecting-IP": IP, ...headers },
      request = new Request("https://glimpse.test/t/event", {
        method: "POST",
        headers: Object.entries(all).filter((pair): pair is [string, string] => pair[1] !== null),
        body: raw ?? JSON.stringify({ v: 2, site: KEY, kind: "view", ...message }),
      });
    Object.defineProperty(request, "cf", { value: { country, city: "Zurich", regionCode: "ZH" } });
    return (await track(request, { DB: db, ...(secret && { VISITOR_SECRET: secret }) } as never, new Date(at))).status;
  };
  const rows = async (table: Tables | string, columns = "*") => (await real.prepare(`SELECT ${columns} FROM ${table}`).all<Record<string, unknown>>()).results;
  /** Every row of the totals: "kind value": [count, visitors, visits, engaged, seconds]. */
  const counts = async () =>
    Object.fromEntries((await rows("counts ORDER BY kind, value")).map((r) => [`${r.kind} ${r.value}`, [r.count, r.visitors, r.visits, r.engaged, r.seconds]]));
  const refusals = async () => Object.fromEntries((await rows("refusals ORDER BY reason")).map((r) => [r.reason, r.count]));
  /** A new version for the app. The isolate remembers sites, so it gets a new memory as well. */
  const use = async (policy: Policy, app = "web") => {
    version++;
    await real.prepare("INSERT INTO policies(app,version,starts,notice,body,created_at) VALUES(?,?,0,0,?,'2026-12-01T00:00:00Z')").bind(app, version, JSON.stringify(policy)).run();
    forget();
  };
  const forget = () => {
    db = { prepare: (sql: string) => real.prepare(sql), batch: (list: D1PreparedStatement[]) => real.batch(list) } as unknown as D1Database;
  };

  beforeAll(async () => {
    mf = new Miniflare(convertV4MiniflareOptions({ modules: true, script: "export default {}", compatibilityDate: "2026-10-15", d1Databases: ["DB"] }));
    real = (await mf.getD1Database("DB")) as unknown as D1Database;
    await applyMigrations(real);
  }, 30000);
  afterAll(() => mf?.dispose());
  beforeEach(async () => {
    await real.exec("DELETE FROM apps WHERE builtin=0");
    const insert = "INSERT INTO apps(id,name,site_key,hosts,color,created_at) VALUES(?,?,?,?,?,'2026-12-01T00:00:00Z')";
    await real.prepare(insert).bind("web", "Web", KEY, '["app.example.com","*.example.org"]', "blue").run();
    await real.prepare(insert).bind("other", "Other", OTHER_KEY, '["app.example.com","localhost"]', "green").run();
    version = 0;
    await use(visitsPolicy);
    await use(visitsPolicy, "other");
  });

  it("adds a first page to the totals and keeps neither address, browser string nor the rest of the message", async () => {
    expect(await post({ page: `/docs/${UUID}`, source: "google.com", campaign: { source: "", name: "spring jane@example.com" } })).toBe(202);
    expect(await counts()).toEqual({
      "hour 10": [1, 1, 1, 0, 0],
      "page /docs/:id": [1, 0, 1, 0, 0],
      "source Organic search/Google": [0, 1, 1, 0, 0],
      "campaign spring": [0, 1, 1, 0, 0],
      "country CH": [0, 1, 1, 0, 0],
      "client Chrome/Windows/Desktop": [0, 1, 1, 0, 0],
    });
    await post({ page: "/pricing", source: "github.com" });
    await post({ kind: "event", event: "export", value: "step" });
    await post({ kind: "time", seconds: 40 });
    expect(await counts()).toMatchObject({
      "hour 10": [2, 1, 1, 1, 40],
      "page /docs/:id": [1, 0, 1, 0, 0],
      "page /pricing": [1, 0, 0, 0, 0],
      "event export/step": [1, 0, 0, 0, 0],
      "source Organic search/Google": [0, 1, 1, 0, 0],
    });
    expect(Object.keys(await counts())).toHaveLength(8);
    // The marker says nothing about what was looked at. Then the whole database, every table and column.
    expect(await rows("seen")).toEqual([{ day: "2026-12-22", app: "web", visitor: expect.stringMatching(/^[0-9a-f]{32}$/), slot: 120, steps: 3, visits: 1, agreed: 0 }]);
    const tables = (await rows("sqlite_master WHERE type='table' AND name NOT LIKE '\\_cf%' ESCAPE '\\' AND name NOT LIKE 'sqlite%'", "name")).map((t) => t.name as string);
    let dump = "";
    for (const table of tables) dump += JSON.stringify(await rows(`"${table}"`));
    expect(dump).toContain("/docs/:id");
    for (const secret of [IP, "Mozilla", "143.0", "AppleWebKit", "jane", "Zurich", "ZH", UUID, SECRET]) expect(dump, secret).not.toContain(secret);
  });

  it("separates visitors by address, browser and app, but not by tab", async () => {
    for (const more of [{}, {}, { headers: { "CF-Connecting-IP": "203.0.113.78" } }, { headers: { "User-Agent": SAFARI_IOS } }] as Post[]) await post({ page: "/" }, more);
    await post({ site: OTHER_KEY, page: "/" });
    expect(await rows("counts WHERE kind='hour' ORDER BY app", "app, count, visitors")).toEqual([
      { app: "other", count: 1, visitors: 1 },
      { app: "web", count: 4, visitors: 3 },
    ]);
    expect(new Set((await rows("seen")).map((r) => r.visitor)).size).toBe(4);
  });

  it("makes the marker from the day's salt and the secret, so that neither is enough", async () => {
    const value = (day: string, secret: string) => visitorValue(db, day, secret, "web", IP, CHROME),
      one = await value("2026-12-22", SECRET);
    expect(await value("2026-12-22", SECRET)).toBe(one);
    expect(await value("2026-12-22", `${SECRET}!`)).not.toBe(one);
    expect(await value("2026-12-23", SECRET)).not.toBe(one);
    // The new day's first message removed what was left of the day before.
    expect(await rows("visitor_salts", "day")).toEqual([{ day: "2026-12-23" }]);
    expect(await rows("seen")).toEqual([]);
  });

  it("counts pages without visitors when the secret or the address is missing, and says so", async () => {
    await post({ page: "/", source: "github.com", campaign: { name: "spring" } }, { secret: null });
    await post({ page: "/" }, { secret: "too short" });
    await post({ page: "/" }, { headers: { "CF-Connecting-IP": null } });
    await post({ kind: "time", seconds: 30 }, { secret: null });
    await post({ kind: "event", event: "signup" }, { secret: null });
    expect(await counts()).toEqual({
      "hour 10": [3, 0, 0, 0, 30],
      "page /": [3, 0, 0, 0, 0],
      // Only the page that says where from. "Direct" would be every later one.
      "source Referral/GitHub": [1, 0, 0, 0, 0],
      "campaign spring": [1, 0, 0, 0, 0],
      "country CH": [3, 0, 0, 0, 0],
      "client Chrome/Windows/Desktop": [3, 0, 0, 0, 0],
      "event signup": [1, 0, 0, 0, 0],
    });
    expect(await rows("seen")).toEqual([]);
    // Pages only, the first at once and the others within the next minute.
    expect(await refusals()).toEqual({ visitor: 1 });
    await post({ page: "/" }, { secret: null, at: "2026-12-22T10:01:00Z" });
    expect(await refusals()).toEqual({ visitor: 4 });
  });

  it("counts pages alone with the Pages only preset, and needs no secret for it", async () => {
    await use(presetPolicy("pages"));
    await post({ page: "/", source: "github.com", campaign: { source: "newsletter", name: "spring" } }, { secret: null });
    await post({ page: "/two" });
    // The campaign is off, so its source does not decide the channel either.
    expect(await counts()).toEqual({ "hour 10": [2, 0, 0, 0, 0], "page /": [1, 0, 0, 0, 0], "page /two": [1, 0, 0, 0, 0], "source Referral/GitHub": [1, 0, 0, 0, 0] });
    expect([await rows("seen"), await refusals()]).toEqual([[], {}]);
  });

  it("counts nothing without a yes where everything asks for one, and never says so", async () => {
    await use(presetPolicy("ask"));
    expect(await post({ page: "/" })).toBe(202);
    expect(await post({ kind: "time", seconds: 9 })).toBe(202);
    expect([await counts(), await rows("seen"), await refusals()]).toEqual([{}, [], {}]);
    await post({ page: "/", yes: 1 });
    expect(await counts()).toMatchObject({ "hour 10": [1, 1, 1, 0, 0], "page /": [1, 0, 1, 0, 0], "source Direct/Direct": [0, 1, 1, 0, 0] });
  });

  it("does not call a visit direct when the yes came on a later page", async () => {
    await use(presetPolicy("ask"));
    await post({ page: "/two", yes: 1, inside: true });
    const all = await counts();
    expect(all).toMatchObject({ "hour 10": [1, 1, 1, 0, 0], "page /two": [1, 0, 1, 0, 0] });
    expect(Object.keys(all).filter((key) => key.startsWith("source"))).toEqual([]);
  });

  it("counts what asks for a yes once per visit, from the first page that has it", async () => {
    const policy = { ...visitsPolicy, fields: { ...visitsPolicy.fields, country: "ask" as const, source: "ask" as const }, since: { country: 2, source: 3 } };
    await use(policy);
    const view = (page: string, more: Record<string, unknown> = {}, at = NOW) => post({ page, ...more }, { at });
    await view("/", { source: "github.com" });
    // An old yes does not cover it.
    await view("/a", { yes: 1 });
    expect(Object.keys(await counts()).filter((k) => /^(country|source)/.test(k))).toEqual([]);
    await view("/b", { yes: 2, source: "github.com" });
    await view("/c", { yes: 2, source: "github.com" });
    expect(await counts()).toMatchObject({ "hour 10": [4, 1, 1, 1, 0], "country CH": [0, 1, 1, 0, 0] });
    expect(Object.keys(await counts()).filter((k) => k.startsWith("source"))).toEqual([]);
    // The next visit begins with a yes to everything.
    for (const page of ["/", "/d"]) await view(page, { yes: 3, source: "github.com" }, "2026-12-22T12:00:00Z");
    expect(await counts()).toMatchObject({ "country CH": [0, 1, 2, 0, 0], "source Referral/GitHub": [0, 0, 1, 0, 0], "hour 12": [2, 0, 1, 1, 0] });
  });

  it("leaves out pages that send nothing and groups those that hold a name", async () => {
    await use({ ...visitsPolicy, skip: ["/admin/*"], group: ["/u/*"] });
    expect(await post({ page: "/admin/users" })).toBe(202);
    expect([await counts(), await refusals()]).toEqual([{}, {}]);
    await post({ page: "/u/jane" });
    expect(Object.keys(await counts())).toContain("page /u/*");
  });

  it("refuses events that are not listed, and never repeats what they said", async () => {
    for (const [event, value] of [["hunter2"], ["Sign up"], ["__proto__"]] as [string, string?][]) expect(await post({ kind: "event", event, value })).toBe(202);
    for (const [event, value] of [["signup", "jane"], ["export", "pdf"], ["export"]] as [string, string?][]) expect(await post({ kind: "event", event, value })).toBe(202);
    expect(await counts()).toEqual({});
    expect(await refusals()).toEqual({ event: 1, value: 1 });
    await post({ kind: "event", event: "hunter2" }, { at: "2026-12-22T10:01:00Z" });
    expect(await refusals()).toEqual({ event: 4, value: 1 });
    expect(JSON.stringify([await rows("apps"), await rows("refusals")])).not.toMatch(/hunter2|jane|pdf/);
  });

  it("names a hostname that is not registered, and answers like for an unknown key", async () => {
    const from = (Origin: string | null, more: Record<string, unknown> = {}, at?: string) => post({ page: "/", ...more }, { headers: { Origin }, ...(at && { at }) }),
      stored = async () => (await rows("apps WHERE id='web'", "refused_host, refused_at"))[0];
    for (const bad of ["https://www.app.example.com:8443", "https://app.example.com.evil.example", "https://example.org", "null", "http://203.0.113.9", null])
      expect(await from(bad), String(bad)).toBe(403);
    expect(await from("https://evil.example", { site: "gl_ffffffffffffffff" })).toBe(403);
    // The day alone: a time would say when somebody was there.
    expect(await stored()).toEqual({ refused_host: "www.app.example.com", refused_at: "2026-12-22" });
    expect(await refusals()).toEqual({ host: 1 });
    // The next write after a minute carries what was collected meanwhile.
    expect(await from("https://shop.example.net", {}, "2026-12-22T10:01:00Z")).toBe(403);
    expect([await refusals(), await stored()]).toEqual([{ host: 7 }, { refused_host: "shop.example.net", refused_at: "2026-12-22" }]);
    expect(await counts()).toEqual({});
    expect(await from("https://a.example.org")).toBe(202);
    expect(Object.keys(await counts())).toContain("hour 10");
  });

  it("says nothing about signals, bots, pauses and local pages", async () => {
    for (const headers of [{ "Sec-GPC": "1" }, { DNT: "1" }, { "User-Agent": "Mozilla/5.0 (compatible; Googlebot/2.1)" }, { Origin: "http://localhost:3000" }, { Origin: "http://app.local" }] as Record<string, string>[])
      expect(await post({ page: "/" }, { headers }), JSON.stringify(headers)).toBe(202);
    expect(await post({ page: "/", site: "gl_ffffffffffffffff" }, { headers: { Origin: "http://localhost" } })).toBe(202);
    // A bot on another site is not worth a line either.
    expect(await post({ page: "/" }, { headers: { Origin: "https://evil.example", "User-Agent": "curl/8.9.1" } })).toBe(403);
    await real.exec("UPDATE apps SET collecting=0");
    forget();
    expect(await post({ page: "/" })).toBe(202);
    expect([await counts(), await refusals(), (await rows("apps WHERE id='web'", "refused_host"))[0]]).toEqual([{}, {}, { refused_host: null }]);
    // An app that lists localhost does want those.
    await real.exec("UPDATE apps SET collecting=1");
    forget();
    expect(await post({ page: "/", site: OTHER_KEY }, { headers: { Origin: "http://localhost:3000" } })).toBe(202);
    expect(await counts()).toHaveProperty("hour 10");
  });

  it("does not read a message when the browser says no", async () => {
    const request = new Request("https://glimpse.test/t/event", { method: "POST", headers: { "Sec-GPC": "1" }, body: "x" });
    expect((await track(request, {} as never)).status).toBe(202);
    expect(request.bodyUsed).toBe(false);
  });

  it("counts malformed messages for a known key only, and refuses the former format", async () => {
    for (const raw of ["{", "[]", JSON.stringify({ v: 1, k: KEY, n: "pageview", u: `${site}/` }), JSON.stringify({ v: 2, site: "gl_ffffffffffffffff" })]) expect(await post({}, { raw })).toBe(400);
    expect(await refusals()).toEqual({});
    expect(await post({ page: "/?email=jane" })).toBe(400);
    expect(await refusals()).toEqual({ format: 1 });
    expect(await post({}, { raw: " ".repeat(BODY_LIMIT + 1) })).toBe(413);
  });

  it("stops at the daily limit and begins again the next day", async () => {
    await use({ ...visitsPolicy, limit: 100 });
    await real.exec("INSERT INTO counts(app,kind,day,value,count) VALUES('web','hour','2026-12-22','08',60),('web','event','2026-12-22','signup',38),('web','page','2026-12-22','/',60),('web','hour','2026-12-21','08',500)");
    expect(await post({ page: "/" })).toBe(202);
    expect(await post({ kind: "event", event: "signup" })).toBe(202);
    for (const message of [{ page: "/late" }, { kind: "event", event: "signup" }, { kind: "time", seconds: 30 }]) expect(await post(message)).toBe(202);
    expect(await counts()).toMatchObject({ "hour 10": [1, 1, 1, 1, 0], "event signup": [39, 0, 0, 0, 0] });
    expect(await counts()).not.toHaveProperty("page /late");
    expect(await refusals()).toEqual({ limit: 1 });
    await post({ page: "/" }, { at: "2026-12-23T00:00:00Z" });
    expect(await rows("counts WHERE day='2026-12-23' AND kind='hour'", "count")).toEqual([{ count: 1 }]);
  });

  it("follows a change of the policy at once, and a planned one from its time", async () => {
    await post({ page: "/one" });
    const save = (v: number, starts: string, policy: Policy) =>
      real.prepare("INSERT INTO policies(app,version,starts,notice,body,created_at) VALUES('web',?,?,0,?,'2026-12-22T10:00:00Z')").bind(v, Date.parse(starts) / 1000, JSON.stringify(policy)).run();
    await save(10, NOW, presetPolicy("none"));
    await save(11, "2026-12-23T00:00:00Z", visitsPolicy);
    await post({ page: "/two" }, { at: "2026-12-22T10:00:59Z" });
    await post({ page: "/three" }, { at: "2026-12-22T10:01:00Z" });
    await post({ page: "/four" }, { at: "2026-12-22T23:59:59Z" });
    await post({ page: "/five" }, { at: "2026-12-23T00:01:00Z" });
    expect((await rows("counts WHERE kind='page' ORDER BY day, value", "value")).map((r) => r.value)).toEqual(["/one", "/five"]);
  });

  it("begins a planned policy at midnight, also where the one before is still remembered", async () => {
    const next = { ...visitsPolicy, group: ["/u/*"] };
    await real.prepare("INSERT INTO policies(app,version,starts,notice,body,created_at) VALUES('web',10,?,0,?,'2026-12-22T10:00:00Z')").bind(Date.parse("2026-12-23") / 1000, JSON.stringify(next)).run();
    for (const at of ["2026-12-22T23:59:30Z", "2026-12-22T23:59:59.900Z", "2026-12-23T00:00:00Z", "2026-12-23T00:00:10Z"]) expect(await post({ page: "/u/jane" }, { at })).toBe(202);
    // Received before midnight but handled after others: it still belongs to the day before.
    expect(await post({ page: "/u/jane" }, { at: "2026-12-22T23:59:59.950Z" })).toBe(202);
    expect(await rows("counts WHERE kind='page' ORDER BY day", "day, value, count")).toEqual([
      { day: "2026-12-22", value: "/u/jane", count: 3 },
      { day: "2026-12-23", value: "/u/*", count: 2 },
    ]);
  });

  it("does not bring back what was deleted, whatever an isolate still remembers", async () => {
    const view = (page: string, at: string) => post({ page, source: "github.com" }, { at }),
      policy = { ...visitsPolicy, fields: { ...visitsPolicy.fields, page: "off" as const, source: "off" as const, visitor: "off" as const }, events: {} };
    await view("/private/jane", NOW);
    await post({ kind: "event", event: "signup" });
    const save = async (at: string) => {
      const request = new Request("https://glimpse.test/api/apps/web", {
        method: "POST",
        headers: { Origin: "https://glimpse.test", "Content-Type": "application/json" },
        body: JSON.stringify({ action: "policy", policy, version: 1, erase: ["page", "source", "visitor", "event:signup"] }),
      });
      // Through another isolate, which shares only the database.
      const other = { prepare: (sql: string) => real.prepare(sql), batch: (list: D1PreparedStatement[]) => real.batch(list) } as unknown as D1Database;
      const response = await appsApi(request, { DB: other }, new Date(at));
      expect(response.status, await response.text()).toBe(200);
    };
    await save("2026-12-22T10:00:20.500Z");
    // One was received before the change and is counted after it.
    for (const at of ["2026-12-22T10:00:20.100Z", "2026-12-22T10:00:19Z", "2026-12-22T10:00:50Z"]) {
      expect(await view("/private/jane", at)).toBe(202);
      expect(await post({ kind: "event", event: "signup" }, { at })).toBe(202);
      expect(await post({ kind: "time", seconds: 10 }, { at })).toBe(202);
    }
    expect(await counts()).toEqual({ "hour 10": [4, 0, 0, 0, 30], "country CH": [3, 0, 0, 0, 0], "client Chrome/Windows/Desktop": [3, 0, 0, 0, 0] });
    expect(await rows("seen")).toEqual([]);
  });

  it("tries again only when the policy changed, and then once", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    let fails = 0;
    const broken = (batch: (list: D1PreparedStatement[]) => Promise<unknown>) =>
      void (db = { prepare: (sql: string) => real.prepare(sql), batch: (list: D1PreparedStatement[]) => (list.length < 3 ? real.batch(list) : batch(list)) } as unknown as D1Database);
    broken(() => (fails++, Promise.reject(new Error("D1 down"))));
    expect([await post({ page: "/" }), fails]).toEqual([503, 1]);
    // A new version at every attempt.
    const newer = () => real.prepare("INSERT INTO policies(app,version,starts,notice,body,created_at) VALUES('web',?,0,0,?,'2026-12-01T00:00:00Z')").bind(++version, JSON.stringify(visitsPolicy)).run();
    fails = 0;
    broken(async (list) => (fails++, await newer(), real.batch(list)));
    expect([await post({ page: "/" }), fails, await counts()]).toEqual([503, 2, {}]);
    // Paused together with the change.
    broken(async (list) => (await newer(), await real.exec("UPDATE apps SET collecting=0"), real.batch(list)));
    expect([await post({ page: "/" }), await counts()]).toEqual([202, {}]);
    log.mockRestore();
  });

  it("does not take a flood of messages that the daily number leaves out", async () => {
    const waits = { ...visitsPolicy, limit: 100, fields: { ...visitsPolicy.fields, country: "ask" as const, visitor: "off" as const }, since: { country: 1 } };
    for (const [message, sum] of [[{ kind: "time", seconds: 30 }, "SUM(seconds)/30"], [{ page: "/", yes: 1, again: true }, "SUM(count)*(kind='country')"]] as const) {
      await use(waits);
      await real.exec("DELETE FROM counts");
      expect(await post({ page: "/" })).toBe(202);
      // Over more than a minute, so that the number is read again in between.
      for (let i = 0; i < 150; i++) expect(await post(message, { at: `2026-12-22T10:0${Math.floor(i / 60)}:${String(i % 60).padStart(2, "0")}Z` })).toBe(202);
      expect(await rows("counts GROUP BY kind HAVING n>1", `${sum} AS n`)).toEqual([{ n: 100 }]);
      expect(await refusals()).toHaveProperty("limit");
      // Pages and events are still counted, and the next day begins again.
      await post({ page: "/" }, { at: "2026-12-22T10:03:00Z" });
      expect((await counts())["hour 10"]![0]).toBe(2);
      await post(message, { at: "2026-12-23T00:00:00Z" });
      expect(await rows("counts WHERE day='2026-12-23'", "count(*) AS n")).toEqual([{ n: 1 }]);
    }
  }, 20_000); // More than 300 messages through D1, one after the other: over 5 seconds on a busy CI runner.

  it("does not call a visit direct when its origin came before the yes", async () => {
    await use({ ...visitsPolicy, fields: { ...visitsPolicy.fields, source: "ask" }, since: { source: 1 } });
    const sources = async () => Object.fromEntries(Object.entries(await counts()).filter(([key]) => key.startsWith("source")));
    // A tracker from before the repeated view: the yes comes with the next page.
    await post({ page: "/" });
    await post({ page: "/b", yes: 1 });
    expect(await sources()).toEqual({});
    // Known after all.
    await post({ page: "/", yes: undefined }, { headers: { "CF-Connecting-IP": "203.0.113.2" } });
    await post({ page: "/b", yes: 1, source: "github.com" }, { headers: { "CF-Connecting-IP": "203.0.113.2" } });
    // Direct from the start.
    await post({ page: "/", yes: 1 }, { headers: { "CF-Connecting-IP": "203.0.113.3" } });
    expect(await sources()).toEqual({ "source Referral/GitHub": [0, 1, 1, 0, 0], "source Direct/Direct": [0, 1, 1, 0, 0] });
  });

  it("notes a missing secret once for a page that is sent again", async () => {
    await use({ ...visitsPolicy, fields: { ...visitsPolicy.fields, country: "ask" }, since: { country: 1 } });
    await post({ page: "/" }, { secret: null });
    await post({ page: "/", yes: 1, again: true }, { secret: null });
    await post({ page: "/b", yes: 1 }, { secret: null, at: "2026-12-22T10:01:00Z" });
    expect(await refusals()).toEqual({ visitor: 2 });
    expect(await counts()).toMatchObject({ "hour 10": [2, 0, 0, 0, 0], "country CH": [2, 0, 0, 0, 0] });
  });

  it("shows visitors a hostname with a switch, and reads the history once a minute", async () => {
    let reads = 0;
    const page = async (at = NOW) => (await track(new Request(`https://glimpse.test/t/${KEY}`), { DB: db } as never, new Date(at))).text(),
      hosts = async (...list: string[]) => {
        await real.prepare("UPDATE apps SET hosts=? WHERE id='web'").bind(JSON.stringify(list)).run();
        forget();
        const { prepare } = db;
        db.prepare = (sql: string) => (/created_at FROM policies/.test(sql) && reads++, prepare(sql));
      };
    await hosts("localhost", "*.example.org", "app.example.com");
    const html = await page();
    expect(html).toContain("https://app.example.com/");
    expect(html).not.toContain("localhost");
    expect([await page("2026-12-22T10:00:59Z"), reads]).toEqual([html, 1]);
    await page("2026-12-22T10:01:00Z");
    expect(reads).toBe(2);
    await hosts("localhost", "*.example.org");
    expect(await page()).not.toContain("localhost");
  });

  it("collects nothing for an app without a policy, or with one it cannot read", async () => {
    await real.exec("DELETE FROM policies WHERE app='web'");
    forget();
    expect(await post({ page: "/" })).toBe(202);
    await real.exec("INSERT INTO policies(app,version,starts,notice,body,created_at) VALUES('web',1,0,0,'{\"v\":9}','2026-12-01T00:00:00Z')");
    forget();
    expect(await post({ page: "/" })).toBe(202);
    expect(await counts()).toEqual({});
  });

  it("records the day of an app's first total once", async () => {
    const first = async () => (await rows("apps WHERE id='web'", "first_day"))[0]!.first_day;
    // Nothing is counted by these.
    await post({ kind: "time", seconds: 9 });
    await post({ kind: "event", event: "nope" });
    expect(await first()).toBeNull();
    await post({ page: "/" });
    expect(await first()).toBe("2026-12-22");
    await real.exec("DELETE FROM counts");
    forget();
    await post({ page: "/" }, { at: "2026-12-24T10:00:00Z" });
    expect(await first()).toBe("2026-12-22");
  });

  it("adds nothing for an app that was deleted a moment ago", async () => {
    await post({ page: "/" });
    await real.exec("DELETE FROM apps WHERE id='web'");
    for (const message of [{ page: "/" }, { kind: "event", event: "signup" }, { kind: "time", seconds: 9 }, { kind: "event", event: "nope" }]) expect(await post(message)).toBe(202);
    for (const table of ["counts", "seen", "refusals"]) expect(await rows(table), table).toEqual([]);
  });

  it("answers the sender even when a refusal cannot be written", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    db = { prepare: (sql: string) => real.prepare(sql), batch: (list: D1PreparedStatement[]) => (list.length < 3 ? Promise.reject(new Error("D1 down")) : real.batch(list)) } as unknown as D1Database;
    expect(await post({ kind: "event", event: "nope" })).toBe(202);
    expect(log.mock.calls).toEqual([["Refusal not recorded: Error"]]);
    log.mockRestore();
  });

  it("never sends the database a value that it would refuse", async () => {
    // One refused row would undo the whole message, so nothing from outside may trip a CHECK.
    let seed = 11;
    // The high bits of a linear generator; its low ones repeat after a few steps.
    const random = (n: number) => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 12) % n,
      PARTS = ["%", "%4", "0", "%40", "%2540", "%253F", "%3f", "%23", "%2F", "%00", "%0a", "%C3%A9", "%E0%A4", "@", "＠", ";", "/", "//", ".", ":id", " ", "\u0000", "\u2028", "\ud83d", "\udf89", "🎉", "日本", "jane", "A", "7", "123456", "[id]", "'", "\"", "Other", "*", "\\", "?", "#", "-", "_", "key ", "token="],
      text = (max: number) => Array.from({ length: random(14) }, () => PARTS[random(PARTS.length)]).join("").slice(0, max),
      values = new Set<string>();
    for (let i = 0; i < 6000; i++) {
      const path = cleanPath(`/${text(999)}${i % 50 ? "" : "日".repeat(400)}`),
        from = acquisition({ source: `${text(50)}.example.net`, campaign: { source: text(100), medium: text(100), name: text(100) } }, []);
      expect(path, JSON.stringify(path)).toMatch(/^\/[^?#@]*$/u);
      for (const value of [from.source, from.campaign ?? ""]) expect(value, JSON.stringify(value)).not.toMatch(/@|\p{Cs}|\u0000/u);
      for (const row of [["page", path], ["source", `${from.channel}/${from.source}`], ...(from.campaign ? [["campaign", from.campaign]] : [])]) values.add(JSON.stringify(row));
    }
    const list = [...values];
    expect(list.length).toBeGreaterThan(5000);
    for (let i = 0; i < list.length; i += 1000)
      await real.prepare("INSERT INTO counts(app,kind,day,value) SELECT 'web', value->>0, '2026-12-22', value->>1 FROM json_each(?)").bind(`[${list.slice(i, i + 1000).join()}]`).run();
    // Some of them the whole way, as JSON.
    for (let i = 0; i < 60; i++) {
      const page = `/${text(999)}`.replace(/[?#]/g, "");
      expect(await post({ page, campaign: { source: text(100), medium: text(100), name: text(100) } }), JSON.stringify(page)).toBe(202);
    }
    expect(await counts()).toMatchObject({ "hour 10": [60, 1, 1, 1, 0] });
  }, 60000);
});

// A visitor who answers after their first page was sent. The browser then sends that page once more
// for what waited for the yes. Every mix of who is counted for what is played through the Worker,
// beside a visitor who does the same but said yes before they came: nobody may count for more.
describe("a yes after the first page", () => {
  const ITEMS = ["page", "source", "campaign", "country", "client", "visitor"] as const,
    ARRIVALS = ["source", "campaign", "country", "client"] as const;
  type Mix = Record<(typeof ITEMS)[number], Who>;
  // Only where something is sent before the answer and something waits for it is anything sent again.
  const mixes = Array.from({ length: 3 ** ITEMS.length }, (_, n) => Object.fromEntries(ITEMS.map((item, i) => [item, WHO[Math.floor(n / 3 ** i) % 3]!])) as Mix).filter(
    (mix) => ITEMS.some((item) => mix[item] === "all") && ITEMS.some((item) => mix[item] === "ask"),
  );
  const policyOf = (mix: Mix): Policy => ({
    ...presetPolicy("none"),
    fields: { ...mix, time: "all" },
    events: { signup: { who: "all", says: "Creates an account" } },
    since: Object.fromEntries(ITEMS.filter((item) => mix[item] === "ask").map((item) => [item, 1])),
  });
  const LINK: Arrival = { source: "github.com" },
    TAGGED: Arrival = { campaign: { source: "news", medium: "email", name: "launch" } };
  type Arrival = Pick<ViewMessage, "source" | "campaign">;
  type Act =
    /** A new document. Without an arrival it was opened from another page of the site, which says nothing. */
    | { at: number; load: string; from?: Arrival }
    /** Another page of the same document. */
    | { at: number; push: string }
    | { at: number; yes: true; twice?: boolean }
    | { at: number; event: string };
  interface Scenario {
    day: string;
    acts: Act[];
    /** Minutes after midnight. */
    start?: number;
    secret?: null;
    /** The visit is complete: exactly what an earlier yes would have given. */
    same?: boolean;
  }
  const scenarios: Record<string, Scenario> = {
    "and another page": { day: "2026-12-01", acts: [{ at: 0, load: "/", from: { ...LINK, ...TAGGED } }, { at: 2, yes: true }, { at: 3, load: "/b" }], same: true },
    "one page, from a campaign link": { day: "2026-12-02", acts: [{ at: 0, load: "/", from: TAGGED }, { at: 2, yes: true }], same: true },
    "one page, from nowhere known": { day: "2026-12-03", acts: [{ at: 0, load: "/", from: {} }, { at: 2, yes: true }], same: true },
    "after 40 minutes": { day: "2026-12-04", acts: [{ at: 0, load: "/", from: LINK }, { at: 40, yes: true }], same: true },
    "after 40 minutes, and another page": { day: "2026-12-05", acts: [{ at: 0, load: "/", from: LINK }, { at: 40, yes: true }, { at: 41, load: "/b" }] },
    "sent twice": { day: "2026-12-06", acts: [{ at: 0, load: "/", from: LINK }, { at: 2, yes: true, twice: true }, { at: 3, load: "/b" }], same: true },
    "after an event": { day: "2026-12-07", acts: [{ at: 0, load: "/", from: LINK }, { at: 1, event: "signup" }, { at: 2, yes: true }, { at: 3, load: "/b" }], same: true },
    "after an event, one page": { day: "2026-12-08", acts: [{ at: 0, load: "/", from: LINK }, { at: 1, event: "signup" }, { at: 2, yes: true }] },
    "without the secret": { day: "2026-12-09", acts: [{ at: 0, load: "/", from: { ...LINK, ...TAGGED } }, { at: 2, yes: true }, { at: 3, load: "/b" }], secret: null, same: true },
    "on the second page of a document": { day: "2026-12-10", acts: [{ at: 0, load: "/", from: LINK }, { at: 1, push: "/b" }, { at: 2, yes: true }, { at: 3, push: "/c" }] },
    "on a second document": { day: "2026-12-11", acts: [{ at: 0, load: "/", from: LINK }, { at: 1, load: "/b" }, { at: 2, yes: true }] },
    "after midnight": { day: "2026-12-12", start: 1438, acts: [{ at: 0, load: "/", from: LINK }, { at: 4, yes: true }, { at: 5, load: "/b" }] },
  };
  /** What the tracker sends: tracker/main.ts in short. `early`: the visitor said yes before. */
  function messages(policy: Policy, key: string, acts: Act[], early: boolean): [at: number, message: Message][] {
    const out: [number, Message][] = [];
    let yes = early ? 1 : undefined,
      arrival: Arrival = {},
      origin: Arrival & { inside?: true } = {},
      page = "",
      inside = false,
      told: number | undefined;
    const send = (at: number, part: Record<string, unknown>) => {
        const sent = accept(policy, JSON.parse(JSON.stringify({ v: 2, site: key, yes, ...part })) as Message);
        if (!sent.ok) return null;
        out.push([at, sent.message]);
        return sent.message;
      },
      view = (at: number, again?: true) => {
        const message = send(at, { kind: "view", page, ...origin, ...(again && arrival), again }) as ViewMessage | null;
        told = message?.yes;
        if (message?.source) delete origin.source;
        if (message?.campaign) delete origin.campaign;
        if (message) delete origin.inside;
      };
    for (const act of acts) {
      if ("event" in act) send(act.at, { kind: "event", event: act.event });
      else if ("yes" in act) {
        yes = 1;
        // Said before, there is no answer to send.
        if (told) continue;
        if (policy.fields.visitor === "ask" && inside && !arrival.source) origin.inside = true;
        view(act.at, true);
        if (act.twice) out.push([act.at, out.at(-1)![1]]);
      } else {
        if ("load" in act) {
          arrival = act.from ?? {};
          // The next document of the site: its referrer is the site itself.
          inside = !act.from;
          origin = { ...arrival };
        }
        page = "load" in act ? act.load : act.push;
        view(act.at);
      }
    }
    return out;
  }

  let db: D1Database;
  beforeAll(async () => {
    db = await sqliteD1();
    // For each mix the visitor of the test, and the one who said yes before.
    const all = mixes.flatMap((mix, i) => ["late", "early"].map((who) => ({ id: `${who}-${i}`, key: keyOf(who, i), policy: policyOf(mix) })));
    for (let i = 0; i < all.length; i += 100) {
      const part = JSON.stringify(all.slice(i, i + 100));
      await db.prepare("INSERT INTO apps(id,name,site_key,hosts,color,created_at) SELECT value->>'id', 'x', value->>'key', '[\"app.example.com\"]', 'blue', '2026-11-01T00:00:00Z' FROM json_each(?)").bind(part).run();
      await db.prepare("INSERT INTO policies(app,version,starts,notice,body,created_at) SELECT value->>'id', 1, 0, 1, value->'policy', '2026-11-01T00:00:00Z' FROM json_each(?)").bind(part).run();
    }
  });
  const keyOf = (who: string, i: number) => `gl_${(who === "late" ? "a" : "b") + String(i).padStart(15, "0")}`;

  it.each(Object.entries(scenarios))("%s", async (name, { day, acts, start = 600, secret = SECRET, same }) => {
    const queue = mixes.flatMap((mix, i) => {
      const policy = policyOf(mix);
      return [...messages(policy, keyOf("late", i), acts, false), ...messages(policy, keyOf("early", i), acts, true)];
    });
    for (const at of [...new Set(queue.map(([at]) => at))].sort((a, b) => a - b)) {
      const now = new Date(Date.parse(day) + (start + at) * 60_000),
        // The same message twice arrives one after the other.
        waves: Message[][] = [[], []];
      for (const [when, message] of queue) if (when === at) waves[+waves[0]!.some((other) => other.site === message.site)]!.push(message);
      for (const wave of waves)
        await Promise.all(
          wave.map(async (message) => {
            const request = new Request("https://glimpse.test/t/event", {
              method: "POST",
              headers: { Origin: "https://app.example.com", "User-Agent": CHROME, "CF-Connecting-IP": IP },
              body: JSON.stringify(message),
            });
            Object.defineProperty(request, "cf", { value: { country: "CH" } });
            expect((await track(request, { DB: db, ...(secret && { VISITOR_SECRET: secret }) } as never, now)).status).toBe(202);
          }),
        );
    }
    type Sum = { count: number; visitors: number; visits: number; engaged: number };
    const sums = new Map<string, Sum>();
    const { results } = await db
      .prepare("SELECT app, CASE value WHEN 'Direct/Direct' THEN 'direct' ELSE kind END AS kind, SUM(count) AS count, SUM(visitors) AS visitors, SUM(visits) AS visits, SUM(engaged) AS engaged FROM counts WHERE day BETWEEN ? AND ? GROUP BY 1, 2")
      .bind(day, start > 1400 ? "2026-12-13" : day)
      .all<Sum & { app: string; kind: string }>();
    for (const { app, kind, ...sum } of results) sums.set(`${app} ${kind}`, sum);
    const wrong: string[] = [];
    mixes.forEach((mix, i) => {
      const of = (who: string, kind: string) => sums.get(`${who}-${i} ${kind}`) ?? { count: 0, visitors: 0, visits: 0, engaged: 0 },
        both = (kind: string) => {
          const [late, early] = ["late", "early"].map((who) => {
            const sum = { ...of(who, kind) };
            if (kind === "source") for (const key of Object.keys(sum) as (keyof Sum)[]) sum[key] += of(who, "direct")[key];
            return sum;
          }) as [Sum, Sum];
          return { late, early };
        },
        check = (ok: boolean, what: string, kind: string) => ok || wrong.push(`${what} ${kind}: ${JSON.stringify([mix, both(kind)])}`);
      const { late: hour, early } = both("hour");
      check(hour.count === early.count, "views", "hour");
      check(both("event").late.count === both("event").early.count, "events", "event");
      // Without a marker nothing tells a repeated message from a second view, as for any other view.
      const repeated = (who: Who) => +(mix.visitor === "off" && who === "ask" && acts.some((act) => "yes" in act && act.twice)),
        pages = both("page").early.count + repeated(mix.page) - both("page").late.count;
      // A page from everyone is counted when it is seen, one that waits for a yes only with it.
      check(mix.page === "ask" && !same ? pages >= 0 : pages === 0, "pages", "page");
      for (const kind of ["hour", "page", ...ARRIVALS]) {
        const { late, early } = both(kind);
        for (const key of ["visits", "visitors", "engaged"] as const) {
          // Their visit begins with the answer, so the page a minute later belongs to it.
          if (key === "engaged" && mix.visitor === "ask" && ["after 40 minutes, and another page", "after midnight"].includes(name)) continue;
          check(same ? late[key] === early[key] : late[key] <= early[key], key, kind);
        }
      }
      // Views from before the yes, without the visitor, are in no visit. Otherwise nothing is counted by view.
      const before = mix.visitor === "ask" && secret ? acts.findIndex((act) => "yes" in act) : 0;
      for (const kind of ARRIVALS) check(both(kind).late.count <= both(kind).early.count + (mix[kind] === "all" ? before : repeated(mix[kind])), "counts", kind);
      // "Direct" only for whoever would have been direct with an earlier yes, but for one case: the
      // origin was in a campaign link that may not be read yet.
      const unread = mix.visitor === "all" && mix.source === "all" && mix.campaign === "ask" && acts.some((act) => "load" in act && act.from?.campaign && !act.from.source);
      check(of("late", "direct").visits <= of("early", "direct").visits || unread, "direct", "direct");
    });
    expect(wrong.slice(0, 5), `${wrong.length} wrong`).toEqual([]);
  }, 60000);
});

describe("public addresses", () => {
  const origin = "https://glimpse.test",
    site = "https://app.example.com",
    TRACKER = `(()=>{const s=${PLACEHOLDER};globalThis.x=s})()`;
  let mf: Miniflare, db: D1Database, asset = TRACKER;
  const assetRequests: { url: string; headers: Record<string, string> }[] = [];
  type Init = { method?: string; body?: string; headers?: Record<string, string>; cf?: Record<string, string>; worker?: string };
  // The first worker only routes by X-Worker, so each instance sees an ordinary request.
  const send = (path: string, { worker = "glimpse", ...init }: Init = {}) =>
    mf.dispatchFetch(`${origin}${path}`, { ...init, headers: { ...init.headers, "X-Worker": worker } } as never);
  const headers = (extra: Record<string, string> = {}) => ({
    Origin: site, "User-Agent": CHROME, "CF-Connecting-IP": IP, "Content-Type": "text/plain;charset=UTF-8", ...extra,
  });
  const view = async (extra: Record<string, string> = {}, worker = "glimpse", key = KEY) => {
    const response = await send("/t/event", { worker, method: "POST", headers: headers(extra), cf: { country: "CH" }, body: JSON.stringify({ v: 2, site: key, kind: "view", page: "/" }) });
    expect(await response.text()).toBe("");
    return response.status;
  };
  const hour = () => db.prepare("SELECT SUM(count) AS views, SUM(visitors) AS visitors FROM counts WHERE kind='hour'").first();
  /** A new key makes every isolate read the app again. */
  let keys = 0;
  const change = async (set: string) => {
    const key = `gl_${String(++keys).padStart(16, "0")}`;
    await db.exec(`UPDATE apps SET site_key='${key}', ${set} WHERE id='web'`);
    return key;
  };

  beforeAll(async () => {
    const bundle = await build({ entryPoints: ["src/index.ts"], bundle: true, write: false, format: "esm", platform: "neutral", external: ["cloudflare:workers"] });
    const worker = (name: string, database: string, extra: Record<string, unknown> = {}) => ({
      name,
      modules: true,
      script: bundle.outputFiles[0]!.text,
      compatibilityDate: "2026-10-15",
      compatibilityFlags: ["nodejs_compat"],
      d1Databases: { DB: database },
      bindings: { ACCESS_ISSUER: "https://test.cloudflareaccess.com", ACCESS_AUD: "dashboard", VISITOR_SECRET: SECRET },
      serviceBindings: {
        ASSETS: (request: { url: string; headers: Iterable<[string, string]> }) => {
          assetRequests.push({ url: request.url, headers: Object.fromEntries(request.headers) });
          return new Response(asset, { headers: { "Content-Type": "application/javascript", ETag: '"abc"' } });
        },
      },
      outboundService: () => new Response("{}"),
      ...extra,
    });
    mf = new Miniflare(
      convertV4MiniflareOptions({
        workers: [
          {
            name: "router",
            modules: true,
            script: `export default { fetch(request, env) { const r = new Request(request); r.headers.delete("X-Worker"); return env[request.headers.get("X-Worker")].fetch(r); } }`,
            compatibilityDate: "2026-10-15",
            serviceBindings: { glimpse: "glimpse", pending: "pending", limited: "limited", network: "network", busy: "busy" },
          },
          worker("glimpse", "db"),
          worker("pending", "pending-db"),
          // The limits need no secret.
          worker("limited", "db", { ratelimits: { INGEST_LIMIT: { namespace_id: "1", simple: { limit: 2, period: 60 } } }, bindings: {} }),
          worker("network", "db", { ratelimits: { NETWORK_LIMIT: { namespace_id: "2", simple: { limit: 2, period: 60 } } } }),
          worker("busy", "db", { ratelimits: { APP_LIMIT: { namespace_id: "3", simple: { limit: 2, period: 60 } } } }),
        ],
      } as never),
    );
    db = (await mf.getD1Database("DB", "glimpse")) as unknown as D1Database;
    await applyMigrations(db);
    await applyMigrations(await mf.getD1Database("DB", "pending"), MIGRATION_FILES.filter((f) => f < "0011"));
    const insert = "INSERT INTO apps(id,name,site_key,hosts,color,created_at) VALUES(?,?,?,?,?,'2026-12-01T00:00:00Z')";
    await db.prepare(insert).bind("web", "Web", KEY, '["app.example.com","*.example.org"]', "blue").run();
    await db.prepare(insert).bind("other", "Other", OTHER_KEY, '["app.example.com"]', "green").run();
    for (const id of ["web", "other"])
      await db.prepare("INSERT INTO policies(app,version,starts,notice,body,created_at) VALUES(?,1,0,0,?,'2026-12-01T00:00:00Z')").bind(id, JSON.stringify(visitsPolicy)).run();
  }, 30000);
  afterAll(() => mf?.dispose());
  beforeEach(async () => {
    await db.exec("DELETE FROM counts");
    await db.exec("DELETE FROM seen");
    asset = TRACKER;
  });

  it("opens only /t/ and keeps everything else behind Access", async () => {
    for (const path of ["/", "/t", "/api/apps", "/api/apps/web", "/api/analytics/report", "/api/stats", "/mcp", "/api/issues"])
      expect((await send(path, { headers: headers() })).status, path).toBe(401);
    expect((await send("/api/apps", { method: "POST", headers: headers({ Origin: origin, "Content-Type": "application/json" }), body: "{}" })).status).toBe(401);
    // The former addresses are gone, and nothing else is there.
    for (const path of ["/t/", "/t/script.js", "/t/forget", "/t/other", `/t/${KEY}.css`, `/t/${KEY}/`, `/t/${KEY}.js.js`, "/t/gl_FF112233445566AA"]) expect((await send(path)).status, path).toBe(404);
    for (const [path, method] of [["/t/event", "GET"], [`/t/${KEY}`, "POST"], [`/t/${KEY}.js`, "PUT"]] as const) expect((await send(path, { method })).status, path).toBe(405);
  });

  it("counts a view through the whole Worker", async () => {
    expect(await view()).toBe(202);
    expect(await view()).toBe(202);
    expect(await hour()).toEqual({ views: 2, visitors: 1 });
  });

  it("serves the script with the site's settings, and passes no visitor headers on", async () => {
    assetRequests.length = 0;
    const response = await send(`/t/${KEY}.js?v=1`, { headers: headers({ Cookie: "a=b" }) }),
      body = await response.text();
    expect(response.status).toBe(200);
    expect(body).toBe(TRACKER.replace(PLACEHOLDER, JSON.stringify(siteConfig({ siteKey: KEY, hosts: ["app.example.com"], collecting: true, policy: visitsPolicy }))));
    expect(body).toContain('"on":true');
    expect(Object.fromEntries(response.headers)).toMatchObject({
      "content-type": "text/javascript; charset=utf-8", "cache-control": "public, max-age=600", "access-control-allow-origin": "*",
      "cross-origin-resource-policy": "cross-origin", "x-content-type-options": "nosniff", etag: expect.stringMatching(/^"[0-9a-f]{32}"$/),
    });
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(assetRequests.map((r) => r.url)).toEqual([`${origin}/t/script.js`]);
    expect(JSON.stringify(assetRequests[0]!.headers)).not.toMatch(/203\.0\.113|Chrome|a=b|example\.com/);
    const etag = response.headers.get("etag")!,
      head = await send(`/t/${KEY}.js`, { method: "HEAD" });
    expect([head.status, head.headers.get("etag"), await head.text()]).toEqual([200, etag, ""]);
    for (const match of [etag, `W/${etag}`, `"x", ${etag}`]) expect((await send(`/t/${KEY}.js`, { headers: { "If-None-Match": match } })).status, match).toBe(304);
    // Another site has other settings, so another tag.
    expect((await send(`/t/${OTHER_KEY}.js`, { headers: { "If-None-Match": etag } })).status).toBe(200);
    expect((await send("/t/gl_ffffffffffffffff.js")).status).toBe(404);
  });

  it("switches the script off, but still serves it, when nothing is collected", async () => {
    const on = async (key: string) => (await (await send(`/t/${key}.js`)).text()).includes('"on":true');
    try {
      expect(await on(await change("collecting=1"))).toBe(true);
      expect(await on(await change("collecting=0"))).toBe(false);
      expect(await on(await change("collecting=1, hosts='[]'"))).toBe(false);
      await db.exec("UPDATE policies SET version=2 WHERE app='web'");
      expect(await on(await change(`hosts='["app.example.com"]'`))).toBe(true);
      await db.prepare("INSERT INTO policies(app,version,starts,notice,body,created_at) VALUES('web',3,0,0,?,'')").bind(JSON.stringify(presetPolicy("none"))).run();
      expect(await on(await change("collecting=1"))).toBe(false);
    } finally {
      await db.exec("DELETE FROM policies WHERE app='web' AND version=3");
      await db.exec(`UPDATE apps SET site_key='${KEY}', collecting=1, hosts='["app.example.com","*.example.org"]' WHERE id='web'`);
    }
  });

  it("does not serve a script without a place for the settings", async () => {
    asset = "former script";
    expect((await send(`/t/${KEY}.js`)).status).toBe(503);
  });

  it("shows what a site collects on a page that can run nothing", async () => {
    const response = await send(`/t/${KEY}`),
      html = await response.text();
    expect(response.status, html).toBe(200);
    expect(html).toMatch(/^<!doctype html>/i);
    expect(html).toContain("app.example.com");
    expect(Object.fromEntries(response.headers)).toMatchObject({
      "content-type": "text/html; charset=utf-8", "content-security-policy": NOTICE_CSP, "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff", "x-robots-tag": "noindex", "cache-control": "public, max-age=600",
    });
    expect(await (await send(`/t/${KEY}`, { method: "HEAD" })).text()).toBe("");
    expect((await send("/t/gl_ffffffffffffffff")).status).toBe(404);
    try {
      expect((await send(`/t/${await change("hosts='[]'")}`)).status).toBe(404);
    } finally {
      await db.exec(`UPDATE apps SET site_key='${KEY}', hosts='["app.example.com","*.example.org"]' WHERE id='web'`);
    }
  });

  it("refuses everything for a while when the migration is pending", async () => {
    for (const init of [{ path: "/t/event", method: "POST", body: "{}" }, { path: `/t/${KEY}.js` }, { path: `/t/${KEY}` }]) {
      const { path, ...rest } = init,
        response = await send(path, { worker: "pending", headers: headers(), ...rest });
      expect([response.status, response.headers.get("retry-after")], path).toEqual([503, "300"]);
    }
  });

  it("answers preflights", async () => {
    const response = await send("/t/event", { method: "OPTIONS", headers: headers({ "Access-Control-Request-Method": "POST" }) });
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("access-control-allow-credentials")).toBeNull();
  });

  it("limits one network whatever its user agent", async () => {
    const flood = (i: number, ip: string) => view({ "User-Agent": `${CHROME} v${i}`, "CF-Connecting-IP": ip }, "network");
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) statuses.push(await flood(i, "2001:db8:1:2::1"));
    expect(statuses).toEqual([202, 202, 429, 429]);
    expect(await flood(5, "2001:db8:1:2:ffff::9")).toBe(429);
    expect(await flood(6, "2001:db8:1:3::1")).toBe(202);
    expect(await hour()).toMatchObject({ views: 3 });
    expect(["203.0.113.7", "::ffff:203.0.113.7", "2001:0DB8::1", "2001:db8:0:0:1:2:3:4", "::1"].map(network)).toEqual(["203.0.113.7", "203.0.113.7", "2001:db8:0:0", "2001:db8:0:0", "0:0:0:0"]);
  });

  it("limits one app without affecting the others", async () => {
    const from = (n: number, key = KEY) => view({ "CF-Connecting-IP": `203.0.113.${n}` }, "busy", key);
    expect([await from(1), await from(2), await from(3), await from(4, OTHER_KEY)]).toEqual([202, 202, 429, 202]);
  });

  it("limits a runaway browser by a hashed value, also without the secret", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) statuses.push(await view({ "CF-Connecting-IP": "203.0.113.200" }, "limited"));
    expect(statuses).toEqual([202, 202, 429, 429]);
    expect(await view({ "CF-Connecting-IP": "203.0.113.201" }, "limited")).toBe(202);
    expect(await hour()).toEqual({ views: 3, visitors: 0 });
  });

  it("configures every limit for Production and Preview, each with its own counters", () => {
    type Limit = { name: string; namespace_id: string; simple: { limit: number; period: number } };
    const config = readJsonConfig("wrangler.jsonc") as unknown as { ratelimits: Limit[]; previews: { ratelimits: Limit[] } },
      both = [...config.ratelimits, ...config.previews.ratelimits];
    expect(config.ratelimits.map((l) => l.name)).toEqual(["INGEST_LIMIT", "NETWORK_LIMIT", "APP_LIMIT"]);
    expect(config.previews.ratelimits.map(({ name, simple }) => ({ name, simple }))).toEqual(config.ratelimits.map(({ name, simple }) => ({ name, simple })));
    expect(new Set(both.map((l) => l.namespace_id)).size).toBe(6);
  });
});
