// Where a visit came from: a readable source, a channel, and the campaign's name.
import { hostMatches } from "./hosts";
import { mainDomain, type ViewMessage } from "./policy";
import { cleanName } from "./text";

export type Channel =
  | "Direct"
  | "Organic search"
  | "Paid search"
  | "Organic social"
  | "Paid"
  | "Email"
  | "AI assistant"
  | "Referral";
export interface Acquisition {
  /** "Direct" when nothing says where the visit came from. */
  source: string;
  channel: Channel;
  campaign: string | null;
}
type Kind = "search" | "social" | "ai" | "email" | "site";

// Matched against a hostname or a utm_source/ref value; the first match wins, so specific
// hosts (mail.google.com) come before their parents (google.*). Referrers arrive as their main
// domain, except where policy.ts keeps the whole name.
const h = (...names: string[]) =>
  new RegExp(`^(?:[\\w-]+\\.)*(?:${names.map((n) => n.replaceAll(".", "\\.")).join("|")})$`);
const KNOWN: [RegExp, string, Kind][] = [
  [h("mail.google.com", "com.google.android.gm", "gmail"), "Gmail", "email"],
  [h("gemini.google.com", "gemini"), "Gemini", "ai"],
  [h("news.google.com"), "Google News", "site"],
  [h("docs.google.com", "drive.google.com"), "Google Docs", "site"],
  [/^(?:[\w-]+\.)*google(?:\.[a-z]{2,3}){1,2}$|^google$|^adwords$|^com\.google\.android\.googlequicksearchbox$/, "Google", "search"],
  [h("chatgpt.com", "chat.openai.com", "openai.com", "chatgpt"), "ChatGPT", "ai"],
  [h("claude.ai", "claude"), "Claude", "ai"],
  [h("perplexity.ai", "perplexity"), "Perplexity", "ai"],
  [h("copilot.microsoft.com", "copilot"), "Copilot", "ai"],
  [h("chat.deepseek.com", "deepseek"), "DeepSeek", "ai"],
  [h("chat.mistral.ai", "mistral"), "Mistral", "ai"],
  [h("grok.com", "grok"), "Grok", "ai"],
  [h("bing.com", "bing"), "Bing", "search"],
  [h("duckduckgo.com", "duckduckgo"), "DuckDuckGo", "search"],
  [h("ecosia.org", "ecosia"), "Ecosia", "search"],
  [h("search.brave.com"), "Brave Search", "search"],
  [h("kagi.com", "kagi"), "Kagi", "search"],
  [h("qwant.com", "qwant"), "Qwant", "search"],
  [h("startpage.com", "startpage"), "Startpage", "search"],
  [h("baidu.com", "baidu"), "Baidu", "search"],
  [/^(?:[\w-]+\.)*yandex(?:\.[a-z]{2,3}){1,2}$|^yandex$/, "Yandex", "search"],
  [h("mail.yahoo.com"), "Yahoo Mail", "email"],
  [h("yahoo.com", "yahoo.co.jp", "yahoo"), "Yahoo", "search"],
  [h("naver.com", "naver"), "Naver", "search"],
  [h("news.ycombinator.com", "hackernews", "hn"), "Hacker News", "social"],
  [h("reddit.com", "redd.it", "com.reddit.frontpage", "reddit"), "Reddit", "social"],
  [h("x.com", "twitter.com", "t.co", "com.twitter.android", "twitter", "x"), "X", "social"],
  [h("linkedin.com", "lnkd.in", "com.linkedin.android", "linkedin"), "LinkedIn", "social"],
  [h("youtube.com", "youtu.be", "youtube-nocookie.com", "com.google.android.youtube", "youtube"), "YouTube", "social"],
  [h("facebook.com", "fb.com", "fb.me", "messenger.com", "facebook", "fb"), "Facebook", "social"],
  [h("instagram.com", "instagram", "ig"), "Instagram", "social"],
  [h("threads.net", "threads.com", "threads"), "Threads", "social"],
  [h("bsky.app", "bluesky"), "Bluesky", "social"],
  [h("mastodon.social", "fosstodon.org", "hachyderm.io", "mastodon"), "Mastodon", "social"],
  [h("tiktok.com", "tiktok"), "TikTok", "social"],
  [h("pinterest.com", "pin.it", "pinterest"), "Pinterest", "social"],
  [h("discord.com", "discordapp.com", "discord"), "Discord", "social"],
  [h("t.me", "telegram.org", "org.telegram.messenger", "telegram"), "Telegram", "social"],
  [h("whatsapp.com", "wa.me", "whatsapp"), "WhatsApp", "social"],
  [h("lobste.rs", "lobsters"), "Lobsters", "social"],
  [h("outlook.live.com", "outlook.office.com", "outlook.office365.com", "outlook"), "Outlook", "email"],
  [h("mail.proton.me"), "Proton Mail", "email"],
  [h("github.com", "github"), "GitHub", "site"],
  [h("gitlab.com", "gitlab"), "GitLab", "site"],
  [h("stackoverflow.com", "stackoverflow"), "Stack Overflow", "site"],
  [h("producthunt.com", "producthunt"), "Product Hunt", "site"],
  [h("wikipedia.org", "wikipedia"), "Wikipedia", "site"],
  [h("slack.com", "com.slack", "slack"), "Slack", "site"],
  [h("medium.com"), "Medium", "site"],
  [h("substack.com", "substack"), "Substack", "site"],
  [h("dev.to"), "DEV", "site"],
];
const known = (value: string) => KNOWN.find(([pattern]) => pattern.test(value.toLowerCase()));

const PAID = /^(?:cp[acmv]|ppc|ads?|display|banner|retargeting|remarketing|sponsored|paid.*|.*[-_ ]paid)$/,
  EMAIL = /^(?:e-?mail|newsletter)$/,
  SOCIAL = /^(?:social|social[-_ ]?(?:media|network)|sm)$/;

/** `hosts` are the app's own hostnames: a visit from there did not come from anywhere else. */
export function acquisition({ source, campaign }: Pick<ViewMessage, "source" | "campaign">, hosts: readonly string[]): Acquisition {
  const own = !!source && (hostMatches(hosts, source) || hosts.some((h) => mainDomain(h.replace(/^\*\./, "")) === source)),
    clean = (part: string | undefined) => (part ? cleanName(part) : null),
    named = clean(campaign?.source),
    origin = named ?? (own ? null : clean(source)),
    match = origin ? known(origin) : undefined,
    kind = match?.[2],
    tag = clean(campaign?.medium)?.toLowerCase() ?? "";
  const channel: Channel = PAID.test(tag)
    ? kind === "search"
      ? "Paid search"
      : "Paid"
    : EMAIL.test(tag) || kind === "email" || EMAIL.test(named?.toLowerCase() ?? "")
      ? "Email"
      : kind === "ai"
        ? "AI assistant"
        : kind === "search" || tag === "organic"
          ? "Organic search"
          : kind === "social" || SOCIAL.test(tag)
            ? "Organic social"
            : origin
              ? "Referral"
              : "Direct";
  return { source: match?.[1] ?? origin ?? "Direct", channel, campaign: clean(campaign?.name) };
}
