# Dashboard implementation contract

Direction: "Aperture", a dark console built around the mark's pale blue. Native
React, CSS and SVG. No chart or UI dependency, imagery, gradients or fetched
fonts (system sans and monospace stacks only, within the `style-src 'self'`
policy). The layout has one job: show which app, which dates and which numbers,
with as little around them as possible.

## Shell

The code lives in `web/shell/`; `web/Dashboard.tsx` connects it to the URL and
the data. `web/shell/nav.ts` is the page map: names, groups, and which apps each
page applies to. Change navigation there.

A 232px sidebar holds the mark, the app switcher, the navigation and the access
label. It widens with larger text so page names stay whole.

| Group | Pages |
|---|---|
| (none) | Overview |
| Analytics | Traffic, Events, Audience |
| Health | Issues, Performance |
| Product | Usage, Storage |
| Infrastructure | Costs |
| Settings (at the bottom) | Apps, Connections, Privacy |

The current page has a filled background and `aria-current="page"`. At 900px and
below the sidebar becomes a sticky top bar with the mark, the app switcher and a
menu button (`aria-expanded`, Escape closes).

App switcher: a button showing the app's colour and name, opening a list with a
search field (name, id or hostname), All apps, every registered app with its
status, and Add app. Arrow keys move, Enter chooses, Escape closes and returns
focus. Choosing an app:

- stays on the page when it applies to that app (Costs: when that app has costs);
- opens that app's Traffic from pages that cover all apps (Overview, Apps,
  Connections, Privacy) and from pages the app has no data for.

The switcher names what the page covers, so it says All apps on Overview, Apps,
Connections and Privacy. The app chosen before is remembered and comes back on the
next page that uses one. Costs starts with that app in its own App filter, and the
switcher follows that filter.

Performance, Usage and Storage read data that only OpenZCAD, OpenFEA and
OpenLattice3D send. They are left out of the navigation for other apps. A link to
one still opens, and says why it is empty and where to go.

Page header: title, then the controls the page uses, then "Updated HH:MM UTC" and
Refresh. It sticks to the top above 900px. Its measured height is `--head`;
`scroll-padding-top` uses it, so a focused control never stops behind it. A page without a timeframe (Costs,
Apps, Connections, Privacy) does not show one. The OpenZCAD Beta and Stable
toggle appears there only on Issues, Performance, Usage, Storage and Connections,
and only when OpenZCAD is in scope. On Overview it changes health figures only, so
it stands in the heading of Needs attention. Pages can put their own actions
in the header with `HeaderActions` (Costs its Refresh, Apps its Add app).

The demo shows "Demo · All numbers are made up." above every page. The demo build
check requires that text.

## URL

Everything needed to reopen a view is in the query string.

| Parameter | Meaning |
|---|---|
| `view` | `home` (default), `traffic`, `events`, `audience`, `issues`, `performance`, `usage`, `storage`, `costs`, `apps`, `sources` (Connections), `privacy` |
| `app` | `all` or an app id |
| `range`, or `from` and `to` | A preset such as `30d` (default), or custom UTC dates |
| `channel` | `stable`; Beta is the default |
| `f` | `dim:value`, repeatable, one per dimension |
| `event` | The event shown on Events; the first in the list by default |

- Changing page, app, filters or the shown event, or opening a day from a chart,
  adds a history entry, so Back undoes it. Choosing in the timeframe menu or
  changing the channel replaces the current entry.
- `event` is not a filter: it stays on Events. "Show these visitors in Traffic" makes
  it one. An older link with `f=event:Signup` to Events opens that event.
- Filters stay while moving between Traffic, Events and Audience and are dropped
  elsewhere. Changing app keeps only filters that mean the same in another app
  (a country, not a page path).
- Anything unusable is corrected and named in a notice above the page. An app id
  is checked once the registry has loaded; an unknown one shows all apps.
- Overview always covers all apps, so an older link to one app's home page shows
  every app.
- Earlier links still work: `overview` opens Usage, `diagnostics` Issues and
  `cloudflare` Costs.
