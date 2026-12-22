// Coarse browser, system and device names. Versions are never read, and the user-agent
// string itself is never stored.
export interface Agent {
  browser: string;
  os: string;
  device: "Desktop" | "Mobile" | "Tablet";
}

// "Cubot" is a phone brand. Every browser and webview starts with Mozilla/ or Opera/;
// HTTP libraries, link previewers and command-line tools mostly do not.
const BOT =
  /(?<!cu)bot\b|(?<!cu)bot[^a-z]|crawl|spider|slurp|headless|preview|externalhit|mediapartners|lighthouse|pagespeed|inspectiontool|googleother|phantomjs|puppeteer|playwright|selenium|electron-fetch|embedly|pingdom|uptime|monitoring|gtmetrix|archive\.org|scanner|validator|ptst\//i;
export const isBot = (ua: string) => !/^(?:Mozilla|Opera)\//.test(ua) || BOT.test(ua);

const first = (ua: string, rules: [RegExp, string][]) => rules.find(([pattern]) => pattern.test(ua))?.[1] ?? "Other";

// Order matters: most browsers also claim to be Chrome or Safari.
const BROWSERS: [RegExp, string][] = [
  [/Edg(?:e|A|iOS)?\//, "Edge"],
  [/OPR\/|OPiOS\/|OPT\/|Opera/, "Opera"],
  [/SamsungBrowser\//, "Samsung Internet"],
  [/Firefox\/|FxiOS\//, "Firefox"],
  [/Chrom(?:e|ium)\/|CriOS\//, "Chrome"],
  [/Safari\//, "Safari"],
];
const SYSTEMS: [RegExp, string][] = [
  [/iPhone|iPad|iPod/, "iOS"],
  [/Android/, "Android"],
  [/CrOS/, "ChromeOS"],
  [/Windows/, "Windows"],
  [/Macintosh|Mac OS X/, "macOS"],
  [/Linux|X11/, "Linux"],
];

export function parseAgent(ua: string): Agent {
  return {
    browser: first(ua, BROWSERS),
    os: first(ua, SYSTEMS),
    // iPadOS asks for desktop sites by default and is then indistinguishable from a Mac.
    device: /iPad|Tablet|Android(?!.*Mobile)/.test(ua) ? "Tablet" : /Mobi|iPhone|iPod/.test(ua) ? "Mobile" : "Desktop",
  };
}
