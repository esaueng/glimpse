# Setup and rollout

Target: the existing Esau Cloudflare account that hosts `openzcad`, `openfea` and `openlattice3d`. Select it using the existing Wrangler authentication; no access-bearing values belong in Git. Review the real intended audience and [privacy limits](PRIVACY.md) first.

- To collect visits from a website or app, read [Add an app](INSTALL.md) and [Web analytics](#web-analytics-migrations-0008-and-0009) below.
- **Next for the owner:** [one package for apps, migration 0012](#one-package-for-apps-migration-0012).
- The numbered steps cover the service and the service-binding metrics of OpenZCAD, OpenFEA and OpenLattice3D.

1. Install with `npm ci`. The dedicated `glimpse` D1 database now exists in the Esau account and its ID is configured in `wrangler.jsonc`. The owner authorized initial setup; `0001_aggregates.sql` is applied and the dashboard is deployed. For future authorized migrations, authenticate Wrangler for this account and run `npx wrangler d1 migrations apply DB --remote`. Future production migrations still require authorization. Local simulation uses `--local`. When recreating this setup elsewhere, create a separate database with `npx wrangler d1 create glimpse` and update its ID; do not reuse an application database.
2. The primary hostname is `glimpse.esau.app`, attached to Worker `glimpse` for Production only. Its hostname-specific Cloudflare Access application, `Glimpse`, has one Allow policy: the existing `Internal admin tools - Cloudflare` policy (exact owner email **AND** Login Methods = Cloudflare). Only Cloudflare is selected as an available identity provider; One-time PIN, WARP authentication, bypass policies and broad account-member policies are not attached. The current owner identity was checked against the verified Cloudflare profile; do not put the email in this repository. Reusing this policy does not modify the six other applications already using it. `ACCESS_ISSUER` and `ACCESS_AUD` match the live team and this application's audience, and the custom-domain route is checked in. These are public token-validation configuration, not credentials. Keep production `workers_dev` disabled. Preview URLs are enabled only behind the separate `Glimpse previews` Access application described below. When recreating the application, update the audience from its Additional settings and run `npm run types`; protect the hostname before attaching its route. Do not broaden the policy when deploying.
3. Confirm Access policies and logging/retention for app Workers, edge, Access, D1 backups. Glimpse logging/tracing is disabled. Do not enable raw request or telemetry-body logging. Verify that the intended audience/countries and controller notices support Basic server counters; opt-in remains required for Optional mode regardless of any local analytics exemption.
4. Before deploying, with authorization, apply pending migrations: `npx wrangler d1 migrations list DB --remote` lists them (and `wrangler.preview-migrations.jsonc` for Preview). Main deploys automatically, so apply a migration before merging code that needs it. The Worker guards this at run time: `/api/stats` (needs `0001`–`0003`), `/api/cloudflare` (`0004`), `/api/issues`, `/api/sources` and `/hooks/*` (`0006`), and `/api/apps`, `/api/analytics/*` and `/t/*` (`0008`, `0009` and `0011`) read Wrangler's `d1_migrations` ledger and return a 503, which on the `/api/*` routes names the missing migration; ingestion RPC is not guarded. Four migrations are optional for this guard. Until `0005_census_activity.sql` or `0007_openzcad_channels.sql` is applied, `/api/stats` keeps serving and lists it in `pendingMigrations` (see [Account activity counts](#account-activity-counts-migration-0005)). Until `0010_openzcad_stable_app.sql` is applied, only the web analytics and settings of OpenZCAD Stable return 503 (see [OpenZCAD Beta and Stable](#openzcad-beta-and-stable-migrations-0007-and-0010)). Until `0012_app_events.sql` is applied, OpenLattice3D is counted by its fixed list and the Apps page shows nothing of its own list. Every new migration must be added to `REQUIRED_MIGRATIONS` in `src/migrations.ts`; a test fails otherwise. Then, with authorization, deploy Glimpse using `npx wrangler deploy`. The RPC entrypoints are `OpenZCADIngest` (OpenZCAD Beta), `OpenZCADStableIngest` (OpenZCAD Stable), `OpenFEAIngest` and `OpenLattice3DIngest`. Each binds its caller to one app; these metrics have no HTTP ingestion route. (Web analytics does: `/t/event`.) The default HTTP handler protects assets, `/mcp` and every `/api/*` route; only `/healthz`, `/hooks/*` and `/t/*` are answered without an Access token. It validates the Access JWT itself, and fails closed for missing configuration. `/healthz` is a data-free liveness response in the Worker; the hostname-wide Access application still requires authentication before any path reaches the Worker, except paths with their own bypass application (`/hooks`, and `/t` once web analytics is opened).
5. Review and deploy the app integration PRs **after the service exists**. Each needs a `GLIMPSE` service binding to its own entrypoint and a global optional-ingress rate limiter. Both `GLIMPSE_BASIC_ENABLED` and `GLIMPSE_USAGE_ENABLED` start as `false`; keep preview/self-hosted configurations off unless deliberately configured. These flags are independent. Enable Basic only after the deployment-specific review; enable Optional only when notices and consent controls are ready. Browser consent is still required in addition to the Optional deployment switch.
6. Check without consent that no `/api/glimpse/usage` request occurs. Exercise known API operations and verify Basic counts. Opt in separately in each app, perform exports/solver/feature actions, and verify Optional app-separated counts. Withdraw while an operation is pending and verify subsequent actions cause no optional sends. Reopen and test cross-tab withdrawal. Verify unconfigured/self-hosted deployments work without Glimpse.
7. Confirm unauthenticated dashboard and API requests return 401 (or the Access login redirect; 503 only if the Access signing-key endpoint is unavailable, or for an authenticated API request while a required migration is missing), authorized requests show counts, app/date/level filters isolate rows, and retention removes expired aggregates. Recheck the daily retention cron and infrastructure backups after 90 days or with controlled staging fixtures.

## Ingestion contract

Service-binding metrics only. The web analytics messages are in `src/analytics/policy.ts`.

`record({ level, event, bucket })` accepts exactly those three keys. No client timestamp, count, dimensions, request/response body, URLs, identifiers or error text. Each accepted call adds one to the receipt day's aggregate. Basic: `api_request`, `api_error`, `api_latency`, `workspace_session`. Optional: `workspace_opened`, `export_completed`, `export_failed`, `solver_completed`, `solver_failed`, `generation_completed`, `generation_failed`, `workflow_model`, `workflow_mesh`, `workflow_setup`, `workflow_run`, `workflow_results`, `feature_used`, `operation_latency`. OpenZCAD rejects solver/FEA-only steps. Generation events are exclusive to OpenLattice3D. Its v1 Optional allowlist is limited to workspace opens, exports, generation outcomes and operation latency; FEA workflow and solver events are rejected. Its expanded events are the targeted subset of [ADR 0001](decisions/0001-openlattice3d-v2-parity.md) (`LATTICE_EXPANDED` in `src/expanded.ts`; see [EXPANDED-ANALYTICS.md](EXPANDED-ANALYTICS.md#wire-contract-per-app)). Non-timing events require `bucket: none`; timing events require one of `lt_100ms`, `100ms_1s`, `1s_10s`, `10s_60s`, `gte_60s`.

The app relay accepts only `event` and `bucket`; it never accepts Basic client events. Metrics are best effort and can undercount on outages, in-flight request cancellation, or rate limits. Allowed events can be spoofed by custom clients. There is no deduplication identifier or delivery retry. Do not use these statistics for billing or individual decisions.

## Rollback

Set both app flags to `false` and redeploy the app Workers to stop collection. Optional users can independently withdraw in the UI. The apps tolerate unavailable Glimpse bindings and failed deliveries. Roll back app versions before deleting the Glimpse service or removing bindings. Keep the protected aggregate database only for its documented retention; any manual deletion/migration is a separate authorized action. GitHub Actions CI does not deploy; the existing Cloudflare Workers Builds integration deploys main pushes.

## Cloudflare Workers Builds

In **Glimpse → Settings → Build → Build configuration**, set:

| Setting | Value |
| --- | --- |
| Build command | `npm run build` |
| Deploy command | `npx wrangler deploy` |
| Root directory | `/` |

The Vite build creates `dist`, which is intentionally ignored by Git. Leaving Build command as `None` made the initial Cloudflare build fail with “assets.directory … does not exist”. The repository also declares `build.command` in Wrangler so direct CLI deployments build assets first. Cloudflare [documents that Workers Builds does not honor this custom-build configuration](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/), so configure the hosted Build command explicitly as above.

`npm run check:deploy` removes generated `dist` output, runs a deployment **dry-run**, and checks that the generated HTML references existing bundled JavaScript and CSS. CI invokes this regression after typechecking and tests; it cannot pass solely because an earlier frontend build left `dist` behind. This does not upload a Worker, create/migrate D1, or establish production Access configuration. The original main deployment subsequently built/uploaded assets successfully, then exposed the missing D1 binding. The dedicated database, initial migration and protected production deployment are now complete; see the validation ledger. Merge the production-configuration PR before relying on future main builds, so main retains the real database binding and Access configuration.

## Expanded analytics upgrade

The separately authorized rollout applied Glimpse `0003_census.sql` to Production
and the isolated Preview database, plus OpenZCAD `0028_glimpse_consent.sql` to
its existing production database. See the current [validation ledger](VALIDATION.md).
For new installations, follow [EXPANDED-ANALYTICS.md](EXPANDED-ANALYTICS.md) and
authorize migrations separately; deploy the reviewed service before app
integrations. All expanded metrics remain optional and old browser
grants require a fresh choice; cloud account statistics require a separate grant.

## Account activity counts (migration 0005)

Privacy review approved 13 November 2026. `0005_census_activity.sql` adds nullable
`daily_census` columns for OpenZCAD's optional account-activity counts (see the
[privacy review](PRIVACY.md#review-additional-diagnostic-codes-and-account-activity)).
It was applied to Preview and Production on 13 November 2026. Unlike `0001`–`0004`, it is optional for the
pending-migration guard, so the Worker may be deployed first:

- Before `0005`: `/api/stats` serves all existing analytics and returns
  `"pendingMigrations": ["0005_census_activity.sql"]` for opt-in reads. OpenZCAD
  snapshots are still accepted; any activity counts in them are dropped (a
  warning naming the migration is logged, no data). The dashboard shows the
  counts as "Not collected · Glimpse migration 0005 not applied".
- After `0005`: snapshots that carry the counts store them, with counts below
  5 (or leaving fewer than 5 accounts outside them) stored as `NULL`. Earlier
  rows stay "Not collected".

With authorization, after the owner approves the review and before the OpenZCAD
adapter that sends the counts is enabled:

```sh
npx wrangler d1 migrations apply PREVIEW_DB --remote --config wrangler.preview-migrations.jsonc
npx wrangler d1 migrations apply DB --remote
```

Check that `npx wrangler d1 migrations list DB --remote` no longer lists `0005`,
and that an opt-in `/api/stats` read has no `pendingMigrations`. Rollback: the
columns are additive and nullable; leave them in place and stop the adapter
sending the counts. Record the result in the [validation ledger](VALIDATION.md).

## Issue inbox and Workers Issues (migration 0006)

`0006_issues.sql` adds `sources`, `issues` and `issue_events` (see the
[privacy review](PRIVACY.md#review-issue-inbox-workers-issues-webhook)). It blocks only
`/api/issues`, `/api/sources` and `/hooks/*`, which return 503 until it is applied.
Analytics and the Costs page are unaffected. Each step needs authorization:

1. Apply the migration to Preview, then Production (**done** in both):

   ```sh
   npx wrangler d1 migrations apply PREVIEW_DB --remote --config wrangler.preview-migrations.jsonc
   npx wrangler d1 migrations apply DB --remote
   ```

2. Put `/hooks` outside Access with its own application, as for the demo. **Done in
   Production:** the self-hosted Access application **Glimpse webhooks** covers only
   `glimpse.esau.app/hooks` (and its child paths), is hidden from the App Launcher, and has
   one reusable Everyone **Bypass** policy, `Glimpse webhooks public access`. Access uses
   the most specific matching path, so **Glimpse** keeps its owner-only Allow policy for
   everything else. Never add the bypass to **Glimpse** itself: a policy there applies to
   the whole hostname. Check that a `POST` to `/hooks/x` returns the Worker's 401 rather
   than a login redirect, and that `/`, `/api/issues` and `/mcp` still redirect to Access.
3. Exempt webhook POSTs from the zone-wide **Managed Challenge** custom rule on `esau.app`
   (named "Managed Challaenege"). Cloudflare's webhook sender cannot solve a challenge,
   so without this its test gets 403 and the destination cannot be saved. **Done in
   Production** (ruleset version 16), beside the `/demo` exception:
   `and not (http.host eq "glimpse.esau.app" and http.request.method eq "POST" and starts_with(http.request.uri.path, "/hooks/"))`.
   The webhook still needs its secret, and every other host, path and method stays challenged.
4. Open Glimpse → Settings → Connections → **Connect Workers Issues** once. Copy the webhook URL and
   secret; the secret is shown once. Rotate it from the same row. Each click creates a
   separate source, so delete any you do not use.
5. In Cloudflare → Manage account → Notifications → Destinations, create a **Generic
   Webhook** with that URL and secret. Cloudflare tests it on save; Connections shows "test
   received". **Done in Production:** destination **Glimpse issues**.
6. Route issues to it with a notification policy of type
   `workers_observability_real_time_issue` (**Real-Time Issue**) and no filters, which
   covers every Worker in the account. The dashboard's notification picker does not list
   this type yet, so create it through the API
   (`POST /accounts/{account_id}/alerting/v3/policies` with
   `mechanisms.webhooks: [{id: <destination id>}]`). **Done in Production:** policy
   **Workers Issues to Glimpse**. A single issue can also be sent by hand from its page
   (Observability → Issues → the issue → **Send to**).
7. Keep `observability.issues.enabled: true` in each Worker's Wrangler config.
   Otherwise the next deploy turns Issues off.

The Issues payload is not documented by Cloudflare. The adapter reads the documented
notification envelope and likely `data` fields. If a delivery is not recognised,
Connections shows its key paths (never values); update `src/sources/model.ts` to match.
Record the first real delivery in the [validation ledger](VALIDATION.md).

## One package for apps (migration 0012)

`0012_app_events.sql` belongs to [ADR 0004](decisions/0004-apps-ask-and-a-person-approves.md). It adds two tables: `app_files` (the
lists that apps send) and `approvals` (what a person decided about each value). It enters the 36 values that OpenLattice3D
already sends as approved. It changes no existing table and no total.

**Status: applied to Preview and Production on 26 December 2026** ([record](VALIDATION.md#one-package-for-apps-rollout--26-december-2026)). The owner's steps, in this order:

1. Note a restore point and apply the migration to Preview, then to Production, from the pull request's branch and before the merge. The commands are the same as
   [below](#1-restore-point-and-migration); the list must name `0012_app_events.sql`.
2. Merge. Glimpse works with or without the migration: until it is applied, OpenLattice3D is counted as before and the Apps page shows nothing new.
3. Publish the package ([below](#publish-the-package)).
4. Merge OpenLattice3D's own pull request, which uses the published version. **Glimpse must be live first:** an older Glimpse does not know the new messages, and they are lost.
5. Open OpenLattice3D, say yes on the card, and make a lattice. Within the hour its list appears under Settings → Apps → OpenLattice3D → **From the app itself**. Look through it and press **Looks right**.

**Way back.** Deploy the version of OpenLattice3D from before; its messages still work. People who had agreed are then asked again, because the
new version took their old answer over. Glimpse itself can also go back, but only **after** OpenLattice3D: an older Glimpse does not know the messages of the new
version, and all its opt-in counts are lost until Glimpse is forward again. The older Glimpse does not read the two tables and no longer obeys a Stop.

### Publish the package

npm lets GitHub publish only a package that exists already, so a person publishes the first version. Once, on your own computer:

1. Create an account on [npmjs.com](https://www.npmjs.com/signup) with two-factor authentication. The package needs the scope `@esaueng`: either name the account `esaueng`, and you need no organization, or
   use another name and create a free organization `esaueng`.
2. In a checkout of `main`:

```sh
npm ci
npm run build:package
npm login
npm publish ./packages/glimpse
```

3. Allow this repository to prepare later versions. Each one still waits for you, and your second factor, on npmjs.com:

```sh
npx npm@12.2.3 trust github @esaueng/glimpse --file publish.yml --repo esaueng/glimpse --env npm --allow-stage-publish
```

4. On GitHub, create the environment `npm` under **Settings → Environments** and allow only the branch `main`.

For a later version: raise the number in `packages/glimpse/package.json`, merge, run the workflow **Publish package**, and approve the version on npmjs.com.

## Totals and settings per site (migration 0011)

`0011_counts.sql` belongs to [ADR 0003](decisions/0003-totals-only.md). It adds the tables `counts` (daily totals), `seen` (nameless codes of the
day), `policies` (what each site may send), `refusals` and `merged`, and two columns to `apps`. It deletes no table and no visit
record. The built-in apps get the setting "Nothing" and any other app gets "Visits". It also empties the day of each app's first visit, because
comparisons now start with the first total.

**Status: applied to Preview and Production on 26 December 2026** ([record](VALIDATION.md#totals-and-settings-per-site-rollout--26-december-2026)). For another installation, in this order:

### 1. Restore point and migration

Note where each database stands. The command changes nothing and prints a bookmark. Keep it with the date:

```sh
npx wrangler d1 time-travel info PREVIEW_DB --config wrangler.preview-migrations.jsonc
npx wrangler d1 time-travel info DB
```

Then apply the migration to Preview, look at the result, and apply it to Production. Run these in a checkout of the pull request's branch, after `npm ci`: `main` does not have
the file until the merge. `apply` runs every pending migration, so read the list first. It must name `0011_counts.sql`. If it says that there is nothing to apply, you
are on the wrong branch, or it is already applied:

```sh
npx wrangler d1 migrations list PREVIEW_DB --remote --config wrangler.preview-migrations.jsonc
npx wrangler d1 migrations apply PREVIEW_DB --remote --config wrangler.preview-migrations.jsonc
npx wrangler d1 migrations list DB --remote
npx wrangler d1 migrations apply DB --remote
```

Apply it **before** merging: `main` deploys by itself, and the new version answers 503 on `/t/*`, `/api/apps` and `/api/analytics/*` until `0011` is there.
The version that runs until then does not read the new tables. Add no app between the migration and the deployment.

### 2. The secret

`VISITOR_SECRET` goes into the nameless code, so that the database alone cannot be used to test an address against it. It is random and has at least 32 characters.
Use a different one for Preview. These commands make it and store it without showing it:

```sh
# Production. This makes a new version of the running Worker with the secret and deploys it at once.
openssl rand -hex 32 | npx wrangler secret put VISITOR_SECRET
# Every Preview that is created from now on.
openssl rand -hex 32 | npx wrangler preview base-config secret put VISITOR_SECRET
# A Preview that exists already, such as the one of an open pull request.
openssl rand -hex 32 | npx wrangler preview secret put VISITOR_SECRET --name <preview>
```

Production secrets do not reach Previews, and `wrangler.jsonc` cannot hold them. Cloudflare's
[Previews configuration](https://developers.cloudflare.com/workers/previews/configuration/#secrets) (read 26 December 2026) says that a Preview takes the secrets of the
**Previews Base** configuration when it is created and that later changes to the base do not reach it. `--name` is the current Git branch if you leave it out. In the dashboard the same setting is
**glimpse → Settings → Variables and Secrets → Previews Base**.

- **Not confirmed for this account:** which Previews exist, whether their base configuration holds anything yet, and that a Preview built by Workers Builds
  gets the base secret. Check with `npx wrangler preview base-config secret list` and `npx wrangler preview secret list --name <preview>`, which show names only.
- A secret under **Build variables and secrets** is something else: only the build sees it, not the Worker.
- For local runs put `VISITOR_SECRET=<32 or more characters>` in `.dev.vars`, which Git ignores.
- Keep no copy. A new secret only means that the visitors of that day count once more. Without a secret, or with a shorter one, pages are counted and visitors are not.

When the secrets are set, note the ID of the version that runs now, the last one before the merge. The [way back](#way-back) needs it:

```sh
npx wrangler deployments status
```

### 3. Deploy

Merge to `main`. Then check, signed out, that `/t/script.js` returns 404 and that `/` and `/api/apps` still need Access. Signed in, open each of the four built-in
apps under Settings → Apps: under "What this site sends", **Nothing** must be selected. The list itself says "Nothing yet" for every app without a hostname, whatever its
setting is. Check also that the page does not say that the secret is missing, and that the other pages read as before. The Access bypass and the
Managed Challenge exception for `/t/` stay as they are.

### 4. The first site

Choose a small, ordinary website, not one of the CAD apps: [their notices](PRIVACY.md#before-collection-starts-2) say nothing about website visits. Write down which countries its visitors come from,
because that decides between "Visits" and "Ask first". Then follow [INSTALL.md](INSTALL.md#add-the-app-and-the-tag): settings, the site's own privacy page, tag, Content Security Policy, check. Counting starts when the hostname is saved and the tag is on the site.

### Way back

- **Stop one site:** pause it on the Apps page. Within a minute nothing is counted. The visitor's switch keeps working.
- **Return to the earlier version:** run `npx wrangler rollback <version ID>` with the ID noted in [step 2](#2-the-secret). Without an ID the command only goes back one
  deployment, and that can be the new version again, for example after a later push or a new secret. Then revert the merge on `main`; otherwise the next push deploys the new version again. The earlier version uses its own tables and ignores the new ones. Remove the new tags from sites first: the earlier version does not serve `/t/<site key>.js`, and it stores visit
  records again as soon as its own tag is used. It also does not delete the nameless codes of the day, so delete them by hand:

  ```sh
  npx wrangler d1 execute DB --remote --command "DELETE FROM seen"
  ```

- **Restore the database** to the bookmark only if the migration itself went wrong: it overwrites everything that every part of Glimpse stored since. Cloudflare keeps bookmarks for 30 days
  on the Workers Paid plan and 7 days on Workers Free ([Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/)).

  ```sh
  npx wrangler d1 time-travel restore DB --bookmark=<bookmark>
  ```

## Web analytics (migrations 0008 and 0009)

This section records the first rollout of 22 December 2026. What it says about visits, events and the opt-in was replaced by
[migration 0011](#totals-and-settings-per-site-migration-0011).

`0008_web_analytics.sql` adds `apps`, `visitor_salts`, `visits` and `events`. It changes no
earlier table and registers OpenZCAD, OpenFEA and OpenLattice3D without hostnames, so it
starts no collection. `0009_first_visit.sql` adds the day of each app's first visit to `apps`, for
comparisons. Both are needed; both were applied to Preview and Production on 22 December 2026, and steps 1, 3 and 4 were done
the same day ([record](VALIDATION.md#web-analytics-rollout--22-december-2026)). Every step needs authorization:

1. **Review** [ADR 0002](decisions/0002-general-purpose-analytics.md) and the
   [privacy section](PRIVACY.md#web-analytics).
2. **Migrate** Preview, then Production, before merging code that needs it. `apply` runs every
   pending migration, so read the list first:

   ```sh
   npx wrangler d1 migrations list DB --remote
   npx wrangler d1 migrations apply PREVIEW_DB --remote --config wrangler.preview-migrations.jsonc
   npx wrangler d1 migrations apply DB --remote
   ```

3. **Deploy** by merging to `main`. Deploying before the migrations is safe but incomplete: the web
   analytics pages show what is pending, and everything else works. If `0008` is already in use, apply `0009`
   before deploying: until then visits are lost and deletion requests are refused. The daily deletion of expired data still runs.
4. **Open `/t`**: the Access bypass and the Managed Challenge exception in
   [INSTALL.md](INSTALL.md#prepare-glimpse-once), with its signed-out checks. Never add the bypass to **Glimpse** itself.
5. **Add apps one at a time**: review and notice, settings, tag and Content Security Policy, then
   the hostnames. Collection starts when the hostnames are saved and the tag is on the site.

The full checklist with pass criteria is in the [roadmap](ROADMAP.md#web-analytics-rollout).

- **Preview:** its URLs stay behind **Glimpse previews**, so a public site cannot send events to it.
  Test collection locally instead. Scheduled retention does not run there.
- **Rate limits** in `wrangler.jsonc`, per minute and Cloudflare location: 300 messages per daily visitor hash
  (`INGEST_LIMIT`), 600 requests per network under a daily hash (`NETWORK_LIMIT`) and 3,000 per app
  (`APP_LIMIT`). Production and Preview use separate namespaces.
- **Local run:** `npx wrangler d1 migrations apply DB --local`, `VISITOR_SECRET` in `.dev.vars`, then `npx wrangler dev`. `/t/*` works
  without sign-in. The dashboard and `/api/*` return 401, because they need an Access token.
- **Switching web analytics off altogether:** pause each app on the Apps page. Then remove the tags and the `/t` bypass. Leave the
  tables in place: the jobs keep deleting expired data as long as this version is deployed.

### Links and the API

The web analytics pages and `/api/analytics/report`, `/breakdown`, `/event`, `/overview` and `/live` take an app and dates. There are
no filters: Glimpse keeps each list as totals of its own, so it cannot tell which pages visitors from one country saw. The API answers an unknown
parameter, such as `f` from an earlier link, with 400. The dashboard leaves it out.

## OpenLattice3D rollout

The third-app change includes `0002_openlattice3d.sql`; it is now applied to Production and the isolated Preview database. The migration rebuilds the app CHECK constraint, copying all seven existing columns, counts and primary keys unchanged. The local Worker/D1 regression upgrades a populated v1 database and verifies preservation, RPC app isolation, rejection of unknown app values and combined reads.

When setting up another deployment, authorize and apply this migration to its dedicated Glimpse D1 database and deploy the collector with `OpenLattice3DIngest` before configuring the app binding:

```json
{"binding":"GLIMPSE","service":"glimpse","entrypoint":"OpenLattice3DIngest"}
```

OpenLattice3D deliberately leaves this binding out until the service is ready. Both app switches remain `false`. Enable only after the privacy/retention review above; Optional also requires each browser's saved choice in **Inspect → Privacy & data**. Its model processing is browser-local; Basic does not measure lattice generation, visits, health checks or static assets. There are currently no geometry API operations to count. Optional counts actual completed/failed mesh and project exports and single-run lattice generations; cancelled, stale and comparison-preview runs are excluded. Workspace opens are counted only if consent is already saved when the workspace mounts, with no retroactive count on opt-in.

Rollback by disabling the app flags first. The expanded schema accepts old app values and is compatible with the previous collector; do not reverse the migration by dropping third-app counts. No additional database, domain, public ingest route or authentication change is needed.


## Isolated branch previews

`previews` in `wrangler.jsonc` explicitly binds `DB` to the dedicated `glimpse-preview` database and uses a separate Access audience. The production database and audience remain at the top level. Assets and compatibility settings stay at the top level as required by [Workers Previews configuration](https://developers.cloudflare.com/workers/previews/configuration/). Cron triggers and production routes are not added to Preview configuration.

`Glimpse previews` is a separate Access application scoped to **glimpse → A Worker's preview URLs**, including new branches. It reuses the existing `Internal admin tools - Cloudflare` policy, without editing that shared policy: exact owner identity AND Cloudflare login. Cloudflare is the sole available identity provider; all-provider acceptance and Cloudflare One Client authentication remain off. It has its own AUD, configured only under `previews.vars`. Production tokens are rejected by the Preview Worker and Preview tokens by production. Production `workers_dev` stays disabled; `preview_urls` is enabled after the Preview Access policy exists. Do not reuse the production AUD or database for branch previews.

On 26 December 2026 the migration ledger showed `0001`–`0011` applied to both Production and the dedicated Preview database ([0010](VALIDATION.md#openzcad-beta-and-stable-rollout--26-december-2026), [0011](VALIDATION.md#totals-and-settings-per-site-rollout--26-december-2026)). A separate migration configuration prevents the Preview command from accidentally targeting production, following [Cloudflare's D1 Preview guidance](https://developers.cloudflare.com/workers/previews/resources/#d1-migrations):

```sh
npx wrangler d1 migrations apply PREVIEW_DB --remote --config wrangler.preview-migrations.jsonc
```

All branches share this staging database. To isolate a branch further, change its Preview binding and this migration file together. Keep fixtures synthetic and do not copy production data. Cron triggers do not run for Previews, so clear staging fixtures explicitly when no longer needed.

Hosted branch builds use `npm run build` followed by `npx wrangler preview`. The same command may be run locally for the authorized Preview environment; `npx wrangler deploy` still targets production and needs authorization. A successful Preview build is separate from GitHub's full CI result and production deployment. Rollback by disabling Preview URLs first; production domain and database settings do not depend on this staging configuration.

## Public synthetic demo

The public URL is `https://glimpse.esau.app/demo`. Deploy it separately with
`npm run deploy:demo` after authenticating to the Cloudflare account that owns the route. This command is
a production deployment and requires authorization. `wrangler.demo.jsonc` owns
Worker `glimpse-demo` and only the `glimpse.esau.app/demo*` route. Its handler
accepts `/demo`, `/demo/`, and an allowlist of demo asset paths; unknown paths
return 404. No bindings to D1, other Workers, secrets, or collection exist.
The live Worker, database, JWT audience, and collection configuration do not
change. The demo CSP disables all browser connections (`connect-src 'none'`).

In Cloudflare Access, the separate **Glimpse public demo** self-hosted application
covers **only** `glimpse.esau.app/demo` (including its child paths), with an
Everyone Bypass policy. Keep **Glimpse** at `glimpse.esau.app` and its existing
owner-only Allow policy. Access uses the most specific matching application
path. Never add Everyone Bypass to the hostname-wide live application.

The existing zone-wide Managed Challenge rule also excludes only GET/HEAD
requests where the host is `glimpse.esau.app` and the path equals `/demo` or
starts with `/demo/`. This prevents a bot challenge from blocking demo visitors
and its static assets. Other hostnames, live paths, and methods keep the
existing challenge behavior; rate limiting and other security rules still apply.
Remove only this demo-specific exclusion when rolling the demo back.

Validate without cookies: `/demo` and its referenced `/demo/assets/*` files
must return 200; `/`, `/api/stats`, `/assets/*`, and `/demo-other` must still
require Access (the existing bot challenge can run before the login redirect). `/demo/api/stats` must return 404 without querying D1.
No migrations or data seeding are needed. To roll back, remove only the demo
route and its separate Access application; retain the live Access application.
Main's existing automatic deployment updates the private Worker. Deploy demo
changes independently using the demo config.

## OpenZCAD Beta and Stable (migrations 0007 and 0010)

OpenZCAD Beta (`openzcad`) and OpenZCAD Stable (`openzcad-stable`) are two apps in the dashboard, the API
and [MCP](MCP.md). They replace one OpenZCAD app with a channel switch. **Ingestion did not change, and nothing new
is collected:** each Worker keeps its own entrypoint and sends the same metrics into the same tables. Only reading
and naming changed. Beta keeps all history from before the split.

### Separate totals: 0007

`0007_openzcad_channels.sql` adds separate tables for Stable and one for the basic account snapshots, without
rewriting earlier data. It was applied to Preview and Production by 22 December 2026. In a new installation, apply it
before pointing the OpenZCAD Stable Worker at `OpenZCADStableIngest` or sending account snapshots from either site.

- Before `0007`: everything else is served. OpenZCAD Stable has no totals, and reads that include
  either OpenZCAD app name the migration in `pendingMigrations`.
- After `0007`: each app shows its own totals, and **All apps** lists both.

Choose each of the two apps after the first hourly snapshot to check them. Workspace session counts start with the
browser release that sends them.

### Stable's own entry: 0010

`0010_openzcad_stable_app.sql` changes rows, not tables. It registers OpenZCAD Stable, without a hostname, so it
starts no collection. It was applied to Preview and Production on 26 December 2026
([record](VALIDATION.md#openzcad-beta-and-stable-rollout--26-december-2026)). It names the existing entry OpenZCAD Beta, unless somebody renamed it, and moves issues of
Workers called `openzcad-stable` or starting with `openzcad-stable-` or `openzcad-stable_` from Beta to Stable. If
an app with the id `openzcad-stable` was already added by hand, it keeps its name, hostnames, key and totals and becomes
built-in. The migration is optional for the pending-migration guard, so deploy the Worker first:

- Before `0010`: Usage, Performance, Storage and new issues of OpenZCAD Stable work, and so does every other app. Its
  Traffic and Events pages and its settings return 503 and name the migration. It cannot have a
  hostname yet. Its earlier issues are listed under OpenZCAD Beta until they happen again.
- After `0010`: OpenZCAD Stable works like the other built-in apps. It collects website visits only once you add
  its hostname, which needs [its own review and notice](PRIVACY.md#before-collection-starts-2) first.

It can also be applied before the deployment, and no data is lost. Until the new Worker runs, the old dashboard then
shows an error for Stable's totals, and an issue of Stable that happens again goes back to Beta. It moves to Stable
with its next occurrence after the deployment.

With authorization, after the deployment. `apply` runs every pending migration, so read the list first:

```sh
npx wrangler d1 migrations list DB --remote
npx wrangler d1 migrations apply PREVIEW_DB --remote --config wrangler.preview-migrations.jsonc
npx wrangler d1 migrations apply DB --remote
```

Check that the list no longer names `0010`, that the Apps page shows both apps with "No hostname yet", and that
Traffic opens for OpenZCAD Stable. Rollback: leave the rows in place. An older Worker still serves Beta and every
other app, with the limits above. Record the result in the [validation ledger](VALIDATION.md).

### Links from before the split

A dashboard link with `app=openzcad&channel=stable` opens OpenZCAD Stable. `/api/stats` no longer takes `channel`: it
answers 400 with a message to reload the page, so a tab that was open during the deployment never shows Beta's
numbers as Stable's. Scripts use `app=openzcad` or `app=openzcad-stable`.

Reload tabs that were open during the deployment: until then, **All apps** in such a tab counts Stable's numbers as
Beta's.
