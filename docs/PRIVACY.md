# Glimpse privacy and consent review

This page covers four things with different rules:

| Part | Where | Status |
| --- | --- | --- |
| Service-binding metrics of OpenZCAD (Beta and Stable), OpenFEA and OpenLattice3D | [Two distinct purposes](#two-distinct-purposes) to [ADR 0001 review](#review-openlattice3d-targeted-subset-adr-0001) | Reviewed; dates below |
| Issue inbox and agent access | [Workers Issues review](#review-issue-inbox-workers-issues-webhook) | Recorded 15 November 2026 |
| Cloudflare infrastructure monitor | Rest of this introduction, and [CLOUDFLARE.md](CLOUDFLARE.md) | Review pending |
| Web analytics for any app | [Web analytics (ADR 0002)](#web-analytics-adr-0002) | Approved with ADR 0002, 22 December 2026. Each app still needs its own review |

**Scope of the absolute statements.** Sentences such as "no identifier is generated", "there is no raw
event store" or "no unique count" describe the **service-binding metrics** and remain binding for them. They do not
describe web analytics, which stores visits and events under its own rules.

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

*Service-binding metrics only. Web analytics uses the words basic and detailed differently; see [its section](#web-analytics-adr-0002).*

**Basic statistics** count API requests, server failures (HTTP 5xx), and response time buckets inside each app Worker. They observe work the server already performs. Static asset requests and health probes are excluded. Hosted OpenZCAD also reports [basic adoption aggregates](#openzcad-adoption-aggregates). Browser-local exports and solves cannot be counted this way: the dashboard marks these as opt-in only in Basic mode.

**Optional analytics** count fixed feature/workflow actions and local outcomes only after an affirmative checkbox choice. They start off for every browser, including browsers with an old default-on analytics preference. OpenZCAD and OpenFEA save only `granted-v2` under their own consent keys; the earlier `granted-v1` choice does not authorize expanded collection. OpenLattice3D sends the [targeted subset](#review-openlattice3d-targeted-subset-adr-0001) only under its own `granted-v2`; an older `granted-v1` there still covers only the original events. No identifier is generated. The choice is separate across apps, not synchronized to an account. Refusal has no effect on the application. The same control withdraws consent immediately; pending requests are aborted, future sends recheck storage, and other open tabs follow storage events. DNT/GPC suppress sends. If saving withdrawal fails, collection stops in that page and the UI explains that site storage must be cleared to remove an older saved grant. Requests already received cannot be recalled; anonymous aggregate counts cannot be attributed to a person for deletion. The client has no event queue, retries, replay, or session recording.

Optional totals represent **opted-in users only**. They are not representative of all users. No consent rate, funnel per person, unique count, returning-visitor metric, or cross-app join is possible. “Workflow” means independent counts of steps; it does not reconstruct a sequence.

### What the apps send today

Read in the three apps' public code on 26 December 2026. Which version of each app runs in production was not checked.

| App | Sent after opt-in, besides its original events |
| --- | --- |
| OpenZCAD | The four [additional diagnostic codes](#additional-diagnostic-codes), and the [account activity counts](#account-activity-counts-openzcad-census) under account permission version 3, whose text names save activity. Accounts with an older permission are left out of the activity counts |
| OpenFEA | The four additional diagnostic codes |
| OpenLattice3D | The [targeted subset](#review-openlattice3d-targeted-subset-adr-0001), under `granted-v2` and a notice that lists it |

**Sent but refused.** OpenZCAD's code also sends an event named `kernel_refused`: the failed operation, a kernel code and
surface types. Its notice does not mention this, and Glimpse has not reviewed it. Glimpse refuses
the event and stores nothing from it. OpenZCAD should stop sending it until its notice describes it. Glimpse also refuses CAD operation
kinds that are newer than its list.

## Strict data boundary

*Service-binding metrics only.*

The browser sends exactly `event` and `bucket`. The app relay rejects extra fields, unknown values, cross-origin requests, oversized streamed bodies, and unsupported methods/content types. The app adds `level: optional`; fixed service-binding entrypoints select the app. The Basic workspace request is bodyless, and the app Worker constructs its fixed metric. Glimpse revalidates the entire vocabulary and immediately upserts `(UTC day, app, level, event, bucket, count)` in D1. There is no raw event store, exact timestamp, unique key, cookie, IP, user agent, referrer, URL, filename, project/model name, email, geometry, model content, account key, or persistent visitor identifier in the analytics schema.

Optional ingress is capped at 120 requests/minute per app/Cloudflare rate-limit location using one constant key, without an IP-derived key. This is a best-effort safety cap, not a billing guarantee or abuse-proof statistic. The relay cannot prove a human consented: a custom client can submit allowed values, so totals can be polluted. Backend failure and client throttling can undercount. OpenLattice3D is a third fixed app with its own consent key and RPC entrypoint; its Optional events are workspace opens, export outcomes, lattice generation outcomes and coarse operation times, plus the fixed codes and ranges of the [targeted subset](#review-openlattice3d-targeted-subset-adr-0001) under the broader consent. No new identifying dimensions are introduced. Counts are not transactional business records.

The service stores daily aggregates for 90 UTC calendar days, removes older rows on its daily cron, and excludes expired rows from reads even if the cron is delayed. Infrastructure/database backups may have separate retention; review these before launch. Dashboard access uses Cloudflare Access with server-side signature, issuer, audience, expiry validation, and no application identity storage. Authentication necessarily uses the identity provider's own authentication data/cookies, separate from analytics.

## OpenZCAD adoption aggregates

Basic snapshots contain only total registered cloud accounts, distinct accounts with a valid web login and the count of those logins, plus a monotonic generation number. They use existing account and login records, independent of the optional analytics and project statistics grants. Valid logins can outlast app use.

The browser contributes a session count at the first visible startup of a loaded page, including reloads and signed-out visits. It sends an empty same-origin request with no credentials or referrer. It skips collection with DNT/GPC, Cloud features off, or in the desktop app. No visitor IDs, browser storage flags or persistent session histories are created. Glimpse receives the fixed event and counts it per UTC day. Multiple app starts from the same person count separately.

Fixed service entrypoints keep OpenZCAD Beta and OpenZCAD Stable separate, including their optional counters and snapshots. The dashboard shows them as two apps. OpenZCAD history from before the split belongs to Beta. Access and 90-day aggregate retention are the same for both. Glimpse cannot link accounts across the two or count unique signed-out visitors.

Showing two apps instead of one app with a channel switch changed only how stored totals are read and labelled (migration `0010`). What the two send, the consent they need, the tables and the retention are the same as before.

## Consent law is broader than cookies

The [ICO guidance on storage and access technologies](https://ico.org.uk/for-organisations/direct-marketing-and-privacy-and-electronic-communications/guidance-on-the-use-of-storage-and-access-technologies/) covers technologies beyond cookies and describes conditional exceptions, including statistical purposes. “Cookieless” is not a legal conclusion. Optional browser usage analytics require opt-in. The consent-independent OpenZCAD workspace count requires review of the intended deployment and its updated public notice before activation.

The [CNIL guidance on cookies and trackers](https://cnil.fr/fr/cookies-et-autres-traceurs/que-dit-la-loi) distinguishes consent requirements and conditional audience-measurement exemptions. No general exemption is asserted here. The [CNIL consent guidance](https://cnil.fr/fr/les-bases-legales/consentement) informs the affirmative, freely chosen, specific and withdrawable control. Anonymous totals alone do not resolve the lawfulness of collection before aggregation.

Backend counting reduces terminal-access and personal-data exposure, but routing a browser event through a server does not itself remove consent obligations. The controller still needs to confirm intended countries/audience, applicable law, lawful basis where personal data is processed, controller/processor roles, notices, transfer safeguards, retention, and any applicable right to object. Reassess if the vocabulary, infrastructure, or purposes change.

## Transport and operational limits

*Written for the service-binding metrics. Its last rule, no new kinds of data without a fresh design and consent
review, is why web analytics has [its own section](#web-analytics-adr-0002).*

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
`app: "openlattice3d"` with exactly the same per-app scope. In a local report, a rejected row is left
out and counted; its text is not shown.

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

## Web analytics (ADR 0002)

**Approved by the owner, 22 December 2026,** by accepting
[ADR 0002](decisions/0002-general-purpose-analytics.md) as written. The code is deployed, but nothing is collected until an
app has a hostname; see the [rollout checklist](ROADMAP.md#web-analytics-rollout). The approval covers the
design, not any app: each needs [its own review and notice](#before-collection-starts-2). This is a technical
review, not legal advice.

Unlike the service-binding metrics above, web analytics stores one row per visit and per event,
recognises a visitor within a UTC day, and with an opt-in recognises a browser over time.

### What each level stores

| | Basic: every visitor | Detailed: only after opt-in |
| --- | --- | --- |
| Condition | The app is collecting and the page's hostname is registered | Also: the app's detailed switch is on, and the event carries an opt-in at the current consent version |
| Visit | App, UTC day, start and last activity (to the second), number of pageviews and events, first and last page | Also the random ID, language, screen class (five widths), app version, region (ISO 3166-2, such as `CH-ZH`) |
| Source | Channel, source name, referring hostname, `utm_medium`, `utm_campaign` | Same |
| Visitor | Country, browser, system and device class, without versions; a daily hash of IP address and user agent | Same, but the daily hash is made from the random ID instead |
| Event | Name, page path, UTC day and hour | Also the exact time, up to 10 properties and the random ID |
| In the browser | Nothing | One `localStorage` entry: the random ID, the consent version and the time of the choice. After an opt-out, the ID and the time of the opt-out until the deletion is confirmed |

The detailed switch is off for a new app unless the owner turns it on. The Worker drops detailed
fields when either condition fails, and a database `CHECK` refuses a basic row that holds one.
Opting in starts a new visit with the next page or event. The basic visit before it stays basic and
is not linked to the ID.

**Never stored:** IP addresses, user-agent strings, full URLs, query strings other than the campaign
fields (`utm_source`, `utm_medium`, `utm_campaign`, `ref`, `source`), fragments, page titles or form
input. With `data-hash`, the route in the fragment counts as part of the path.

**Replaced before storage:** path segments that look like an ID, long token, long number, IP address
or email address become `:id`. In property text, every word that would be `:id` in a path is replaced as
well, and properties named like a credential are dropped. Percent-encoded values are recognised too.

**Event names and campaign fields are scrubbed less.** Email and IP addresses, UUIDs, JWTs, long hexadecimal IDs, other
codes of 32 or more characters, and numbers of six or more digits that stand apart from letters and `_` are replaced. Other codes are
stored as sent, for every visitor: `utm_campaign=member_123456` and `utm_source=V1StGXR8_Z5jdHi6B` stay as they are,
although both would be `:id` in a path. Do
not put a code that belongs to one person in a campaign link. `ref` and `source` values that look like an ID are
ignored. The referring hostname is stored whole, so a personal subdomain such as `jane.example.net` is kept; IP
addresses are not.

**Secrets.** A value assigned with `=` or `:` to a word such as `password`, `token` or `key` is always replaced; after a
space, the next word is replaced only when it looks like a secret, so that "Password reset" stays readable.
Any other secret after a space is therefore stored as sent, for every visitor: plain words and passphrases ("password
letmein"), many codes made only of letters, short or grouped numbers ("password 14-02-1987"), and a word joined to a number by
punctuation ("password Summer-2024"). [INSTALL.md](INSTALL.md#custom-events) lists the patterns. The issue inbox is
stricter and replaces any word there.

### Data flow

1. The page loads `/t/script.js` from Glimpse. It is the same file for everyone and sets no cookie.
2. For each pageview or event the browser sends the site key, event name, page address (path
   and campaign fields only), the referring origin and, after opt-in, the details to `/t/event`.
   Every four minutes while a page is visible and in use, and when it is left, the browser sends the same with the name
   `engagement` and without the referring origin. This says that the page was in use, not what the person did, and moves
   only the visit's last activity.
   No cookies or credentials are sent. As with every request, Cloudflare and the Worker also
   receive the IP address, user agent and `Origin`.
3. The Worker drops the event when a privacy signal is set, the hostname is not registered, the app
   is paused or the sender is a bot. Otherwise it takes the country (and after opt-in the
   region) from Cloudflare's lookup of the IP address, reduces the user agent to three
   coarse names, computes the daily hashes and writes to D1. One hash covers only the network (IPv4
   address or IPv6 /64); it serves the rate limit and is not stored. The IP address and user agent
   exist only in memory. Worker logs and traces are off; error messages name only the
   failed step and the kind of error.
4. Dashboard reads need Cloudflare Access. [Agents over MCP](MCP.md) get basic, aggregated data
   only: no journeys, properties or opted-in dimensions. What an agent reads may be sent to its model provider.

Data stays separate per app. The hash and the random ID differ between apps, so visits
cannot be joined across apps by them.

### Hash and salt

The daily visitor value is an HMAC-SHA-256 of app, IP address and user agent, cut to 128 bits.
Its key is a random 256-bit salt created for each UTC day. The first event of the next UTC day
deletes it, or else the daily job at 03:31 UTC.

- While the salt exists, the value is a pseudonym, not anonymous: someone with the
  database could test IP addresses and user agents against it.
- Afterwards it can no longer be recomputed or linked to another day, except by restoring the salt from a
  [backup](#limits-and-legal-caveats) while one exists. Rows still group one visitor's activity
  within that day.
- People with the same IP address and user agent count as one visitor and share a basic visit. If one of
  them opts in, a separate visit starts, so nobody else's pages are tied to the ID or deleted with it.
- Opted-in rows carry an HMAC of app and random ID under the same salt, never the basic hash. No stored value
  leads from an ID to basic rows. Close times and the same country and browser can still
  suggest that two visits belong together, most of all in a small app.

### Retention

| Data | Kept |
| --- | --- |
| Basic visits and events | 180 UTC days, today included |
| Detailed fields (random ID, language, screen, version, region, exact event times, properties) | 90 UTC days, today included. Then they are erased and the visit stays as a basic visit until day 180 |
| Salt | Its own UTC day, until the deletion described above |
| Mark of an erased ID (SHA-256 of app and ID) | One day, until the next daily job |
| Apps and their settings, with the UTC day of each app's first visit | Until the app is deleted. That day stays when the visit itself expires or is erased; it says nothing about who visited |

The daily job does this, and reads leave out expired visits and expired details even when the job is late. The job
does not run on Preview.

### Withdrawal and erasure

- `glimpse.optOut()` ends detailed collection in that browser at once, then deletes from the live
  database every visit and event stored for that ID. Later events are basic. A short-lived hash of
  the erased ID stops events still on their way from being stored.
- The browser keeps the ID until the deletion is confirmed, and uses it only to ask again, on every
  page with the script and every `optOut()` call. After 90 days, when the database no longer holds the ID, the next
  visit removes the entry whatever the answer. That page still asks, in case the device's clock was wrong.
- It works with a privacy signal on, while the app is paused and after its hostname was removed. Knowing the
  random ID and the current site key is the only authorization. The answer is a failure when the key is unknown.
- **Not reachable by an opt-out:** visits before the opt-in; what remains as basic after 90 days, because the ID has gone; and rows whose ID the
  browser has lost, through cleared browser data, a replaced site key, or a failed request that storage could not keep.
- Basic data cannot be erased for one person, because Glimpse has no way to find it.
- Deleting an app deletes its visits and events. Built-in apps can be paused but not deleted.

### Global Privacy Control and Do Not Track

Both stop both levels. The script sends nothing, apart from a deletion request that is still unconfirmed, and refuses an opt-in; the Worker also drops
events with `Sec-GPC: 1` or `DNT: 1` before reading them. The browser still loads the script. A
withdrawal is always honoured.

### Limits and legal caveats

- **Backups.** D1 Time Travel can restore a database to an earlier point, including deleted visits
  and salts, for 30 days on this account's Workers Paid plan (7 days on Workers Free). Until they pass, "deleted" means
  deleted from the live database.
- **Cloudflare's own records.** Glimpse writes no request logs and exports none, but Cloudflare handles every request.
  On this zone's Free plan its security views keep requests, including IP addresses, for up to 31 days. Access keeps
  sign-in logs for 24 hours; `/t` has no sign-in. These are the periods Cloudflare publishes, read on 22 December 2026
  ([D1](https://developers.cloudflare.com/d1/reference/time-travel/),
  [security views](https://developers.cloudflare.com/waf/analytics/security-events/),
  [Access](https://developers.cloudflare.com/cloudflare-one/insights/logs/)).
- **Personal data.** Computing the hash processes an IP address and user agent. Under the GDPR that is
  processing of personal data even though neither is stored. The random ID and everything tied to it are
  pseudonymous personal data. A lawful basis, a notice and an answer to access and objection requests
  are needed.
- **Consent for basic data.** Basic analytics stores nothing in the browser, but it does run a script and
  read browser details, and it is not consent-based. Whether that needs consent differs by
  country; see [above](#consent-law-is-broader-than-cookies). No exemption is claimed here.
- **Consent for detailed data.** Glimpse cannot check how an app asked. Each app needs
  its own notice and a free, unticked choice that is as easy to withdraw as to give. The notice
  must cover what is collected, for how long, and that a basic visit remains after 90 days.
- **Small numbers.** Exact start times, a rare country and an unusual page can single out a visit
  in a small app. The database also keeps the order of events within a basic visit. There is no
  minimum count. Dashboard access is limited to the owner and agents the owner connects.
- **What sites send.** Glimpse cannot recognise a name in a path, event name, campaign or property,
  nor every secret: after a space, one that matches none of the listed patterns is stored as sent, such as a plain word, a
  letter-only code, a short or grouped number, or a word joined to a number by punctuation. Sites must not put personal
  data or secrets there.
- **Accuracy.** A basic visitor whose IP address changes during the day, for example on a mobile network, a VPN or a relay,
  counts as another visitor and visit. Anyone can imitate a browser and send events with the public site key. Ad blockers and privacy
  signals reduce the counts. Opted-in visitors are not a sample of everyone.

### Before collection starts

1. Done 22 December 2026: the owner accepted ADR 0002 as written.
2. For each app: intended countries and audience (including children), lawful basis, notice and, for
   detailed data, the opt-in control.
3. OpenZCAD, OpenFEA and OpenLattice3D promise their users stricter limits today, such as no visitor
   identifier. Their notices must change **before** the script is added. An existing choice in those apps
   (`granted-v1`, `granted-v2` or OpenLattice3D's own) covers only the service-binding metrics and must never
   call `glimpse.optIn()`.
4. Done 22 December 2026: the D1 Time Travel period and Cloudflare's log retention are written down
   [above](#limits-and-legal-caveats). Notices should name them.
