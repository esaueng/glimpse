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
  <a href="docs/ROADMAP.md">Roadmap</a> ·
  <a href="LICENSE">Apache-2.0</a>
</p>

Glimpse shows how many people visit your websites and apps, where they come from and what
they use. It adds up daily totals and keeps no record of a visit. For each site you choose what is
counted, from everyone or only from visitors who say yes. App health, reported issues and Cloudflare costs are in the same dashboard. It runs
on one Cloudflare Worker and one D1 database.

> **Status, 26 December 2026:** web analytics is deployed, but no website is connected yet, so it
> collects nothing. The package for apps below is written and not published yet. The
> [roadmap](docs/ROADMAP.md) lists what remains, and the [validation ledger](docs/VALIDATION.md) what
> has been checked. The public demo is deployed separately and may show an older version.

## What is counted

Four settings to start from, for each site. Every field can also be set on its own.

| Setting | What is counted |
| --- | --- |
| **Visits** | Pages, referring sites, campaigns, countries, kinds of browser and device, time in view, visitors and visits, from everyone |
| **Ask first** | The same, only from visitors who say yes. Glimpse brings the question, or you use your own banner |
| **Pages only** | Pages and referring sites, from everyone. No visitors |
| **Nothing** | Nothing |

- **Totals only.** A number for one app and one day, kept for 25 months. Nothing links one list to another, so there are no
  filters and no journeys. Rare values are merged into "Other" after the month.
- **Visitors** are recognised within one app and one UTC day by a nameless code, which is deleted in the hour after the day ends.
- **Nothing is stored in the browser** until a visitor makes a choice, and then only that choice. No cookies.
- **Every visitor has an Off switch** at `#glimpse` on your site. Global Privacy Control and Do Not Track also stop everything.
- **Every site has a public page** that says what is counted, what is planned and what has changed.

The tag applies the settings before it sends, and the Worker applies them again. IP addresses, user-agent
strings, full URLs and form input are never stored.

Collecting without cookies does not by itself settle consent law. Read
[limits and legal caveats](docs/PRIVACY.md#limits-and-legal-caveats) before you switch an app on.

## Add an app

Glimpse needs a [one-time preparation](docs/INSTALL.md#prepare-glimpse-once) first. Then, for each app:

1. On the **Apps** page, choose **Add app**, enter its website address and choose what is counted. No deployment is needed.
2. Paste the tag it shows into the `<head>` of every page, and allow the Glimpse origin in the
   site's Content Security Policy if it has one. Add the text for visitors to your privacy page.
3. Open the site and wait for **Receiving** on the Apps page.

An event is first added on the Apps page, with a sentence for visitors. Then it is one line:
`glimpse.count('signup')`. [The install guide](docs/INSTALL.md) covers events, asking first, single-page
apps, desktop webviews and troubleshooting.

## Pages

| Page | Shows |
| --- | --- |
| **Overview** | Every app at a glance, or one of them, with what needs attention |
| **Traffic** | Visitors, visits, pageviews, bounce rate and time in view; sources, pages, countries and devices |
| **Events** | How often each declared event happened, by day and by its listed values |
| **Usage**, **Storage** | Feature use, cloud growth and storage (built-in apps) |
| **Performance** | Requests, error rate and response times (built-in apps) |
| **Issues** | Grouped problems from Cloudflare Workers Issues, plus app diagnostics (built-in apps) |
| **Costs** | Cloudflare usage, costs and budgets ([guide](docs/CLOUDFLARE.md)) |
| **Apps**, **Connections**, **Privacy** | Behind the settings button: app registry with settings and tags, webhooks and data sources, what is collected |

The app switcher at the top selects one app or all. Dates are UTC, up to 90 days at a time,
and every view has its own link. AI agents can read totals and triage issues over
[MCP](docs/MCP.md).

Visitors are unique per app and UTC day. A longer range adds up the days, so someone who visits on two days counts
twice. Ad blockers, privacy signals and scripts that imitate a browser also affect the
numbers. Do not use them for billing.

## Built-in apps

OpenZCAD Beta, OpenZCAD Stable, OpenFEA and OpenLattice3D were here first. Besides web analytics, they
send fixed daily totals from their own Workers through private service bindings:

| App | Totals |
| --- | --- |
| **OpenZCAD Beta**, **OpenZCAD Stable** | API counters, app starts and basic adoption totals; opt-in CAD operations, exports, diagnostics, sizes and transfers; cloud account and storage snapshots with a separate account permission |
| **OpenFEA** | API counters and app starts; opt-in mesh, solver and export outcomes, workflow steps, diagnostics, sizes and transfers |
| **OpenLattice3D** | API counters and app starts; opt-in workspace opens, export and generation outcomes and timing, diagnostics, and project and lattice size ranges |

These totals have their own, stricter [privacy rules](docs/PRIVACY.md#strict-data-boundary)
and consent choices, and are never merged with visits. A choice made there is not a yes to
web analytics. The built-in apps are registered without a hostname and set to **Nothing**, so web analytics
collects nothing from them until the owner changes both.

OpenLattice3D is the first to use the package [`@esaueng/glimpse`](packages/glimpse/README.md): one file lists what it may count, a card
asks people for each purpose, and a person approves every new event and value in Glimpse
([decision](docs/decisions/0004-apps-ask-and-a-person-approves.md)). The other apps follow. Apps that are not built in cannot
use it yet.

The two releases of OpenZCAD send the same totals and are read as two apps. Beta keeps the id `openzcad` and all
earlier history; Stable is `openzcad-stable` ([setup](docs/SETUP.md#openzcad-beta-and-stable-migrations-0007-and-0010)).

## How data reaches Glimpse

```mermaid
flowchart LR
  Browser["Visitor's browser"] -->|"/t/* (public)"| Collect["Glimpse Worker: applies the site's settings"]
  Collect --> Web[(Web totals)]
  Builtin[Built-in app Workers] -->|Service bindings| Totals[(Daily totals)]
  CF[Workers Issues] -->|Webhook and secret| Inbox[(Issue inbox)]
  Usage[Cloudflare usage and billing] -->|Hourly job| Costs[(Costs)]
  Web & Totals & Inbox & Costs --> API[Dashboard API and MCP]
  API -->|Cloudflare Access and verified JWT| Owner[You, your agents]
```

`/t/*` and `/hooks/*` are the only data paths open to the public. The Worker checks the page's
hostname against the app's list and limits requests per visitor, network and app. Everything
else needs Cloudflare Access, and the Worker verifies its token. The
[public demo](https://glimpse.esau.app/demo) is a separate Worker with made-up data and no
database.

## Development

Use **Node.js 22.13 or newer**.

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
(collection, app registry, queries), [`tracker/`](tracker/) (the script for visitors' browsers),
[`src/`](src/) (service bindings, issues, costs, MCP), [`web/`](web/) (dashboard),
[`migrations/`](migrations/) and [`test/`](test/).

## Deployment

Cloudflare Workers Builds deploys every push to `main`. Migrations, Access changes and
switching an app on are separate, authorized steps; a passing dry-run does none of them. Follow
[setup](docs/SETUP.md).

## Documentation

| Document | Contents |
| --- | --- |
| [Add an app](docs/INSTALL.md) | Preparation, tag, what is counted, asking first, events, troubleshooting |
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
| [Contributing](CONTRIBUTING.md), [Changelog](CHANGELOG.md) | How to propose a change; what changed |

## License

[Apache License 2.0](LICENSE). Copyright 2026 Esau Engineering. [CONTRIBUTING.md](CONTRIBUTING.md) explains how
to propose a change, and which changes need a privacy review first.
