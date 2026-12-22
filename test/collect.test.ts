import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { runInNewContext } from "node:vm";
import { build } from "esbuild";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { acquisition } from "../src/analytics/acquisition";
import { isBot, parseAgent } from "../src/analytics/agent";
import { track } from "../src/analytics/collect";
import { CONSENT_VERSION } from "../src/analytics/contract";
import { hostMatches, normalizeHost } from "../src/analytics/hosts";
import { cleanPath } from "../src/analytics/paths";
import { cleanText, isCredentialName } from "../src/analytics/text";
import { network } from "../src/analytics/visitor";
import { readJsonConfig } from "./json-config";
import { cleanProps, parseEvent } from "../src/analytics/payload";
import { applyMigrations, MIGRATION_FILES } from "./d1-migrations";

const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36",
  SAFARI_IOS = "Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1";
const KEY = "gl_00112233445566aa",
  PLAIN = "gl_00112233445566bb",
  PERSON = "3f2a9c1e-1b2c-4d5e-8f90-123456789abc",
  OTHER = "4f2a9c1e-1b2c-4d5e-8f90-123456789abc",
  IP = "203.0.113.77";

// The longest things the real script can send: the longest hostname with a port, a path and campaign
// fields it has to cut, and details whose text grows most in JSON.
const LONGEST_HOST = `${["a", "b", "c"].map((c) => c.repeat(63)).join(".")}.${"d".repeat(49)}.example.org:65535`,
  LONG_TAG = "日".repeat(100);
/** The bodies the tracker sends for a custom event and then a pageview on such a page. */
function longestBodies(hash: boolean, value = "\ud83d"): string[] {
  const bodies: string[] = [],
    query = new URLSearchParams({ utm_source: `${"日".repeat(99)}🎉`, utm_medium: LONG_TAG, utm_campaign: `${LONG_TAG} and more`, ref: LONG_TAG, source: LONG_TAG, other: LONG_TAG }),
    // The cut falls inside an emoji. Browsers encode the hash, but the script does not rely on it.
    route = `${"日".repeat(998)}🎉${"x".repeat(500)}`,
    location = { protocol: "https:", host: LONGEST_HOST, hostname: LONGEST_HOST.split(":")[0], search: `?${query}`, pathname: hash ? "/" : `/${encodeURIComponent("日".repeat(998))}`, hash: hash ? `#/${route}` : "" };
  const page: Record<string, unknown> = {
    location,
    navigator: { language: "deu-abcdefgh-abcdefgh-abcdefgh" },
    innerWidth: 1280,
    document: { currentScript: { src: "https://glimpse.test/t/script.js", dataset: { site: KEY, manual: "", version: "1".repeat(50), ...(hash && { hash: "" }) } }, referrer: `https://${LONGEST_HOST}/`, addEventListener() {} },
    addEventListener() {},
    setInterval() {},
    localStorage: { getItem: () => JSON.stringify({ c: CONSENT_VERSION, id: PERSON }) },
    fetch: (_url: URL, init: { body: string }) => (bodies.push(init.body), Promise.resolve({ ok: true })),
    URL,
    URLSearchParams,
  };
  page.window = page;
  runInNewContext(readFileSync("public/t/script.js", "utf8"), page);
  const glimpse = page.glimpse as (name: string, props?: Record<string, string>) => void,
    props = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`${"k".repeat(38)}${10 + i}`, value.repeat(200)]));
  glimpse("\ud83d".repeat(80), props);
  glimpse("pageview", props);
  return bodies;
}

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
      [`/p/${PERSON}/edit`, "/p/:id/edit"],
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
    ])
      expect(cleanPath(path!), path).toBe(clean);
    expect(cleanPath("/word".repeat(200))).toHaveLength(300);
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
      ["OnboardingWizardCompletedStep", "OnboardingWizardCompletedStep"],
      [`${"%25".repeat(300)}40`, `${"%25".repeat(300)}40`.slice(0, 59) + "…"],
    ])
      expect(cleanText(text!, 60), text).toBe(clean);
  });
  it("ends the text at a word of more than 1000 characters", () => {
    expect(cleanText(`go ${"a.".repeat(600)} password hunter2`, 60)).toBe("go [id]");
  });
  it("replaces identifiers in property text", () => {
    for (const id of [["sk", "live", "51Habcdefghijklmnop"].join("_"), "AKIAIOSFODNN7EXAMPLE", "abcDEF123ghiJKL456mnoPQR", "user1234567", PERSON, "12345"])
      expect(cleanText(`for ${id} only`, 120, true), id).toBe("for [id] only");
    for (const words of ["step", "1.4.0-beta", "2026-12-22", "/docs/getting-started", "1920x1080", "Export as STEP (AP214)"]) expect(cleanText(words, 120, true)).toBe(words);
  });
  it("keeps ordinary names with a word such as password, token or key", () => {
    const names = [
      "Password reset", "Password changed", "Token created", "Token revoked", "Key pressed", "Auth success", "Auth failed", "Secret found", "API key created",
      "API key deleted", "key accounts", "key accounts-2026", "key accounts-q4", "key 2", "Token v2", "Token v1.2.3", "Key F5", "Key Ctrl+S", "Key ArrowLeft",
      "Auth GitHub", "Auth GitHubHTTPS", "Auth JavaScript", "KEY CONFIGURATION", "Token $SOL", "key OpenStreetMap", "Password reset: step 2", "Password reset!", "password token key", "Key größer", "Token создан",
      "Key 2026年12月の設定", "key caf%C3%A9", "Token %D1%81%D0%BE%D0%B7%D0%B4%D0%B0%D0%BD", "Password%20reset",
    ];
    for (const strict of [false, true]) {
      for (const name of names) expect(cleanText(name, 60, strict), name).toBe(name);
      expect(new Set(names.map((name) => cleanText(name, 60, strict))).size).toBe(names.length);
    }
    // INSTALL.md and PRIVACY.md name these limits: nothing tells such secrets from words.
    for (const missed of ["password letmein", "password letmein!", "password Summer-2024", "password 8245", "password 14-02-1987", "token qwzxkvbnmasdfghj", "key OVYZF-WXSCN-CJWGB"])
      expect(cleanText(missed, 60, true), missed).toBe(missed);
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
      [`Token created ${PERSON}`, "Token created [id]"],
      ["key concepts/3f2a9c1e1b2c4d5e8f90", "[secret]"],
    ])
      for (const strict of [false, true]) expect(cleanText(text!, 60, strict), text).toBe(clean);
    expect(cleanProps({ note: "password hunter2", step: "Password reset" })).toBe('{"note":"[secret]","step":"Password reset"}');
  });
  it("cleans long hostile text quickly", () => {
    for (const part of ["key ", "key  ", "password token ", "key=", "key a1", "key%20", "token abcDEF ", "key $a", "Aa", "a-", "1.", `${"a.".repeat(490)} `]) {
      const text = part.repeat(16384 / part.length),
        start = performance.now();
      cleanText(text, 100, true);
      cleanPath(`/${text}`);
      expect(performance.now() - start, part).toBeLessThan(250);
    }
  });
  it("recognises property names that suggest a credential", () => {
    for (const name of [
      "secretKey", "secret_key", "accessKey", "access_key", "accesskey", "signingKey", "encryptionKey", "APIKey", "tokens", "authToken", "credentials",
      "passcode", "session", "session_id", "sessionId", "cookie", "jwt", "auth", "password", "token", "key", "apiKey", "privateKey", "client_secret",
    ])
      expect(isCredentialName(name), name).toBe(true);
    for (const name of ["plan", "keyboard", "hotkeys", "passed", "author", "format", "seconds", "monkey", "tokenizer"]) expect(isCredentialName(name), name).toBe(false);
  });
});

