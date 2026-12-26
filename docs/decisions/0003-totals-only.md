# ADR 0003: Totals only, set per site

- **Status:** Decided by the owner on 26 December 2026. Not deployed when this was written; the state of the
  rollout is in the [roadmap](../ROADMAP.md#web-analytics-rollout).
- **Date:** 26 December 2026
- **Changes:** point 4 of [ADR 0002](0002-general-purpose-analytics.md) (raw visits) and, for now, its detailed level.
  Points 1 and 5 stay. The service-binding metrics of the CAD apps are not touched.
- **Privacy details:** [Web analytics](../PRIVACY.md#web-analytics).

## Context

ADR 0002 stored one row for each visit and each event for 180 days, because filtering by a click needs rows. Four
things spoke against it once it ran:

- The rows held one visitor's pages in order, for everyone, without asking. In a small site one row can describe one
  person, and an agent could filter down to a single visit.
- A site had two switches: collect, and detailed. Nothing could be set for one field, one page or one event, and
  a visitor could not switch the basic level off.
- Event names and properties were free text. Scrubbing cannot recognise a name or every secret.
- No website had been connected, so formats and defaults could still change without breaking anyone.

## Decision

The owner decided four questions on 26 December 2026.

1. **Totals only.** Glimpse adds each page, source, campaign, country, browser and event to a daily total. It keeps no
   record of a visit for anyone, and there is no setting that brings records back.
2. **New sites start with the "Visits" preset,** which counts everything in the list below from everyone. Every visitor
   has an Off switch on the site itself.
3. **Totals of websites are kept for 25 months:** two years and the current month. The CAD apps' own service data keeps
   its 90 days.
4. **Listed values only.** An event has a declared name and at most one value from a list. There is no free text and there are no
   properties.

How this is built:

- **One policy for each site** says for every field *everyone*, *only with a yes* or *never*: page, source, campaign,
  country, browser with system and device, time in view, visitors and visits. Each event is *everyone* or *only with a yes*.
  Pages can be left out or counted under a pattern. The browser applies the policy before it sends anything, and the
  Worker applies the same code again ([`src/analytics/policy.ts`](../../src/analytics/policy.ts)).
- **Some things have no setting,** because there is nowhere to store them: IP address, browser string, full web address, free
  text.
- **Visitors are counted with a nameless code** that exists for one UTC day: an HMAC of site, IP address and browser string.
  Its key comes from the day's random salt **and** a secret of the Worker (`VISITOR_SECRET`), so the database alone is not
  enough to test an address against it. Beside it stand the five minutes it was last seen in and how far the visit got, not what
  was viewed. Codes and salts of earlier days are deleted every hour.
- **Counting more from everyone starts the next UTC day,** with a dated notice. Counting less applies within a minute. Something new
  that needs a yes needs a new yes.
- **Every site has a public page** (`/t/<site key>`) that lists what is counted and what has changed.
- **Small numbers:** breakdowns need at least 5 visits in the range. A value that stayed below 5 in a whole month becomes
  "Other" about a month later. Over MCP, agents see rows under 5 only as one sum, and an Access service token reads web analytics
  only there.

## What is lost

| Lost | What remains |
| --- | --- |
| Filtering everything else by a click on a row | Each list on its own |
| Exit pages | Pages and entry pages |
| Visitors per page | Pageviews per page, and visits that began there |
| Bounce rate per source | Bounce rate of the whole site |
| Which pages are open right now | How many visitors are online |
| Which source brings sign-ups | How often each event happens, and each source, side by side |
| Start and end of a visit | Time in view, for the whole site |
| Returning visitors, journeys, language, screen, region and app version of opted-in visitors | Nothing for now. A later step may bring some of it back, only with a yes and with its own decision |
| Deleting one person's data | Nothing to delete: after the day no stored value belongs to a person |

## What this replaces in ADR 0002

- **Point 4, raw visits:** replaced by totals. The tables `visits` and `events` stay until their rows have expired. Nothing
  writes to them or shows them.
- **Points 3 and 6, the detailed level:** removed from the code for now, with `optIn()`, `optOut()`, `/t/forget`, event
  properties and the Audience page. No website used them.
- **Point 2, one script for all:** each site now gets its own script address with its settings inside, `/t/<site key>.js`.
- **180 days** become 25 months.

## Alternatives

- **Keep visit records for everyone, for a shorter time.** Keeps some filters for recent days, but the promise becomes harder to
  say and to check: a record exists, then it does not.
- **Records only for visitors who said yes.** Possible later. It needs a random ID, a notice and a way to delete, so it is a decision
  of its own.
- **Ask everyone first, by default.** Collects least, but many people do not answer, so the totals would say little. It is one
  press for a site that wants it, and advisable where consent may be needed.
- **Count without the IP address.** Then there are pageviews but no visitors or visits. This is the "Pages only" preset.
- **13 months of totals.** Enough to compare with the same month a year before. The owner chose 25, which also shows whether last year was unusual.
- **Free text for events, with scrubbing.** What ADR 0002 had. A list cannot carry a name by accident; the price is that a
  value must be added in Glimpse before it counts.

## Consequences

- The promise fits in one sentence, and the database repeats it: there is no column for a page beside a visitor.
- A question that needs two dimensions at once, such as "pages seen from Germany", can never be answered for past days.
- "Visitor" still means one per site and UTC day. Making the code uses the IP address in memory, which is processing of
  personal data under the GDPR. Whether counting without a yes is allowed differs by country and is
  [not settled here](../PRIVACY.md#consent-law-is-broader-than-cookies).
- A visit ends after 30 to 35 minutes without activity, because only the five-minute slot is stored.
- "Deleted" means deleted from the live database. D1 Time Travel can restore an earlier state for up to 7 or 30 days, depending on the plan.
- Without `VISITOR_SECRET` pages are counted, visitors and visits are not, and the Apps page says so.
- Each count is a write. The design expects about 5 to 6 rows written for the first page of a visit and 2 to 4 for a later
  one. That is an estimate from the design, not a measurement in production; a test holds the code to a ceiling. A daily limit for
  each site stops counting before a flood of page views or events uses up the database. Reports of time in view only add to the row of the hour; they have an allowance of
  the same size in each running copy of the Worker, which is approximate.
- Reports cost about the same however many visits there are, because they read totals.
- A wrong setting cannot be repaired afterwards: what was not counted is gone, and what was counted stays in the total unless
  the owner deletes the whole item.
