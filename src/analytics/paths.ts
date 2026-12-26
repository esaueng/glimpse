// Page paths as they are stored: no query, no fragment, and identifiers replaced by ":id".
import { decode, hasHandle, isIdentifier, whole } from "./text";

export const MAX_PATH = 300;

export function cleanPath(pathname: string): string {
  const segments: string[] = [];
  for (const raw of pathname.split("/")) {
    // A "?" or "#" can hide behind an encoding. What follows is a query all the same, also in later segments.
    const [plain = "", ...query] = decode(raw).split(/[?#]/),
      // ";jsessionid=..." style parameters are dropped too.
      segment = plain.replace(/;[^]*$/, "").trim();
    if (segment) segments.push(hasHandle(segment) || isIdentifier(segment) ? ":id" : segment.replaceAll("/", "%2F"));
    if (query.length) break;
  }
  return whole(`/${segments.join("/")}`.slice(0, MAX_PATH));
}