describe("acquisition", () => {
  const from = (query: string, referrer?: string) =>
    acquisition(new URL(`https://app.example.com/${query}`), referrer, ["app.example.com", "*.example.com"]);
  it("maps referrers and campaign fields to a source and a channel", () => {
    const cases: [string, string | undefined, string, string][] = [
      ["", undefined, "Direct", "Direct"],
      ["", "https://www.google.co.uk/", "Google", "Organic search"],
      ["", "https://mail.google.com/", "Gmail", "Email"],
      ["", "https://duckduckgo.com/", "DuckDuckGo", "Organic search"],
      ["", "https://old.reddit.com/", "Reddit", "Organic social"],
      ["", "https://news.ycombinator.com/", "Hacker News", "Organic social"],
      ["", "https://t.co/", "X", "Organic social"],
      ["", "https://github.com/", "GitHub", "Referral"],
      ["", "https://chatgpt.com/", "ChatGPT", "AI assistant"],
      ["", "https://claude.ai/", "Claude", "AI assistant"],
      ["", "https://www.perplexity.ai/", "Perplexity", "AI assistant"],
      ["", "https://www.blog.example.net/", "blog.example.net", "Referral"],
      ["", "https://notgoogle.com.example.net/", "notgoogle.com.example.net", "Referral"],
      ["", "android-app://com.google.android.gm/", "Gmail", "Email"],
      ["", "https://app.example.com/", "Direct", "Direct"],
      ["", "https://docs.example.com/", "Direct", "Direct"],
      ["", "http://192.168.1.10/", "Direct", "Direct"],
      ["?utm_source=google&utm_medium=cpc", undefined, "Google", "Paid search"],
      ["?utm_source=facebook&utm_medium=paid-social", undefined, "Facebook", "Paid"],
      ["?utm_source=launch&utm_medium=email", undefined, "launch", "Email"],
      ["?utm_source=newsletter", undefined, "newsletter", "Email"],
      ["?ref=producthunt.com", undefined, "Product Hunt", "Referral"],
      ["?ref=aB3dE9xYz1Q", undefined, "Direct", "Direct"],
      ["?source=jane@example.com", undefined, "Direct", "Direct"],
      ["?utm_source=reddit", "https://github.com/", "Reddit", "Organic social"],
    ];
    for (const [query, referrer, source, channel] of cases)
      expect(from(query, referrer), `${query} ${referrer}`).toMatchObject({ source, channel });
    expect(from("?utm_source=x&utm_medium=Social&utm_campaign=Hello%20jane@example.com", "https://www.github.com/a?b=c")).toEqual({
      source: "X",
      channel: "Organic social",
      referrer: "github.com",
      medium: "social",
      campaign: "Hello [email]",
    });
    expect(from(`?utm_campaign=${"word ".repeat(60)}`).campaign).toHaveLength(100);
    expect(from("?utm_source=jane%2540example.com&utm_medium=a@b%C3%BCcher.example&utm_campaign=jane@b%C3%BCcher.example")).toMatchObject({ source: "[email]", medium: "[email]", campaign: "[email]" });
    expect(from("?ref=jane%2540example.com").source).toBe("Direct");
  });
});