- Parameters Glimpse does not own are kept.

## App registry

`GET /api/apps` supplies the switcher, names and colours. If it fails (most often
because migration 0008 or 0009 is pending), the three built-in apps still work on every
health and product page. Overview shows its earlier health view, and the other
web analytics pages show the server's message, which names the fix, and a retry.

Timeframe picker: the trigger shows the timeframe's name and, where there is room,
its dates. The popover always shows the exact dates, then rolling presets (past 7,
14, 30, 90 days), calendar presets in two columns (weeks start Monday, all UTC)
and a custom range. Presets are stored as `range=7d` and roll forward each UTC
day; custom ranges store `from` and `to`. The API caps ranges at 90 days. Escape
and outside clicks close it and return focus to the trigger.

## Two levels of data

Every web analytics figure is either basic or detailed, and the page says which
with a badge: "Basic · all visitors" or "Detailed · opted-in". Levels are never
added together. Use `LevelBadge` from `web/ui.tsx`, once per panel or page, not on
every number. It is a button that says what the level means and links to Privacy.
The health and product pages use the same detailed badge for optional counts. The
words come from `levels` in `web/ui.tsx`; Apps and Privacy use the same ones.

The health and product pages run two parallel queries for the same app and dates,
one `basic` and one `optional`. The web analytics pages use `AnalyticsClient`
(`web/analytics/client.ts`), which has a live and an in-memory demo version.

## Pages

- Overview, Traffic, Events and Audience: see `web/analytics/`. They receive
  `AnalyticsPageProps` and own their loading, error and empty states. Empty states
  link to the app's install steps. A page waiting for a first visit asks again when
  one arrives.
- Filters: active filters stay in view while the page scrolls, with the filtered
  count and, for two or more, Clear all. On phones they are one line that scrolls
  sideways. An empty result under a filter says so and offers Clear filters; it never
  says that data is missing altogether.
- With all apps, a path that several apps use counts as one page. The Pages list and
  the online list say so.
- Changes name the earlier dates they are measured from. Two figures that read the
  same show no change.
- Events: choosing an event shows its detail beside the list, or below it on narrow
  pages, where the page scrolls to it and focuses its name. Properties stay visible
  while they are stored, also after detailed collection was switched off.
- Weekly retention: a week that the range covers only in part has a dashed outline
  and no tint, and is read out as "so far" or "part of the week".
- Lists hide Share before names when space is short, and a region's code stays whole.
- Apps: every registered app with its hostnames, level, status and last visit.
  Statuses are Receiving, No recent visits (nothing for two days), Waiting for
  first visit, Paused and No hostname yet. The selected app opens in place with its install snippet, settings, key replacement
  and deletion. Adding an app asks for a website address and a name, then shows
  the snippet and watches for the first visit: it checks every 5 seconds while the
  tab is visible and stops after 10 minutes. A status line above the list confirms
  adding and deleting. Focus goes to the install steps after adding and to Add app
  after Cancel, Done and Delete. Deleting removes the app's visits and
  events and requires typing its id. Built-in apps cannot be deleted. In the demo
  all of this changes sample data in memory only.
- Health view, shown on Overview when the registry is unavailable: one card per
  app in scope with a status (Healthy, Degraded, Failing, No traffic), API requests with a daily sparkline, server-error share,
  share of API requests at 1 s or more, diagnostics and the last day with data.
  Degraded at 1% server errors, 10% of timed requests at 1 s or more, or an open
  critical inbox issue; failing at
  5% server errors (`web/health.ts`; the thresholds are stated on the page). A
  "Needs attention" list ranks signals as critical, warning or note, each with
  its evidence and a link to the page that explains it: error rate, slow
  responses, a one-day error spike (at least 5 errors and 3× the median day),
  export, solver or generation failure shares of 10% or more with at least 5
  attempts, apps with no requests, and the top three diagnostic codes. "At a
  glance" shows opted-in workspaces, exports, cloud accounts and storage; a chart
  pair shows daily requests by app and server errors.
