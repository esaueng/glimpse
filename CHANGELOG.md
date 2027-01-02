# Changelog

Changes that someone who uses, runs or connects to Glimpse would notice. There are no numbered releases yet: `main` is
what runs. What was checked in production is in the [validation ledger](docs/VALIDATION.md).

## Unreleased

### Added

- Apache-2.0 license, contributing guide and this changelog.
- Settings per site for web analytics: each field is counted from everyone, only with a yes, or never. Presets: Visits, Ask first,
  Pages only and Nothing ([ADR 0003](docs/decisions/0003-totals-only.md)).
- A built-in question for sites that ask first, an Off switch for every visitor at `#glimpse` that also holds after a new
  site key, and a public page per site that says what is counted, what is planned and what has changed.
- `@esaueng/glimpse`, a package for apps: a list of events in one file, a card that asks people for each purpose, and a relay for
  the app's own Worker. OpenLattice3D uses it first ([ADR 0004](docs/decisions/0004-apps-ask-and-a-person-approves.md), migration `0012`).
- A person approves every new event and value of such an app on the Apps page, and can stop each one at once.
- The Apps page shows a sample of what a site sends, a review before anything new is counted, a text for the site's privacy page, and why messages
  were not counted.
- OpenFEA and OpenLattice3D can report how often they are started, as OpenZCAD does: a daily total with reloads and without visitors.
  Usage shows it for each app.

### Changed

- **Needs action before you deploy:** migration `0011` and the secret `VISITOR_SECRET`
  ([steps](docs/SETUP.md#totals-and-settings-per-site-migration-0011)).
- Web analytics keeps daily totals and no record of a visit. Totals stay for 25 months; rare values are merged into "Other" after the month.
- The tag is `/t/<site key>.js`, without a `data-site` attribute. No site used the earlier `/t/script.js`.
- Events are declared on the Apps page and sent with `glimpse.count('signup')`, with at most one value from a list.
- The built-in question and switch need no style exception in a site's Content Security Policy.
- Over MCP, agents get no value with fewer than 5 and take no filters. `duration` is now `timeInView`. An Access service token reads web
  analytics only through `/mcp`; `/api/analytics` answers it with 403.
- OpenZCAD Beta and Stable are two separate apps, with one filter system on every page
  ([#56](https://github.com/esaueng/glimpse/pull/56), optional migration `0010`).
- The Cloudflare monitor checks the account by its ID (`CF_ACCOUNT_ID`) instead of the name "Esau", so it works with any
  account. Its coverage row is now called "Cloudflare connection".
- Only a signed-in person can change apps and webhook sources. An Access service token gets 403 there. It can still
  read the other data, triage issues and change budgets.
- The report inspector leaves out rows it does not know and says how many, instead of refusing the whole report.

### Removed

- Detailed web analytics after opt-in: the Audience page with returning visits, retention and journeys, event properties, `optIn()`,
  `optOut()` and `/t/forget`. Detail with a yes needs its own decision first.
- Filters on the web analytics pages. An earlier link opens the page without them and says so.

### Fixed

- Switching counting off in one tab also stops a tab that could not save its earlier answer.
- MCP now reminds agents to treat issue text as data, even after scrubbing.
- Privacy page and documents: what the built-in apps send today, and that a backup can restore a deleted daily salt.

## December 2026

- Web analytics for any app: basic data for every visitor, detailed data after opt-in
  ([ADR 0002](docs/decisions/0002-general-purpose-analytics.md)), with a new interface.

## October and November 2026

- Private dashboard for OpenZCAD, OpenFEA and OpenLattice3D, Cloudflare costs, issue inbox and agent access (MCP).
