// Hostnames an app may send from. Used to register them and to check each event's Origin.
export const MAX_HOSTS = 20;
const LABELS = /^(?:[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** The bare hostname (or "*." wildcard) from whatever was pasted, or null when unusable. */
export function normalizeHost(input: string): string | null {
  let host = input.trim().toLowerCase();
  if (host.length > 300) return null;
  host = host.replace(/^[a-z][a-z0-9+.-]*:\/\//, "").replace(/[/?#].*$/, "");
  const wildcard = host.startsWith("*.");
  if (wildcard) host = host.slice(2);
  if (!host || /[@*\s\\]/.test(host)) return null;
  try {
    // Drops the port and turns international names into the form browsers send.
    host = new URL(`https://${host}`).hostname.replace(/\.$/, "");
  } catch {
    return null;
  }
  // "localhost" is the only single label with a use (local testing, desktop webviews).
  // IP addresses are refused: a numeric last label is never a public name.
  if (host.length > 253 || !LABELS.test(host) || /(?:^|\.)\d+$/.test(host)) return null;
  if (!host.includes(".") && (wildcard || host !== "localhost")) return null;
  return wildcard ? `*.${host}` : host;
}

/** Exact match, or "*.example.com" for its subdomains (not example.com itself). */
export const hostMatches = (hosts: readonly string[], hostname: string) =>
  hosts.some((h) => (h.startsWith("*.") ? hostname.endsWith(h.slice(1)) && hostname.length > h.length - 1 : h === hostname));

export const isLocal = (hostname: string) =>
  /^(?:localhost|127(?:\.\d+){3}|0\.0\.0\.0|\[::1\])$|\.local(?:host)?$/.test(hostname);

/** Lowercase hostname of a URL or Origin header; null for "null", opaque or invalid values. */
export function hostnameOf(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    return new URL(value).hostname.toLowerCase().replace(/\.$/, "") || null;
  } catch {
    return null;
  }
}
