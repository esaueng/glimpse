<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/brand/logo.svg">
    <img src="public/brand/logo-light.svg" alt="Glimpse" width="280">
  </picture>
</p>

<h1 align="center">Glimpse</h1>

<p align="center">One private analytics platform for all of your apps.</p>

<p align="center">
  <a href="https://glimpse.esau.app/demo">Public demo</a> ·
  <a href="https://glimpse.esau.app">Dashboard (access required)</a> ·
  <a href="docs/INSTALL.md">Add an app</a> ·
  <a href="docs/SETUP.md">Setup</a> ·
  <a href="docs/PRIVACY.md">Privacy</a> ·
  <a href="docs/ROADMAP.md">Roadmap</a>
</p>

Glimpse shows how many people visit your websites and apps, where they come from and what
they use. Every visitor is counted with basic data. Visitors who opt in also share detailed
data. App health, reported issues and Cloudflare costs are in the same dashboard. It runs
on one Cloudflare Worker and one D1 database.

> **Status, 22 December 2026:** web analytics is deployed, but no app is connected yet, so it
> collects nothing. [ADR 0002](docs/decisions/0002-general-purpose-analytics.md) and its
> [privacy section](docs/PRIVACY.md#web-analytics-adr-0002) are approved. The
> [rollout checklist](docs/ROADMAP.md#web-analytics-rollout) lists what remains, and the
> [validation ledger](docs/VALIDATION.md) what has been checked. The public demo is deployed
> separately and may show an older version.

## Two levels of data

| | Basic | Detailed |
| --- | --- | --- |
| Who | Every visitor | Visitors who opt in, if you turn it on for the app |
| Shows | Pages, sources, campaigns, countries, browsers, systems, devices, event names | Also event properties, returning visits, journeys, language, screen class, app version, region |
| Recognised by | A hash whose random salt changes every UTC day | A random ID in that browser, for that app |
| Saved in the browser | Nothing | The choice and the ID |
| Kept | 180 UTC days | 90 UTC days, then only as a basic visit |

The Worker decides the level, not the browser: without a current opt-in and the app's
switch, detailed fields are dropped, and the database refuses them. Opting out deletes the
visits and events stored for that ID. Global Privacy Control and Do Not Track stop both
levels. IP addresses, user-agent strings, full URLs and form input are never stored.

Collecting without cookies does not by itself settle consent law. Read
[limits and legal caveats](docs/PRIVACY.md#limits-and-legal-caveats) before you switch an app on.

## Add an app

Glimpse needs a [one-time preparation](docs/INSTALL.md#prepare-glimpse-once) first. Then, for each app:

1. On the **Apps** page, choose **Add app** and enter its website address. No deployment is needed.
2. Paste the snippet it shows into the `<head>` of every page, and allow the Glimpse origin in the
   site's Content Security Policy if it has one.
3. Open the site and wait for **Receiving** on the Apps page.

Custom events are one line: `glimpse('Signup')`. For detailed data, turn it on for the app
and add an opt-in control. [The install guide](docs/INSTALL.md) covers both, single-page
apps, desktop webviews and troubleshooting.

## Pages

| Page | Shows |
| --- | --- |
| **Overview** | Every app at a glance, or one of them, with what needs attention |
| **Traffic** | Visitors, visits, pageviews, bounce rate and duration; sources, pages, countries and devices. Filters keep or leave out one or more values |
| **Events** | Custom events, how many visitors triggered them, and event properties from opted-in visits |
| **Audience** | Opted-in visitors: returning visits, weekly retention and journeys |
| **Usage**, **Storage** | Feature use, cloud growth and storage (built-in apps) |
| **Performance** | Requests, error rate and response times (built-in apps) |
| **Issues** | Grouped problems from Cloudflare Workers Issues, plus app diagnostics (built-in apps) |
| **Costs** | Cloudflare usage, costs and budgets ([guide](docs/CLOUDFLARE.md)) |
| **Apps**, **Connections**, **Privacy** | Behind the settings button: app registry and snippets, webhooks and data sources, what is collected |

The app switcher at the top selects one app or all. Dates are UTC, up to 90 days at a time,
and every view has its own link. AI agents can read basic aggregates and triage issues over
[MCP](docs/MCP.md).

Visitors are unique per app and day. A longer range adds up the days, so someone who visits on two days counts
twice. Ad blockers, privacy signals and scripts that imitate a browser also affect the
numbers. Do not use them for billing.

## Built-in apps

OpenZCAD Beta, OpenZCAD Stable, OpenFEA and OpenLattice3D were here first. Besides web analytics, they
send fixed daily totals from their own Workers through private service bindings:

| App | Totals |
| --- | --- |
| **OpenZCAD Beta**, **OpenZCAD Stable** | API counters and basic adoption totals; opt-in CAD operations, exports, diagnostics, sizes and transfers; cloud account and storage snapshots with a separate account permission |
| **OpenFEA** | API counters; opt-in mesh, solver and export outcomes, workflow steps, diagnostics, sizes and transfers |
| **OpenLattice3D** | API counters; opt-in workspace opens, export and generation outcomes and timing. More is accepted but [not sent yet](docs/PROPOSED-METRICS.md#implemented-in-glimpse-app-adapters-pending) |

These totals have their own, stricter [privacy rules](docs/PRIVACY.md#strict-data-boundary)
and consent choices, and are never merged with visits. A choice made there does not opt anyone in to
detailed web analytics. The built-in apps are registered without a hostname, so web analytics
collects nothing from them until the owner adds one.

The two releases of OpenZCAD send the same totals and are read as two apps. Beta keeps the id `openzcad` and all
earlier history; Stable is `openzcad-stable` ([setup](docs/SETUP.md#openzcad-beta-and-stable-migrations-0007-and-0010)).

## How data reaches Glimpse

```mermaid
flowchart LR
  Browser["Visitor's browser"] -->|"/t/* (public)"| Collect["Glimpse Worker: decides the level"]
  Collect --> Visits[(Visits and events)]
  Builtin[Built-in app Workers] -->|Service bindings| Totals[(Daily totals)]
  CF[Workers Issues] -->|Webhook and secret| Inbox[(Issue inbox)]
  Usage[Cloudflare usage and billing] -->|Hourly job| Costs[(Costs)]
  Visits & Totals & Inbox & Costs --> API[Dashboard API and MCP]
  API -->|Cloudflare Access and verified JWT| Owner[You, your agents]
```

`/t/*` and `/hooks/*` are the only data paths open to the public. The Worker checks the page's
hostname against the app's list and limits requests per visitor, network and app. Everything
else needs Cloudflare Access, and the Worker verifies its token. The
[public demo](https://glimpse.esau.app/demo) is a separate Worker with made-up data and no
database.

## Development

Use **Node.js 22.12 or newer**.

```sh
npm ci
npm run check
npm run dev
```

| Command | Purpose |
| --- | --- |
| `npm run dev` | Dashboard UI on loopback. Real data needs a configured Worker; see [setup](docs/SETUP.md) |
| `npm run build:demo`, `npm run dev:demo` | Build the demo; serve it on port 8788 |
| `npm test` | All tests |
| `npm run check` | Types, tests and both deployment dry-runs |
| `npm run types` | Regenerate Cloudflare types after a configuration change |

CI also runs `python3 -m unittest discover -s scripts -p 'test_*.py'`.

The stack is TypeScript, React 19, Vite, SVG charts, Cloudflare Workers, D1 and Access. No
external fonts, chart or UI libraries. The code is in [`src/analytics/`](src/analytics/)
(collection, app registry, queries), [`public/t/script.js`](public/t/script.js) (tracker),
[`src/`](src/) (service bindings, issues, costs, MCP), [`web/`](web/) (dashboard),
[`migrations/`](migrations/) and [`test/`](test/).

## Deployment

Cloudflare Workers Builds deploys every push to `main`. Migrations, Access changes and
switching an app on are separate, authorized steps; a passing dry-run does none of them. Follow
[setup](docs/SETUP.md).

## Documentation

| Document | Contents |
| --- | --- |
| [Add an app](docs/INSTALL.md) | Preparation, snippet, events, opt-in control, troubleshooting |
| [Setup](docs/SETUP.md) | Bindings, migrations, Access, builds, previews, rollback |
| [Privacy](docs/PRIVACY.md) | What each part collects, consent, retention, limits |
| [Expanded analytics](docs/EXPANDED-ANALYTICS.md) | Definitions of the built-in apps' totals |
| [Proposed metrics](docs/PROPOSED-METRICS.md) | Candidates for the built-in apps' totals |
| [Validation ledger](docs/VALIDATION.md) | What was checked, where and when |
| [Roadmap](docs/ROADMAP.md) | Rollout, open checks, next steps, non-goals |
| [Agent access](docs/MCP.md), [Cloudflare monitor](docs/CLOUDFLARE.md) | MCP tools and sign-in; costs |
| [Dashboard design](docs/DASHBOARD-DESIGN.md), [Brand](docs/BRAND.md) | Interface rules; logo and palette |
| [Decisions](docs/decisions/) | Architecture decision records |
| [Public-source review](docs/PUBLICATION.md), [Security](SECURITY.md) | History review; reporting a vulnerability |

A change to what is collected needs a privacy review: [`src/analytics/contract.ts`](src/analytics/contract.ts)
for web analytics; [`src/contract.ts`](src/contract.ts) and [`src/expanded.ts`](src/expanded.ts), with matching app
changes, for the built-in apps. Add tests for changed behavior and run the checks above before
opening a pull request. Keep secrets, real reports and production data out of issues, tests and commits.
