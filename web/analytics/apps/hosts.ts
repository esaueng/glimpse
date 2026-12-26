// Turns what people paste into a website field into the hostnames the registry stores.
import { normalizeHost } from "../../../src/analytics/hosts";

/**
 * Parses a list separated by commas, spaces or new lines. With `withWww`, a bare domain and
 * its www. twin are added together, because visitors reach most sites through either.
 */
export function parseHosts(text: string, withWww = false): { hosts: string[]; invalid: string[] } {
  const hosts: string[] = [],
    invalid: string[] = [];
  const add = (host: string) => {
    if (!hosts.includes(host)) hosts.push(host);
  };
  for (const part of text.split(/[\s,]+/).filter(Boolean)) {
    const host = normalizeHost(part);
    if (!host) {
      invalid.push(part);
      continue;
    }
    add(host);
    if (!withWww || host.startsWith("*.")) continue;
    if (host.startsWith("www.")) add(host.slice(4));
    else if (host.split(".").length === 2) add(`www.${host}`);
  }
  return { hosts, invalid };
}

/**
 * What is being typed, after the saved list changed from `before` to `now` elsewhere on the page.
 * Nothing typed is thrown away, and what was added there is added here: the next save sends this text.
 */
export function mergeHosts(text: string, before: string[], now: string[]): string {
  if (text === before.join("\n")) return now.join("\n");
  const { hosts } = parseHosts(text),
    added = now.filter((host) => !before.includes(host) && !hosts.includes(host));
  return added.length ? [text.trimEnd(), ...added].filter(Boolean).join("\n") : text;
}

/** A starting name from a hostname: "www.my-shop.com" becomes "My shop". */
export function nameFromHost(host: string): string {
  const label = host.replace(/^(\*\.)?(www\.)?/, "").split(".")[0] ?? "",
    words = label.replace(/-+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export const listHosts = (hosts: string[]) =>
  new Intl.ListFormat("en", { type: "conjunction" }).format(hosts);
