# ADR 0002: General-purpose analytics

- **Status:** Proposed. Requested by the owner on 22 December 2026; the privacy
  decisions below need the owner's review before any app is switched on.
- **Changes:** the non-goals in [ROADMAP.md](../ROADMAP.md#non-goals) and the
  no-new-dimensions rule in [PRIVACY.md](../PRIVACY.md), for web analytics only.

## Context

Glimpse measures three fixed apps through service bindings and a closed metric
list. It cannot answer the first questions about any app: how many people visit,
where they come from, what they look at. Adding an app means changing code here.

The goal is one analytics platform for every app: basic, privacy-conscious data
for all visitors, and detailed data only from people who opt in.

## Decision

1. **Apps are data.** An `apps` table holds name, hostnames, public site key and
   collection switches. Apps are added on the Apps page, without a deployment.
2. **One script, one endpoint.** `/t/script.js` and `/t/event` are public. Events
   are accepted only when the `Origin` hostname belongs to the app.
3. **Two levels, enforced by the server.** The browser asks; the Worker decides.
   Detailed fields are dropped unless the event carries an opt-in at the current
   consent version **and** the app's detailed switch is on. The database repeats the
   rule as a `CHECK`: a basic row cannot hold a detailed field.

| | Basic: every visitor | Detailed: opted-in visitors |
| --- | --- | --- |
| Identity | A hash of app, IP address and user agent with a random salt that changes each UTC day and is deleted afterwards | A random ID in that browser for that app, removed at opt-out |
| Collected | Page path, referring site, campaign, country, browser, system, device class, event names | Also event properties, returning visits, journeys with times, language, screen class, app version, region |
| Time | UTC hour of each event; start and end of the visit | Exact time |
| Browser storage | None | The opt-in choice and the random ID |
| Kept for | 180 UTC days | 90 UTC days |
| Erasure | Not attributable to a person after the salt is deleted | `glimpse.optOut()` deletes the stored rows for that ID |

Never stored at either level: IP addresses, user-agent strings, full URLs, query
strings (other than campaign fields), page titles, form input. Paths have IDs and
email addresses replaced before storage. Global Privacy Control and Do Not Track
suppress both levels.

4. **Raw visits, not only counters.** Filtering by clicking a row needs visit-level
   rows. They are pseudonymous for one day, then unlinkable.
5. **Existing data is unchanged.** The service-binding metrics keep their contract,
   tables, 90-day retention and consent rules. The three apps are registered without
   hostnames, so deploying this collects nothing new.

## Consequences

- Visitor numbers are unique per day. A range sums days, so one person on two days
  counts twice. The interface says so.
- The daily hash uses the IP address and user agent in memory. That is processing of
  personal data under GDPR even though neither is stored, and the ePrivacy position of
  basic analytics without consent differs by country. This is a design choice modelled
  on Plausible, not a legal conclusion.
- `/t/*` needs a Cloudflare Access bypass, like `/hooks/*`. Nothing else is opened.
- D1 suits the expected volume (roughly up to 100,000 events a day). Beyond that,
  add daily roll-ups or move events to a columnar store.

## Alternatives

- **Run Plausible beside Glimpse.** Mature, but a second system with no opted-in tier
  and no link to issues, performance or costs.
- **Counters only.** Smallest footprint, but no filtering and no visit measures.
- **Workers Analytics Engine.** Cheap at volume, but sampled, and single people's
  rows cannot be deleted on opt-out.
