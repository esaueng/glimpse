// Page paths as they are stored: no query, no fragment, and identifiers replaced by ":id".
import { decode, isIdentifier } from "./text";

export const MAX_PATH = 300;

export function cleanPath(pathname: string): string {
  const segments = pathname
    .split("/")
    // ";jsessionid=..." style parameters are dropped like a query string.
    .map((raw) => decode(raw).replace(/;.*$/, ""))
    .filter(Boolean)
    .map((segment) => (isIdentifier(segment) ? ":id" : segment.replaceAll("/", "%2F")));
  return `/${segments.join("/")}`.slice(0, MAX_PATH);
}
