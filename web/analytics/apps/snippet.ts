import { SCRIPT_PATH, type AppConfig } from "../../../src/analytics/contract";

/** The tag a site adds to its <head>. */
export const installSnippet = (origin: string, app: Pick<AppConfig, "siteKey">) =>
  `<script defer src="${origin}${SCRIPT_PATH}" data-site="${app.siteKey}"></script>`;

/** Buttons for a consent banner or settings page. */
export const optInSnippet = `<button onclick="glimpse.optIn()">Share detailed statistics</button>
<button onclick="glimpse.optOut()">Stop sharing and delete them</button>`;
