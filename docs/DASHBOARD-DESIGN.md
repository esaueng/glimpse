# Dashboard implementation contract

Direction: "Aperture", a dark console built around the mark's pale blue. Native
React, CSS and SVG. No chart or UI dependency, imagery, decorative gradients or
fetched fonts (system sans and monospace stacks only, within the
`style-src 'self'` policy). The layout has one job: show which app, which dates
and which numbers, with as little around them as possible. The first screen of a
1000×665 window answers the page's question; check that size first, then
1440×900, 390×800 and 360×740.

## Shell

The code lives in `web/shell/`; `web/Dashboard.tsx` connects it to the URL and
the data. Change navigation in `web/shell/nav.ts`: page names, groups, and which
apps each page applies to.

One header stands over every page. Its first row holds the mark (opens
Overview), the app switcher, the page tabs and a settings button:

| Group | Pages |
|---|---|
| `overview` | Overview |
| `web` | Traffic, Events |
| `product` | Usage, Performance, Storage, Issues |
| `costs` | Costs |
| `settings` (behind the button) | Apps, Connections, Privacy, as tabs in the second row |

The current page is underlined and has `aria-current="page"`. The tab names the
page and the switcher names the app, so pages repeat neither. The `h1` ("Usage,
OpenFEA") is for screen readers and takes focus after a page change.

The second row changes what the page shows. Left: a page's filters, who is online and
which visitors the page covers (`HeaderControls`). Right: the page's own actions
(`HeaderActions`), the timeframe and Refresh. Settings pages have no timeframe
and Costs has billing periods. The time of the last update is in Refresh's name
and tooltip; a failure is written beside it.

The header sticks to the top above 760px. Its measured height is `--head`;
`scroll-padding-top` uses it, so a focused control never stops behind it.

App switcher: a button with the app's colour and name, opening a list of All
apps and every app, with "Live", "Waiting" or "Paused" where that is so. From
nine apps on it has a search field (name, id or hostname); with fewer, typing
jumps to a name. Escape closes it and returns focus. Choosing an app stays on
the page, except:

- from a settings page it opens that app's Overview. Settings cover every app;
- from Usage, Performance, Storage or Issues it opens Traffic when the app is
  not built in.

Only the built-in apps send what those four pages show: OpenZCAD Beta, OpenZCAD
Stable, OpenFEA and OpenLattice3D. Other apps do not get the tabs. A link to one
still opens and says why it is empty.

OpenZCAD Beta (`openzcad`, the id its history is stored under) and OpenZCAD
Stable (`openzcad-stable`) are two apps everywhere. There is no channel switch.
Before migration 0010 Stable is listed and its service data works, but it cannot
collect website visits; Apps says so.

The demo shows "Demo · All numbers are made up." above every page. The demo
build check requires that text.

## URL

Everything needed to reopen a view is in the query string.

| Parameter | Meaning |
|---|---|
| `view` | `home` (default), `traffic`, `events`, `usage`, `performance`, `storage`, `issues`, `costs`, `apps`, `sources` (Connections), `privacy` |
| `app` | `all` (default) or an app id |
| `range`, or `from` and `to` | `today`, `yesterday`, `7d`, `14d`, `30d` (default), `90d`, `this-week`, `prev-week`, `this-month`, `prev-month`; or custom UTC dates |
| `event` | The event shown on Events; by default the most frequent one |
| `sort` | The order of a page's main table: `column.asc` or `column.desc` |
| `metric` | The measure in the chart (Overview, Traffic, Usage, Performance, Storage) |
| `compare` | `off` hides the earlier period |
| `status`, `q` | Issues: `active` (default), `resolved` or `ignored`; the search text |
| `apps`, `severity`, `category`, `service` | Issues: filters, values separated by commas |
| `cf_period`, `cf_from`, `cf_to` | Costs: `current` (default), the start of another billing period, or `custom` with two dates |
| `cf_app`, `cf_visibility`, `cf_product`, `cf_currency` | Costs: filters. `cf_app` is a cost group without an app; visibility and product can repeat |

- Changing page, app, filters or the shown event, or opening a day from a chart,
  adds a history entry, so Back undoes it. Timeframe, billing period, order,
  measure, comparison, status and search replace the current entry.
- `sort` to `service` in the table describe one page's view: another page drops
  them, and another app keeps all but `apps` and `service`. New ones go in
  `VIEW_KEYS` (`web/ranges.ts`).
- `event` belongs to one app and to Events; another page or app drops it.
- `cf_*` parameters stay on other pages; `cf_app` goes when another app is
  chosen. Parameters Glimpse does not own are kept.
- An unusable timeframe or app is corrected and named in a notice above the
  page. An app id is checked once the registry has loaded. An unknown page opens
  Overview and other unusable values fall back to their default, without a
  notice.
- Earlier links still work. `view=overview` opens Usage, `diagnostics` Issues
  and `cloudflare` Costs. `app=openzcad&channel=stable` opens OpenZCAD Stable;
  otherwise `channel` is ignored. `view=audience` opens Traffic. A link with
  `f`, a filter of web visits, opens the page without it, and a notice says why.
  `cf_app` with an app's cost group opens Costs for that app.

## Timeframe, filters and order

7d, 30d and 90d are one press. The menu beside them shows the exact dates,
rolling presets (past 7, 14, 30, 90 days), calendar presets (weeks start Monday,
all UTC) and a custom range. The API caps ranges at 90 days. Costs has a similar
menu with billing periods and custom dates of up to 400 days.

`FilterBar` (`web/filters.tsx`) is the only filter control. "Filter" asks what,
then which; both lists have a search field and move with the arrow keys. Values
of issues show how many choosing them would leave. Each filtered
field is one chip that reopens its values; two or more bring Clear all.
Different fields apply together.

| Page | Fields |
|---|---|
| Issues | App (with all apps), severity, category, service |
| Costs | Cost group (with all apps), visibility, product, currency (with more than one) |

- Fields take several values, except cost group and currency.
- Traffic and Events have no filters: Glimpse keeps each list as totals of its
  own, so nothing says which pages visitors from one country saw. Rows of a card
  are read, not pressed. "View all" opens every row with search and order. Do not
  offer a control that suggests a link between two lists.
- Tables sort by their column headers (`web/table.tsx`), never by a separate
  control. Text starts at A, figures at the largest, and rows without a value
  come last both ways. Only a page's main table keeps its order in the URL.

## App registry

`GET /api/apps` supplies the switcher, names and colours. If it fails (most
often because migration 0008, 0009 or 0011 is pending), the built-in apps still work
on Usage, Performance, Storage, Issues, Connections and Costs. The web analytics
pages and Apps show the server's message, which names the fix, and a retry;
Overview adds app health and Needs attention.

## Who a figure covers

Web analytics has no levels. Each app says for every field whether it is counted
from everyone, only with a yes, or never; the presets are Visits, Ask first,
Pages only and Nothing. What an app does not count has no tile and no card, and a
line under the lists names it with a link to Apps. A sentence says when some
figures cover only visitors who said yes. Measures "per visit" appear only where
everything counted belongs to a counted visit.

Usage, Performance, Storage and Issues have two levels, which are never added
together: "Basic · all visitors" and "Detailed · opted-in", or "all users" and
"opted-in users". Use `LevelBadge` from `web/ui.tsx`, once per panel or page, not
on every number. It is a button that says what the level means and links to
Privacy. The words come from `levels` in `web/ui.tsx`.

Those four pages, Overview and Connections run two parallel queries for the same
app and dates, one `basic` and one `optional`. The web analytics pages use
`AnalyticsClient` (`web/analytics/client.ts`), which has a live and an in-memory
demo version.

## Pages

With all apps a page compares them in a sortable table where it can. With one
app it shows only what applies to it: no N/A tiles, no panels about others.

- Overview, all apps: combined visitors, visits, pageviews and views per visit
  over a low chart; Needs attention; a table with visitors, change, trend,
  pageviews, online, API requests and health per app. Without any web visits it
  shows requests and errors instead. A row opens that app's Overview.
- Overview, one app: its numbers and chart, Needs attention, a Health card for a
  built-in app, and its top five sources and pages, each with a link to Traffic.
- Needs attention: critical, warning, then info, three at first. Each item names
  its evidence and opens the page that explains it: open inbox issues, error
  rate, slow responses, a one-day error spike (at least 5 errors and 3× the
  median day), export, solver or generation failure shares of 10% or more with
  at least 5 attempts, built-in apps without requests, and the top three
  diagnostic codes. If there is nothing, one line says what was checked.
- Health: Healthy, Degraded, Failing or No traffic. Degraded at 1% server
  errors, 10% of timed requests at 1 s or more, or an open critical issue;
  failing at 5% server errors (`web/health.ts`). The Health card gives the
  reason.
- Traffic: up to six headline numbers (visitors, visits, pageviews, views per
  visit, bounce rate, time in view), four of which the chart can show; cards for
  apps, sources, pages, countries, devices and events. With all apps, a path
  that several apps use counts as one page, and the page says so.
- Events: totals in one line, a table of every event, and the chosen event
  beside it, or below it on narrow pages: the sentence visitors read, its days
  and its listed values. Events are counted by the day, so one day has no chart.
- Usage: a table and a chart line per app, or for one app a card of key figures,
  where pressing one charts it. Each app has a Basic group (workspace sessions, and
  for OpenZCAD all cloud accounts and signed-in accounts) and a Detailed one. Below: account
  activity, CAD operations, feature categories, OpenFEA workflow and solver
  backend, part counts and lattice cells, each only for apps that send them.
- Performance: API requests, server errors and the shares of timed requests
  under 100 ms and at 1 s or more, in the same two layouts; response-time
  ranges; slow operations of opted-in users.
- Storage: stored bytes, change, projects, size per project, saves and
  transfers, in the same two layouts and for opted-in accounts and users only;
  size ranges; for OpenZCAD every daily snapshot behind a disclosure.
- Issues, inbox first: grouped problems from webhook sources, as Active (open
  and acknowledged), Resolved and Ignored with counts and a search field, the
  worst first, then the latest. The timeframe does not limit the inbox. A row opens in place with its facts, stack
  frames, note, recent activity and actions (Acknowledge, Resolve, Ignore,
  Reopen); a closed row has the quick ones. After an action focus goes to the
  next issue and a line offers Undo. Then App diagnostics: failures by app, or
  four tiles for one app; server errors and diagnostic codes per day; codes and
  failed cloud requests. All event buckets and the local report reader are
  closed at the end.
- Costs: Cloudflare infrastructure usage and costs, separate from application
  analytics and read from the private `cf_*` tables (see
  [CLOUDFLARE.md](CLOUDFLARE.md)). Alerts, then usage cost, projection, budget
  left and subscriptions over the daily cost by product. All apps: apps and cost
  groups, products, and closed at the end resources, subscriptions, budget with
  Add cost group (which does not add an app to analytics) and data sources. One
  app: its estimated cost, share of the account, products and resources. Until
  the monitor is configured the page shows connection guidance. Edits go to
  `POST /api/cloudflare/settings` behind Access.
- Apps: one line per app with hostname, what it sends and when a page was last
  counted, opening in place to four parts: what it sends, with a review before
  anything new is counted; install code, Content Security Policy and words for
  visitors; what was not counted and why; settings, key replacement and deletion. An app that lists its own events
  has a fifth part, "From the app itself": what waits for approval, what is counted, and what people are told. It opens
  first while something needs a person, and its row then says "3 to approve". A decision always belongs to the version of the list
  that is on the screen: when a newer one arrives, the buttons go until the person has said that they look at it. "Add
  app" is in this page's header. It asks for a website address, a name and a preset, then
  shows the snippet and checks for the first visit every 5 seconds while the tab
  is visible, for at most 10 minutes. Deleting removes the app's totals and
  requires typing its id. A notice says when the secret `VISITOR_SECRET` is missing. Built-in apps can be paused, not deleted.
  In the demo this changes sample data in memory only.
- Connections, always all apps over the past 30 days: what arrives, how, when it
  last did, and the page that shows it. The header button connects Workers
  Issues; the URL and secret are shown once with the setup steps. Below: the MCP
  URL and planned connections, never shown as data.
- Privacy: what can be counted, how a visitor is counted once, how long totals
  are kept, what is never stored and how to turn it off. Every factual commitment
  is covered by a test in `test/shell.test.tsx`; change the page and the
  behaviour together.

## Empty, missing and failed

- "—" means nothing received, or no such figure for that app; it is never zero.
  "Not collected" is for metrics that a snapshot did not carry (the note says
  whether OpenZCAD did not send it or migration 0005 is pending). A count held
  back by the k-threshold shows "Withheld", never a number: fewer than 5 accounts
  are in it or outside it.
- A chart without anything to draw says what there is none of: "No server errors
  in this range" is not "No requests in this range".
- An app without any count shows its next step. A page waiting for a first visit
  loads by itself when one arrives.
- An empty result under a filter says that nothing matches, never that data is
  missing altogether, and Issues offers to clear the filters.
- Lists stay away while a range holds fewer than 5 visits, or pageviews where
  visits are not counted, because they would describe single people. The page says
  so and still shows the totals. Under all apps the note names the apps left out.
- "Other" in a list is what was too rare to keep by name. It cannot be opened.
- A failed refresh keeps the prior results and says so. Without any, the message
  takes their place. A new app never shows the last one's numbers. A page that
  crashes offers Try again and Reload under a working header.
- Changes name the earlier dates they are measured from. Two figures that read
  the same show no change. An unfinished day is dashed, and alone it is not
  compared with a whole one.

## Look

Tokens are defined at the top of `web/style.css`. Use them; do not add colours
to components.

- Surfaces: `--canvas`, `--surface`, `--surface-2`, `--sunken`, `--hover`,
  `--selected`. Lines: `--line-soft` between rows and around cards, `--line` for
  popovers.
- Text: `--text`, `--text-soft`, `--muted`, `--faint`. All reach 4.5:1 on these
  surfaces.
- `--accent` is for focus, selection, links, the primary button and a chart's
  main line.
- Status: `--ok`, `--warn`, `--error`. A status always has a word beside its
  colour.
- App colours: `--app-<colour>` for the eight registry colours. An app's colour
  marks its swatch and its series, never text. For the built-in apps the shell
  also sets `--app-<id>` from the registry.
- Spacing: `--s1` to `--s6` (4, 8, 12, 16, 24, 32px).

Controls: one primary button per page or popover at most. Other buttons are
filled and have no outline; outlines are for text fields and the app switcher.
Destructive buttons use `.danger` and ask for confirmation.

Type: one system sans stack with tabular figures; monospace for code, URLs, IDs
and stack frames. 15px panel titles. Sizes are written with `--text-px` so they
follow the browser's text size. Cards have a 10px radius and controls 7px;
badges and pills are fully rounded.

Shared pieces in `web/ui.tsx`: `Panel`, `Tile`, `Skeleton`, `AppSwatch`,
`LevelBadge`, `Switch`, `Copy`. Panels sit on a soft line; figures inside a card
never get boxes of their own.

Motion: 140ms transitions on controls and rows, a 220ms fade-in when a page
opens, a 120ms pop for menus and a pulsing skeleton while the first data loads.
`prefers-reduced-motion` removes all of it.

Charts: React-owned SVG lines in a 1000×200 view box with non-scaling strokes. A
chart with more than one series has a text legend. Pointing at a chart shows a
readout of the nearest day; on touch it stays until a tap elsewhere, a scroll or
Escape. `TrendChart` (web visits, and one app on Usage, Performance and Storage)
is also read with the arrow keys. For web visits its earlier period is a dashed
line with a tick box in the key, and a click, Enter or, on touch, "Open this
day" opens that day by the hour. `LineChart` draws a line per app, and failures
on Issues. Costs stacks daily columns by product, and a product keeps its colour
under any filter. Every chart over time has a "Data table · UTC" disclosure with
exact values, and bars and columns carry text values or an accessible label, so
no value is hover-only.

## Sizes

| Window | What changes |
|---|---|
| 1120px and below | Page margins go from 32 to 20px and the tabs move closer |
| 960px and below | The tabs get a row of their own, which scrolls sideways |
| 760px and below | The header scrolls away with the page. Margins are 16px, menus span the page, and wide tables scroll inside labelled regions |

Controls are real buttons, links and fields with a visible focus ring, and a
skip link leads to the content. Container breakpoints of the web visit and
product pages are in `rem`, so larger text gets the layout of a narrower page.
Lists hide Share before names when space is short, and a region's code stays
whole. Issue rows stack and lose their quick buttons on a narrow page or with
large text.

Pages do not overflow sideways down to 360px, nor at 390px with text at 200%.
At 760px and below, and on every touch screen, what is pressed is at least 44px
high, counting the space around level badges and the whole row of a table that
opens an app. Links inside a sentence keep the height of their text.

Proposed metrics that are not collected yet are listed in
[PROPOSED-METRICS.md](PROPOSED-METRICS.md) and are not rendered. The panel of a metric
that Glimpse accepts but has not received stays empty or says "Not collected".
