// Cleaning of text that visitors' browsers send, before it is stored: identifiers, encoded or
// not, are recognised word by word, on top of the scrubber shared with the issue inbox.
import { scrub } from "../sources/scrub";

const EMAIL = /[^\s@]@[^\s@]+\.[^\s@]/,
  mixed = (s: string) => /[a-z]/.test(s) && /[A-Z]/.test(s),
  // No name is this long, and some rules take quadratic time on one long word.
  LONG = 1000,
  NAME_MAX = 100,
  OVERLONG = new RegExp(`(?<![^\\s/])[^\\s/]{${LONG + 1},}[^]*`);

/** True when a path segment, word or referral code looks like an identifier rather than words. */
export function isIdentifier(segment: string): boolean {
  if (segment.length > LONG || EMAIL.test(segment) || /\d{5,}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-/i.test(segment)) return true;
  // Tokens, IP addresses, credentials: anything the shared scrubber would remove. Words are
  // separated first, because it takes any 32 characters with hyphens for a token.
  const words = segment.replace(/[-_]/g, "/").replace(/\s+/g, " ").trim();
  if (scrub(words, LONG, isSecret) !== words) return true;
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

/**
 * True when the word after "password ", "token " or "key " looks like a secret, so that names such
 * as "Password reset" survive. Error text in the issue inbox is stricter: there, any word is one.
 */
function isSecret(raw: string): boolean {
  const word = decode(raw),
    // Letters of scripts with upper and lower case; others write whole phrases without spaces.
    parts = word.match(/[\p{Lu}\p{Ll}\p{M}\p{N}]+/gu) ?? [];
  return (
    // An encoded assignment: "password %3Dabc".
    /^[=:]/.test(word) ||
    // Six or more characters that mix letters and digits: "hunter2", "AB12-CD34", not "v1.2.3".
    parts.filter((part) => /[\p{Lu}\p{Ll}]/u.test(part) && /\p{N}/u.test(part)).join("").length >= 6 ||
    // Digits in groups, such as a card number; a date has fewer.
    word.replace(/\D/g, "").length >= 12 ||
    // Access keys and Base32 secrets without a digit. Few words in capitals are this long.
    parts.some((part) => /^[A-Z]{16,}$/.test(part)) ||
    // Capitals in odd places, at least twice: "abcDEFghiJKL", not "ArrowLeft".
    parts.some((part) => part.length >= 8 && mixed(part) && (part.match(/[A-Z]{2,}|[A-Z][a-z]?(?![a-z])/g) ?? []).length > 1) ||
    // Symbols inside a word, and Base64 padding.
    /[\p{L}\p{N}][!@#$^*~|=]+[\p{L}\p{N}]|[\p{L}\p{N}]=+$/u.test(word) ||
    isIdentifier(word)
  );
}

/** Without halves of characters outside the basic plane, which a cut leaves and a database cannot store. */
export const whole = (text: string) => text.replace(/\p{Cs}/gu, "");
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
  return whole(value.replace(/[\u0000-\u001f\u007f]+/g, " ")).trim();
}

/**
 * Text with identifiers and secrets replaced by a word in brackets. Addresses are replaced as whole
 * words, also in other scripts and percent-encoded, and so is every word that would be ":id" in a
 * path; the shared scrubber does the rest. The text ends at a word of more than 1000 characters.
 */
export function cleanText(text: string, max: number): string | null {
  const words = (value: string, replace: (word: string) => string) => value.replace(/[^\s/]+/g, replace);
  const readable = words(text.replace(OVERLONG, "[id]"), (word) => {
    const decoded = decode(word);
    if (EMAIL.test(decoded)) return "[email]";
    if (decoded === word) return word;
    const plain = decoded.replace(/\s+/g, " "),
      clean = scrub(plain, LONG, isSecret);
    return clean === plain ? word : (clean ?? "");
  });
  const clean = scrub(readable, LONG, isSecret);
  return clean && scrub(words(clean, (word) => (isIdentifier(decode(word)) ? "[id]" : word)), max, isSecret);
}

/** Holds an "@", also the wide forms of other keyboards: an address or a handle such as @jane. */
export const hasHandle = (text: string) => /[@\uff20\ufe6b]/.test(text);
/** Letters and digits that keep taking turns, such as "x7k9q2": a code, not "spring2026" or "web3summit". */
const isCode = (word: string) =>
  word.split(/[^A-Za-z0-9]+/).some((part) => part.length >= 6 && (part.match(/[a-z]+|\d+/gi) ?? []).length > 3);

/**
 * The name of a campaign or source as it is stored: words that hold an identifier, an address, a
 * handle or a code are left out, and null when nothing is left. Names are the sender's own, so
 * unlike in a path nothing stands for what is missing.
 */
export function cleanName(text: string): string | null {
  const clean = cleanText(decode(text), NAME_MAX) ?? "",
    kept = clean.split(" ").filter((word) => !/\[(?:email|id|ip|n|secret|token)\]/.test(word) && !hasHandle(word) && !isCode(word)).join(" ");
  return /[\p{L}\p{N}\p{So}]/u.test(kept) ? kept : null;
}
