// What an app gets from createGlimpse(). Types only.
import type { GlimpseFile, Purpose } from "./file";

/** "ask": no answer yet, or it has ended. "update": they said yes, and the app can count more now. */
export type State = "ask" | "update" | "yes" | "no";
/** Why nothing is sent whatever the answer: the browser's privacy signal, or the Off switch of a Glimpse website tracker at this address. */
export type Blocked = "signal" | "off" | null;

/** Kept in localStorage as "glimpse:app:<app>". */
export interface Choice {
  v: 1;
  /** The highest notice agreed to, by purpose. Empty is a no. */
  yes: Partial<Record<Purpose, number>>;
  /** The notice they were last asked with. */
  asked: number;
  /** The last day on which the answer holds, YYYY-MM-DD (UTC). */
  until: string;
}

export interface Options {
  /** Where the app's own server answers with relay(). */
  path?: string;
  /**
   * An older answer of the same person, taken over once: the key in localStorage, and for each of its
   * values the notice it agreed to. It then holds for six months.
   */
  carry?: { key: string; grants: Readonly<Record<string, number>> };
}

export interface Glimpse<Event extends string = string> {
  readonly file: GlimpseFile;
  /** Counts an event, with one of its values or a number that falls in one of its ranges. Does nothing without a yes. */
  count(event: Event, value?: string | number): void;
  /** Whether this event would be sent now. */
  allows(event: Event): boolean;
  state(): State;
  blocked(): Blocked;
  /** The answer that holds now, or null. */
  choice(): Choice | null;
  /** False when the browser does not store the choice, so it ends with this page. */
  readonly stored: boolean;
  /**
   * These save the person's answer and return `stored`.
   * choose: exactly these purposes; none is a no. One that was yes before keeps the notice it agreed
   * to; only a new one covers everything it says now. Lasts six months from now.
   */
  choose(purposes: readonly Purpose[]): boolean;
  /** Yes to what is new in the purposes they already share. The end date stays. */
  agree(): boolean;
  /** No to what is new. What they share stays as it is. */
  keep(): boolean;
  /** The events that agree() would add. */
  pending(): string[];
  /** Called after every change of the answer, also from another tab. Returns the way to stop. */
  subscribe(listener: () => void): () => void;
  /** What this page has sent since it was opened, or since the last no. Kept in memory only. */
  sent(): { event: string; value: string; count: number }[];
  /** The same as a file that Glimpse's report inspector reads. */
  report(): { schema: 2; app: string; rows: { event: string; bucket: string; count: number }[] };
}