describe("payload validation", () => {
  const good = { v: 1, k: KEY, n: "pageview", u: "https://app.example.com/" },
    detail = { c: 1, id: PERSON };
  const parses = (value: unknown) => parseEvent(JSON.stringify(value)) !== null;
  it("accepts documented fields only", () => {
    for (const ok of [
      good,
      { ...good, n: "Sign up ✓", r: "https://github.com" },
      { ...good, d: { ...detail, l: "de-CH", s: "lg", a: "1.4.0 (beta)", p: { plan: "pro", seats: 3, trial: false } } },
    ])
      expect(parses(ok)).toBe(true);
    for (const bad of [
      null,
      [],
      "x",
      { ...good, v: 2 },
      { ...good, extra: 1 },
      { ...good, k: "gl_nope" },
      { ...good, k: undefined },
      { ...good, n: "" },
      { ...good, n: "  " },
      { ...good, n: "x".repeat(61) },
      { ...good, n: "a\nb" },
      { ...good, u: "/relative" },
      { ...good, r: "nonsense" },
      { ...good, p: { plan: "pro" } },
      { ...good, d: null },
      { ...good, d: { c: 1 } },
      { ...good, d: { ...detail, email: "a" } },
      { ...good, d: { ...detail, id: "jane@example.com" } },
      { ...good, d: { ...detail, s: "1920" } },
      { ...good, d: { ...detail, l: "de_CH; x" } },
      { ...good, d: { ...detail, p: { "a b": 1 } } },
      { ...good, d: { ...detail, p: { a: { b: 1 } } } },
      { ...good, d: { ...detail, p: { a: null } } },
      { ...good, d: { ...detail, p: { a: "x".repeat(121) } } },
      { ...good, d: { ...detail, p: Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`k${i}`, i])) } },
    ])
      expect(parses(bad), JSON.stringify(bad)).toBe(false);
    expect(parseEvent("{")).toBeNull();
    expect(parseEvent(`{"v":1,"k":"${KEY}","n":"a","u":"https://a.example/","d":{"c":1,"id":"${PERSON}","p":{"a":1e999}}}`)).toBeNull();
  });
  it("accepts the longest event the tracker can send, and little more", () => {
    for (const hash of [false, true])
      // A control character and half an emoji both take six bytes in JSON.
      for (const value of ["\u0001", "\ud83d"])
        for (const body of longestBodies(hash, value)) {
          const event = parseEvent(body)!;
          expect(event, `${hash} ${body.length}`).not.toBeNull();
          expect(event.page.searchParams.get("utm_campaign")).toBe(LONG_TAG);
          expect(event.page.searchParams.get("source")).toBe(LONG_TAG);
          expect(event.page.searchParams.get("utm_source")).toBe(`${"日".repeat(99)}\ufffd`);
        }
    // The cleaning of a path or field takes longer than its length suggests, so each has its own limit.
    const url = (path: number, tag: number) => ({ ...good, u: `${good.u}${"a".repeat(path)}?utm_campaign=${"b".repeat(tag)}` });
    expect(parses(url(1000, 100))).toBe(true);
    expect(parses(url(1400, 100))).toBe(false);
    expect(parses(url(1000, 101))).toBe(false);
    expect(parses({ ...good, u: `https:\\\\app.example.com\\${"a".repeat(1400)}` })).toBe(false);
    expect(parses({ ...good, u: `${good.u}?x=${"a".repeat(6200)}` })).toBe(false);
  });
  it("scrubs property text and drops credentials", () => {
    expect(JSON.parse(cleanProps({ note: "mail jane@example.com", plan: "pro", seats: 3, password: "hunter2", empty: " " })!)).toEqual({
      note: "mail [email]",
      plan: "pro",
      seats: 3,
    });
    expect(cleanProps({})).toBeNull();
  });
});

