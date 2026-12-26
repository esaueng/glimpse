# Validation and rollout record

Entries are newest first. The summary below is the current reading of this
ledger; the dated entries are the evidence. Open work, owners and pass criteria
are tracked in the [roadmap](ROADMAP.md).

## Current state

Last recorded production check: **26 December 2026 UTC**, of migrations `0010` and `0011`, the deployments and signed-out access only
([record](#totals-and-settings-per-site-rollout--26-december-2026)). Web analytics was checked on 22 December 2026, and the
last broader check was on 16 October 2026.

- **Verified on 16 October 2026:** the Access-protected dashboard at
  `glimpse.esau.app` and its isolated Preview environment; Glimpse migrations
  `0001`–`0003` on Production and Preview; OpenZCAD `0028_glimpse_consent.sql`;
  the OpenZCAD, OpenFEA and OpenLattice3D integrations deployed; collection
  enabled by the owner in all three apps, with opted-in workspace opens received
  from each and a nonempty OpenZCAD account snapshot. Browser analytics still
  require each person's opt-in.
- **Not yet recorded:** anything merged after 16 October 2026, including the
  dashboard redesign and timeframe picker (#21, #22), the refresh and query
  fixes (#24, #25) and the Cloudflare usage and cost page (#26). See
  [roadmap open items](ROADMAP.md#open-rollout-and-verification-items).
- **Deployed, not collecting:** web analytics ([22 December 2026](#web-analytics-rollout--22-december-2026)). No app has a
  hostname. A test visit was stored and erased. Its pages behind the sign-in and other browsers than Chromium are unchecked.
- **Deployed, not collecting:** totals and settings per site ([26 December 2026](#totals-and-settings-per-site-rollout--26-december-2026)).
  No app has a hostname yet. The pages behind the sign-in and the scheduled jobs of this version are unchecked.
- **Still unverified:** account-permission expiry and withdrawal propagation,
  retention cron execution, hourly census delivery, anonymous Access behaviour
  past the zone bot challenge, and infrastructure log/backup retention.

Test counts, flag values and "not deployed" statements in the history below
describe their own date. Where a later entry changed them, the statement is
marked **Superseded**.

## One package for apps, rollout — 26 December 2026

**Production and Preview, the migration only**, each authorized by the owner. The merge and the npm package are still open. Times are UTC. Rules:
[ADR 0004](decisions/0004-apps-ask-and-a-person-approves.md).

| Step | Result |
| --- | --- |
| Restore points | Noted for both databases before the migration: Preview 18:21, Production 18:37 |
| Migration `0012` | Applied through the Cloudflare API from the pull request's branch, before the merge: Preview 18:21, Production 18:37, with an entry in `d1_migrations`. The file's SHA-256 was compared first |
| State after, both | `app_files` exists and is empty. `approvals` holds the 36 values of OpenLattice3D: 15 for usage, 11 for diagnostics, 10 for performance. No other table changed its number of rows; `daily_counts` on Production still has 1,630. Every value that OpenLattice3D has sent there so far is among the 36 |

**Not checked:** the new Worker with this migration, on Preview or Production; its pages need the sign-in.

## Totals and settings per site, rollout — 26 December 2026

**Production and Preview**, each step authorized by the owner. Times are UTC. Rules: [ADR 0003](decisions/0003-totals-only.md).

| Step | Result |
| --- | --- |
| Restore points | Noted for both databases before the migration: Preview 06:09, Production 06:39 |
| Migration `0011` | Applied through the Cloudflare API from the pull request's branch, before the merge: Preview 06:09, Production 06:39, with an entry in `d1_migrations`. The file's SHA-256 was compared first |
| State after, both | `counts`, `seen`, `policies`, `refusals` and `merged` exist. The four built-in apps have a policy that counts nothing. The service data was unchanged. Production has 1,630 rows in `daily_counts` and 228 in `daily_counts_stable`; both tables are empty on Preview. (Corrected later the same day: this said that the 228 rows were on Preview) |
| `VISITOR_SECRET` | Set for Production and for Previews, with different random values. The version that ran before the merge is `c2784229`; it is the way back |
| Deployment | #60, merged as `e03d612`; live as Worker version `2acfe863`. All checks of that commit passed. Bindings, secrets and both cron triggers are kept |
| Signed out | `/` and `/api/apps` ask for the sign-in; `/t/<site key>.js` 200 with 12,220 bytes; the old `/t/script.js` and the public page of an app without a hostname 404, both as intended |

**Not checked:** Settings → Apps and the other pages after sign-in, the hourly and nightly jobs on this version, screen
readers, and browsers other than Chromium.

## OpenZCAD Beta and Stable, rollout — 26 December 2026

**Production and Preview**, authorized by the owner. Times are UTC.

| Step | Result |
| --- | --- |
| Deployment | #56, merged as `2656b5e` at 00:59; live in the same minute as Worker version `889c3607`. All checks of that commit passed |
| State before | Both ledgers had `0001`–`0009`. `apps` had the three built-in apps, without hostnames. `issues` had none for OpenZCAD |
| Migration `0010` | Applied through the Cloudflare API after the deployment, Preview at 01:03:43 and Production at 01:03:52, with an entry in `d1_migrations` |
| State after, both | `openzcad-stable` added as **OpenZCAD Stable**, built-in, amber, without a hostname. `openzcad` renamed to **OpenZCAD Beta**. One row added, one renamed, no issue moved. Nothing new is collected |
| Signed out | `/`, `/api/apps` and `/api/stats` 403; `/mcp` 401; `/t/script.js` 200, same bytes as the repository |
| Public demo | Worker `glimpse-demo`, version `17f7398b`, from `c0eba27` (#57), live at 02:31. It replaced `4f8f959c` from `74f21f6`, live at 02:21. Its files 200, same bytes as the build; Cloudflare adds a script to the page, which the demo's policy blocks. `/demo/api/stats` and `/demo/t/script.js` 404, `/demo-other` 403. Opened in Chromium at desktop and phone size. Request logging, on since 22 December, is off again as `wrangler.demo.jsonc` says |

**Not checked:** the dashboard after sign-in, including that Traffic opens for OpenZCAD Stable and that the earlier totals of
both apps read the same as before. No restore point was noted before the migration.

## Web analytics, rollout — 22 December 2026

**Production and Preview**, authorized by the owner, who also accepted
[ADR 0002](decisions/0002-general-purpose-analytics.md) as written that day. Times are UTC.

| Step | Result |
| --- | --- |
| State before | Production had migrations `0001`–`0007`; Preview had `0001`–`0006`. No deployed Worker used rate-limit namespaces 8101–8106 |
| Restore points (D1 Time Travel) | Production, 09:23: `00001110-00000000-00005149-c2003e32734fb9b2d731bfdd06ff243e`. Preview, 09:19: `0000000c-00000000-00005149-17ea157fcde701b46fa89a1005a689fc` |
| Migrations `0008` and `0009` | Applied through the Cloudflare API, Preview first, with the files' SHA-256 checked and entries in `d1_migrations` as Wrangler writes them. The definitions of `apps`, `visits`, `events` and `visitor_salts` equal a local run. Row counts of ten existing Production tables did not change. `0007` followed on Preview at 11:52; its tables equal Production's |
| Deployment | #53, merged as `6d005bf`; live at 09:24. All checks of that commit passed |
| Access | New application **Glimpse tracker** for `glimpse.esau.app/t` only, Bypass for Everyone. The **Glimpse** application is unchanged |
| Managed Challenge | One exception added for `/t/`; the rest of the rule is unchanged |
| Signed out, tracker | `/t/script.js` 200, same bytes as the repository, no cookie. `/t/event` with `{}` 400, with an unknown site key 403. `/t/forget` with `{}` 400 |
| Signed out, private | `/`, `/api/apps`, `/api/stats`, `/t`, `/tx` and `/t/../api/apps`: 403 from the challenge. `/mcp`: 401. `/t/..%2fapi/apps`: 404 |
| Real visit | Chromium with the live script on a stand-in page for `rollout-check.example.com`, a temporary app. Stored as designed: path without the query string, campaign, country and browser; no time, properties or ID before opt-in, and no browser storage. After opt-in: region, language, properties, and four actions in one 42-second visit. `optOut()` returned `true`; no opted-in row and no storage entry were left |
| Clean-up | The temporary app and its two basic visits were deleted. No visits and no events remain; one daily salt and one erasure mark |
| Public demo | Worker `glimpse-demo`, version `1818452f`, from `6d005bf`. Its files 200, `/demo/api/stats` and `/demo/t/script.js` 404, `/demo-other` 403. Looked at in Chromium at desktop and phone size. One stylesheet request failed seconds after publishing; 20 requests and 16 page loads after that were clean |
| Cloudflare monitor | `0004` applied, secrets `CF_ACCOUNT_ID` and `CF_API_TOKEN` present, all 24 sources `ok` in the 16:17 run of the new version |

The two basic actions of the test were stored as two visits, because the test machine changes its IP address on every request
([known limit](PRIVACY.md#limits-and-legal-caveats)).

**Not checked:** the dashboard after sign-in, basic visits from one steady address, rate limits in use, the nightly retention job,
Safari, Firefox and real phones.

## Web analytics, local checks — 22 December 2026

**Local only.** Nothing here was run against production, Preview or a hosted CI job. No
migration was applied remotely and nothing was deployed. Checked on a clean copy of commit `bc46a64`.

| Check | Result |
| --- | --- |
| `npm run typecheck`, `npm run check:types` | Pass |
| `npm test` | 355 tests in 24 files pass |
| `npm run check:deploy`, `npm run check:demo` (Wrangler dry-runs) | Pass |
| `python3 -m unittest discover -s scripts -p 'test_*.py'`, workflow pin check | 4 tests pass; pass |
| Migrations `0001`–`0008` on an empty local D1 database | Applied |

**In a real browser.** Chromium opened a test page on another local port that loaded the tracker from
`wrangler dev`, with a Content Security Policy naming only the Glimpse origin. The app
was registered directly in the local database, with detailed collection on. Rows were read from D1 after each step.

- A visit to `/pricing/12345678?utm_source=newsletter&secret=abc` was stored as `/pricing/:id`, source
  "newsletter", channel Email. The parameter `secret` was not stored. There was no cookie and no `localStorage` entry.
- A custom event with a property was stored without the property or its exact time before opt-in.
- After `glimpse.optIn()`, a further event stored its property and exact time, and the visit gained language,
  screen class, version and region. The two earlier events stayed basic. The browser held one entry.
- `glimpse.optOut()` returned `true`; no visit, event or browser entry was left.
- With `Sec-GPC: 1` on every request, nothing was stored.
- Without an Access token `/`, `/api/apps` and `/api/analytics/report` returned 401; an unknown `/t/` path returned 404.
- The page's console showed no error or policy violation.

**Covered by automated tests only:** the consent-version and app-switch rules, visits after 30
minutes, daily salts, origins and unknown keys, bots, rate limiting, retention, queries and
filters, app registry writes, MCP tools, and the wording of the Privacy page.

**After the review fixes, same day.** The checks above were repeated on the code as committed: 386 tests in
24 files, type checks and both Wrangler dry-runs pass. Tests now cover erasing only the detailed fields
after 90 days, late events after an opt-out, two people behind one address, and all three rate limits.
Opting in now starts a new visit and no longer upgrades the open one, unlike in the browser run above.

A second browser run used the production dashboard, the bundled Worker and local D1 in Miniflare:

- Adding an app from a pasted address showed its snippet, then changed to receiving when the first visit arrived.
- Visitors, visits and pageviews on Traffic equalled the database; a country filter and Back worked.
- Opt-out left nothing of that person's opted-in data. No address, user agent, query value or long ID was stored.
- All pages opened without console errors. With migration `0008` missing, Performance still worked and Traffic
  named the migration. Without an Access token every dashboard and API path tried returned 401.

**After five bug fixes, same day.** On the working tree before it was committed, 413 tests in 24 files, type checks, both
Wrangler dry-runs and the 4 script tests pass. The tests apply migrations `0001`–`0009` to local D1. They now cover
retrying a failed opt-out, long sessions on one page, the longest campaign tags, comparisons after old visits
expire, and names such as "Password reset". In the runs above, the tracker did not yet retry an opt-out
or report during use. A separate run in Chromium 159 with a controlled clock and a stand-in server checked only the script: wheel
and keyboard use was reported every four minutes, also when the page stopped the key events; a page scrolling by itself and typing inside
an embedded frame were not; and an unconfirmed opt-out older than 90 days was asked for once more, then removed.
The other changes were not checked in a real browser.

**Not checked:** the Access bypass and Managed Challenge exception; a real site; Safari, Firefox, mobile
browsers and desktop webviews; Cloudflare's real country, region and rate-limit behaviour; the
scheduled job in production; D1 at the expected volume; D1 Time Travel retention; legal requirements.

## Latest live verification — 16 October 2026 UTC

Collection was subsequently enabled with owner authorization, while optional
browser analytics remained consent-gated. The production configurations on main
for OpenZCAD, OpenFEA and OpenLattice3D now set both collection flags to true;
this enables ingestion, not browser consent. Glimpse has received optional
workspace activity from all three apps.

The OpenZCAD local-only cloud-load fix in
[#693](https://github.com/esaueng/OpenZCAD/pull/693) is merged and deployed.
Production build metadata returned commit
`c8e3ec650ad9c095a486221ab1f016e05594cf6a`. At 04:27 UTC, a signed-in Chrome
session with optional analytics already opted in reopened the built-in Mounting
Bracket example after a full reload. It remained local-only, offering **Save to
my account**. Across that reload, Glimpse's OpenZCAD `workspace_opened` total
increased from 10 to 11, while `error_cloud_load` and `cloud_status / other`
both remained at five. Those historical errors were retained. The consent
choice was left unchanged, and no private model was edited or uploaded.

The dashboard's optional view also showed one OpenFEA workspace open and two
OpenLattice3D workspace opens. These are anonymous aggregate event counts,
not distinct visitors or a per-project activity trail. A nonempty OpenZCAD
account snapshot was visible; expiry/withdrawal propagation and retention cron
execution still require separate production verification.

## History (superseded entries kept for the record)

These entries keep their original wording, reordered newest first, with added
**Superseded** and "as of this date" markers. Read them as what was true on
their date, not as current state.

### Initial deployment snapshot — 16 October 2026 UTC

This section records the earlier deployment before collection was enabled.
Its version IDs, empty counters and disabled flags describe that snapshot;
the live verification above supersedes those collection-status claims.

The owner explicitly authorized merging all three reviewed PRs, applying their
required migrations and deploying the updates. All three are merged; their
required checks passed at the final PR heads and their production Workers builds
succeeded. Existing automatic deployments were used; no CI protection was bypassed.

| Component | Merged change | Active production version |
| --- | --- | --- |
| Glimpse | [#7](https://github.com/esaueng/glimpse/pull/7), merge `477df3f` | `74b0b69c-d096-47b4-bb3e-74acb1f025ba` |
| OpenZCAD | [#689](https://github.com/esaueng/OpenZCAD/pull/689), merge `6d8276e` | `1051e80c-9009-4c0f-b9d4-c4c238d37e52` |
| OpenFEA | [#149](https://github.com/esaueng/OpenFEA/pull/149), merge `d843707` | `d7539848-b580-44bb-9f0f-fd71e5afd1f8` |

Glimpse's active version also includes the independently merged branding PR #8
on main `bf291a4`; those assets were preserved. OpenZCAD's final reviewed head
`e78fee20` includes the companion review's fixes and an awaited React `act` around
the asynchronous parameter-rename focus transition. Its focus assertions remain
unchanged; ten focused runs passed 80 tests, followed by the complete hosted
quality, validation, unit and six-shard browser checks. The merged main's
Cloudflare verify/upload and Workers Build checks also passed.

#### Applied migrations

- Glimpse Production: `0001_aggregates.sql`, `0002_openlattice3d.sql` and
  `0003_census.sql` are recorded as applied. The pending second and third
  migrations were applied during this rollout. Before/after reads confirmed
  zero aggregate rows/events and no inserted synthetic production events.
- Glimpse isolated Preview: `0003_census.sql` was applied through the dedicated
  Preview migration configuration; all three migrations are now applied.
- OpenZCAD's existing production database: `0028_glimpse_consent.sql` was applied
  before its automatic deployment. The post-migration read found zero account
  permission grants and generation zero. OpenFEA requires no migration.

All three remote migration targets report **no migrations to apply**. Read-only
Time Travel bookmarks were recorded before the production schema changes; no
existing account/project contents were exported.

#### Verified live

- Authenticated Chrome loads the compact dark Glimpse Overview, per-app/date
  controls, Basic/Optional views and Storage page through the protected
  `glimpse.esau.app` API. Production counts are genuinely empty (**superseded**:
  counts are no longer empty since collection was enabled); unsupported
  OpenFEA cloud-account measurements remain distinct from zero. No console
  warnings/errors were observed. Existing production/Preview Access audiences
  and separate databases were preserved.
- Anonymous HTTP probes receive Cloudflare's edge challenge (403) without
  application data. This does not independently prove the Access redirect or
  Worker JWT rejection after the edge challenge.
- The active app versions bind `GLIMPSE` to `glimpse` with their respective
  `OpenZCADIngest` and `OpenFEAIngest` entrypoints. Both apps' active
  `GLIMPSE_BASIC_ENABLED` and `GLIMPSE_USAGE_ENABLED` values are **false**.
  **Superseded:** collection was later enabled; see the latest live
  verification above.
- OpenZCAD `/api/health` returns 200 with its existing account/storage readiness
  checks true. Chrome loads the signed-out workspace and expanded Privacy & data
  notice with usage consent unchecked and no warning/error logs. No model edits
  or consent changes were made.
- OpenFEA's origin `/healthz` returns 200 and `status: ok`. Chrome loads its start
  page and expanded notice with consent unchecked and the report action disabled.
  No user file was opened and no consent was granted. A PWA-controlled browser
  navigation to `/healthz` renders the frontend fallback; the direct origin probe
  verifies the health endpoint separately.

#### Verification limits at the initial deployment

At this initial deployment, collection remained disabled. Live opted-in event delivery and nonzero aggregate
isolation, signed-in account permission/expiry/withdrawal propagation, hourly
census delivery and retention cron execution have not been verified in production.
The local/hosted regressions below cover collection contracts and handlers in test environments.
Infrastructure log/backup retention and anonymous behavior beyond zone bot
protection also remain separate operational checks. Enabling collection requires
a deliberate rollout and the applicable user choices; deployment alone does not
grant consent.

> **Superseded in part:** collection was enabled and opted-in delivery from all
> three apps was verified in the latest live verification above. Account
> expiry/withdrawal, hourly census, retention cron, anonymous Access behaviour
> and infrastructure retention remain open; see the
> [roadmap](ROADMAP.md#open-rollout-and-verification-items).

### Expanded analytics and top-bar dashboard (16 October 2026 UTC)

This follow-up is based on the merged dark theme, OpenLattice3D integration and
isolated Preview configuration. The new v2 details apply to OpenZCAD/OpenFEA;
third-app legacy counts and Preview/production separation remain supported.

Local service validation: `npm run check` passes **15 tests** (**superseded
count**: a source count at main `e5f529e` finds about 48 test cases) across real
Worker/RPC/D1/Access, preview configuration and dashboard measurement semantics,
plus typechecking and a clean Wrangler deployment dry-run. Four privacy-policy
regressions pass after synchronizing the newly merged CI policy. Tests cover strict event/report/census schemas, extra private
fields, concurrent app-separated counts, stock replacement rather than summing,
out-of-order deliveries across UTC days, retention, and environment JWT isolation.

Integration verification was run in the actual app checkouts:

- OpenZCAD: root **4,629 passed / 8 skipped**, web **2,956 passed**, parity
  **185 passed / 1 skipped**, typecheck and build/bundle gate passed. Lint has
  zero errors and the existing 16 hook warnings. The final consent/API/census
  probes passed (99 root and 62 web focused checks). Settings browser suite:
  **29 passed**, with the cloud-off cold reload repeated three more times.
  The full unrelated browser suite was not rerun. A newly merged master-switch
  guard exposed a startup edge during integration; v2 now rechecks the stored
  cloud choice on every send and the strengthened cold/cross-tab regressions pass.
  Census SQL tests migrate the real schema, including a legacy NULL-sized
  artifact inserted before the historical upload guards; those guards are kept.
- OpenFEA: core builds, all five package suites (**269 tests**), Cloudflare config
  verification, typecheck, root **1,520 tests**, production build and bundle budgets
  passed. Final targeted analytics/relay/storage checks: **31 passed**. Isolated
  real-Chrome STEP-selection and portable project-results probes passed. The
  initial sandboxed Chrome launch could not expose its test debugging port;
  running the same isolated probes with the required process permissions passed.

Chrome extension QA used a synthetic local D1 fixture, never production events.
Verified combined/per-app/Basic/Optional/date filters, empty results, stale data
on a failed refresh, Storage/Diagnostics/Privacy navigation, and preserved lattice
generation counts (3 generations, 1 export) in the third-app view. A valid pasted
report rendered only its own counts; adding a private-text field rejected it and
cleared the earlier report. File-picker automation requires the extension's
file-URL permission and was not completed; that broader permission was not granted.
The parser and byte/schema bounds are tested, and Paste JSON is fully exercised.

Design QA: Chrome screenshots at **1536×1024** and **390×844**, no page horizontal
overflow or unexpected browser warnings/errors. `view_image` compared the final
concept with desktop/mobile renders. Inspected top navigation/selection, title and
metric typography, dark palette and contrast, divided summary strip, chart axes,
bar shares, table density, spacing and mobile ordering. The overly small chart
labels and bars normalized to the largest bucket were corrected; bars now encode
share of observations. Above-the-fold copy is the concept plus explicit applied
scope and measurement corrections. Intentional additions: preserved third-app
labels/completed outcomes, accessible daily tables, and local Paste JSON. Dates
use native controls, data/UTC updates are real fixture values, and there is no
invented live metric or remaining material visual mismatch. Screenshots and the
local authorization fixture are outside Git; the latter is not shipped.

> **Superseded:** the paragraph below was true on its date. `0003_census.sql`
> and OpenZCAD `0028_glimpse_consent.sql` were applied later the same day and
> collection was enabled; see [Applied migrations](#applied-migrations) and the
> latest live verification. Expiry/withdrawal, hourly census, retention and
> infrastructure retention remain open in the [roadmap](ROADMAP.md).

**Not deployed or remotely migrated:** new service `0003_census.sql` (including
its isolated Preview DB) and OpenZCAD `0028_glimpse_consent.sql` need separate
migration authorization and rollout review. No expanded collection flags,
production data, Access policies or domains were changed. Production nonzero
cohort totals, real event delivery, expiry/withdrawal propagation, hourly census
and retention delivery, and infrastructure backups/log retention await staging
and production verification. Hosted CI/Preview results are recorded on the PRs;
local checks are not a claim that those hosted checks passed.

Final Overview refinement: removed the subtitle, chart caption, panel paragraphs,
report controls and footer. Detailed views retain definitions and local reports.
Chrome recheck at 1536×1024 and 390×844 shows no horizontal overflow; the desktop
Overview fits within 1024px height. Diagnostics still exposes report inspection,
with no console warnings/errors. Fresh screenshots were compared with the
top-bar concept using `view_image`. The reduced copy is intentional owner steering.

### Preview configuration repair (15 October 2026)

The missing `previews` configuration is repaired with an isolated `glimpse-preview` D1 database, a dedicated migration configuration and a separate Preview Access audience. Both migrations were applied to that staging database, not production. The saved `Glimpse previews` Access application protects only this Worker's preview URLs with the same exact-owner AND Cloudflare-login policy; no shared policy was edited.

The configuration regression checks database/migration-target alignment, separate JWT audiences, disabled production workers.dev and absence of production routes, crons or service bindings in Previews. Real local Worker tests reject tokens across both environments and verify that Preview counts do not enter the production test database. Local typecheck, nine regression scenarios and clean Wrangler build/dry-run passed. Hosted preview verification and GitHub CI are recorded on PR #5; the latter is independently blocked by account payments/spending limits until resolved (**superseded**: required hosted checks passed on the 16 October 2026 rollout PRs; see the initial deployment snapshot above). OpenLattice3D PR #74 passed its hosted checks, merged, and its automatic production build succeeded.

### OpenLattice3D extension (15 October 2026)

The third-app collector adds `OpenLattice3DIngest`, the fixed app/date filter and table labels, and separate generation outcome events. Generation counts are labeled independently from solver counts in the per-app view. The combined run total includes both. Its RPC allowlist rejects solver/FEA workflow events and other apps reject generation events.

`npm run check` passes (count as of this date): seven real Worker/RPC/D1/JWT scenarios, typecheck and clean deployment dry-run/build. The new regression upgrades a populated v1 database with `0002_openlattice3d.sql`, verifies old counts survive, accepts third-app metrics, rejects identity/unknown-app data and verifies combined/per-app reads. Production migration, deployment, app binding resolution and real delivery remain pending. No production migration, activation or manual deployment was performed for this extension. **Superseded:** `0002_openlattice3d.sql` was later applied (see [Applied migrations](#applied-migrations)) and OpenLattice3D workspace opens were received on 16 October 2026.

Chrome QA with a local synthetic-data server verified the third-app selector, Optional filter, `Lattice generations` total (3), workspace activity (5) and only OpenLattice3D event rows. No console errors/warnings were observed. These are synthetic UI fixtures outside source and production; the real Worker/D1/JWT tests above verify the backend separately. The OpenLattice3D consent UI was also checked on its local Worker at desktop and 390×844, including reload persistence and actual two-tab withdrawal.

### Historical implementation and setup checks

The entries below record earlier stages and their limitations at that time.
Their references to pending deployment, migrations or payment-blocked CI are
historical; the newer verification records above supersede those rollout claims.

15 October 2026. The owner authorized dedicated production database setup, the initial migration, and Glimpse deployment. The protected dashboard is live. No app analytics activation was performed (**superseded**: activated 16 October 2026).

#### Tested locally

- `npm run check` (count as of this date): TypeScript, six regression scenarios against real local Cloudflare Worker/RPC/D1, React/Vite production build automatically triggered by Wrangler from a missing `dist` directory, and Worker dry-run.
- Tests reject identifying/free-text/extra fields, app overrides, invalid dates/levels/buckets; validate JWT signature/issuer/audience/expiry; protect both assets and API; check concurrent atomic aggregation, app and level separation, and expiry filtering plus the actual retention handler's deletion.
- Browser QA uses the in-app browser with a locally signed test JWT and synthetic D1 counts. Verified combined totals (60 Basic requests), Optional totals (13 workspace opens, 2 exports, 3 solves), OpenZCAD-only isolation (8 opens, 0 exports/solves), date exclusion/empty state, native invalid-date validation, and no horizontal overflow at 390px.
- Desktop viewport 1505×1045 and mobile 390×844; full-page screenshots inspected. The concept and desktop/mobile renders were compared with `view_image`.
- Runtime dependencies have no npm audit findings at validation time. Miniflare 5 beta is a **development-only** dependency matching the version used by current Wrangler; no Miniflare code ships in the Worker.
- Three commit-identity regressions accept the approved public GitHub merge display name only for its allowlisted login, and continue rejecting private addresses and unapproved names. All current commit metadata passes locally.

#### Hosted build configuration

Cloudflare's Glimpse Production build command is `npm run build`; deploy remains `npx wrangler deploy`, with root `/`. After PR #2 was merged, production build `c544471e-5515-4dcd-87d3-a025837fb10c` on main `1f92aa3` successfully built/uploaded assets, then failed with Cloudflare error `10181` because `DB` referenced the all-zero placeholder ID.

The owner authorized the missing infrastructure work. A dedicated `glimpse` D1 database was created in Esau, its actual ID replaced the placeholder, and Wrangler applied `0001_aggregates.sql` successfully. A remote read confirmed its migration ledger entry and zero aggregate rows. No existing application database was reused, and no synthetic production events were inserted.

With the owner's separate Esau-only Wrangler authorization, source commit `4702ac79376afe509d25044ef0b8352ad968da23` was deployed as Worker version `f63cabb5-da44-4c66-8959-41b0eb0e585f`, with `glimpse.esau.app` and cron `31 3 * * *`. The deployed runtime configuration matches PR #3; merge that PR to retain the binding/domain/Access settings in future main builds (**superseded**: main now carries this configuration in `wrangler.jsonc`). No CI protections were bypassed or PRs merged by this deployment action.

GitHub Actions is separately blocked before jobs start by an account payment/spending-limit error (**superseded**: required hosted checks passed on the 16 October 2026 rollout PRs; see the initial deployment snapshot above). Hosted branch previews remain unconfigured (**superseded** by the Preview configuration repair above): the Previews Base UI displays the saved build command, but the observed branch job reports no build command and Wrangler requires a separate `previews` block with preview-safe bindings. Neither limitation is a successful hosted CI result. The production service was deployed directly with the owner's explicit authorization after local checks passed.

#### Visual verification

The generated concept guided the layout. Compared: header/hero copy and hierarchy; open four-column totals; app/date controls; activity chart; table/performance split; thin borders and spacing; footer; responsive stacking and control sizes. The above-the-fold headline, brand and intro match. Necessary additions are the Collection selector, explicit UTC/scope/status text and Basic “Not collected” labels. The histogram uses the actual fixed timing buckets rather than a continuous logarithmic axis. System typography is used without external font requests. These intentional changes reflect the two-level collection contract. No remaining material layout issue was observed.

The requested default dark theme replaces the original light palette throughout the canvas, controls, table, charts, labels, error and focus states. CSS and initial HTML both declare the dark color scheme, including native date controls; no preference storage or new dependency is used. Local Chrome QA at 1512px and 390px verified populated charts, OpenFEA Optional filtering (5 opens, 2 exports, 3 solves), no horizontal overflow, and no browser warnings/errors using synthetic local D1 data. Palette checks give text contrast of at least 6.42:1 and control-border contrast of 3.18:1. This theme change has not been deployed to production (**superseded**: the 16 October 2026 deployment loads the dark Overview).

Image generation was used only for the UI concept, not as a dashboard asset. Browser screenshots are QA artifacts kept outside the source tree; synthetic fixture generation and the temporary local authorization proxy are not production features or checked-in authentication bypasses.

#### Production hostname and Access verification

- `glimpse.esau.app` is attached to Worker `glimpse` for Production only. `workers.dev` and Preview URLs are disabled (**superseded** for Preview URLs: they were later enabled behind the separate `Glimpse previews` Access application; see the Preview configuration repair above).
- A hostname-specific self-hosted Access application named `Glimpse` protects every path on this hostname. It has exactly one Allow policy, `Internal admin tools - Cloudflare`: the verified owner's exact email AND Cloudflare login method. Cloudflare is the sole selected identity provider, with all-provider acceptance and WARP authentication off. There are no bypass, service-auth or broad account-member policies on this application. The existing shared policy was inspected without modifying it.
- After saving, reopening the application confirmed its hostname, policy and Cloudflare-only identity-provider selection. The policy tester allowed the verified owner and blocked the other three known identities. This tests last-seen identities, not every possible real-world login.
- Chrome completed Cloudflare authentication using the owner's existing session. After production deployment, reloading `https://glimpse.esau.app/` loaded the real dashboard and successfully queried D1 through the JWT-protected API. Verified combined Basic totals, OpenZCAD and OpenFEA Optional views, explicit opted-in-only labeling, and a one-day date filter. All counts are zero as expected with app collection disabled; production nonzero aggregation/isolation remains unverified (**superseded**: nonzero opted-in counts were verified on 16 October 2026). The native date control was used because the browser automation fill helper did not update React date state.
- Unauthenticated HTTP probes to `/`, `/api/stats` and `/healthz` received 403 managed-challenge responses before Access login. They exposed no application data, but do not independently prove anonymous Access redirect behavior past the zone's bot protection. No challenge rules were weakened.
- The checked-in route, database binding, Access issuer and this application's AUD match the deployed configuration. No credentials or owner email are included in source.

#### Not yet verified

Anonymous Access behavior past zone bot protection, app service-binding resolution and real production event delivery/nonzero aggregation, cron delivery and infrastructure log/backup retention. Both app flags remain false. Read [setup](SETUP.md) and [privacy limits](PRIVACY.md) before activation. Hosted CI results are reported on each PR and are distinct from these local checks.

> **Superseded in part:** service-binding resolution, real event delivery and
> nonzero aggregation were verified on 16 October 2026, and the app flags were
> enabled. Anonymous Access behaviour, cron delivery and infrastructure
> retention are still open; see the [roadmap](ROADMAP.md#open-rollout-and-verification-items).
