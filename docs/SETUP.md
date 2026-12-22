# Setup and rollout

Target: the existing Esau Cloudflare account that hosts `openzcad`, `openfea` and `openlattice3d`. Select it using the existing Wrangler authentication; no access-bearing values belong in Git. Review the real intended audience and [privacy limits](PRIVACY.md) first.

- To collect visits from a website or app, read [Add an app](INSTALL.md) and [Web analytics](#web-analytics-migration-0008) below.
- The numbered steps cover the service and the service-binding metrics of OpenZCAD, OpenFEA and OpenLattice3D.

1. Install with `npm ci`. The dedicated `glimpse` D1 database now exists in the Esau account and its ID is configured in `wrangler.jsonc`. The owner authorized initial setup; `0001_aggregates.sql` is applied and the dashboard is deployed. For future authorized migrations, authenticate Wrangler for this account and run `npx wrangler d1 migrations apply DB --remote`. Future production migrations still require authorization. Local simulation uses `--local`. When recreating this setup elsewhere, create a separate database with `npx wrangler d1 create glimpse` and update its ID; do not reuse an application database.
2. The primary hostname is `glimpse.esau.app`, attached to Worker `glimpse` for Production only. Its hostname-specific Cloudflare Access application, `Glimpse`, has one Allow policy: the existing `Internal admin tools - Cloudflare` policy (exact owner email **AND** Login Methods = Cloudflare). Only Cloudflare is selected as an available identity provider; One-time PIN, WARP authentication, bypass policies and broad account-member policies are not attached. The current owner identity was checked against the verified Cloudflare profile; do not put the email in this repository. Reusing this policy does not modify the six other applications already using it. `ACCESS_ISSUER` and `ACCESS_AUD` match the live team and this application's audience, and the custom-domain route is checked in. These are public token-validation configuration, not credentials. Keep production `workers_dev` disabled. Preview URLs are enabled only behind the separate `Glimpse previews` Access application described below. When recreating the application, update the audience from its Additional settings and run `npm run types`; protect the hostname before attaching its route. Do not broaden the policy when deploying.
3. Confirm Access policies and logging/retention for app Workers, edge, Access, D1 backups. Glimpse logging/tracing is disabled. Do not enable raw request or telemetry-body logging. Verify that the intended audience/countries and controller notices support Basic server counters; opt-in remains required for Optional mode regardless of any local analytics exemption.
4. Before deploying, with authorization, apply pending migrations: `npx wrangler d1 migrations list DB --remote` lists them (and `wrangler.preview-migrations.jsonc` for Preview). Main deploys automatically, so apply a migration before merging code that needs it. The Worker guards this at run time: `/api/stats` (needs `0001`–`0003`), `/api/cloudflare` (`0004`), `/api/issues`, `/api/sources` and `/hooks/*` (`0006`), and `/api/apps`, `/api/analytics/*`, `/t/event` and `/t/forget` (`0008` and `0009`) read Wrangler's `d1_migrations` ledger and return a 503, which on the `/api/*` routes names the missing migration; ingestion RPC is not guarded. `0005_census_activity.sql` is optional for this guard: until it is applied, `/api/stats` keeps serving and lists it in `pendingMigrations` (see [Account activity counts](#account-activity-counts-migration-0005)). Every new migration must be added to `REQUIRED_MIGRATIONS` in `src/migrations.ts`; a test fails otherwise. Then, with authorization, deploy Glimpse using `npx wrangler deploy`. The RPC entrypoints are `OpenZCADIngest` (beta), `OpenZCADStableIngest`, `OpenFEAIngest` and `OpenLattice3DIngest`. They bind a caller to its app and channel; these metrics have no HTTP ingestion route. (Web analytics does: `/t/event`.) The default HTTP handler protects assets, `/mcp` and every `/api/*` route; only `/healthz`, `/hooks/*` and `/t/*` are answered without an Access token. It validates the Access JWT itself, and fails closed for missing configuration. `/healthz` is a data-free liveness response in the Worker; the hostname-wide Access application still requires authentication before any path reaches the Worker, except paths with their own bypass application (`/hooks`, and `/t` once web analytics is opened).
5. Review and deploy the app integration PRs **after the service exists**. Each needs a `GLIMPSE` service binding to its own entrypoint and a global optional-ingress rate limiter. Both `GLIMPSE_BASIC_ENABLED` and `GLIMPSE_USAGE_ENABLED` start as `false`; keep preview/self-hosted configurations off unless deliberately configured. These flags are independent. Enable Basic only after the deployment-specific review; enable Optional only when notices and consent controls are ready. Browser consent is still required in addition to the Optional deployment switch.
6. Check without consent that no `/api/glimpse/usage` request occurs. Exercise known API operations and verify Basic counts. Opt in separately in each app, perform exports/solver/feature actions, and verify Optional app-separated counts. Withdraw while an operation is pending and verify subsequent actions cause no optional sends. Reopen and test cross-tab withdrawal. Verify unconfigured/self-hosted deployments work without Glimpse.
7. Confirm unauthenticated dashboard and API requests return 401 (or the Access login redirect; 503 only if the Access signing-key endpoint is unavailable, or for an authenticated API request while a required migration is missing), authorized requests show counts, app/date/level filters isolate rows, and retention removes expired aggregates. Recheck the daily retention cron and infrastructure backups after 90 days or with controlled staging fixtures.

## Ingestion contract

Service-binding metrics only. The web analytics payload is in `src/analytics/contract.ts`.

`record({ level, event, bucket })` accepts exactly those three keys. No client timestamp, count, dimensions, request/response body, URLs, identifiers or error text. Each accepted call adds one to the receipt day's aggregate. Basic: `api_request`, `api_error`, `api_latency`. Optional: `workspace_opened`, `export_completed`, `export_failed`, `solver_completed`, `solver_failed`, `generation_completed`, `generation_failed`, `workflow_model`, `workflow_mesh`, `workflow_setup`, `workflow_run`, `workflow_results`, `feature_used`, `operation_latency`. OpenZCAD rejects solver/FEA-only steps. Generation events are exclusive to OpenLattice3D. Its v1 Optional allowlist is limited to workspace opens, exports, generation outcomes and operation latency; FEA workflow and solver events are rejected. Its expanded events are the targeted subset of [ADR 0001](decisions/0001-openlattice3d-v2-parity.md) (`LATTICE_EXPANDED` in `src/expanded.ts`; see [EXPANDED-ANALYTICS.md](EXPANDED-ANALYTICS.md#wire-contract-per-app)). Non-timing events require `bucket: none`; timing events require one of `lt_100ms`, `100ms_1s`, `1s_10s`, `10s_60s`, `gte_60s`.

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
4. Open Glimpse → Sources → **Connect Workers Issues** once. Copy the webhook URL and
   secret; the secret is shown once. Rotate it from the same row. Each click creates a
   separate source, so delete any you do not use.
5. In Cloudflare → Manage account → Notifications → Destinations, create a **Generic
   Webhook** with that URL and secret. Cloudflare tests it on save; Sources shows "test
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
Sources shows its key paths (never values); update `src/sources/model.ts` to match.
Record the first real delivery in the [validation ledger](VALIDATION.md).

## Web analytics (migration 0008)

`0008_web_analytics.sql` adds `apps`, `visitor_salts`, `visits` and `events`. It changes no
earlier table and registers OpenZCAD, OpenFEA and OpenLattice3D without hostnames, so it
starts no collection. `0009_first_visit.sql` adds the day of each app's first visit to `apps`, for
comparisons. Both are needed; both were applied to Preview and Production on 22 December 2026, and steps 3 and 4 were done
the same day ([record](VALIDATION.md#web-analytics-rollout--22-december-2026)). Every step needs authorization:

1. **Review** [ADR 0002](decisions/0002-general-purpose-analytics.md) and the
   [privacy section](PRIVACY.md#web-analytics-adr-0002).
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
5. **Add apps one at a time**: notice and review, snippet and Content Security Policy, opt-in control if used, then
   the hostnames. Collection starts when the hostnames are saved.

The full checklist with pass criteria is in the [roadmap](ROADMAP.md#web-analytics-rollout).

- **Preview:** its URLs stay behind **Glimpse previews**, so a public site cannot send events to it.
  Test collection locally instead. Scheduled retention does not run there.
- **Rate limits** in `wrangler.jsonc`, per minute and Cloudflare location: 300 events per daily visitor hash
  (`INGEST_LIMIT`), 600 requests per network under a daily hash (`NETWORK_LIMIT`) and 3,000 per app
  (`APP_LIMIT`). Production and Preview use separate namespaces.
- **Local run:** `npx wrangler d1 migrations apply DB --local`, then `npx wrangler dev`. `/t/*` works
  without sign-in. The dashboard and `/api/*` return 401, because they need an Access token.
- **Rollback:** pause each app on the Apps page. The tracker keeps getting 202 but nothing is stored.
  Then remove the snippets and the `/t` bypass. Leave the tables in place: the daily job keeps deleting
  expired data as long as this version is deployed. An older version does not delete it.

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

On 22 December 2026 the migration ledger showed `0001`–`0009` applied to Production, and all of them except `0007_openzcad_channels.sql` to the dedicated Preview database ([record](VALIDATION.md#web-analytics-rollout--22-december-2026)). Preview still needs `0007`. A separate migration configuration prevents the Preview command from accidentally targeting production, following [Cloudflare's D1 Preview guidance](https://developers.cloudflare.com/workers/previews/resources/#d1-migrations):

```sh
npx wrangler d1 migrations apply PREVIEW_DB --remote --config wrangler.preview-migrations.jsonc
```

All branches share this staging database. To isolate a branch further, change its Preview binding and this migration file together. Keep fixtures synthetic and do not copy production data. Cron triggers do not run for Previews, so clear staging fixtures explicitly when no longer needed.

Hosted branch builds use `npm run build` followed by `npx wrangler preview`. The same command may be run locally for the authorized Preview environment; `npx wrangler deploy` still targets production and needs authorization. A successful Preview build is separate from GitHub's full CI result and production deployment. Rollback by disabling Preview URLs first; production domain and database settings do not depend on this staging configuration.

## Public synthetic demo

The public URL is `https://glimpse.esau.app/demo`. Deploy it separately with
`npm run deploy:demo` after authenticating to the Esau account. This command is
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

## OpenZCAD beta and stable (migration 0007)

Apply `0007_openzcad_channels.sql` to the collector before pointing the OpenZCAD stable Worker at `OpenZCADStableIngest` or sending the basic account snapshots from either site. The migration adds separate stable tables and a basic snapshot table without rewriting existing beta data. The API defaults to beta for old links. `channel=stable` selects stable OpenZCAD for either OpenZCAD-only or All apps; other apps keep their existing data. A missing migration leaves existing beta data readable and reports the pending migration.

Verify both channels with the Usage filter after the first hourly OpenZCAD snapshot. Workspace session counts start with the browser release; earlier periods show the data Glimpse received during that range.
