import { SCRIPT_PATH, type AppConfig } from "../../../src/analytics/contract";

/** The tag a site adds to its <head>. */
export const installSnippet = (origin: string, app: Pick<AppConfig, "siteKey">) =>
  `<script defer src="${origin}${SCRIPT_PATH}" data-site="${app.siteKey}"></script>`;

/** Buttons for a consent banner or settings page. */
export const optInSnippet = `<button type="button" id="glimpse-share">Share detailed statistics</button>
<button type="button" id="glimpse-stop">Stop sharing and delete them</button>`;

/** For the site's own script file, because a strict Content Security Policy blocks inline handlers. */
export const optInScript = `document.getElementById("glimpse-share").addEventListener("click", () => glimpse.optIn());
document.getElementById("glimpse-stop").addEventListener("click", () => glimpse.optOut());`;
