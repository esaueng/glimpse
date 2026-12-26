# ADR 0002: General-purpose analytics

- **Status:** Accepted as written (owner, 22 December 2026). Deployed the same day; nothing is
  collected until an app has a hostname, and each app needs its own review and notice first.
  **Changed on 26 December 2026** by [ADR 0003](0003-totals-only.md): totals replace the visit records of point 4, and
  the detailed level of points 3 and 6 is gone for now. The text below is the record of 22 December and is not updated.
- **Date:** proposed and accepted 22 December 2026
- **Changes:** the non-goals in [ROADMAP.md](../ROADMAP.md#non-goals) and the
  no-new-dimensions rule in [PRIVACY.md](../PRIVACY.md), for web analytics only.
- **Privacy details:** [Web analytics](../PRIVACY.md#web-analytics).

## Context

Glimpse measures three fixed apps through service bindings and a closed metric
list. It cannot answer the first questions about any app: how many people visit,
where they come from, what they look at. Adding an app means changing code here.

The goal is one analytics platform for every app: basic, privacy-conscious data
for all visitors, and detailed data only from people who opt in.

## Decision

1. **Apps are data.** An `apps` table holds name, hostnames, public site key and
   collection switches. Apps are added on the Apps page, without a deployment.
2. **One script, one endpoint.** `/t/script.js` and `/t/event` are public, and
   `/t/forget` erases an opted-in visitor's data. Events are accepted only when the `Origin` hostname belongs to the app.
3. **Two levels, enforced by the server.** The browser asks; the Worker decides.
   Detailed fields are dropped unless the event carries an opt-in at the current
   consent version **and** the app's detailed switch is on. The database repeats the
   rule as a `CHECK`: a basic row cannot hold a detailed field.

| | Basic: every visitor | Detailed: opted-in visitors |
| --- | --- | --- |
| Identity | A keyed hash of app, IP address and user agent. The random salt changes each UTC day and the old one is deleted on the next day | Instead a random ID in that browser for that app, no longer used after opt-out, and a daily hash of that ID |
| Collected | Page path, referring site, campaign, country, browser, system, device class, event names | Also event properties, returning visits, journeys with times, language, screen class, app version, region (ISO 3166-2, such as `CH-ZH`) |
| Time | UTC hour of each event; start and last activity of the visit, to the second | Also the exact time of each event |
| Browser storage | None | The opt-in choice, its time and the random ID. After an opt-out only the ID and the time of the opt-out, until the deletion is confirmed |
| Kept for | 180 UTC days | Detailed fields 90 UTC days. They are then erased and the visit stays as a basic visit until day 180 |
| Erasure | None for one person: Glimpse cannot find their rows. Deleting the app deletes them | `glimpse.optOut()` deletes every visit and event stored for that ID. A failed request is repeated on later visits. Basic visits from before the opt-in stay |

Never stored at either level: IP addresses, user-agent strings, full URLs, query
strings (other than campaign fields), page titles, form input. Path parts that look
like long IDs, tokens or email addresses are replaced before storage, percent-encoded ones
included. Short IDs and names are not recognised. Global Privacy Control and Do Not Track
suppress both levels; an erasure request is still honoured.

4. **Raw visits, not only counters.** Filtering by clicking a row needs visit-level
   rows. They are pseudonymous while the day's salt exists. After that a row cannot be tied
   to an address or to another day.
   Opting in starts a new visit instead of upgrading the open one. People behind one
   address with the same browser share a basic visit, so upgrading it would tie someone
   else's pages to the person who opted in, and an opt-out would delete them. Opted-in
   rows also never carry the basic hash, so no stored value leads from an ID to basic rows.
5. **Existing data is unchanged.** The service-binding metrics keep their contract,
   tables, 90-day retention and consent rules. The three apps are registered without
   hostnames, so deploying this collects nothing new. (Later, migration `0010` registered
   OpenZCAD Stable as an app of its own, also without a hostname.)
6. **Detailed fields expire before the visit.** Deleting whole opted-in visits after 90
   days would lower older totals and make them hard to compare. Erasing only the
   detailed fields keeps totals for 180 days and leaves nothing a basic visit would not have.
   An opt-out is different: it deletes the visits and events entirely.

## Consequences

- Visitor numbers are unique per day. A range sums days, so one person on two days
  counts twice. The interface says so. Someone who opts in is counted once more that day,
  because the basic visit before it cannot be linked.
- A comparison uses matching weekdays (or the same days of the month before), and counts an
  unfinished today against the same time of day. For several apps it is left out when one with visits
  has no complete earlier period, that is, when its first visit came later than the period began. The day of
  that first visit is stored with the app, because deleting old visits would otherwise move it.
  Glimpse keeps no history of pauses. Later days on which an app was paused or had no hostname count as zero, so a
  comparison with them can show growth that never happened.
- The daily hash uses the IP address and user agent in memory. That is processing of
  personal data under GDPR even though neither is stored, and the ePrivacy position of
  basic analytics without consent differs by country. This is a design choice modelled
  on Plausible, not a legal conclusion.
- Anyone can send events with a public site key. Limits per visitor, network and app bound
  what one sender can store, but many senders together can still fill an app's limit.
- An opt-out after 90 days cannot reach the basic remainder, because the ID is gone. The
  opt-in notice should say so.
- "Deleted" means deleted from the live database. D1 Time Travel can restore earlier states,
  salts included, for a period that depends on the Cloudflare plan.
- `/t/*` needs a Cloudflare Access bypass, like `/hooks/*`, and an exception from the zone's
  Managed Challenge rule. Nothing else is opened. See [INSTALL.md](../INSTALL.md#prepare-glimpse-once).
- The built-in apps promise their users stricter limits. Their notices must change before
  the script is added, and their existing opt-ins do not carry over.
- D1 should suit the expected volume (roughly up to 100,000 events a day; an estimate, not
  a measurement at that volume). Beyond that, add daily roll-ups or move events to a columnar store.

## Alternatives

- **Run Plausible beside Glimpse.** Mature, but a second system with no opted-in tier
  and no link to issues, performance or costs.
- **Counters only.** Smallest footprint, but no filtering and no visit measures.
- **Workers Analytics Engine.** Cheap at volume, but sampled, and single people's
  rows cannot be deleted on opt-out.
