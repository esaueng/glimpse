# Roadmap and open work

There is no issue tracker for Glimpse; this page collects the plan that was
previously spread across the README and `docs/`. It separates what has recorded
evidence from what is only merged or planned. Written 12 November 2026 against
main `e5f529e`; nothing here was checked against production while writing it. Web
analytics (ADR 0002) was added on 22 December 2026 and checked in production that day. Totals and settings per
site (ADR 0003) were added and deployed on 26 December 2026.

Rules for this page:

- **Verified** means the [validation ledger](VALIDATION.md) records the check.
  Merged code, a passing dry-run or a checked-in configuration value is not
  evidence that production runs it.
- **Unverified** or **not recorded** means the state is unknown, not that it
  failed.
- Production migrations, deployments, secrets and Access changes need the
  owner's explicit authorization. Items that need it say so.

## Current state

| Area | State | Date | Evidence |
| --- | --- | --- | --- |
| Protected dashboard at `glimpse.esau.app` | Verified: hostname-wide Access application, owner-only policy, Worker JWT verification, D1 reads through `/api/stats` | 15 Oct 2026 | [Production hostname and Access verification](VALIDATION.md#production-hostname-and-access-verification) |
| Isolated Preview environment | Verified: separate `glimpse-preview` D1 database and Access audience | 15 Oct 2026 | [Preview configuration repair](VALIDATION.md#preview-configuration-repair-15-october-2026) |
| Glimpse migrations `0001`–`0003` | Verified applied on Production and Preview | 16 Oct 2026 | [Applied migrations](VALIDATION.md#applied-migrations) |
| OpenZCAD migration `0028_glimpse_consent.sql` | Verified applied | 16 Oct 2026 | [Applied migrations](VALIDATION.md#applied-migrations) |
| App integrations (OpenZCAD #689, OpenFEA #149, OpenLattice3D #74) | Verified merged and deployed | 15–16 Oct 2026 | [Initial deployment snapshot](VALIDATION.md#initial-deployment-snapshot--16-october-2026-utc) |
| Collection in all three apps | Verified: both flags enabled by the owner; opted-in workspace opens received from all three apps; a nonempty OpenZCAD account snapshot visible | 16 Oct 2026 | [Latest live verification](VALIDATION.md#latest-live-verification--16-october-2026-utc) |
| Dashboard redesign, timeframe picker, refresh fix, query reuse (#21, #22, #24, #25) | Merged 19–21 Oct 2026. Main deploys through Workers Builds, but no production check is recorded | — | Not yet recorded |
| Cloudflare usage and cost page (#26) | Merged 24 Oct 2026. Production state not recorded | — | Not yet recorded |
| Cloudflare monitor enabled in production configuration (#27) | Verified: `0004` applied, both secrets present, hourly runs succeed for all 24 sources. Billing totals and app classification are not checked; see open item 1 | 22 Dec 2026 | [Rollout](VALIDATION.md#web-analytics-rollout--22-december-2026) |
| Public demo at `/demo` | Verified: serves the build of `c0eba27` with `connect-src 'none'`. It deploys manually and separately from main | 26 Dec 2026 | [Rollout](VALIDATION.md#openzcad-beta-and-stable-rollout--26-december-2026) |
| Web analytics for any app ([ADR 0002](decisions/0002-general-purpose-analytics.md)) | The version with visit records: deployed with migrations `0008` and `0009`; `/t` is public. No app has a hostname, so nothing is collected | 22 Dec 2026 | [Rollout](VALIDATION.md#web-analytics-rollout--22-december-2026) |
| Totals and settings per site ([ADR 0003](decisions/0003-totals-only.md)) | Deployed with migration `0011` and the secret `VISITOR_SECRET`. No app has a hostname, so nothing is collected | 26 Dec 2026 | [Rollout](VALIDATION.md#totals-and-settings-per-site-rollout--26-december-2026) |
| Hosted CI and branch protection | Workflows exist for `verify`, `commit-privacy`, `secret-scan`, `history-privacy` and `dependency-review`. Repository visibility and required checks are repository settings and are reported, not recorded here; see [publication review](PUBLICATION.md#ongoing-checks) | — | Reported |

## Web analytics rollout

Tick a step only when its result is in [VALIDATION.md](VALIDATION.md). Steps 1 to 7 and 11 need the owner. Commands and rules are in
[SETUP.md](SETUP.md#totals-and-settings-per-site-migration-0011) and [INSTALL.md](INSTALL.md).

Done on 22 December 2026, for the first version: [ADR 0002](decisions/0002-general-purpose-analytics.md) accepted, migrations `0008` and `0009` applied, `/t` opened
with an Access bypass and a Managed Challenge exception ([record](VALIDATION.md#web-analytics-rollout--22-december-2026)). Both exceptions stay.

- [x] 1. Decide what replaces visit records. [ADR 0003](decisions/0003-totals-only.md), 26 December 2026.
- [x] 2. Note a D1 restore point of Preview and Production.
- [x] 3. Apply `0011_counts.sql` to Preview, then to Production, from the pull request's branch and before merging: `main` does not have
  the file yet, and it deploys by itself.
- [x] 4. Set `VISITOR_SECRET` for Production and for Previews, with different values. Then note the ID of the version that runs, for the way back.
- [ ] 5. ~~Merge~~ (done, [record](VALIDATION.md#totals-and-settings-per-site-rollout--26-december-2026)). Check that the existing pages still work, that Settings → Apps lists the four
  built-in apps with "No hostname yet", that **Nothing** is selected in each when opened, and that the page does not say that the secret is missing.
- [ ] 6. Choose the first site and write down its visitors' countries. A small, ordinary website: OpenZCAD, OpenFEA
  and OpenLattice3D must change their notices first ([why](PRIVACY.md#before-collection-starts-2)).
- [ ] 7. Set what it counts and from whom, add its hostname, and review its notice, audience and lawful basis.
- [ ] 8. In that site's repository, add the tag, the Glimpse origin in `script-src` and
  `connect-src`, the privacy text and a link to the Off switch.
- [ ] 9. Verify on the live site: **Receiving** on the Apps page; no cookie; no browser storage before a choice; no
  message with Global Privacy Control on or after Off; with **Ask first**, no message before Yes; the public page says what is set.
- [ ] 10. The day after, confirm that only today's codes (`seen`) and one salt exist. After the first merge of rare values, confirm that totals did not change
  (production D1 read).
- [ ] 11. Repeat 6 to 10 for each further site. The demo is a separate deployment (`npm run deploy:demo`).

**Undo:** pause the app on the Apps page, which stops counting within a minute. Then remove the
tag, and the bypass if no app uses it. See [SETUP.md](SETUP.md#way-back).

## One package for apps

[ADR 0004](decisions/0004-apps-ask-and-a-person-approves.md): `@esaueng/glimpse`, first in OpenLattice3D. Tick a step only when its result is in
[VALIDATION.md](VALIDATION.md). All of them need the owner. Commands are in [SETUP.md](SETUP.md#one-package-for-apps-migration-0012).

- [x] 1. Decide who approves, how long an earlier yes lasts, whether there is an ID, and where the package lives. 26 December 2026.
- [x] 2. Approve the sentences and the text of OpenLattice3D's card, and that it asks after an export until someone answers. 26 December 2026.
- [ ] 3. Note a restore point; apply `0012_app_events.sql` to Preview, then to Production. Preview: done on 26 December 2026.
- [ ] 4. Merge Glimpse. Check that OpenLattice3D's totals still arrive.
- [ ] 5. Create the npm account and the scope `@esaueng`, publish version 0.1.0, and allow this repository to prepare the next ones.
- [ ] 6. Merge OpenLattice3D's pull request. Check on the live site: nothing is sent before a yes; an earlier yes still counts; Global Privacy Control stops everything.
- [ ] 7. Look through its list in Glimpse. Stop one event and confirm that its total no longer grows.
- [ ] 8. From 26 June 2027, or six months after step 6: confirm that people with an earlier yes are asked again.

Then OpenFEA and OpenZCAD move, one at a time, and Glimpse learns to show the totals of an app that is not built in.

## Next steps for web analytics

Not started, in rough order. Items marked * change what is stored or sent and need a privacy review first.

| Item | Note |
| --- | --- |
| Detail with a yes * | A random ID, returning visits, language, screen class, region and app version, only for people who say yes, each as its own line. Not planned: the owner left the ID out on 26 December 2026 ([ADR 0004](decisions/0004-apps-ask-and-a-person-approves.md)) |
| Goals | Name an event or page as a goal and show how often it was reached beside the number of visits. Funnels need more than totals |
| Email reports and alerts * | Weekly summary; alert on a traffic spike or when an app stops sending. Needs an email sender |
| CSV export | Download what a page shows |
| Ranges over 90 days | Totals are kept for 25 months, but a page shows at most 90 days at a time |
| More languages | The question and the Off switch are in English only |
| Native and server events API * | For desktop, mobile and backend events that have no page or `Origin`. Needs a secret key per app and its own abuse limits |
| Light theme | The dashboard is dark only |
| First-party proxying * | Serve the script from the app's own domain. Fewer blocked requests, but it must not bypass a visitor's choice; signals stay binding |

## Open rollout and verification items

Each item needs a recorded result in [VALIDATION.md](VALIDATION.md) before it
moves to the table above. Owners are unassigned until someone takes the item.

Items that need Cloudflare account access, including applying migrations `0004`
and `0005` before esaueng/glimpse#32 is merged, were deferred by the owner on
13 November 2026 and stay with the owner. No Cloudflare credential is stored for
automated sessions.

| # | Item | Method | Pass criterion | Owner | Account authorization |
| --- | --- | --- | --- | --- | --- |
| 1 | Cloudflare monitor state | Check the remote D1 migration ledger for `0004_cloudflare.sql` on Preview and Production; list Production Worker secrets by name only; read `cf_coverage` after a `17 * * * *` run; open the Costs page | `0004` applied on both databases; `CF_ACCOUNT_ID` and `CF_API_TOKEN` present on Production only; at least one scheduled run recorded, with `cf_coverage.last_success` set for each source; billing totals match Cloudflare's own view; private apps classified; account budget set. The collector is skipped until both secrets exist (`configured` in `src/cloudflare/store.ts`), so a quiet page alone does not show failure | unassigned | Yes: migration, secrets, read of production tables |
| 2 | Account permission expiry and withdrawal | In OpenZCAD, let a test account's 30-day permission expire, and separately withdraw it; observe the next snapshots | The account leaves the next snapshot after expiry or withdrawal; nothing else about it reaches Glimpse | unassigned | Yes: production OpenZCAD account and snapshot reads |
| 3 | Retention cron execution | After the first rows pass 90 days, read the oldest `day` in `daily_counts` and `daily_census` after the `31 3 * * *` run | No row older than 89 days before the current UTC day remains. Collection started 16 Oct 2026, so the first rows become eligible around mid-January 2027 | unassigned | Yes: production D1 read |
| 4 | Anonymous Access behaviour beyond the bot challenge | From a client that passes the zone challenge without an Access session, request `/`, `/api/stats` and `/healthz` | Access login redirect or 401/403 from the Worker; no application data. Probes so far stop at the 403 challenge, which does not prove this ([ledger](VALIDATION.md#production-hostname-and-access-verification)) | unassigned | Possibly: may need a temporary, scoped test rule; never weaken the live challenge |
| 5 | Infrastructure log and backup retention. Written down for Glimpse on 22 December 2026 ([PRIVACY.md](PRIVACY.md#limits-and-legal-caveats)); the app Workers' own logs remain | Inspect retention and access for app Worker logs, edge and Access logs, and D1 Time Travel/backups | Each system's retention is written down and is consistent with [PRIVACY.md](PRIVACY.md#transport-and-operational-limits) | unassigned | Yes: account settings read |
| 6 | Privacy review of the Cloudflare monitor | Review the infrastructure-monitor section of [PRIVACY.md](PRIVACY.md): 400-day `cf_*` retention and the dashboard write path for budgets and app mappings (`POST /api/cloudflare/settings`) | Review recorded with a date; PRIVACY.md updated if anything changes | unassigned | No |
| 7 | Hourly census delivery | Read OpenZCAD's `daily_census` row for the current day twice, a few hours apart, on several days | The stored `generation` advances between reads within a day, and each UTC day has a row while any account permission exists | unassigned | Yes: production D1 read |
| 8 | Dashboard and demo deployment after #21, #22 and #26 | Confirm the private Worker version built from current main; run `npm run deploy:demo` under authorization; repeat the demo checks in [SETUP.md](SETUP.md#public-synthetic-demo) | Private dashboard shows five pages including Cloudflare; `/demo` serves the current build with `connect-src 'none'`; live paths still require Access | unassigned | Yes: production deployment |
| 9 | New diagnostic codes and account-activity counts (feature candidates 1 and 2) | Privacy review [approved 13 Nov 2026](PRIVACY.md#review-additional-diagnostic-codes-and-account-activity). The apps' code sends both (read 26 December 2026; [details](PRIVACY.md#what-the-apps-send-today)). `0005_census_activity.sql` is applied to Preview and Production. Next: confirm the running app versions; after a snapshot, open Usage for OpenZCAD Beta or Stable → Account activity | Diagnostic codes received from both apps; `0005` in both migration ledgers; `/api/stats` (opt-in) has no `pendingMigrations`; activity shows numbers or "Withheld", never a count below 5 | unassigned | Yes: production reads |
| 10 | OpenLattice3D targeted subset (feature candidate 3, [ADR 0001](decisions/0001-openlattice3d-v2-parity.md) Option B) | Merged in Glimpse. OpenLattice3D's code has the new consent version, notice, adapter and report download (read 26 December 2026). Next: confirm the running version, then open Issues, Performance and Usage with the OpenLattice3D filter | Legacy grants not carried over, DNT/GPC and withdrawal tested; [PRIVACY.md review](PRIVACY.md#review-openlattice3d-targeted-subset-adr-0001) preconditions met; opted-in OpenLattice3D diagnostics, export times, project sizes, categories and cell-count ranges visible; no other v2 event accepted from it | unassigned | Yes: production reads |
| 11 | Issue inbox and Workers Issues webhook | ~~Apply `0006_issues.sql` to Preview and Production; add the `/hooks` Access application; WAF exception; connect Workers Issues; Real-Time Issue policy~~ (done); confirm the first real issue arrives ([setup](SETUP.md#issue-inbox-and-workers-issues-migration-0006)) | `0006` in both migration ledgers; `/hooks/x` gives 401 without a login page while `/` and `/api/issues` still require Access; "test received", then a real issue in the inbox. Record the first real payload's key paths and adjust the adapter if needed | unassigned | Yes: migration, Access policy |
| 12 | Agent access (MCP) | ~~Turn on Access **Managed OAuth** for the Glimpse application~~ (done); connect Claude Code with `claude mcp add --transport http glimpse https://glimpse.esau.app/mcp`; optionally create a service token and Service Auth policy for automations ([MCP](MCP.md)) | `initialize` and `get_health` succeed through Access from a client; a request without Access gets 401; a service-token call is accepted, or the JWT check is adjusted for service tokens and re-reviewed | unassigned | Yes: Access settings |
| 13 | OpenZCAD Beta and Stable as two apps | ~~After deploying, apply `0010_openzcad_stable_app.sql` to Preview, then Production~~ (done 26 December 2026, [record](VALIDATION.md#openzcad-beta-and-stable-rollout--26-december-2026)); sign in and check the Apps page, Traffic for OpenZCAD Stable and both apps' earlier totals ([steps and rollback](SETUP.md#openzcad-beta-and-stable-migrations-0007-and-0010)) | `0010` in both migration ledgers; Settings → Apps lists OpenZCAD Beta and OpenZCAD Stable; the earlier totals of both are unchanged | unassigned | Yes: migration |
| 14 | `kernel_refused` from OpenZCAD | ~~Stop sending the event from OpenZCAD Beta~~ (done: OpenZCAD pull request 3365, merged 26 December 2026). OpenZCAD Stable stops when that release is promoted. Glimpse refuses the event and stores nothing ([details](PRIVACY.md#what-the-apps-send-today)) | OpenZCAD Stable runs a release that includes pull request 3365 | unassigned | Yes: app release |

### Merged in November 2026, deployment not recorded

These are merged code changes, listed as written in November 2026 ("this branch" is the branch of that time). Treat them as unverified until deployed and
recorded in the ledger:

- A data-free "Analytics retention" heartbeat in the Cloudflare collection
  coverage table, so item 3 can be observed without reading rows. It is written
  to `cf_coverage`, so it needs migration `0004`; if the table is missing, the
  heartbeat is skipped and retention still runs.
- Named cron constants in `src/schedule.ts`, with a test that ties them to
  `wrangler.jsonc`.
- A 503 (with `Retry-After`) when the Access signing-key endpoint is
  unavailable, instead of a misleading 401.
- A 60-second clock tolerance for Access JWT time claims.
- The OpenZCAD `snapshot(...)` RPC returns `{ accepted }`, so a rejected
  (out-of-order) generation is visible to the caller.
- Collector hardening: alerts and retention run even when the identity check
  fails; unsupported datasets no longer stall backfill or send daily alerts;
  reads are capped instead of failing above 100,000 rows.
- A pending-migration guard: `/api/stats` needs `0001`–`0003` and
  `/api/cloudflare` needs `0004` in the D1 migration ledger, or they return a
  503 naming the missing migration. Deploying it before `0004` is applied leaves
  the Costs page on that 503; analytics are unaffected.
- The OpenLattice3D targeted v2 subset (feature candidate 3, ADR 0001 Option B):
  nine diagnostic codes, export time, saved project size, five feature
  categories and the new `lattice_cells` ranges, in live counts and local
  reports. No migration. OpenLattice3D's adapter and consent change came later; see
  open item 10.
- Four more diagnostic codes and optional OpenZCAD account-activity counts
  (feature candidates 1 and 2), with migration `0005_census_activity.sql`.
  `0005` is an *optional* migration for the guard: deploying before it is
  applied keeps `/api/stats` serving (it lists `0005` in `pendingMigrations`),
  and snapshots are stored without activity counts. The apps' adapters came later;
  see open item 9.

## Hygiene backlog

| Item | Why |
| --- | --- |
| Pending-migration check in the deploy flow | Migrations and the demo deploy are manual, while main deploys automatically, so code can reach production before its schema. A deploy step or start-up check should fail clearly when a required migration is missing. **Done on this branch (not deployed):** `REQUIRED_MIGRATIONS` in `src/migrations.ts` (a test fails if any `migrations/*.sql` is missing from it); `/api/stats` and `/api/cloudflare` read the `d1_migrations` ledger and return a 503 naming the missing migration; ingestion RPC is unchanged. Additive migrations can be listed under an optional surface (`census_activity` for `0005`), which is reported in `pendingMigrations` but never blocks a page |
| Split `tsconfig` per runtime | One `tsconfig.json` covers `src`, `web` and `test` with both DOM and Node types, so Worker code can use browser globals without a type error. **Done on this branch (not deployed):** `tsconfig.worker.json` (Workers types only), `tsconfig.web.json` (DOM) and `tsconfig.node.json` (tests, scripts, Vite configs); `npm run typecheck` checks all three. No type errors surfaced in `src/` |
| Freshness check for `worker-configuration.d.ts` | The generated file is committed; CI does not check that it matches `wrangler.jsonc` after `npm run types`. **Done on this branch (not deployed):** `npm run check:types` (in `npm run check` and CI) regenerates the types offline and diffs them; the committed file was stale against the installed workerd and was regenerated. Only the part derived from `wrangler.jsonc` is enforced; drift in the workerd runtime section after a Wrangler upgrade is a warning, so Dependabot updates still pass |
| Component tests for `web/Cloudflare.tsx` and `web/views.tsx` | Current tests cover the Worker, data semantics, ranges, the demo and configuration, not rendered components |
| Confirm where `.github/privacy` tests run | They run only in `history-privacy-request.yml` (pushes to any branch or tag, merge groups and fork pull requests), not in CI's `verify` job. **Recommendation: keep as is.** That workflow already runs them on every push to any branch or tag, and on PR #31 they ran as `history-privacy-regressions`. Adding them to `verify` would bring back the duplicate runs that commit `f1c2ad4` removed on purpose. Owner to confirm |
| Shared web hooks and one `Tile` | `web/views.tsx` and `web/Cloudflare.tsx` each define a `Tile`, and `web/Dashboard.tsx` and `web/Cloudflare.tsx` each keep their own loading and URL-state logic. Extract shared `useLoader`/`useUrlState` hooks and one `Tile` |

## Feature candidates

Details and privacy notes for each are in
[PROPOSED-METRICS.md](PROPOSED-METRICS.md). Priorities 1 to 3 are implemented here and in the apps' code
(read 26 December 2026); the others are not collected. Every candidate
needs a privacy review before work starts; for priorities 1 and 2 the review is
written into [PRIVACY.md](PRIVACY.md#review-additional-diagnostic-codes-and-account-activity)
and was approved by the owner on 13 November 2026; for priority 3 the owner chose
ADR 0001 Option B the same day, with its
[review](PRIVACY.md#review-openlattice3d-targeted-subset-adr-0001).

These are candidates for the service-binding metrics. Web analytics answers some of the deferred ones
for apps that use the script; see [PROPOSED-METRICS.md](PROPOSED-METRICS.md#what-web-analytics-changes).

| Priority | Candidate | Status | Privacy review | Repositories | Migration |
| --- | --- | --- | --- | --- | --- |
| 1 | More diagnostic codes (`error_unresponsive`, `error_gpu_lost`, `error_out_of_memory`, `error_worker`) | Implemented in Glimpse (allowlist, labels, Issues page, reports, demo, tests) and in the code of all three apps | Approved 13 Nov 2026. Fixed enum values only; lowest risk | glimpse (`src/expanded.ts`), OpenZCAD, OpenFEA | No: values live in the code allowlist |
| 2 | Snapshot active accounts (7 and 30 days) and idle accounts (90 days or more) | Implemented in Glimpse (optional contract fields, k-threshold K = 5, `/api/stats`, Overview, demo, tests) and in OpenZCAD's code | Approved 13 Nov 2026 as drafted: K = 5, no rounding. OpenZCAD's account permission version 3 names save activity | glimpse (census schema), OpenZCAD | Yes: `0005_census_activity.sql`, optional for the guard; applied 13 Nov 2026 |
| 3 | OpenLattice3D v2 targeted subset | [ADR 0001](decisions/0001-openlattice3d-v2-parity.md) accepted 13 Nov 2026: Option B. Implemented in Glimpse (allowlist, `lattice_cells` ranges, reports, Issues/Overview/Storage panels, demo, tests) and in OpenLattice3D's code, with a new consent version (open item 10) | [Accepted 13 Nov 2026](PRIVACY.md#review-openlattice3d-targeted-subset-adr-0001) with the ADR choice | glimpse (`src/expanded.ts`), OpenLattice3D | No |
| Deferred | Active installs, new installs, time since last open, session length, platform | Blocked | Blocked: each conflicts with current [PRIVACY.md](PRIVACY.md) promises or consent text, which must be revised first. Time since last open is a returning-visitor metric; platform is a fingerprinting dimension on small populations | glimpse, all apps | Possibly |
| Later | Accounts by storage used, revisions per project, model size (OpenFEA half), export formats | Not started | Not started. Snapshot ranges need the same k-threshold; import formats and WebGPU use are already partly covered by existing metrics | glimpse, OpenZCAD, OpenFEA | Snapshot fields: yes |
| Deferred | App-version dimension | Blocked | Blocked on contract redesign: `record({ level, event, bucket })` has exactly three keys and no room for a dimension | glimpse, all apps | Yes |

## Non-goals

### Service-binding metrics

These follow from [PRIVACY.md](PRIVACY.md) and are not on the roadmap. They still hold in full for
the metrics that OpenZCAD, OpenFEA and OpenLattice3D send through service bindings:

- No unique-user, consent-rate, per-person funnel or returning-visitor metric,
  and no cross-app join.
- No session joins, session IDs or reconstructed individual timelines.
- No per-person or per-account data in Glimpse: no persistent visitor
  identifier, IP, user agent, URL, filename, project name or email, and no
  per-account snapshot rows.
- No raw event store, raw error text or stacks, URL capture, GeoIP or custom
  dimensions.

Changing any of these needs a fresh design and consent review, as PRIVACY.md
states.

### Web analytics

[ADR 0002](decisions/0002-general-purpose-analytics.md) (22 December 2026) and [ADR 0003](decisions/0003-totals-only.md) (26 December 2026) are that review
for web analytics. They change these points there, and only there:

| Non-goal above | In web analytics |
| --- | --- |
| No unique-user metric | Visitors per app and UTC day, counted with a nameless code that is deleted after the day |
| No URL capture, GeoIP or custom dimensions | Totals per page path with IDs replaced, per country, and per declared event with at most one listed value |

These stay non-goals for web analytics too:

- No record of a visit, no returning-visitor metric, no persistent identifier and no individual timeline. A later step may ask for some of it with a yes, after its own decision.
- No join of visitors across apps, and no linking to accounts, names or email addresses.
- No stored IP addresses, user-agent strings, full URLs, page titles, form input, free text or session recording.
- No cookie, and nothing in browser storage except the visitor's own choice.
- No way around Off, Global Privacy Control or Do Not Track.
- No advertising use, sale or sharing of visitor data.

## Dependency updates

Dependabot PR #31 (jose 6.2.15, vite 8.3.6, vitest 5.1.0, wrangler 4.157.0 /
workerd 1.20261103.1; patch and minor only) was merged on 13 November 2026,
after its transient `secret-scan` failure (gitleaks download HTTP 504) passed on
re-run. This branch merges it and regenerates `worker-configuration.d.ts` for the
new workerd. The gitleaks download now retries for up to two minutes and is
still checked against its checksum.
