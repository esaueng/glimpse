// What the tracker offers a site as window.glimpse, and what it keeps in the browser. Types only.
import type { Message } from "../src/analytics/policy";

/**
 * What a visitor chose. localStorage holds Off as "glimpse:off", for the whole website address and
 * whatever the site key, and an answer as JSON under "glimpse:<site key>", because the numbers of the
 * notices belong to one site. Off replaces the answers.
 */
export type Choice =
  | { off: true }
  | {
      /** The notice they agreed to, or 0 for a no. */
      yes: number;
      /** The notice they were asked with. */
      asked: number;
      /** The last day on which the answer holds. */
      until: string;
    };
/**
 * "signal": the browser's privacy signal switches counting off. "off": the visitor did. "ask":
 * something needs an answer. "yes" and "no": their answer. null: nothing needs one.
 */
export type State = "signal" | "off" | "ask" | "yes" | "no" | null;

export interface Glimpse {
  /** Counts a declared event, with one of its listed values. */
  count(event: string, value?: string): void;
  /** Counts a page. For sites that use data-manual; without a path it is the address. */
  page(path?: string): void;
  choice(): State;
  /** These four save the visitor's choice. True when the browser will remember it. */
  off(): boolean;
  on(): boolean;
  allow(): boolean;
  refuse(): boolean;
  /** Opens the panel. */
  ask(): void;
  /** Everything this page has sent, up to the last 100 messages. */
  sent(): Message[];
}
