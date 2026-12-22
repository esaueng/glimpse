# Add an app

How to collect visits from a website or app, and optionally detailed data from visitors
who opt in. What each level contains is in
[ADR 0002](decisions/0002-general-purpose-analytics.md).

- [Prepare Glimpse once](#prepare-glimpse-once)
- [Add the app and the snippet](#add-the-app-and-the-snippet)
- [Content Security Policy](#content-security-policy)
- [Custom events](#custom-events)
- [Detailed data: the opt-in control](#detailed-data-the-opt-in-control)
- [Single-page apps, hash routes and desktop webviews](#single-page-apps-hash-routes-and-desktop-webviews)
- [Check that it works](#check-that-it-works)
- [Troubleshooting](#troubleshooting)

The examples use `glimpse.esau.app`. The Apps page shows the snippet with the right host
and key.

## Prepare Glimpse once

These steps change production and need the owner's authorization.

1. Apply migration `0008_web_analytics.sql` to Preview, then Production:

   ```sh
   npx wrangler d1 migrations apply PREVIEW_DB --remote --config wrangler.preview-migrations.jsonc
   npx wrangler d1 migrations apply DB --remote
   ```

   Until then `/t/event`, `/t/forget`, `/api/apps` and `/api/analytics/*` return 503. The
   script is still served and the rest of Glimpse is unaffected. The migration registers
   OpenZCAD, OpenFEA and OpenLattice3D without hostnames, so it starts no collection.

2. Put `/t` outside Cloudflare Access. Create a separate self-hosted Access application
   for `glimpse.esau.app/t` only, with one **Bypass** policy for Everyone, as for
   `/hooks` ([setup](SETUP.md#issue-inbox-and-workers-issues-migration-0006)). Do not add
   the bypass to the main **Glimpse** application: it would open the whole hostname.

3. Exempt `/t/` from the zone's Managed Challenge rule. A browser cannot solve a
   challenge for a script or a background request on another site. Add beside the
   existing exceptions:

   ```text
   and not (http.host eq "glimpse.esau.app" and starts_with(http.request.uri.path, "/t/"))
   ```

4. Check from a signed-out terminal. The first command must show `200` and JavaScript,
   the second `400`, and the third must still redirect to Access or return `401`:

   ```sh
   curl -sI https://glimpse.esau.app/t/script.js
   curl -s -o /dev/null -w '%{http_code}\n' -X POST -d '{}' https://glimpse.esau.app/t/event
   curl -s -o /dev/null -w '%{http_code}\n' https://glimpse.esau.app/api/apps
   ```

Three limits protect the database. Each counts requests per minute and Cloudflare location and is
set in `wrangler.jsonc`:

| Limit | Requests | Counts |
| --- | --- | --- |
| `INGEST_LIMIT` | 300 | One visitor: address and browser, or the random ID after opt-in. Stops a page in a loop. A script can avoid it by changing its user agent |
| `NETWORK_LIMIT` | 600 | One IPv4 address or IPv6 /64, for `/t/event` and `/t/forget` together. A sender cannot avoid it from one network. Raise it if many of your visitors share one address |
| `APP_LIMIT` | 3,000 | All events of one app. Raise it for a busier site |

Visitors and networks are counted under a daily hash, not the IP address. Many networks together can still
fill an app's limit; its other events are then lost for that minute.

## Add the app and the snippet

1. Open **Apps**, choose **Add app**, and enter the website address and a name.
2. Check the hostnames. Only pages on these hostnames are counted. A name matches
   exactly, so `example.com` and `www.example.com` are two entries. `*.example.com` covers
   every subdomain but not `example.com` itself.
3. Paste the snippet into the `<head>` of every page:

   ```html
   <script defer src="https://glimpse.esau.app/t/script.js" data-site="gl_0000000000000000"></script>
   ```

The site key is public. It names the app; it does not protect it. Browsers enforce the
hostname check, but a script outside a browser can imitate one, so treat unexpected
numbers with the same caution as in any web analytics.

| Attribute | Effect |
| --- | --- |
| `data-site` | Site key. Required. |
| `data-hash` | Counts `#/route` changes as pages. |
| `data-version="1.4.0"` | Your app's version. Sent only for opted-in visitors. |
| `data-manual` | No automatic pageviews. Call `glimpse('pageview')` yourself. |
| `data-local` | Also runs on localhost. The hostname must be registered too. |

### What is replaced in page paths

Only the path is kept, never the query string or fragment, apart from `utm_source`,
`utm_medium`, `utm_campaign`, `ref` and `source`. A path segment that looks like an ID, a
long token, a number of five or more digits, an IP address or an email address is stored
as `:id`, also when it is percent-encoded. Glimpse cannot recognise a person's name in a path. If your URLs contain names,
use `data-manual` on those pages.

## Content Security Policy

If your site sends a `Content-Security-Policy` header, add the Glimpse origin to two
directives and keep what is already there:

```text
script-src 'self' https://glimpse.esau.app; connect-src 'self' https://glimpse.esau.app
```

Sites with `Cross-Origin-Embedder-Policy: require-corp` or a strict `Referrer-Policy` need
no change. Do not add Subresource Integrity (`integrity=`): the script is updated in
place and a fixed hash would block the next version.

## Custom events

```js
glimpse('Signup');
glimpse('Export finished', { format: 'step', seconds: 12 });
```

- The name has 1 to 60 characters and is stored for every visitor. Never put personal
  data in it.
- Properties are sent only for opted-in visitors, so it is safe to pass them always. At
  most 10, each a short text (120 characters), number or `true`/`false`. Keys start with a
  letter and use letters, digits, `_` and `-`.
- Emails, IP addresses, tokens and long numbers in names, campaign fields and property text are
  replaced before storage, percent-encoded ones included. In property text, every word that would be
  `:id` in a path becomes `[id]`: numbers of five or more digits, long codes and also single
  mixed-case words of 20 or more letters.
- Properties with a word in their name such as `password`, `token`, `key`, `secret`, `session`,
  `cookie` or `auth` are dropped (`accessKey`, `session_id`). `hotkey` is one word and is kept.
- This is a safety net. Glimpse cannot recognise every secret, so do not send any.

To record events before the script has loaded, add this above the snippet:

```html
<script>
  window.glimpse = window.glimpse || function () { (glimpse.q = glimpse.q || []).push(arguments); };
</script>
```

## Detailed data: the opt-in control

Detailed data needs both of these:

1. **Detailed collection** is on for the app (Apps, then the app's settings).
2. The visitor opted in, by an action that called `glimpse.optIn()`.

Do not call `optIn()` on page load or preselect the choice. Say what is collected before
asking. Glimpse does not supply the wording or decide whether it meets your legal duties.

```html
<p>
  Help improve this app by sharing detailed usage: pages in order, event details, returning
  visits, language, screen size, app version and region. A random ID is saved in this browser.
  After 90 days the ID and these details are erased, and a basic visit without them stays for
  another 90 days. You can stop at any time, which deletes your data.
</p>
<button type="button" id="share">Share detailed usage</button>
<button type="button" id="stop" hidden>Stop sharing and delete my data</button>
<p id="share-status" role="status"></p>

<script type="module">
  // A module runs after deferred scripts, so window.glimpse is ready unless it was blocked.
  const share = document.getElementById('share'),
    stop = document.getElementById('stop'),
    status = document.getElementById('share-status'),
    api = window.glimpse?.optIn ? window.glimpse : null;
  const show = () => {
    const on = !!api && api.optedIn();
    share.hidden = !api || on;
    stop.hidden = !on;
  };
  share.onclick = () => {
    status.textContent = api.optIn() ? 'Thank you. Sharing is on.' : 'Your browser asks sites not to track, so sharing stays off.';
    show();
  };
  stop.onclick = async () => {
    const deleted = await api.optOut();
    status.textContent = deleted ? 'Sharing is off and your data was deleted.' : 'Sharing is off, but your stored data could not be deleted now.';
    show();
  };
  show();
</script>
```

| Call | Result |
| --- | --- |
| `glimpse.optIn()` | Saves the choice and a random ID in `localStorage`. Detailed data starts with the next page or event, as a new visit. Returns `true`, or `false` when it could not: Global Privacy Control, Do Not Track, blocked storage or a page without HTTPS. |
| `glimpse.optedIn()` | `true` when a current opt-in is saved in this browser. |
| `glimpse.optOut()` | Removes the choice and ID, asks Glimpse to delete the data, then continues with basic data. Returns a promise: `true` when the deletion succeeded or there was nothing to delete. |

### What withdrawal deletes

Opting out deletes every event and visit stored for that ID. Events still on their way, also from
another tab, are not stored: Glimpse keeps a hash of the erased ID for one to two days to
recognise them. It works while collection is paused, with Global Privacy Control on, and
after the page's hostname was removed from the app. Limits to know:

- The ID is removed from the browser first. If the deletion request then fails, for example
  offline, it cannot be sent again. `optOut()` then returns `false`.
- The choice belongs to one site key and one web origin. Replacing the site key turns
  everyone's opt-in off, and data stored under the old choice can no longer be deleted
  by the visitor. An installed app that still sends the old key gets `false` from `optOut()`.
  Clearing browser data has the same effect.
- Data that cannot be deleted this way loses its details, including the ID, after 90 days. The basic
  visit remains until day 180, also for visitors who opt out later than that.

Visits before opting in stay basic, are not linked to the ID and are not deleted: Glimpse cannot tell
whose they are. Someone who opts in is therefore counted twice on that day. Visitors who opted in under an older consent version
are treated as basic until they opt in again.

## Single-page apps, hash routes and desktop webviews

- **History routing** (React Router, Vue Router, Next.js and similar) works without
  configuration. `pushState` and back/forward count as pageviews. `replaceState` and
  changes to the query string alone do not.
- **Hash routing** (`/#/settings`) needs `data-hash`.
- **Browser games, editors and other one-page tools**: use custom events for the
  important steps, because there is only one pageview.
- **Desktop webviews** need a page with a real origin. For Tauri, add `data-local` and
  register `tauri.localhost` (Windows, Android) and `localhost` (macOS, Linux, iOS). For
  Electron, serve the app from a custom standard scheme with a hostname such as
  `app://desktop.example.com` and register that hostname. Pages opened from `file://`
  have no origin and cannot be measured. Desktop webviews may be listed as browser "Other".
- **Service workers**: do not cache `/t/script.js` or requests to `/t/`.

## Check that it works

1. Open the site in a browser without an ad blocker, Do Not Track or Global Privacy
   Control.
2. In developer tools, Network, find `script.js` (200) and `event` (202).
3. The app on the Apps page changes to **Receiving** and the visit appears under Traffic
   within a few seconds.
4. If you use opt-in: press your control, trigger an event, and check it on the Audience
   page. Then opt out and check that it is gone.

`202` means the request was well formed and allowed. It does not prove that the event was
stored: bots, privacy signals and paused apps get the same answer on purpose. The Apps
page is the proof.

To test on your own machine, add `localhost` to a separate test app's hostnames and use
`data-local`. Otherwise local pages are ignored.

## Troubleshooting

| What you see | Likely cause |
| --- | --- |
| No `script.js` request, or "blocked by client" | An ad blocker, or the snippet is missing from the page. |
| `script.js` blocked, console mentions Content Security Policy | Add the origin to `script-src`. |
| `script.js` loads, `event` is blocked | Add the origin to `connect-src`. |
| `script.js` loads, no `event` request | Do Not Track or Global Privacy Control, a localhost page without `data-local`, or `data-manual`. |
| A redirect to a login page, or a "Just a moment" page | The Access bypass or the Managed Challenge exception for `/t/` is missing. |
| `event` returns 400 | The page sent something the endpoint does not accept. An old cached copy of the script is the usual cause. |
| `event` returns 403 | The page's hostname is not registered (check `www.`), or the site key was replaced. |
| `event` returns 429 | A [limit](#prepare-glimpse-once) was reached: a page sends an event in a loop, many visitors share one address, or the app has more traffic than its limit. |
| `event` returns 503 | Migration 0008 is not applied, or the database is unavailable. |
| `event` returns 202, nothing appears | Collection is paused, or your browser is headless or automated. |
| Events appear without properties | Detailed collection is off, or the visitor has not opted in. |
| Everything is "Direct" | The linking sites send no referrer. Use `utm_source` in links you control. |

The browser caches the script for one hour, so an update can take that long to arrive.