- Performance: a stat strip of API requests, server-error rate and the share of
  timed requests under 100 ms and at 1 s or more; daily requests by app and daily
  error rate; API response-time ranges per app; and the slow-operations panel.
- Connections (`view=sources`): webhooks first. Connect Workers Issues shows the
  URL and the secret once, with copy buttons and the setup steps. Rows show received and rejected
  counts, last delivery and status, unrecognised key paths, and actions to
  rotate the secret or remove the source. "Agent access" shows the MCP URL with a
  copy button. Then connected sources (each app's analytics binding with its last data
  day, OpenZCAD cloud snapshots, Cloudflare usage and billing with a link to
  Costs) and planned ones, each with its delivery method (push, pull, probe)
  and state. Planned sources are labelled Planned and never shown as data.
  Always reads all apps over the past 30 days.
- Usage: a four-cell stat strip of opted-in cloud accounts, projects and revisions
  from the latest OpenZCAD snapshot with the change since the first snapshot in
  range; workspaces opened. Cloud growth as compact sparkline rows (accounts,
  projects, revisions, stored bytes with start, end and change) and, under them, an
  account-activity row from the latest snapshot (saved in the last 7 and 30 days,
  no save for 90 days or more, each with its share of accounts), activity by app with each app's
  main outputs and its share of API requests, top CAD operations, feature
  categories (only those an app in scope can send), OpenFEA workflow steps and
  solver backend, and model complexity: part-count ranges (OpenZCAD and OpenFEA)
  and lattice cell-count ranges (OpenLattice3D), each with an N/A row when the
  filter excludes its apps.
- Issues, inbox first: grouped problems from webhook sources, with Active
  (open and acknowledged), Resolved and Ignored tabs showing counts, and All,
  Errors and Security filters. The app filter applies. Rows show severity,
  title, Worker and app, occurrences, time since last seen and status, and
  expand to show first and last seen, error type, stack frames, note, recent
  activity, a note field and the actions for the status (Acknowledge, Resolve,
  Ignore, Reopen), plus a Cloudflare link. With no source it offers "Connect
  Workers Issues". Then "App diagnostics":
  a six-cell stat strip of server errors with error rate, diagnostic codes, failed exports,
  solver runs and generations with failure rates, cloud request failures.
  Daily server-error and diagnostic charts, ranked diagnostic codes (all three
  apps), cloud status ranking, the local report inspector, and a collapsed table
  of every opt-in bucket. - Storage: stored bytes with change in range, project data, storage overhead,
  per-project and per-account averages, revisions and unknown-size artifacts;
  stored and project data over time; snapshot project-size ranges; saved,
  upload and download size observations (OpenLattice3D: saved only, with an N/A
  row for transfers and cloud saves); cloud saves under 1 s; daily snapshot
  history in a scrolling table.
- Costs: Esau infrastructure usage and costs, separate from application
  analytics and read from the private `cf_*` tables (see
  [CLOUDFLARE.md](CLOUDFLARE.md)). A stat strip of metered or allocated usage
  cost, fixed subscriptions, projected metered cost and account budget
  remaining; a "Needs attention" list of cost and collection alerts; daily
  metered cost by product with its data table; product usage and cost;
  applications with allocated costs and owner-editable cost groups (Add cost group; this does not add an app to
  analytics) and budgets; resource usage and ownership; fixed subscriptions; budget
  monitoring; and collection coverage per source with status and last
  success. Until the monitor is configured it shows connection guidance
  instead. Budget and app-mapping edits are sent to
  `POST /api/cloudflare/settings` behind Access; the analytics pages are
  read-only.
- Privacy: what each level collects, how visitors are recognised, how long data is
  kept, what is never stored and how to turn it off, with the separate limits on
  product and health metrics and infrastructure costs. Retention figures come from
  the contract constants. Every factual commitment is covered by a test in
  `test/shell.test.tsx`; change the page and the behaviour together.

## Look

Tokens are defined at the top of `web/style.css`. Use them; do not add colours to
components.

