// Cleaning of text that visitors' browsers send, before it is stored: identifiers, encoded or
// not, are recognised word by word, on top of the scrubber shared with the issue inbox.
import { scrub } from "../sources/scrub";

const EMAIL = /[^\s@]@[^\s@]+\.[^\s@]/,
  mixed = (s: string) => /[a-z]/.test(s) && /[A-Z]/.test(s);

/** True when a path segment, word or referral code looks like an identifier rather than words. */
export function isIdentifier(segment: string): boolean {
  if (EMAIL.test(segment) || /\d{5,}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-/i.test(segment)) return true;
  // Tokens, IP addresses, credentials: anything the shared scrubber would remove. Words are
  // separated first, because it takes any 32 characters with hyphens for a token.
  const words = segment.replace(/[-_]/g, "/").replace(/\s+/g, " ").trim();
  if (scrub(words, 1000) !== words) return true;
  const parts = segment.split(/[^A-Za-z0-9]+/);
  return parts.some(
    (part) =>
      (/^[0-9a-f]{12,}$/i.test(part) && /\d/.test(part)) ||
      (part.length >= 16 && /\d/.test(part) && /[a-z]/i.test(part)) ||
      // Random letters without a digit. Long CamelCase words are caught too, on purpose.
      (part.length >= 20 && mixed(part.slice(1))) ||
      part.length >= 40 ||
      // Short random IDs (nanoid, video IDs): mixed case with digits between letters.
      (segment.length >= 10 && mixed(part) && /[A-Za-z]\d+[A-Za-z]/.test(part)),
  );
}

/** One percent-encoded character: its lead byte decides how many bytes follow. */
const ENCODED = /%[0-7][0-9a-f]|%[cd][0-9a-f]%[89ab][0-9a-f]|%e[0-9a-f](?:%[89ab][0-9a-f]){2}|%f[0-7](?:%[89ab][0-9a-f]){3}/gi;
const decodeOne = (match: string) => {
  try {
    return decodeURIComponent(match);
  } catch {
    return match;
  }
};
/**
 * Percent-decodes until stable, so a repeatedly encoded address is still recognised. Malformed
 * sequences stay as they are and do not protect the rest. Every pass shortens the text.
 */
export function decode(text: string): string {
  let value = text;
  for (let next; (next = value.replace(ENCODED, decodeOne)) !== value; ) value = next;
  return value.replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
}

/**
 * Event names, campaign fields and property text as they are stored. Addresses are replaced as
 * whole words, also in other scripts and percent-encoded; the shared scrubber does the rest.
 * `strict` also replaces every word that would be ":id" in a path.
 */
export function cleanText(text: string, max: number, strict = false): string | null {
  const words = (value: string, replace: (word: string) => string) => value.replace(/[^\s/]+/g, replace);
  const readable = words(text, (word) => {
    const decoded = decode(word);
    if (EMAIL.test(decoded)) return "[email]";
    if (decoded === word) return word;
    const plain = decoded.replace(/\s+/g, " "),
      clean = scrub(plain, 1000);
    return clean === plain ? word : (clean ?? "");
  });
  const clean = scrub(readable, 1000);
  return clean && scrub(strict ? words(clean, (word) => (isIdentifier(decode(word)) ? "[id]" : word)) : clean, max);
}

const CREDENTIAL =
  /^(?:(?:access|api|encryption|private|secret|signing)?keys?|\w*(?:tokens?|secrets?|passwords?)|pass|passwd|pwd|pass(?:code|phrase|key)s?|credentials?|sessions?|sessionid|cookies?|jwts?|o?auth|authorization|bearer)$/;
/** Property names that suggest a credential: "accessKey", "session_id", "user-password". */
export const isCredentialName = (name: string) =>
  scrub(`${name}=x`) !== `${name}=x` ||
  name
    .replace(/([a-z\d])([A-Z])/g, "$1 $2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z]+/)
    .some((word) => CREDENTIAL.test(word));