describe("tracking service", () => {
  const origin = "https://glimpse.test",
    site = "https://app.example.com",
    today = new Date().toISOString().slice(0, 10);
  let mf: Miniflare, db: Awaited<ReturnType<Miniflare["getD1Database"]>>;
  const assetRequests: { url: string; headers: Record<string, string> }[] = [];
  type Init = { method?: string; body?: string; headers?: Record<string, string>; cf?: Record<string, string>; worker?: string };
  // The first worker only routes by X-Worker, so each instance sees an ordinary request.
  const send = (path: string, { worker = "glimpse", ...init }: Init) =>
    mf.dispatchFetch(`${origin}${path}`, { ...init, headers: { ...init.headers, "X-Worker": worker } } as never);
  const headers = (extra: Record<string, string> = {}) => ({
    Origin: site,
    "User-Agent": CHROME,
    "CF-Connecting-IP": IP,
    "Content-Type": "text/plain;charset=UTF-8",
    ...extra,
  });
  const event = async (fields: Record<string, unknown> = {}, extra: Record<string, string> = {}, init: Partial<Init> = {}) => {
    const response = await send("/t/event", {
      method: "POST",
      headers: headers(extra),
      cf: { country: "CH", regionCode: "ZH", city: "Zurich", postalCode: "8001" },
      body: JSON.stringify({ v: 1, k: KEY, n: "pageview", u: `${site}/`, ...fields }),
      ...init,
    });
    expect(await response.text()).toBe("");
    return response.status;
  };
  const forget = async (fields: Record<string, unknown> = {}, extra: Record<string, string> = {}) =>
    (await send("/t/forget", { method: "POST", headers: headers(extra), body: JSON.stringify({ v: 1, k: KEY, id: PERSON, ...fields }) })).status;
  const all = async (sql: string) => (await db.prepare(sql).all<Record<string, unknown>>()).results;
  const visits = () => all("SELECT * FROM visits ORDER BY started, id"),
    events = () => all("SELECT * FROM events ORDER BY id");
  const d = (extra: Record<string, unknown> = {}) => ({ c: CONSENT_VERSION, id: PERSON, ...extra });

  beforeAll(async () => {
    const bundle = await build({ entryPoints: ["src/index.ts"], bundle: true, write: false, format: "esm", platform: "neutral", external: ["cloudflare:workers"] });
    const worker = (name: string, database: string, extra: Record<string, unknown> = {}) => ({
      name,
      modules: true,
      script: bundle.outputFiles[0]!.text,
      compatibilityDate: "2026-10-15",
      compatibilityFlags: ["nodejs_compat"],
      d1Databases: { DB: database },
      bindings: { ACCESS_ISSUER: "https://test.cloudflareaccess.com", ACCESS_AUD: "dashboard" },
      serviceBindings: {
        ASSETS: (request: { url: string; headers: Iterable<[string, string]> }) => {
          assetRequests.push({ url: request.url, headers: Object.fromEntries(request.headers) });
          return new Response(readFileSync("public/t/script.js", "utf8"), { headers: { "Content-Type": "application/javascript", ETag: '"abc"' } });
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
          worker("limited", "db", { ratelimits: { INGEST_LIMIT: { namespace_id: "1", simple: { limit: 2, period: 60 } } } }),
          worker("network", "db", { ratelimits: { NETWORK_LIMIT: { namespace_id: "2", simple: { limit: 2, period: 60 } } } }),
          worker("busy", "db", { ratelimits: { APP_LIMIT: { namespace_id: "3", simple: { limit: 2, period: 60 } } } }),
        ],
      } as never),
    );
    db = await mf.getD1Database("DB", "glimpse");
    await applyMigrations(db);
    await applyMigrations(await mf.getD1Database("DB", "pending"), MIGRATION_FILES.filter((f) => !["0008_web_analytics.sql", "0009_first_visit.sql"].includes(f)));
    const insert = "INSERT INTO apps(id,name,site_key,hosts,color,detailed,created_at) VALUES(?,?,?,?,?,?,?)";
    await db.prepare(insert).bind("web", "Web", KEY, '["app.example.com","*.example.org"]', "blue", 1, "2026-12-01T00:00:00Z").run();
    await db.prepare(insert).bind("plain", "Plain", PLAIN, '["app.example.com","localhost"]', "green", 0, "2026-12-01T00:00:00Z").run();
  }, 30000);
  afterAll(() => mf?.dispose());
  beforeEach(async () => {
    await db.exec("DELETE FROM events");
    await db.exec("DELETE FROM visits");
    await db.exec("DELETE FROM erased");
    await db.exec("UPDATE apps SET collecting=1");
  });

  it("opens only /t/ and keeps everything else behind Access", async () => {
    for (const path of ["/", "/t", "/api/apps", "/api/apps/web", "/api/analytics/report", "/api/stats", "/mcp", "/api/issues"])
      expect((await send(path, { headers: headers() })).status, path).toBe(401);
    expect((await send("/api/apps", { method: "POST", headers: headers({ Origin: origin, "Content-Type": "application/json" }), body: "{}" })).status).toBe(401);
    expect((await send("/t/other", {})).status).toBe(404);
    expect((await send("/t/event", {})).status).toBe(405);
  });

  it("serves the script publicly without passing visitor headers to the asset binding", async () => {
    assetRequests.length = 0;
    const response = await send("/t/script.js?v=1", { headers: headers({ Cookie: "a=b" }) });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(readFileSync("public/t/script.js", "utf8"));
    expect(response.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("public, max-age=3600");
    expect(response.headers.get("cross-origin-resource-policy")).toBe("cross-origin");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(assetRequests).toHaveLength(1);
    expect(assetRequests[0]!.url).toBe(`${origin}/t/script.js`);
    expect(JSON.stringify(assetRequests[0]!.headers)).not.toMatch(/203\.0\.113|Chrome|a=b|example\.com/);
    const head = await send("/t/script.js", { method: "HEAD" });
    expect([head.status, await head.text()]).toEqual([200, ""]);
    expect((await send("/t/script.js", { headers: { "If-None-Match": '"abc"' } })).status).toBe(304);
    expect((await send("/t/script.js", { method: "POST", body: "x" })).status).toBe(405);
  });

  it("keeps the script working and refuses events while the migration is pending", async () => {
    expect((await send("/t/script.js", { worker: "pending" })).status).toBe(200);
    const response = await send("/t/event", { worker: "pending", method: "POST", headers: headers(), body: "{}" });
    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("300");
  });

  it("answers preflights", async () => {
    const response = await send("/t/event", { method: "OPTIONS", headers: headers({ "Access-Control-Request-Method": "POST" }) });
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("access-control-allow-credentials")).toBeNull();
  });

  it("stores a basic visit without the address, the user agent or the full URL", async () => {
    expect(await event({ u: `${site}/docs/${PERSON}?email=jane@example.com&utm_campaign=spring&secret=hunter2#frag`, r: "https://www.google.com/search?q=private" })).toBe(202);
    expect(await event({ n: "Signup", u: `${site}/done` })).toBe(202);
    const [visit, ...more] = await visits();
    expect(more).toEqual([]);
    expect(visit).toMatchObject({
      app: "web", day: today, pageviews: 1, events: 1, entry: "/docs/:id", exit: "/docs/:id", channel: "Organic search", source: "Google",
      referrer: "google.com", medium: null, campaign: "spring", country: "CH", browser: "Chrome", os: "Windows", device: "Desktop", detailed: 0,
      person: null, language: null, screen: null, version: null, region: null,
    });
    expect(visit!.visitor).toMatch(/^[0-9a-f]{32}$/);
    const rows = await events();
    expect(rows.map((r) => [r.name, r.path])).toEqual([["pageview", "/docs/:id"], ["Signup", "/done"]]);
    for (const row of rows) expect(row).toMatchObject({ visit: visit!.id, visitor: visit!.visitor, detailed: 0, at: null, props: null, person: null });
    // The whole database, every table and column.
    const tables = (await all("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE '\\_cf%' ESCAPE '\\' AND name NOT LIKE 'sqlite%'")).map((t) => t.name);
    let dump = "";
    for (const table of tables) dump += JSON.stringify(await all(`SELECT * FROM "${table}"`));
    expect(dump).toContain("/docs/:id");
    for (const secret of [IP, "Mozilla", "143.0", "AppleWebKit", "jane", "hunter2", "private", "frag", "Zurich", "8001", PERSON]) expect(dump, secret).not.toContain(secret);
  });

  it("never stores detailed fields when the switch is off or the consent version is stale", async () => {
    const detail = { l: "de-CH", s: "lg", a: "1.4.0", p: { plan: "pro" } };
    expect(await event({ k: PLAIN, n: "Buy", d: d(detail) })).toBe(202);
    expect(await event({ n: "Buy", d: { ...d(detail), c: CONSENT_VERSION - 1 } })).toBe(202);
    expect(await event({ n: "Buy", d: { ...d(detail), c: CONSENT_VERSION + 1 } })).toBe(202);
    expect((await visits()).map((v) => [v.app, v.detailed, v.person, v.language, v.screen, v.version, v.region])).toEqual(
      expect.arrayContaining([
        ["web", 0, null, null, null, null, null],
        ["plain", 0, null, null, null, null, null],
      ]),
    );
    const rows = await events();
    expect(rows).toHaveLength(3);
    for (const row of rows) expect(row).toMatchObject({ detailed: 0, at: null, props: null, person: null });
  });

  it("stores detailed fields after opt-in, in a visit of their own", async () => {
    await event();
    await event({ n: "Buy", u: `${site}/buy`, d: d({ l: "de-CH", s: "lg", a: "1.4.0", p: { plan: "pro", note: "jane@example.com" } }) });
    const visit = (await visits()).find((v) => v.detailed)!;
    expect(await visits()).toHaveLength(2);
    expect(visit).toMatchObject({ detailed: 1, person: PERSON, language: "de-CH", screen: "lg", version: "1.4.0", region: "CH-ZH", pageviews: 0, events: 1 });
    const [first, second] = await events();
    expect(first).toMatchObject({ detailed: 0, at: null, person: null });
    expect(second).toMatchObject({ detailed: 1, person: PERSON, path: "/buy" });
    expect(second!.at).toBeGreaterThan(Date.now() / 1000 - 60);
    expect(JSON.parse(second!.props as string)).toEqual({ plan: "pro", note: "[email]" });
  });

  it("keeps two opted-in people, and later basic events, apart on one network", async () => {
    await event({ d: d() });
    await event({ d: { ...d(), id: OTHER } });
    await event();
    await event({ d: d() });
    expect((await visits()).map((v) => [v.person, v.pageviews]).sort()).toEqual([[OTHER, 1], [PERSON, 2], [null, 1]].sort());
  });

  it("leaves another person's basic visit alone, and shares no value with it", async () => {
    // Same address and browser: Bob never opts in, Alice does.
    await event({ u: `${site}/bob?utm_campaign=bobs` });
    await event({ n: "Bob event" });
    await event({ n: "Alice event", d: d({ l: "de-CH" }) });
    await event({ u: `${site}/after` });
    // Nor does a value on Alice's rows lead to the basic ones.
    expect(await all("SELECT b.id FROM visits b JOIN visits d ON d.visitor=b.visitor AND d.person IS NOT NULL WHERE b.person IS NULL")).toEqual([]);
    expect(await all("SELECT b.id FROM events b JOIN events d ON (d.visitor=b.visitor OR d.visit=b.visit) AND d.person IS NOT NULL WHERE b.person IS NULL")).toEqual([]);
    const bob = (await visits()).find((v) => !v.person)!;
    expect(bob).toMatchObject({ entry: "/bob", campaign: "bobs", pageviews: 2, events: 1, detailed: 0, language: null, region: null });
    expect(await forget()).toBe(202);
    expect(await visits()).toEqual([bob]);
    expect((await events()).map((e) => e.name)).toEqual(["pageview", "Bob event", "pageview"]);
  });

  it("keeps one person's visits together when the network changes", async () => {
    await event({ d: d() });
    await event({ d: d() }, { "CF-Connecting-IP": "198.51.100.4" });
    expect((await visits()).map((v) => v.pageviews)).toEqual([2]);
  });

  it("credits the referrer when a custom event overtakes the first pageview", async () => {
    await event({ n: "App ready" });
    expect((await visits())[0]).toMatchObject({ source: "Direct", channel: "Direct" });
    await event({ r: "https://news.ycombinator.com" });
    expect((await visits())[0]).toMatchObject({ source: "Hacker News", channel: "Organic social", referrer: "news.ycombinator.com", pageviews: 1 });
    // Only the first pageview describes the arrival.
    await event({ r: "https://github.com" });
    expect((await visits())[0]).toMatchObject({ source: "Hacker News", pageviews: 2 });
  });

  it("opens one visit for simultaneous events and a new one after 30 minutes", async () => {
    expect(await Promise.all(Array.from({ length: 6 }, (_, i) => event({ n: i % 2 ? "Click" : "pageview" })))).toEqual(Array(6).fill(202));
    expect(await visits()).toHaveLength(1);
    expect((await visits())[0]).toMatchObject({ pageviews: 3, events: 3 });
    expect(await events()).toHaveLength(6);
    await db.exec("UPDATE visits SET started=started-3000, last=last-1700");
    await event({ u: `${site}/two` });
    expect((await visits())[0]).toMatchObject({ pageviews: 4, entry: "/", exit: "/two" });
    await db.exec("UPDATE visits SET last=last-1900");
    await event();
    expect(await visits()).toHaveLength(2);
  });

  it("separates visitors by address, browser and app, and by day through the salt", async () => {
    await event();
    await event({}, { "CF-Connecting-IP": "203.0.113.78" });
    await event({}, { "User-Agent": SAFARI_IOS });
    await event({ k: PLAIN });
    expect(new Set((await visits()).map((v) => v.visitor)).size).toBe(4);
    const salts = await all("SELECT * FROM visitor_salts");
    expect(salts).toHaveLength(1);
    expect(salts[0]).toMatchObject({ day: today, salt: expect.stringMatching(/^[0-9a-f]{64}$/) });
  });

  it("lets a custom event start a visit, and a later pageview set its entry", async () => {
    await event({ n: "Launch" });
    expect((await visits())[0]).toMatchObject({ pageviews: 0, events: 1, entry: null, exit: null });
    await event({ u: `${site}/home` });
    expect((await visits())[0]).toMatchObject({ pageviews: 1, events: 1, entry: "/home", exit: "/home" });
  });

  it("extends a visit on engagement without creating one or storing an event", async () => {
    expect(await event({ n: "engagement" })).toBe(202);
    expect(await visits()).toEqual([]);
    await event();
    await db.exec("UPDATE visits SET started=started-600, last=last-600");
    await event({ n: "engagement" });
    const [visit] = await visits();
    expect((visit!.last as number) - (visit!.started as number)).toBeGreaterThanOrEqual(600);
    expect(visit).toMatchObject({ pageviews: 1, events: 0 });
    expect(await events()).toHaveLength(1);
  });

  it("keeps long work on one page in one visit", async () => {
    const wait = (seconds: number) => db.exec(`UPDATE visits SET started=started-${seconds}, last=last-${seconds}`);
    await event({ r: "https://news.ycombinator.com" });
    // The tracker reports every four minutes of use.
    for (let i = 0; i < 11; i++) {
      await wait(240);
      expect(await event({ n: "engagement" })).toBe(202);
    }
    await wait(60);
    await event({ n: "Export finished" });
    const [visit, ...more] = await visits();
    expect(more).toEqual([]);
    expect(visit).toMatchObject({ pageviews: 1, events: 1, source: "Hacker News", channel: "Organic social" });
    expect((visit!.last as number) - (visit!.started as number)).toBeGreaterThanOrEqual(45 * 60);
    expect((visit!.last as number) - (visit!.started as number)).toBeLessThan(46 * 60);
  });

  // The limits that INSTALL.md states for reports of use.
  it("ends a visit at 00:00 UTC and never starts one from a report of use", async () => {
    const at = (time: string, n: string) =>
      track(
        new Request(`${origin}/t/event`, { method: "POST", headers: headers(), body: JSON.stringify({ v: 1, k: KEY, n, u: `${site}/` }) }),
        { DB: db } as never,
        new Date(time),
      );
    const rows = async () => (await all("SELECT day, last-started AS seconds, pageviews, events FROM visits ORDER BY started")).map((r) => Object.values(r));
    await at("2026-12-21T23:50:00Z", "pageview");
    for (const time of ["2026-12-21T23:58:00Z", "2026-12-22T00:02:00Z", "2026-12-22T00:06:00Z"]) expect((await at(time, "engagement")).status).toBe(202);
    expect(await rows()).toEqual([["2026-12-21", 480, 1, 0]]);
    await at("2026-12-22T00:10:00Z", "Export");
    // A break of more than 30 minutes ends it too.
    await at("2026-12-22T00:45:00Z", "engagement");
    expect(await rows()).toEqual([["2026-12-21", 480, 1, 0], ["2026-12-22", 0, 0, 1]]);
  });

  it("stores the campaign of the longest event the tracker can send", async () => {
    for (const hash of [false, true]) {
      await db.exec("DELETE FROM visits");
      await db.exec("DELETE FROM events");
      for (const body of longestBodies(hash)) expect(await event({}, { Origin: `https://${LONGEST_HOST}` }, { body }), `${hash} ${body.length}`).toBe(202);
      const stored = await visits();
      expect(stored).toHaveLength(1);
      expect(stored[0]).toMatchObject({ pageviews: 1, events: 1, person: PERSON, campaign: LONG_TAG, medium: LONG_TAG, source: `${"日".repeat(99)}\ufffd` });
      expect(stored[0]!.entry).toBe(`/${"日".repeat(hash ? 299 : 111)}`);
    }
  });

  it("records the day of an app's first stored visit once", async () => {
    const first = async (id = "web") => (await all(`SELECT first_day FROM apps WHERE id='${id}'`))[0]!.first_day;
    await db.exec("UPDATE apps SET first_day=NULL");
    // None of these stores a visit.
    expect(await event({ n: "engagement" })).toBe(202);
    expect(await event({ k: "gl_ffffffffffffffff" })).toBe(403);
    expect(await forget()).toBe(202);
    expect(await event({ d: d() })).toBe(202);
    expect([await visits(), await first()]).toEqual([[], null]);
    await event();
    expect([await first(), await first("plain")]).toEqual([today, null]);
    // Neither later visits nor erasure, retention or a pause move it.
    await db.exec("UPDATE apps SET first_day='2026-01-02' WHERE id='web'");
    await event({ d: { ...d(), id: OTHER } });
    await forget({ id: OTHER });
    await db.exec("DELETE FROM visits");
    await db.exec("UPDATE apps SET collecting=0");
    await event();
    await db.exec("UPDATE apps SET collecting=1");
    await event();
    expect(await visits()).toHaveLength(1);
    expect(await first()).toBe("2026-01-02");
  });

  it("refuses wrong, missing and lookalike origins the same way as an unknown key", async () => {
    for (const bad of ["https://evil.example", "https://app.example.com.evil.example", "https://example.org", "null", "https://www.app.example.com"])
      expect(await event({}, { Origin: bad }), bad).toBe(403);
    const { Origin: _, ...none } = headers();
    expect(await event({}, {}, { headers: none })).toBe(403);
    expect(await event({ k: "gl_ffffffffffffffff" })).toBe(403);
    // The origin is right but the page is not one of the app's.
    expect(await event({ u: "https://evil.example/" })).toBe(403);
    expect(await visits()).toEqual([]);
    expect(await event({ u: "https://a.example.org/x" }, { Origin: "https://a.example.org" })).toBe(202);
    expect(await visits()).toHaveLength(1);
  });

  it("rejects malformed and oversized bodies", async () => {
    expect(await event({ extra: true })).toBe(400);
    expect(await event({}, {}, { body: "{" })).toBe(400);
    expect(await event({}, {}, { body: " ".repeat(16385) })).toBe(413);
    expect(await event({ n: "password" })).toBe(202);
  });

  it("drops events from GPC, DNT, bots, paused apps and local pages without saying so", async () => {
    expect(await event({}, { "Sec-GPC": "1" })).toBe(202);
    expect(await event({}, { DNT: "1" })).toBe(202);
    expect(await event({}, { "User-Agent": "Mozilla/5.0 (compatible; Googlebot/2.1)" })).toBe(202);
    expect(await event({ u: "http://localhost:3000/" }, { Origin: "http://localhost:3000" })).toBe(202);
    expect(await event({ k: "gl_ffffffffffffffff", u: "http://localhost/" }, { Origin: "http://localhost" })).toBe(202);
    await db.exec("UPDATE apps SET collecting=0");
    expect(await event()).toBe(202);
    expect(await visits()).toEqual([]);
    expect(await events()).toEqual([]);
    // An app that lists localhost as a hostname does want those events.
    await db.exec("UPDATE apps SET collecting=1");
    expect(await event({ k: PLAIN, u: "http://localhost:3000/" }, { Origin: "http://localhost:3000" })).toBe(202);
    expect(await visits()).toHaveLength(1);
  });

  it("erases everything tied to an opted-in ID and nothing else", async () => {
    await event();
    await event({ n: "Buy", d: d({ p: { plan: "pro" } }) });
    await event({ n: "Keep", d: { ...d(), id: OTHER } }, { "CF-Connecting-IP": "203.0.113.78" });
    await event({}, { "CF-Connecting-IP": "203.0.113.79" });
    // 202 promises that the data is gone, so a key that names no app is refused, local pages included.
    expect(await forget({ k: "gl_ffffffffffffffff" })).toBe(403);
    expect(await forget({ k: "gl_ffffffffffffffff" }, { Origin: "http://tauri.localhost" })).toBe(403);
    expect(await forget({ id: "x" })).toBe(400);
    expect(await forget({ all: true })).toBe(400);
    expect(await visits()).toHaveLength(4);
    // The same answer whether or not anything matched, even with GPC on and collection paused.
    await db.exec("UPDATE apps SET collecting=0");
    expect(await forget({}, { "Sec-GPC": "1" })).toBe(202);
    expect(await forget()).toBe(202);
    expect((await visits()).map((v) => v.person).sort()).toEqual([OTHER, null, null].sort());
    expect((await events()).map((e) => e.name).sort()).toEqual(["Keep", "pageview", "pageview"]);
    expect(JSON.stringify([await visits(), await events()])).not.toContain(PERSON);
  });

  it("still erases after the page's hostname was removed from the app", async () => {
    await event({ d: d() });
    await db.exec("UPDATE apps SET hosts='[]' WHERE id='web'");
    try {
      expect(await event({ d: d() })).toBe(403);
      expect(await forget()).toBe(202);
      expect(await visits()).toEqual([]);
    } finally {
      await db.exec(`UPDATE apps SET hosts='["app.example.com","*.example.org"]' WHERE id='web'`);
    }
  });

  it("does not store an erased ID again when an event arrives late", async () => {
    await event({ n: "Second", d: d() });
    expect(await forget()).toBe(202);
    expect(await event({ n: "First", d: d({ p: { a: 1 } }) })).toBe(202);
    expect([await visits(), await events()]).toEqual([[], []]);
    const [mark] = await all("SELECT * FROM erased");
    expect(mark!.mark).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(mark)).not.toContain(PERSON);
    // Basic events and other people are unaffected.
    await event();
    await event({ d: { ...d(), id: OTHER } });
    expect(await visits()).toHaveLength(2);
  });

  it("limits one network whatever its user agent, for events and erasure", async () => {
    const flood = (i: number, ip: string) => event({}, { "User-Agent": `${CHROME} v${i}`, "CF-Connecting-IP": ip }, { worker: "network" });
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) statuses.push(await flood(i, "2001:db8:1:2::1"));
    expect(statuses).toEqual([202, 202, 429, 429]);
    expect(await flood(5, "2001:db8:1:2:ffff::9")).toBe(429);
    expect(await flood(6, "2001:db8:1:3::1")).toBe(202);
    const erase = await send("/t/forget", { worker: "network", method: "POST", headers: headers({ "CF-Connecting-IP": "2001:db8:1:2::1" }), body: JSON.stringify({ v: 1, k: KEY, id: PERSON }) });
    expect(erase.status).toBe(429);
    expect(await visits()).toHaveLength(3);
    expect(["203.0.113.7", "::ffff:203.0.113.7", "2001:0DB8::1", "2001:db8:0:0:1:2:3:4", "::1"].map(network)).toEqual(["203.0.113.7", "203.0.113.7", "2001:db8:0:0", "2001:db8:0:0", "0:0:0:0"]);
  });

  it("limits one app without affecting the others", async () => {
    const from = (n: number, k = KEY) => event({ k }, { "CF-Connecting-IP": `203.0.113.${n}` }, { worker: "busy" });
    expect([await from(1), await from(2), await from(3), await from(4, PLAIN)]).toEqual([202, 202, 429, 202]);
  });

  it("configures every limit for Production and Preview, each with its own counters", () => {
    type Limit = { name: string; namespace_id: string; simple: { limit: number; period: number } };
    const config = readJsonConfig("wrangler.jsonc") as unknown as { ratelimits: Limit[]; previews: { ratelimits: Limit[] } },
      both = [...config.ratelimits, ...config.previews.ratelimits];
    expect(config.ratelimits.map((l) => l.name)).toEqual(["INGEST_LIMIT", "NETWORK_LIMIT", "APP_LIMIT"]);
    expect(config.previews.ratelimits.map(({ name, simple }) => ({ name, simple }))).toEqual(config.ratelimits.map(({ name, simple }) => ({ name, simple })));
    expect(new Set(both.map((l) => l.namespace_id)).size).toBe(6);
  });

  it("limits a runaway visitor by the hashed value", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) statuses.push(await event({}, { "CF-Connecting-IP": "203.0.113.200" }, { worker: "limited" }));
    expect(statuses).toEqual([202, 202, 429, 429]);
    expect(await event({}, { "CF-Connecting-IP": "203.0.113.201" }, { worker: "limited" })).toBe(202);
  });
});
