# Add an app

How to count visits to a website or app, and how to decide what is counted. What Glimpse stores is in
[PRIVACY.md](PRIVACY.md#web-analytics), and why in [ADR 0003](decisions/0003-totals-only.md).

- [Prepare Glimpse once](#prepare-glimpse-once)
- [Add the app and the tag](#add-the-app-and-the-tag)
- [Decide what is counted](#decide-what-is-counted)
- [Ask first](#ask-first)
- [Events](#events)
- [Tell your visitors](#tell-your-visitors)
- [Content Security Policy](#content-security-policy)
- [Single-page apps, hash routes and desktop webviews](#single-page-apps-hash-routes-and-desktop-webviews)
- [Check that it works](#check-that-it-works)
- [Troubleshooting](#troubleshooting)

The examples use `glimpse.esau.app`. The Apps page shows the tag with the right host and key.

## Prepare Glimpse once

These steps change production and need the owner's authorization. If this installation already runs an earlier version, the exact
order and the way back are in [SETUP.md](SETUP.md#totals-and-settings-per-site-migration-0011).

1. Apply the web analytics migrations, up to `0011_counts.sql`, to Preview and then to Production:

   ```sh
   npx wrangler d1 migrations apply PREVIEW_DB --remote --config wrangler.preview-migrations.jsonc
   npx wrangler d1 migrations apply DB --remote
   ```

   Until then `/t/*`, `/api/apps` and `/api/analytics/*` return 503 and the rest of Glimpse is unaffected. The built-in
   apps are registered without hostnames and count nothing, so this starts no collection.

2. Set the secret `VISITOR_SECRET`: random, 32 or more characters, a different one for Production and for Preview. These commands make it and
   store it without showing it:

   ```sh
   openssl rand -hex 32 | npx wrangler secret put VISITOR_SECRET
   openssl rand -hex 32 | npx wrangler preview base-config secret put VISITOR_SECRET
   ```

   Without it Glimpse counts pages but no visitors and no visits, and the Apps page says so. You need no copy: a new
   secret only means that the visitors of that day count once more. [SETUP.md](SETUP.md#2-the-secret) covers Previews that exist already.

3. Put `/t` outside Cloudflare Access. Create a separate self-hosted Access application
   for `glimpse.esau.app/t` only, with one **Bypass** policy for Everyone, as for
   `/hooks` ([setup](SETUP.md#issue-inbox-and-workers-issues-migration-0006)). Do not add
   the bypass to the main **Glimpse** application: it would open the whole hostname.

4. Exempt `/t/` from the zone's Managed Challenge rule, if it has one. A browser cannot solve a
   challenge for a script or a background request on another site. Add beside the
   existing exceptions:

   ```text
   and not (http.host eq "glimpse.esau.app" and starts_with(http.request.uri.path, "/t/"))
   ```

5. Check from a signed-out terminal, with a site key from the Apps page. The first command must show `200` and JavaScript,
   the second `400`, and the third must still redirect to Access or return `401`:

   ```sh
   curl -sI https://glimpse.esau.app/t/gl_0000000000000000.js
   curl -s -o /dev/null -w '%{http_code}\n' -X POST -d '{}' https://glimpse.esau.app/t/event
   curl -s -o /dev/null -w '%{http_code}\n' https://glimpse.esau.app/api/apps
   ```

Three limits protect the database. Each counts requests per minute and Cloudflare location and is
set in `wrangler.jsonc`:

| Limit | Requests | Counts |
| --- | --- | --- |
| `INGEST_LIMIT` | 300 | One visitor: address and browser. Stops a page in a loop. A script can avoid it by changing its browser string |
| `NETWORK_LIMIT` | 600 | One IPv4 address or IPv6 /64. A sender cannot avoid it from one network. Raise it if many of your visitors share one address |
| `APP_LIMIT` | 3,000 | All messages of one app. Raise it for a busier site |

Visitors and networks are counted under a daily hash, not the IP address. Many networks together can still
fill an app's limit; its other messages are then lost for that minute. Each app also has a daily limit, 20,000 page views and events
unless you change it, so that a flood of them cannot fill the database. It is checked about once a minute, so it can be exceeded a little.
Reports of time in view do not use up that number. They have an allowance of the same size, but each running copy of the Worker counts it for
itself, so it is only approximate.

## Add the app and the tag

1. Open **Apps**, choose **Add app**, enter the website address and a name, and choose
   [what it sends](#decide-what-is-counted).
2. Check the hostnames. Only pages on these hostnames are counted. A name matches
   exactly, so `example.com` and `www.example.com` are two entries. `*.example.com` covers
   every subdomain but not `example.com` itself. Ports and paths do not count.
   The public page names the first full hostname and links to the Off switch there, so put the site's main address first.
3. Paste the tag into the `<head>` of every page:

   ```html
   <script defer crossorigin="anonymous" src="https://glimpse.esau.app/t/gl_0000000000000000.js"></script>
   ```

The site key in the address is public. It names the app; it does not protect it. Browsers enforce the
hostname check, but a script outside a browser can imitate one, so treat unexpected
numbers with the same caution as in any web analytics.

The script carries the app's settings, so you do not touch the site again when you change what is counted. Browsers keep it for
up to ten minutes. The Worker follows a change within a minute, whatever an older copy still sends.

| Attribute | Effect |
| --- | --- |
| `data-hash` | Counts `#/route` changes as pages. |
| `data-manual` | No automatic page views. Call `glimpse.page()`, or `glimpse.page("/checkout/done")` with a path of your own. |
| `data-local` | Also runs on localhost. The hostname must be registered too. |
| `data-ask="manual"` | Never opens the built-in question. For sites with [their own banner](#ask-first). |

## Decide what is counted

**Visits** is chosen for a new app. It counts everything in the table from everyone. Pick another preset, or set each line to
**Everyone**, **With a yes** or **Never**:

| | Visits | Ask first | Pages only | Nothing |
| --- | --- | --- | --- | --- |
| Page, referring site | Everyone | With a yes | Everyone | Never |
| Campaign, country, browser with system and device, time in view, visitors and visits | Everyone | With a yes | Never | Never |

- **Leave pages out** with rules such as `/admin/*`: those pages send nothing at all, and the rule covers `/admin` too.
- **Group pages** with rules such as `/u/*`: `/u/jane` is counted as `/u/*`. Do this for every address that contains a person's name, because
  Glimpse cannot recognise one. `*` stands for one part of the path, and at the end for one or more.
- Visitors can read these rules in the script and, also after you remove them, on the public page. Do not write a secret address in one.
- Counting **less** applies within a minute. Counting **more from everyone** starts at the next 00:00 UTC, and the public page announces it.
  Before anything was counted, changes apply at once.
- When you switch something off, you can also delete its totals, in the same step or later with **Delete earlier totals**. An event that you removed
  earlier is entered there by its name in the code. Deleting **visitors and visits** also empties the past lists of referring sites,
  campaigns, countries, browsers and entry pages wherever they counted visits, even if those lines stay on.
- Every list stands alone. Glimpse cannot tell which pages visitors from one country saw, so there are no filters.

Only the path of an address is counted, never the query string or fragment, apart from `utm_source`,
`utm_medium`, `utm_campaign`, `ref` and `source`. A path segment that looks like an ID, a
long token, a number of five or more digits, an IP address or an email address is counted
as `:id`, also when it is percent-encoded. In campaign labels, words that hold such an ID, an address or a handle such as `@jane` are left out.
Glimpse cannot recognise a person's name in either, so keep names out of campaign links.

## Ask first

Rules on consent differ by country, and Glimpse does not decide whether you need it
([more](PRIVACY.md#limits-and-legal-caveats)). For visitors in the EU, the UK or Switzerland, **Ask first** is the careful choice.

**The built-in question** needs nothing from you. It appears on the first visit when something needs a yes: "May we count your
visit?", what is counted, Yes and No. An answer lasts six months. Someone who closes it without an answer is asked again on
the next page they load. Nobody is asked after Off, or with Global Privacy Control or Do Not Track.

**With your own banner,** add `data-ask="manual"` to the tag and tell Glimpse the answer:

```html
<button type="button" id="stats-yes">Yes, count my visit</button>
<button type="button" id="stats-no">No</button>
```

```js
// In a script file of your own. A strict Content Security Policy blocks inline handlers.
document.getElementById("stats-yes").addEventListener("click", () => glimpse.allow());
document.getElementById("stats-no").addEventListener("click", () => glimpse.refuse());
```

Do not call `allow()` on page load or preselect the answer. Say before the choice what is counted: the Apps page has a text for it. If you later
add something that needs a yes, an old yes does not cover it, and your banner has to ask again.

| Call | Result |
| --- | --- |
| `glimpse.allow()`, `glimpse.refuse()` | Saves the visitor's yes or no for six months. After a first yes, the open page is counted with everything the yes allows. What was already counted from everyone is not counted twice. After a yes to something added later, that starts with the next page. |
| `glimpse.off()`, `glimpse.on()` | The visitor's switch for everything, also for what is counted from everyone. Off wins over `allow()`. |
| `glimpse.choice()` | `"yes"`, `"no"`, `"off"`, `"signal"` (the browser's privacy signal), `"ask"` when an answer is needed, or `null` when nothing needs one. |
| `glimpse.ask()` | Opens the built-in panel with the current state and the switch. |
| `glimpse.sent()` | What the open page has sent, for people who want to look. |

## Events

Declare an event on the Apps page first: a name, one sentence that visitors read, who it is counted from, and, if you need them, the only
values it can have. Then call it:

```js
glimpse.count("signup");
glimpse.count("export", "step");
```

- **Names** use small letters, digits, `-` and `_`, start with a letter and have at most 40 characters. An app can have 50 events.
- **Values** use small letters, digits, `.`, `-` and `_`, at most 40 characters and 50 for each event. An event with listed values always needs one of them.
- A name or value that is not declared is not counted. The Apps page shows how many were refused and why, never what they said.
- There is no free text and there are no properties. An event can never carry a name, a file name or an ID by accident.
- An event does not start a visit. It does turn a visit with one page into one that is not a bounce.

To count events before the script has loaded, put this line in a script file of your own and load it above the tag:

```js
window.glimpse = window.glimpse || { q: [], count: function () { this.q.push(arguments); } };
```

An inline `<script>` works too, but the [Content Security Policy below](#content-security-policy) blocks inline scripts.

## Tell your visitors

- **Public page:** `https://glimpse.esau.app/t/<site key>` says what is counted, what is not, for how long, and what has changed. It follows your settings. Link to it.
- **Privacy text:** the Apps page has a few paragraphs for your own privacy page, made from the same settings. Read them before you use them; whether they meet your legal duties is
  yours to check. Copy them again after a change.
- **Off switch:** every page with the tag opens it when `#glimpse` is added to its address:

  ```html
  <a href="#glimpse">Switch visitor statistics on or off</a>
  ```

  On a site with hash routes, use a button that calls `glimpse.ask()` instead, because the site's own router does not know `#glimpse`.

  Off belongs to the website address, not to the site key, so it still holds after you replace the key. A yes or a no belongs to the key: after a
  replacement, visitors are asked again. Browsers keep `example.com` and `www.example.com` apart, so a choice on one does not hold on the other.

## Content Security Policy

If your site sends a `Content-Security-Policy` header, add the Glimpse origin to two
directives and keep what is already there:

```text
script-src 'self' https://glimpse.esau.app; connect-src 'self' https://glimpse.esau.app
```

The question and the Off switch need no exception for styles: they use no inline style and load nothing.

Sites with `Cross-Origin-Embedder-Policy: require-corp` or a strict `Referrer-Policy` need
no change. Do not add Subresource Integrity (`integrity=`): the script changes with your settings and with updates,
and a fixed hash would block the next version.

## Single-page apps, hash routes and desktop webviews

- **History routing** (React Router, Vue Router, Next.js and similar) works without
  configuration. `pushState` and back/forward count as page views. `replaceState` and
  changes to the query string alone do not.
- **Hash routing** (`/#/settings`) needs `data-hash`.
- **Browser games, editors and other one-page tools**: declare events for the
  important steps, because there is only one page view. While the page is visible and in use, the script reports the seconds in view every
  four minutes, so long work stays one visit. This needs **Time in view**: where it is off, or needs a yes that was not given, only page
  views and events keep a visit going. Limits to know:
  - A visit ends after 30 to 35 minutes without a page view, an event or such a report, and always at 00:00 UTC, which is
    afternoon or evening in America, because the visitor's code changes then.
  - Time and events extend a visit but never start one. After such an end they count again as part of a visit only from the next page view.
  - Use inside an embedded frame (`<iframe>`) is not seen by the page around it. Count events from that page, or
    add the tag inside the frame.
- **Desktop webviews** need a page with a real origin. For Tauri, add `data-local` and
  register `tauri.localhost` (Windows, Android) and `localhost` (macOS, Linux, iOS). For
  Electron, serve the app from a custom standard scheme with a hostname such as
  `app://desktop.example.com` and register that hostname. Pages opened from `file://`
  have no origin and cannot be measured. Desktop webviews may be listed as browser "Other".
- **Service workers**: do not cache requests to `/t/`.

## Check that it works

1. Open the site in a browser without an ad blocker, Do Not Track or Global Privacy
   Control.
2. In developer tools, Network, find the script `gl_….js` (200) and `event` (202). With **Ask first**, `event` appears only after Yes.
3. The app on the Apps page changes to **Receiving** within a few seconds, and the visit appears under Traffic. Lists such as pages and countries appear from 5 visits on.
4. Add `#glimpse` to the address, switch counting off, reload: `event` no longer appears. Switch it on again.

`202` means the message was well formed. It does not prove that it was
counted: robots, privacy signals and paused apps get the same answer on purpose. The Apps
page is the proof, and it says what was refused and why.

To test on your own machine, add `localhost` to a separate test app's hostnames and use
`data-local`. Otherwise local pages are ignored.

## Troubleshooting

| What you see | Likely cause |
| --- | --- |
| No request for the script, or "blocked by client" | An ad blocker, or the tag is missing from the page. |
| Script returns 404 | The site key is wrong or was replaced. Copy the tag again. |
| Script blocked, console mentions Content Security Policy | Add the origin to `script-src`. |
| Script loads, `event` is blocked | Add the origin to `connect-src`. |
| Script loads, no `event` request | Do Not Track or Global Privacy Control, counting switched off in this browser, no yes yet, a page rule that leaves the page out, a paused app, a localhost page without `data-local`, or `data-manual`. |
| A redirect to a login page, or a "Just a moment" page | The Access bypass or the Managed Challenge exception for `/t/` is missing. |
| `event` returns 400 | The message could not be read. An old cached copy of the script is the usual cause. |
| `event` returns 403 | The page's hostname is not registered (check `www.`). The Apps page names the hostname and offers to add it. |
| `event` returns 429 | A [limit](#prepare-glimpse-once) was reached: a page sends in a loop, many visitors share one address, or the app has more traffic than its limit. |
| `event` returns 503 | A web analytics migration, up to 0011, is not applied, or the database is unavailable. |
| `event` returns 202, nothing appears | The app is paused, its daily limit is reached, or your browser is headless or automated. |
| Pages are counted, visitors are not | `VISITOR_SECRET` is missing or shorter than 32 characters, or Visitors and visits is off. |
| An event does not appear | It is not declared, its value is not listed, or it needs a yes. In the first two cases the script does not send it and says so in the browser's console. |
| Everything is "Direct" | The linking sites send no referrer. Use `utm_source` in links you control. On an "Ask first" site, visits that begin with a yes on a later page are not in this list: where they came from is no longer known. |
