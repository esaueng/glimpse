-- Totals instead of visit records (docs/decisions/0003-totals-only.md).
-- Additive: visits and events stay, but nothing writes to them any more and their rows expire.

-- Daily totals. kind says what value is:
--   hour      '00' to '23' (UTC): count = pageviews; also visitors, visits, engaged visits and seconds in view
--   page      the cleaned path: count = pageviews, visits = visits that began there
--   source    'Channel/Source', for example 'Organic search/Google'
--   campaign  the campaign's name
--   country   two letters
--   client    'Browser/System/Device'
--   event     a declared event, or 'event/value': count = how often
-- For source, campaign, country and client, visits and visitors count visits, and count holds
-- pageviews of sites that do not count visitors. 'Other' rows hold what was too rare to keep.
CREATE TABLE counts (
  app TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('hour', 'page', 'source', 'campaign', 'country', 'client', 'event')),
  day TEXT NOT NULL CHECK (day GLOB '20[0-9][0-9]-[01][0-9]-[0-3][0-9]'),
  value TEXT NOT NULL CHECK (length(value) BETWEEN 1 AND 300),
  count INTEGER NOT NULL DEFAULT 0 CHECK (count >= 0),
  visitors INTEGER NOT NULL DEFAULT 0 CHECK (visitors >= 0),
  visits INTEGER NOT NULL DEFAULT 0 CHECK (visits >= visitors),
  engaged INTEGER NOT NULL DEFAULT 0 CHECK (engaged >= 0),
  seconds INTEGER NOT NULL DEFAULT 0 CHECK (seconds >= 0),
  -- The database repeats what the code promises: no address, no query and no free text for an event.
  CHECK (instr(value, '@') = 0),
  CHECK (kind = 'hour' OR (engaged = 0 AND seconds = 0)),
  CHECK (kind <> 'hour' OR (length(value) = 2 AND value BETWEEN '00' AND '23')),
  CHECK (kind <> 'page' OR value = 'Other' OR (value GLOB '/*' AND instr(value, '?') = 0)),
  CHECK (kind <> 'country' OR value = 'Other' OR value GLOB '[A-Z][A-Z]'),
  CHECK (kind <> 'event' OR (length(value) <= 81 AND value NOT GLOB '*[^a-z0-9._/-]*')),
  PRIMARY KEY (app, kind, day, value)
) WITHOUT ROWID;

-- The nameless code that stops one visitor from counting twice. It holds nothing about what was
-- looked at, and is deleted with the day's salt just after midnight UTC.
--   slot   the five minutes of the day it was last seen in
--   steps  1 opened a visit, 2 went further, 3 anything after that
--   agreed what needs a yes: 0 no yes, 1 counted with this request, 2 counted before
CREATE TABLE seen (
  day TEXT NOT NULL,
  app TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  visitor TEXT NOT NULL CHECK (length(visitor) = 32 AND visitor NOT GLOB '*[^0-9a-f]*'),
  slot INTEGER NOT NULL CHECK (slot BETWEEN 0 AND 287),
  steps INTEGER NOT NULL DEFAULT 1 CHECK (steps BETWEEN 1 AND 3),
  visits INTEGER NOT NULL DEFAULT 1 CHECK (visits >= 1),
  agreed INTEGER NOT NULL DEFAULT 0 CHECK (agreed BETWEEN 0 AND 2),
  PRIMARY KEY (day, app, visitor)
) WITHOUT ROWID;

-- What each site may send, as JSON (src/analytics/policy.ts). A saved version is never edited: the
-- one that applies is the highest whose time has come, and the older ones are its public history.
CREATE TABLE policies (
  app TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  version INTEGER NOT NULL CHECK (version >= 1),
  starts INTEGER NOT NULL,
  notice INTEGER NOT NULL CHECK (notice >= 0),
  body TEXT NOT NULL CHECK (json_valid(body) AND length(body) <= 32768),
  created_at TEXT NOT NULL,
  PRIMARY KEY (app, version)
) WITHOUT ROWID;

-- Why messages were not counted. Never what they said.
CREATE TABLE refusals (
  app TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('host', 'event', 'value', 'format', 'limit', 'visitor')),
  count INTEGER NOT NULL DEFAULT 0 CHECK (count >= 0),
  PRIMARY KEY (app, day, reason)
) WITHOUT ROWID;

-- The last month in which rare values were merged, so that it happens once.
CREATE TABLE merged (
  month TEXT PRIMARY KEY CHECK (month GLOB '20[0-9][0-9]-[01][0-9]')
) WITHOUT ROWID;

-- The last hostname that used an app's key without being registered, so that Glimpse can name it.
ALTER TABLE apps ADD COLUMN refused_host TEXT;
ALTER TABLE apps ADD COLUMN refused_at TEXT;

-- The built-in apps' notices say nothing about website visits, so they send none until someone
-- decides otherwise. Any other app starts like a new one, with the Visits preset.
INSERT INTO policies(app, version, starts, notice, body, created_at)
SELECT id, 1, 0, 0,
  CASE builtin
    WHEN 1 THEN '{"v":1,"fields":{"page":"off","source":"off","campaign":"off","country":"off","client":"off","time":"off","visitor":"off"},"events":{},"skip":[],"group":[],"limit":20000,"since":{}}'
    ELSE '{"v":1,"fields":{"page":"all","source":"all","campaign":"all","country":"all","client":"all","time":"all","visitor":"all"},"events":{},"skip":[],"group":[],"limit":20000,"since":{}}'
  END,
  strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
FROM apps;
-- Comparisons look back to the first day with totals; earlier visit records are no longer read.
UPDATE apps SET first_day = NULL;
