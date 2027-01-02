# Glimpse privacy and consent review

This page covers five things with different rules:

| Part | Where | Status |
| --- | --- | --- |
| Service-binding metrics of OpenZCAD (Beta and Stable), OpenFEA and OpenLattice3D | [Two distinct purposes](#two-distinct-purposes) to [ADR 0001 review](#review-openlattice3d-targeted-subset-adr-0001) | Reviewed; dates below |
| Apps that use `@esaueng/glimpse` | [Apps that use the package](#apps-that-use-the-package) | Decided with ADR 0004 (26 December 2026). Not deployed when this was written |
| Issue inbox and agent access | [Workers Issues review](#review-issue-inbox-workers-issues-webhook) | Recorded 15 November 2026 |
| Cloudflare infrastructure monitor | Rest of this introduction, and [CLOUDFLARE.md](CLOUDFLARE.md) | Review pending |
| Web analytics for any site | [Web analytics](#web-analytics) | Decided with ADR 0002 (22 December 2026) and ADR 0003 (26 December 2026). Each site still needs its own review |

**Scope of the absolute statements.** Sentences such as "no identifier is generated", "there is no raw
event store" or "no unique count" describe the **service-binding metrics** and remain binding for them. They do not
describe web analytics, which counts visitors within a day under its own rules.

The application-analytics statements below apply to the existing app counters,
consent-gated aggregates and local reports. The separate, owner-authorized
[Cloudflare infrastructure monitor](CLOUDFLARE.md) stores resource names/IDs,
ownership mappings, daily infrastructure usage, subscriptions and costs in private
`cf_*` tables with up to 400 days of daily history. It excludes customer/visitor
identities and model data. Its credentials and real data never enter the public
demo or repository. Infrastructure monitoring does not expand browser analytics
or change any application's consent controls.

Reviewed 15 October 2026. This records a technical approach and its limits; it is not a blanket legal exemption or a production compliance certification.

**Addition approved 13 November 2026.** The [review of additional diagnostic codes and account activity](#review-additional-diagnostic-codes-and-account-activity) at the end of this page was written 12 November 2026 and approved by the owner as drafted on 13 November 2026. The apps' code now sends what it describes; see [what the apps send](#what-the-apps-send-today).

**Addition accepted 13 November 2026.** The [review of the OpenLattice3D targeted subset](#review-openlattice3d-targeted-subset-adr-0001) at the end of this page was accepted by the owner on 13 November 2026 through the choice of Option B in [ADR 0001](decisions/0001-openlattice3d-v2-parity.md). OpenLattice3D's code now sends it, under a new consent version and notice; see [what the apps send](#what-the-apps-send-today).

**Review pending.** The infrastructure-monitor paragraph above was added on 24 October 2026 with the Cloudflare page (#26), after the last full review. It has not been through that review. Open questions include the 400-day retention of `cf_*` history, which is longer than the 90-day analytics retention, and the dashboard's write path for budgets and manual app mappings (`POST /api/cloudflare/settings`, behind Access). The review is tracked in the [roadmap](ROADMAP.md#open-rollout-and-verification-items).

## Two distinct purposes

*Service-binding metrics only. Web analytics has no basic and optional levels; see [its section](#web-analytics).*

**Basic statistics** count API requests, server failures (HTTP 5xx), and response time buckets inside each app Worker. They observe work the server already performs. Static asset requests and health probes are excluded. Each hosted app also counts its [starts](#app-starts), and OpenZCAD reports [basic adoption aggregates](#openzcad-adoption-aggregates). Browser-local exports and solves cannot be counted this way: the dashboard marks these as opt-in only in Basic mode.

**Optional analytics** count fixed feature/workflow actions and local outcomes only after an affirmative checkbox choice. They start off for every browser, including browsers with an old default-on analytics preference. OpenZCAD and OpenFEA save only `granted-v2` under their own consent keys; the earlier `granted-v1` choice does not authorize expanded collection. OpenLattice3D sends the [targeted subset](#review-openlattice3d-targeted-subset-adr-0001) only under its own `granted-v2`; an older `granted-v1` there still covers only the original events. No identifier is generated. The choice is separate across apps, not synchronized to an account. Refusal has no effect on the application. The same control withdraws consent immediately; pending requests are aborted, future sends recheck storage, and other open tabs follow storage events. DNT/GPC suppress sends. OpenLattice3D's version with the package differs in some points: see [Apps that use the package](#apps-that-use-the-package). If saving withdrawal fails, collection stops in that page and the UI explains that site storage must be cleared to remove an older saved grant. Requests already received cannot be recalled; anonymous aggregate counts cannot be attributed to a person for deletion. No client has retries, replay, or session recording; the package collects counts for about two seconds before it sends them.

Optional totals represent **opted-in users only**. They are not representative of all users. No consent rate, funnel per person, unique count, returning-visitor metric, or cross-app join is possible. “Workflow” means independent counts of steps; it does not reconstruct a sequence.

### What the apps send today

Read in the three apps' public code on 26 December 2026. Which version of each app runs in production was not checked.

| App | Sent after opt-in, besides its original events |
| --- | --- |
| OpenZCAD | The four [additional diagnostic codes](#additional-diagnostic-codes), and the [account activity counts](#account-activity-counts-openzcad-census) under account permission version 3, whose text names save activity. Accounts with an older permission are left out of the activity counts |
| OpenFEA | The four additional diagnostic codes |
| OpenLattice3D | The [targeted subset](#review-openlattice3d-targeted-subset-adr-0001), under `granted-v2` and a notice that lists it |

**Sent but refused.** OpenZCAD also sent an event named `kernel_refused`: the failed operation, a kernel code and
surface types. Its notice did not mention this, and Glimpse had not reviewed it. OpenZCAD Beta no longer sends it since OpenZCAD
pull request 3365, merged on 26 December 2026. OpenZCAD Stable stops when that release is promoted. Glimpse refuses
the event and has stored nothing from it. It can come back only with a review here, a notice that names it and a new consent. Glimpse also refuses CAD operation
kinds that are newer than its list.

## Strict data boundary

*Service-binding metrics only.*

The browser sends exactly `event` and `bucket`. The app relay rejects extra fields, unknown values, cross-origin requests, oversized streamed bodies, and unsupported methods/content types. The app adds `level: optional`; fixed service-binding entrypoints select the app. The Basic workspace request is bodyless, and the app Worker constructs its fixed metric. Glimpse revalidates the entire vocabulary and immediately upserts `(UTC day, app, level, event, bucket, count)` in D1. There is no raw event store, exact timestamp, unique key, cookie, IP, user agent, referrer, URL, filename, project/model name, email, geometry, model content, account key, or persistent visitor identifier in the analytics schema.

Optional ingress is capped at 120 requests/minute per app/Cloudflare rate-limit location using one constant key, without an IP-derived key. This is a best-effort safety cap, not a billing guarantee or abuse-proof statistic. The relay cannot prove a human consented: a custom client can submit allowed values, so totals can be polluted. Backend failure and client throttling can undercount. OpenLattice3D is a third fixed app with its own consent key and RPC entrypoint; its Optional events are workspace opens, export outcomes, lattice generation outcomes and coarse operation times, plus the fixed codes and ranges of the [targeted subset](#review-openlattice3d-targeted-subset-adr-0001) under the broader consent. No new identifying dimensions are introduced. Counts are not transactional business records.

The service stores daily aggregates for 90 UTC calendar days, removes older rows on its daily cron, and excludes expired rows from reads even if the cron is delayed. Infrastructure/database backups may have separate retention; review these before launch. Dashboard access uses Cloudflare Access with server-side signature, issuer, audience, expiry validation, and no application identity storage. Authentication necessarily uses the identity provider's own authentication data/cookies, separate from analytics.

## App starts

OpenZCAD's browser code contributes a session count at the first visible startup of a loaded page, including reloads and signed-out visits. It sends an empty same-origin request with no credentials or referrer. It skips collection with DNT/GPC, Cloud features off, or in the desktop app. No visitor IDs, browser storage flags or persistent session histories are created. Glimpse receives the fixed event and counts it per UTC day. Multiple app starts from the same person count separately.

**Extended 26 December 2026.** At the owner's request, Glimpse accepts the same count from OpenFEA and OpenLattice3D, under the same rules: one empty message per loaded page, none with DNT/GPC, nothing stored in the browser. The version of an app that sends the count also has to say so on its start page, and in the menu of its workspace, where the optional choice is. Someone whose browser reopens earlier work skips the start page and finds it only in that menu. The count does not wait until someone has read it. Everything else these apps count in the browser still needs opt-in.

## OpenZCAD adoption aggregates

Basic snapshots contain only total registered cloud accounts, distinct accounts with a valid web login and the count of those logins, plus a monotonic generation number. They use existing account and login records, independent of the optional analytics and project statistics grants. Valid logins can outlast app use.

Fixed service entrypoints keep OpenZCAD Beta and OpenZCAD Stable separate, including their optional counters and snapshots. The dashboard shows them as two apps. OpenZCAD history from before the split belongs to Beta. Access and 90-day aggregate retention are the same for both. Glimpse cannot link accounts across the two or count unique signed-out visitors.

Showing two apps instead of one app with a channel switch changed only how stored totals are read and labelled (migration `0010`). What the two send, the consent they need, the tables and the retention are the same as before.

## Consent law is broader than cookies

The [ICO guidance on storage and access technologies](https://ico.org.uk/for-organisations/direct-marketing-and-privacy-and-electronic-communications/guidance-on-the-use-of-storage-and-access-technologies/) covers technologies beyond cookies and describes conditional exceptions, including statistical purposes. “Cookieless” is not a legal conclusion. Optional browser usage analytics require opt-in. The consent-independent [count of app starts](#app-starts) requires review of the intended deployment and its updated public notice before activation.

The [CNIL guidance on cookies and trackers](https://cnil.fr/fr/cookies-et-autres-traceurs/que-dit-la-loi) distinguishes consent requirements and conditional audience-measurement exemptions. No general exemption is asserted here. The [CNIL consent guidance](https://cnil.fr/fr/les-bases-legales/consentement) informs the affirmative, freely chosen, specific and withdrawable control. Anonymous totals alone do not resolve the lawfulness of collection before aggregation.

Backend counting reduces terminal-access and personal-data exposure, but routing a browser event through a server does not itself remove consent obligations. The controller still needs to confirm intended countries/audience, applicable law, lawful basis where personal data is processed, controller/processor roles, notices, transfer safeguards, retention, and any applicable right to object. Reassess if the vocabulary, infrastructure, or purposes change.

## Transport and operational limits

*Written for the service-binding metrics. Its last rule, no new kinds of data without a fresh design and consent
review, is why web analytics has [its own section](#web-analytics).*

A network service necessarily receives source IP and transport headers at the app/edge. The optional client omits credentials and referrer; the relay constructs a fresh RPC containing only the allowed metric. Glimpse disables request logs/traces and stores none of that metadata. Existing app/Cloudflare/Access security logs and database backups are separate systems and may retain metadata; inspect their settings, access and retention before enabling collection. Do not promise “no IP processing anywhere.” Do not add raw telemetry body logging, session joins, URL capture, GeoIP, custom dimensions, error messages/stacks, or consent receipt identifiers without a fresh design and consent review.

Deployments default both collection switches to false. Enabling basic counters requires the documented review of the actual deployment; optional collection additionally requires the explicit browser choice. Neither PR merge nor a local test constitutes production verification.

## Expanded analytics revision

The owner's selected policy is all expanded statistics **after opt-in**, detailed
aggregates plus voluntarily shared reports, and no individual timelines. See
[the exact measurements, consent scopes and rollout](EXPANDED-ANALYTICS.md).
Existing usage choices require fresh consent for this larger scope. Account
statistics have their own explicit, expiring permission in OpenZCAD; Glimpse
receives only aggregate numeric snapshots. OpenFEA has no account census.

Rechecked 2026-10-15 against primary sources: the ICO's [final storage and access
technology guidance](https://ico.org.uk/for-organisations/direct-marketing-and-privacy-and-electronic-communications/guidance-on-the-use-of-storage-and-access-technologies/)
was updated on 29 April 2026, including exceptions and consent management. Its
coverage includes web storage and scripts; the older cookie overview still
points to an earlier consultation and should not be treated as current detail.
CNIL's [audience-measurement guidance](https://www.cnil.fr/en/sheet-ndeg16-use-analytics-your-websites-and-applications)
conditions exemptions and notes national variation. Neither supports a blanket
claim that removing cookies removes consent obligations. This implementation
uses explicit opt-in rather than asserting an analytics exemption. Consent
withdrawal must be easy; see [GDPR Article 7(3)](https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng).
Jurisdiction, audience (including children), notices, lawful basis, provider logs,
backup retention and deployment-specific configuration still need review before
activation. Technical tests cannot certify legal compliance or anonymity.

## Review: additional diagnostic codes and account activity

**Approved by the owner as drafted, 13 November 2026.** Written 12 November 2026
for roadmap feature candidates 1 and 2 ([roadmap](ROADMAP.md#feature-candidates)),
separately from the 15 October 2026 review above. Glimpse accepts the values
below, and the apps' code has since been changed to send them; see
[what the apps send](#what-the-apps-send-today). The dashboard shows activity counts as
"Not collected" for snapshots without them.

Decisions recorded with the approval:

- The new codes need no consent-version or notice change; they fall within the
  existing v2 description.
- Activity counts use K = 5 with the complement rule below and are **not**
  rounded; the differencing risk described below is accepted given owner-only
  access, one snapshot per UTC day and 90-day retention.
- Whether OpenZCAD's account-statistics permission wording covers save activity
  was a precondition for the OpenZCAD adapter. OpenZCAD answered it with version 3 of
  the permission, as stated under Consent.

### Additional diagnostic codes

| Code | Meaning (decided by the app, never sent as text) |
| --- | --- |
| `error_unresponsive` | The page's main thread was blocked for 5 seconds or more |
| `error_gpu_lost` | The WebGPU or WebGL device or context was lost |
| `error_out_of_memory` | An allocation failed or the browser signalled out of memory |
| `error_worker` | A Web Worker failed or stopped unexpectedly |

- **Shape:** the same as the existing `DIAGNOSTICS` codes in
  [`src/expanded.ts`](../src/expanded.ts): Optional level, bucket `none`, one
  count per UTC day, app and code. OpenZCAD and OpenFEA; unknown codes are
  rejected. (Updated 13 November 2026: OpenLattice3D is also accepted, with a
  new consent version, under the
  [targeted-subset review](#review-openlattice3d-targeted-subset-adr-0001).)
  Local reports accept them under the same rules.
- **Never sent:** error messages, stacks, URLs, GPU, driver or adapter names,
  memory sizes, worker script names, durations, or any timestamp. The 5-second
  threshold is applied in the app; the actual duration stays there.
- **Consent:** after the existing v2 opt-in only. They fall within the v2
  description "fixed codes at explicit failure sites"; the owner should confirm
  that the app notices need no wording change. No consent-version change is
  proposed.
- **Risks:** as for the existing codes. One failure can produce several codes,
  custom clients can spoof them, and a day with a count of one shows that one
  opted-in browser hit that failure that day, without saying which. GPU loss and
  memory failures correlate with hardware, but no hardware detail is sent, so a
  daily count cannot single out a device.
- **Retention:** identical to existing data: `daily_counts` rows for 90 UTC
  calendar days, removed by the daily cron and excluded from reads after that.
  No migration.

### Account activity counts (OpenZCAD census)

| Field | Meaning |
| --- | --- |
| `active7d` | Consenting accounts with a project save in the last 7 days |
| `active30d` | Consenting accounts with a project save in the last 30 days |
| `idle90d` | Consenting accounts with no project save for 90 days or more |

- **Shape:** three integers added to OpenZCAD's existing aggregate snapshot,
  computed inside OpenZCAD over accounts with an unexpired account-statistics
  permission. All three are sent together or not at all, so older OpenZCAD
  versions keep working. Each must be a non-negative integer no larger than
  `accounts`, with `active7d` ≤ `active30d` and `active30d` + `idle90d` ≤
  `accounts`; otherwise the whole snapshot is rejected. The app may send `null`
  for a field it already withholds. Glimpse never receives account IDs,
  last-save dates or per-account rows.
- **k-threshold (K = 5, `ACTIVITY_MIN_COUNT`):** a count is withheld when it is
  below 5, or when fewer than 5 consenting accounts fall outside it (that
  complement is `accounts` minus the count, so it would be just as revealing).
  With fewer than 10 consenting accounts every count is withheld. Glimpse applies
  the rule at ingest and stores a withheld count as `NULL`, never the raw value;
  migration `0005` also rejects any stored count below 5. The rule is applied
  again when `/api/stats` reads rows and in the dashboard, which shows
  "Withheld" without saying on which side the few accounts are. OpenZCAD applies
  the same rule before sending, so small raw values never leave it.
- **Residual risk:** a threshold does not stop differencing. If `active7d` moves
  from 12 to 13 between two days, one consenting account saved in that window.
  Glimpse keeps only the latest snapshot per UTC day, access is owner-only behind
  Cloudflare Access, and rows expire after 90 days, but the owner accepted
  this without rounding when approving this section (13 November 2026).
- **Consent:** the separate OpenZCAD account-statistics permission. Version 3 of its
  text names save activity in the last 7 and 30 days and none for 90 days or more.
  Accounts with an older version count only towards the totals.
- **Retention:** identical to existing data: the latest snapshot per UTC day in
  `daily_census` for 90 UTC calendar days, removed by the daily cron and
  excluded from reads after that.
- **Schema:** migration `0005_census_activity.sql` adds nullable columns only.
  It is optional for the pending-migration guard: until it is applied,
  `/api/stats` serves everything else and snapshots are stored without activity
  counts.

### Before collection starts

1. Done: owner approval recorded on 13 November 2026.
2. Done in the apps' code (read 26 December 2026): OpenZCAD and OpenFEA send the codes, and
   OpenZCAD sends the activity counts under its new permission text.
3. Done: migration `0005` was applied to Preview and Production on 13 November 2026
   ([setup](SETUP.md#account-activity-counts-migration-0005)).

## Review: OpenLattice3D targeted subset (ADR 0001)

**Accepted by the owner on 13 November 2026** through the choice of Option B in
[ADR 0001](decisions/0001-openlattice3d-v2-parity.md), roadmap feature
candidate 3. Glimpse accepts the events below from OpenLattice3D, whose code now sends them
under `granted-v2` and an updated notice; see [what the apps send](#what-the-apps-send-today).

### Events

Optional level only, one count per UTC day, app, event and bucket, through the
fixed `OpenLattice3DIngest` entrypoint. The allowlist is `LATTICE_EXPANDED` in
[`src/expanded.ts`](../src/expanded.ts).

| Event | Buckets | Meaning (decided by the app, never sent as text) |
| --- | --- | --- |
| `error_runtime`, `error_import`, `error_export`, `error_storage`, `error_render` | `none` | Fixed failure sites: uncaught error, opening a model or project, writing an export, local project save or restore, viewport rendering |
| `error_unresponsive`, `error_gpu_lost`, `error_out_of_memory`, `error_worker` | `none` | The four codes [reviewed above](#additional-diagnostic-codes), with the same meanings |
| `export_latency` | `lt_100ms`, `100ms_1s`, `1s_10s`, `10s_60s`, `gte_60s` | Export time in the existing timing ranges |
| `project_size` | `lt_1mib`, `1_10mib`, `10_100mib`, `gte_100mib` | Saved project file size in the existing size ranges |
| `feature_category` | `create`, `import`, `export`, `measure`, `other` | Coarse category of a completed action |
| `lattice_cells` | `lt_1k`, `1k_10k`, `10k_100k`, `gte_100k` | Unit cells in a successfully generated lattice |

Rejected from OpenLattice3D: `error_mesh`, `error_solver`, `error_cloud_save`,
`error_cloud_load`, `error_feature`, `cloud_status`, `transfer_upload`,
`transfer_download`, `save_latency`, `mesh_latency`, `solver_latency`,
`solver_backend`, `part_count`, `feature_operation`, the `edit`, `mesh` and
`solve` feature categories, the census and anything unknown. `lattice_cells` is
rejected from OpenZCAD and OpenFEA. Local reports (`schema: 2`) accept
`app: "openlattice3d"`.

**Since [ADR 0004](decisions/0004-apps-ask-and-a-person-approves.md)** this list is where OpenLattice3D's approvals started, no longer a fixed limit: its live counts follow what a person has
approved on the Apps page, and `feature_category` `other`, which it never sent, is not approved. A local report of OpenLattice3D shows every row with a well-formed name
(at most 40 letters, digits, `_`, `.` and `-`), also one that is not approved. In reports of the other apps, an unknown row is left out and counted, and its text is not shown.

### Cell-count bounds

- **Ranges:** under 1,000; 1,000–9,999; 10,000–99,999; 100,000 or more. Each is
  an order of magnitude, so a range says how heavy a lattice was without
  describing a particular model.
- **Wide top range:** very large lattices are likely rare among opted-in users.
  A finer top (for example a separate range from 1,000,000 cells) could hold one
  or two people and single out their models. Everything from 100,000 cells up
  shares one open range, which still separates the sizes where browser memory
  and GPU limits start to matter, the planning question this answers.
- **Never sent:** the exact count, beam or node counts, dimensions, unit-cell
  type, parameters, geometry, file names or any timestamp. The app computes the
  range locally and sends only its fixed string.
- **Residual risk:** a day with a count of one in the top range shows that one
  opted-in browser generated a large lattice that day, without saying which.
  Repeated generations count again, so counts are observations, not people or
  models.

### Consent, notice and retention

- **Consent:** a broader scope than OpenLattice3D's legacy grant. It needs a new
  consent version in OpenLattice3D with an updated notice naming diagnostics,
  export times, project sizes, action categories and lattice size ranges;
  existing grants do not carry over, as `granted-v1` did not for the other apps.
  DNT/GPC, withdrawal and cross-tab revocation must behave as in OpenZCAD and
  OpenFEA. These are OpenLattice3D's to keep. Glimpse cannot verify
  app-side consent, as for the other apps: a custom client can send allowed
  values.
- **Risks:** as for the existing codes and ranges. One failure can produce
  several codes and also the v1 `generation_failed` or `export_failed` outcome;
  counts can be spoofed or lost. No new dimension is added.
- **Retention:** identical to existing data: `daily_counts` rows for 90 UTC
  calendar days, removed by the daily cron and excluded from reads after that.
  No migration: `daily_counts` already allows `openlattice3d`
  (`0002_openlattice3d.sql`), and events and buckets are validated in code.

### Before collection starts

1. Done: owner acceptance through ADR 0001 Option B, 13 November 2026; Glimpse
   allowlist, reports, dashboard and tests.
2. Done in OpenLattice3D's code (read 26 December 2026): new consent version and notice, the
   adapter at its failure sites, export and save paths and generation step, and the report
   download.
3. Glimpse deployed with this allowlist before the OpenLattice3D adapter
   ships; earlier Glimpse versions reject these events. The order was not recorded.

## Apps that use the package

*For the data of an app itself, sent with `@esaueng/glimpse`. OpenLattice3D is the first; until it has moved, nothing uses this. Decision: [ADR 0004](decisions/0004-apps-ask-and-a-person-approves.md).*

The limits of the [strict data boundary](#strict-data-boundary) stay: fixed names, daily totals, 90 days, no ID, no
free text. This is what changes.

| Step | What happens | What it cannot do |
| --- | --- | --- |
| The question | A card lists every sentence of the app's `glimpse.json` under three purposes, with nothing ticked. Yes and No are equally easy | Count anything before a yes, also not "for later" |
| The answer | Kept in the browser as `glimpse:app:<app>`: the notice agreed to for each purpose, and the last day. Six months for a yes and for a no | Be renewed or widened without the person |
| A count | The browser checks the answer, the browser's privacy signal and the file, and waits about two seconds to send what belongs together | Carry anything but `[event, value, how often]` |
| The app's own server | Checks the origin, the privacy signal, the size, the file and the rate limit. Passes event, value, purpose and number to Glimpse through a private binding | Pass on headers, addresses, cookies or an IP address |
| Glimpse | Adds each item to the total of its day if a person has approved exactly this event, value and purpose | Store anything about an item that is not approved, not even that it came |

- **Privacy signals.** Global Privacy Control and Do Not Track stop everything, in the browser and again on the server. So does
  the Off switch of a Glimpse website tag at the same address.
- **A no takes effect at once,** in every open tab. If the browser stores nothing, an answer holds only in its own tab, and the card says so. What waits is dropped and a request on its way is stopped if that is still possible. A total that was already added to cannot be
  taken back, because nothing says whose count it was. The card says this before the yes.
- **What a page has sent** can be seen and downloaded while the page is open. It is kept in memory only and is gone with the page or a no.
- **One message can carry several counts.** While it travels, it shows what one page did within about two seconds. The app's server and Glimpse store no such link.
- **The app's file itself** is stored in Glimpse, with the hours in which it first arrived and was last used. It holds the app's own texts and nothing about people. A message has to arrive before Glimpse learns
  about a new version, so the first person with a yes makes it appear.
- **Not enforced by Glimpse:** that a person really agreed. It can check only what the app's server sends.
- **A daily limit.** Glimpse stops adding once an app has 20,000 opt-in counts in a UTC day, and the Apps page says so. Made-up messages can reach it too, and then keep the real ones out for the rest of
  that day.

### Answers from before the package

OpenLattice3D's `granted-v1` covers the six original events and `granted-v2` all of today's list. The new version takes
the answer over once, with exactly that scope, and removes the old entry. It ends six months after that day. An answer to one
app never covers another app or website visits.

### Before an app moves

1. The app's owner approves the sentences, and checks that they describe every value listed under them.
2. Its own privacy text names the three purposes, Glimpse as the place where totals are kept, 90 days, and how to stop.
3. `glimpse check` runs in the app's tests against the version that is live, so that a changed sentence cannot pass without a new notice.

## Review: issue inbox (Workers Issues webhook)

Recorded 15 November 2026. The owner chose option B on that date: keep what explains
a failure, never what identifies a person or a request. This is the fresh design review
that [Transport and operational limits](#transport-and-operational-limits) requires
before any error text or stack is stored. It covers the owner's own infrastructure
errors, not browser analytics, and changes no app consent scope. It is not a legal
review.

**Source and path.** Cloudflare Workers Issues sends grouped Worker failures through a
Cloudflare Notifications generic webhook to `/hooks/<source id>`. The path is outside
Access (a separate Access application, **Glimpse webhooks**, covering only `/hooks`,
with an Everyone Bypass policy), so each source has a random 32-byte secret, sent
by Cloudflare in `cf-webhook-auth`. Glimpse stores only its SHA-256 hash, compares in
constant time, and gives the same 401 for an unknown source and a wrong secret. Bodies
are capped at 64 KiB. Nothing reaches the aggregate analytics tables.

**Stored** (`issues`, `issue_events`, `sources`; migration `0006_issues.sql`): the
Worker name, mapped app, category, severity, a SHA-256 hash of the source's own issue
key (never the key), a scrubbed title of at most 200
characters, the error type, at most 15 stack frames reduced to function, file name, line
and column, occurrence and delivery counts, first and last seen times, a Cloudflare
dashboard link without its query string, the status, an optional owner note, and an
activity log of deliveries and status changes. The actor is a role ("dashboard",
later "agent"), never a person. For an unrecognised payload only its key paths are
kept, never values, so the adapter can be fixed.

**Scrubbed before storage** (`src/sources/scrub.ts`): emails, IPv4 and IPv6
addresses (including compressed forms), JWTs and `token=`/`secret=`/`password=`/`auth` values, query strings and
fragments, UUIDs, hex and other long identifiers, and numbers of six or more digits.
Stack lines that are not frames, which is where messages sit, are dropped.

**Never stored:** request or response bodies, headers, cookies, client IPs, user
agents, full URLs, log lines, trace attributes, or the raw payload.

**Residual risk.** A title can still carry a short user-supplied value that matches no
pattern, such as a name in an error message. Keep Worker error messages free of user
data, and treat titles as possibly personal. **Retention:** open and acknowledged
issues stay until closed. Resolved and ignored issues, and activity, are deleted 90
days after they were last seen, by the daily `31 3 * * *` job. **Access:** dashboard
reads and writes require Access; changes must be same-origin JSON.

### Agent access (MCP)

`/mcp` exposes the same data as the dashboard to MCP clients behind the same Access
policy: aggregates, scrubbed issue metadata, and source delivery status without secrets.
It can change an issue's status or note. The activity log records the role "agent",
never a client or person. It adds no storage. Text that agents read may be sent to the
model provider that runs the agent, so the scrubbing rules above also limit what
leaves Glimpse that way.

## Web analytics

**Decided by the owner:** [ADR 0002](decisions/0002-general-purpose-analytics.md) on 22 December 2026, and
[ADR 0003](decisions/0003-totals-only.md) on 26 December 2026, which replaced visit records with totals and gave every site its
own settings. This section describes the code with migration `0011`. Whether that runs in production is in the
[rollout checklist](ROADMAP.md#web-analytics-rollout). The decisions cover the design, not any site: each needs
[its own review and notice](#before-collection-starts-2). This is a technical review, not legal advice.

In one sentence: Glimpse adds each page view to daily totals and keeps no record of a visit. To count a visitor once,
it uses a nameless code that is deleted after the day ends.

### Visit counting in the four built-in apps

OpenZCAD Beta and Stable, OpenFEA and OpenLattice3D have a separate **Count visits** switch.
It starts off on each origin. A saved usage analytics preference never enables visits. Versions
without the switch send no web visits. The app sends one fixed `/` view per visible load with
permission, including the load on which the person opts in. It omits credentials and referrer
and sends no project address, campaign or time in view. Do Not Track and Global Privacy Control
pause it. OpenZCAD also requires Cloud features and a hosted web browser.

The server's Visits preset accepts this message. The app controls who sends it, independently of
the anonymous app-open counter. These four apps never load the website script and use their
in-app switch instead of a URL fragment. The visitor code and retention rules below still apply.

### What a site can count

Each line is set on the Apps page to **Everyone**, **With a yes** (only visitors who said yes) or **Never**.

| Item | What is kept | Never kept |
| --- | --- | --- |
| Page | The path, such as `/pricing`, with IDs replaced; how often it was viewed and how often a visit began there | The rest of the address |
| Referring site | Its main domain or a known name, and a channel such as "Organic search" | The page there, and personal subdomains: `jane.example.net` becomes `example.net` |
| Campaign | `utm_campaign`; `utm_source` (or else `ref` or `source`) and `utm_medium` decide the source and the channel, in place of the referring site | Other query parameters |
| Country | Two letters, from Cloudflare's lookup of the IP address | Region, city, address |
| Browser, system and device | Three coarse names, such as Firefox, Linux, Desktop | Versions and the browser string |
| Time in view | Seconds, added up for the whole site | Which page, which visit |
| Visitors and visits | Numbers per hour, and which of the visits went beyond the first page | Anything about one visitor after the day |
| Declared events | A name you declared and at most one value from your list, with a sentence for visitors | Free text and properties: a name or value that is not on the list is refused |

When any of these except time in view and declared events is counted, the number of page views per hour is counted too.

New sites start with **Visits**: every item from everyone. The other presets are **Ask first** (every item only with a yes),
**Pages only** (pages and referring sites, without visitors) and **Nothing**. The built-in apps start with Nothing.

- **Left out:** pages that match a rule such as `/admin/*` send nothing at all. Pages that match a grouping rule such as `/u/*`
  are counted under the rule itself. Both happen in the browser and again in the Worker.
- **Switched off means not used.** The browser leaves out what the site does not count, and the Worker applies the same code again.
  Country, browser and visitor come from the request itself, so there the Worker ignores what it is not allowed to use. The IP address and the browser string
  are still used in memory for the rate limits, and the browser string to leave out robots.
- **Settings are public.** The script contains the site's rules and event names, and the public page keeps removed ones in its history. Do not write a secret address in a rule.

### Data flow

1. The page loads `/t/<site key>.js` from Glimpse: the script with this site's settings inside. It sets no cookie.
2. The script sends the site key and the allowed items to `/t/event`: a page view when the page becomes visible, seconds in view
   when it is left and every four minutes in between, and declared events. If the visitor said yes, the number of the notice they said yes to goes with it.
   A first yes, given on a page whose view was already sent, sends that view once more if something other than time in view or events waited for it. It is marked as a repeat: only
   what waited for the yes is added, so nothing is counted twice. If a visit begins with a yes on a later page, the message says that the visitor was already on the site, so that
   the visit is not taken for a direct one. No cookies or
   credentials are sent. As with every request, Cloudflare and the Worker also receive the IP address, the browser string and `Origin`.
3. The Worker drops the message when a privacy signal is set, the hostname is not registered, the site is paused, the sender is
   a robot or the policy does not allow it. Otherwise it takes the country from Cloudflare, reduces the browser string to three coarse names,
   makes the nameless code and adds to the totals. Two more codes serve only the rate limits and are never
   written to the database: one of the network (an IPv4 address or IPv6 /64), made for every message without a privacy signal, and one of site, IP address and browser string, made for
   every message that passes the hostname, pause and robot checks. Both are made also where visitors are not counted or have not said yes. IP address and browser string exist only in memory. Worker logs and traces are off; error messages name only the failed step and the kind of error.
4. Dashboard reads need Cloudflare Access. [Agents over MCP](MCP.md) read the same totals, with rows under 5 merged, and an Access service token can read web analytics only that way. What an agent reads may be sent to its model provider.

Totals and codes are separate for every site. Nothing joins a visitor across sites.

### The nameless code

The code is an HMAC-SHA-256 of site, IP address and browser string, cut to 128 bits. Its key is made from a random 256-bit salt of that UTC day
**and** the secret `VISITOR_SECRET` of the Worker.

- **Stored with it:** the day, the site, the five-minute slot it was last seen in, how many visits it made that day (a visit ends after 30 to 35 minutes), whether the visit went
  beyond its first page, and whether a yes was counted. Not what was viewed.
- **Deleted:** codes and salts of earlier days go with the hourly job at 17 minutes past the hour, and again with the daily job at 03:31 UTC. The jobs do not run on Preview.
- **While it exists it is a pseudonym, not anonymous.** Someone with the database *and* the secret could test addresses and browser strings
  against it. The database alone is not enough, and neither is the secret alone.
- **Afterwards** it can no longer be recomputed or linked to another day, except by restoring the salt from a [backup](#limits-and-legal-caveats) and also having the secret.
- **Accuracy:** people with the same address and browser count as one visitor. Someone whose address changes during the day counts again.
- **Without the secret,** or when a request has no address, pages are counted without the visitor. The Apps page says so.

### Retention

| Data | Kept |
| --- | --- |
| Daily totals | 25 months. The hour is kept only for page views, visitors, visits and seconds in view |
| Rare values | A page, source, campaign, country or browser that stayed under 5 in a whole month is merged into "Other" about 30 days after the month ends |
| Nameless codes and salts | Their own UTC day, until the hourly deletion described above |
| Refused messages | A number per site, day and reason, and the last hostname that used a site key without being registered, with the day. Both for 30 days. Nothing else of what was refused |
| Settings of a site | Every version, because the older ones are its public history. Until the site is deleted |
| Visit records from before ADR 0003 | Nothing writes them any more. What is left goes after at most 180 days |

Deleting a site deletes all of its totals. When an item is switched off, the owner can also delete its totals, in the same step or later. Deleting visitors and visits also empties the past lists of
referring sites, campaigns, countries, browsers and entry pages wherever they counted visits.

### The visitor's choice

- **Off switch.** Every site with the script has one: the address of any page with `#glimpse` at the end opens it. Off holds for that website address, whatever site key
  its script has, until the visitor switches it on again or clears the browser's data for that site. It works while a site is paused.
- **Yes and no.** If something needs a yes, the script asks "May we count your visit?" with two equally prominent buttons, or the site asks with
  [its own banner](INSTALL.md#ask-first). An answer lasts six months. A yes covers what its notice asked for: when something new needs a yes, the visitor is asked again.
  A yes or a no belongs to the site key, so visitors are asked again after the owner replaces it.
- **Storage.** The browser keeps nothing before a choice. After one it keeps one `localStorage` entry: that counting is off, for the whole website address, or the
  answer for one site key with the number of the notice and its end. An answer for an earlier key can stay beside it until the visitor switches counting off or clears the
  data. An entry is not an ID and is sent nowhere, apart from the number of the notice a yes was given to.
- **Global Privacy Control and Do Not Track** count as off, whatever was chosen. The script sends nothing, and the Worker refuses messages with `Sec-GPC: 1` or
  `DNT: 1` before reading them. The browser still loads the script.
- **No deletion for one person.** Totals do not say which part came from whom. Codes go within the hour after the day ends.

### Changes to what a site counts

Counting less applies within a minute. Counting more from everyone starts at the next 00:00 UTC, and the public page announces it with its date. If nothing was ever counted, it starts at once.
Only a signed-in person can change it, never a service token.

Each site has a public page at `/t/<site key>` that says what it counts, what it does not, how long, and what changed when. The Apps page also offers a text for the site's own privacy page.
Both are made from the settings in force. They describe what Glimpse does, not what else the site does, and are no legal advice.

### What Glimpse cannot recognise

A path segment that looks like an ID, long token, number of five or more digits, IP address or email address becomes `:id`, percent-encoded
ones included. The browser already replaces the obvious ones, and the Worker checks every path thoroughly before counting. **A name in a path or a campaign is not recognised**, nor a short ID. Leave such pages out or group them.

In campaign labels, words that hold such an ID, an address, a handle such as `@jane` or a short random code are left out. Other words are kept as sent. Do not put
anything that belongs to one person in a campaign link.

### Limits and legal caveats

- **Backups.** D1 Time Travel can restore a database to an earlier point, including deleted totals, codes and salts, for 30 days on this account's Workers Paid plan (7 days on
  Workers Free). Until then, "deleted" means deleted from the live database. `VISITOR_SECRET` is not in the database.
- **Cloudflare's own records.** Glimpse writes no request logs and exports none, but Cloudflare handles every request.
  On this zone's Free plan its security views keep requests, including IP addresses, for up to 31 days. Access keeps
  sign-in logs for 24 hours; `/t` has no sign-in. These are the periods Cloudflare publishes, read on 22 December 2026
  ([D1](https://developers.cloudflare.com/d1/reference/time-travel/), read again on 26 December;
  [security views](https://developers.cloudflare.com/waf/analytics/security-events/),
  [Access](https://developers.cloudflare.com/cloudflare-one/insights/logs/)).
- **Personal data.** Making the code processes an IP address and a browser string. Under the GDPR that is
  processing of personal data even though neither is stored, and the code is pseudonymous personal data while it exists. A lawful basis and a notice are needed.
- **Consent.** The script stores nothing before a choice, but it does run in the browser and read a few details there. Whether that needs consent differs by
  country; see [above](#consent-law-is-broader-than-cookies). No exemption is claimed here. **Ask first** is the careful choice for visitors in the EU, the UK or Switzerland.
- **What a yes means.** Glimpse cannot check how a site's own banner asked. A choice must be free, not preselected and as easy to withdraw as to give.
- **Small numbers.** Breakdowns appear from 5 visits in the range, for each site on its own (5 page views where visits are not counted). The dashboard then also shows rows
  under 5, and totals always show. In a small site a rare country on one day can still point to one person for someone who knows them. Dashboard access is limited to the owner and agents the owner connects.
- **Accuracy.** Anyone can imitate a browser and send messages with the public site key. Rate limits and a daily limit bound the damage. The daily limit covers page views and events and is checked about
  once a minute, so it can be exceeded a little. Reports of time in view have an allowance of the same size, which each running copy of the Worker counts for itself, so it is approximate. Ad blockers, privacy signals and people who switch counting off lower the numbers. People who say yes are not a sample of everyone.

### Before collection starts

1. Done 22 December 2026 (ADR 0002) and 26 December 2026 (ADR 0003): the owner decided the design.
2. For each site: intended countries and audience (including children), lawful basis, what is counted and from whom, and the notice.
3. OpenZCAD, OpenFEA and OpenLattice3D promise their users stricter limits today, and their notices say nothing about website visits. They therefore start with
   **Nothing**. Their notices must change **before** the script is added. An existing choice in those apps
   (`granted-v1`, `granted-v2` or OpenLattice3D's own) covers only the service-binding metrics and must never
   call `glimpse.allow()`.
4. Done 22 December 2026: the D1 Time Travel period and Cloudflare's log retention are written down
   [above](#limits-and-legal-caveats). Notices should name them.

## OpenZCAD public model library

A separate, default-off choice on library pages covers only the fixed library
counts in `src/expanded.ts`. Existing browser and account grants do not enable
it. The browser checks DNT, GPC, cloud mode and native shell status before
counting. The local choice holds the last UTC day to distinguish a later visit.
Withdrawal removes it and cancels pending sends.

Only the public model group and action reach Glimpse. The browser checks the
Printables origin locally. No referrer, dimensions, URL, date, order details,
project data or identifier travel in the body. The existing optional service
binding, channel separation and daily retention apply. Counts can be lost,
and cannot identify a visitor or show whether a click became an order.
