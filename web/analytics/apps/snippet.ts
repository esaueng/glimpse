import { scriptPath, type AppConfig } from "../../../src/analytics/contract";

/**
 * The tag a site adds to its <head>. `crossorigin` makes the browser load it without cookies and
 * lets the site add a hash of its own to the tag.
 */
export const installSnippet = (origin: string, app: Pick<AppConfig, "siteKey">, ownBanner = false) =>
  `<script defer crossorigin="anonymous" src="${origin}${scriptPath(app.siteKey)}"${ownBanner ? ' data-ask="manual"' : ""}></script>`;

/** What a Content Security Policy has to allow: loading the script, and sending to the same place. */
export const cspLine = (origin: string) => `script-src ${origin}; connect-src ${origin};`;

/** A link to the visitor's own switch, for the site's privacy page. */
export const switchLink = `<a href="#glimpse">Switch visitor statistics on or off</a>`;

/** Two equal buttons for a site's own banner. */
export const bannerButtons = `<button type="button" id="stats-yes">Yes, count my visit</button>
<button type="button" id="stats-no">No</button>`;
/** For the site's own script file, because a strict Content Security Policy blocks inline handlers. */
export const bannerScript = `document.getElementById("stats-yes").addEventListener("click", () => glimpse.allow());
document.getElementById("stats-no").addEventListener("click", () => glimpse.refuse());`;
