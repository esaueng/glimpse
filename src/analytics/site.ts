// What the tracker needs to know about its site. The Worker puts it into the script it serves, so
// everything here is public: page rules and event names included.
import { counted, sendsAnything, type Policy } from "./policy";

export interface SiteConfig {
  /** Public site key, sent with every message. */
  site: string;
  /** False when nothing is collected. The visitor's switch still works then. */
  on: boolean;
  policy: Policy;
  /** For the panel, in a visitor's words: counted for everyone, and only with a yes. */
  everyone: string[];
  yes: string[];
}
/** The build leaves this name in the script. The Worker replaces it with the settings as JSON. */
export const PLACEHOLDER = "__GLIMPSE_SITE__";

export function siteConfig(app: { siteKey: string; hosts: readonly string[]; collecting: boolean; policy: Policy }): SiteConfig {
  const { policy } = app;
  return {
    site: app.siteKey,
    on: app.collecting && app.hosts.length > 0 && sendsAnything(policy),
    // The sentences are in the lists below, and the limit is the server's business.
    policy: {
      ...policy,
      events: Object.fromEntries(Object.entries(policy.events).map(([name, rule]) => [name, { ...rule, says: "" }])),
      limit: 0,
    },
    everyone: counted(policy, "all"),
    yes: counted(policy, "ask"),
  };
}
