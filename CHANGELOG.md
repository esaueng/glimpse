# Changelog

Changes that someone who uses, runs or connects to Glimpse would notice. There are no numbered releases yet: `main` is
what runs. What was checked in production is in the [validation ledger](docs/VALIDATION.md).

## Unreleased

### Added

- Apache-2.0 license, contributing guide and this changelog.

### Changed

- OpenZCAD Beta and Stable are two separate apps, with one filter system on every page
  ([#56](https://github.com/esaueng/glimpse/pull/56), optional migration `0010`).
- The Cloudflare monitor checks the account by its ID (`CF_ACCOUNT_ID`) instead of the name "Esau", so it works with any
  account. Its coverage row is now called "Cloudflare connection".
- Only a signed-in person can change apps and webhook sources. An Access service token gets 403 there. It can still
  read, triage issues and change budgets.
- The report inspector leaves out rows it does not know and says how many, instead of refusing the whole report.
- The opt-in example on the Apps page and in the install guide works with a strict Content Security Policy.

### Fixed

- Privacy page and documents: what the three built-in apps send today, how event names and campaign fields are
  scrubbed, that a backup can restore a deleted daily salt, and that `data-manual` still sends the page path.

## December 2026

- Web analytics for any app: basic data for every visitor, detailed data after opt-in
  ([ADR 0002](docs/decisions/0002-general-purpose-analytics.md)), with a new interface.

## October and November 2026

- Private dashboard for OpenZCAD, OpenFEA and OpenLattice3D, Cloudflare costs, issue inbox and agent access (MCP).