- Surfaces: `--canvas`, `--sidebar`, `--surface`, `--surface-2`, `--sunken`,
  `--hover`, `--selected`. Lines: `--line-soft` between rows and around cards,
  `--line` for popovers.
- Text: `--text`, `--text-soft`, `--muted`, `--faint`. All reach 4.5:1 on the
  surfaces they are used on.
- `--accent` is for selection, links, the primary button and single-series charts.
- Status: `--ok`, `--warn`, `--error`, each with a fill and a line. A status always
  has a word beside its colour.
- App colours: `--app-<colour>` for the eight registry colours. An app's colour
  marks its swatch and its series, never text. On the health and product pages the
  built-in apps use `--app-openzcad`, `--app-openfea` and `--app-openlattice3d`,
  which the shell sets from the registry.
- Spacing: `--s1` to `--s6` (4, 8, 12, 16, 24, 32px).

Controls: one primary button per page at most. Other buttons and pickers are
filled and have no outline; outlines are for text fields. Destructive buttons use
`.danger` inside a confirmation.

Type: one system sans stack with tabular figures; monospace for code, URLs, IDs
and stack frames. 22px page titles, 15px section and panel titles. Sizes are
written with `--text-px` so they follow the browser's text size. Cards have a 10px
radius and controls 7px; badges and pills are fully rounded.

Shared pieces in `web/ui.tsx`: `Panel`, `Tile`, `Skeleton`, `AppSwatch`,
`LevelBadge`, `Switch`, `Copy`.

Structure: panels sit on a soft line; figures inside a card never get boxes of
their own. Grouped figures (health-card stats, At a glance, feature categories,
account activity) share 1px hairline dividers, like the stat strip. Rows that
lead elsewhere (health cards, Needs attention) are clickable across their
whole area through their existing link button. With one app in scope, its
health card puts the request figure and its stats side by side instead of
stretching them across the page.

Motion: 140ms colour and border transitions on controls and rows, a 220ms
fade-in when a page opens, a short pop for the timeframe popover and a pulsing
skeleton while the first data loads. `prefers-reduced-motion` removes all of it.

Charts: React-owned SVG lines in a 1000×200 view box with non-scaling strokes;
tick and date labels are HTML. At most four gridlines. A chart with more than
one series shows a text legend under its date axis. Pointing at a line chart
shows a crosshair and a readout of each series for the nearest day. On touch the
readout stays until a tap elsewhere, a scroll or Escape. The peak is written below
the plot, where it cannot cover the line. On the web analytics charts a click, Enter
or, on touch, "Open this day" opens that day by the hour. Costs' daily stacked columns show the day's total on
hover. Readouts are aria-hidden conveniences: every chart has a
"Data table · UTC" disclosure with exact values, and bars, columns and stacked
bars carry text values or an accessible label, so no value is hover-only. No
live animation. Failed refresh keeps prior results and marks them stale.

Empty, unavailable and unsupported stay distinct: "—" for not yet received,
"N/A" with the owning app named when the filter excludes it (owners follow the
per-app allowlist in `src/expanded.ts`; a panel with several measures shows an
N/A row for each excluded one, after those that apply), and "Not collected"
for metrics Glimpse does not record, or that the snapshot did not carry (the note
says whether OpenZCAD did not send it or migration 0005 is pending). A count held
back by the k-threshold shows "Withheld (fewer than 5)", never a number.

Container breakpoints are in `rem`, so larger text gets the layout of a narrower
page. Pages stay readable at 200% text.

Mobile (760px and below): the title, timeframe and Refresh share a line, with the
OpenZCAD channel on the next when shown; the timeframe popover spans the width,
stat strips reflow, wide tables scroll inside labelled regions and slow-operation
bars move under their labels. No horizontal page overflow down to 360px. Touch
targets are at least 44px.

Proposed metrics that are not collected yet are listed in
[PROPOSED-METRICS.md](PROPOSED-METRICS.md) and are not rendered, except those
implemented in Glimpse with app adapters pending, which render in their
"Not collected" state until an app sends them.
