-- General-purpose analytics (docs/decisions/0002-general-purpose-analytics.md).
-- Additive: no earlier table is changed, and nothing is collected until an app has a hostname.
CREATE TABLE apps (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  site_key TEXT NOT NULL UNIQUE,
  hosts TEXT NOT NULL DEFAULT '[]',
  color TEXT NOT NULL,
  collecting INTEGER NOT NULL DEFAULT 1 CHECK (collecting IN (0, 1)),
  detailed INTEGER NOT NULL DEFAULT 0 CHECK (detailed IN (0, 1)),
  builtin INTEGER NOT NULL DEFAULT 0 CHECK (builtin IN (0, 1)),
  created_at TEXT NOT NULL
) WITHOUT ROWID;

-- One random salt per UTC day. Deleting it makes that day's visitor values unlinkable.
CREATE TABLE visitor_salts (
  day TEXT PRIMARY KEY,
  salt TEXT NOT NULL
) WITHOUT ROWID;

-- IDs erased in the last day, as SHA-256 of app and ID: an event still on its way cannot store one again.
CREATE TABLE erased (
  mark TEXT PRIMARY KEY,
  at INTEGER NOT NULL
) WITHOUT ROWID;

-- started and last are Unix seconds. visitor is a daily HMAC: of IP address and user agent on basic
-- visits, of the random ID on opted-in ones, so the two kinds never share a value.
-- person, language, screen, version and region are NULL unless the visitor opted in (detailed = 1),
-- and again once detailed retention ends. region is ISO 3166-2, such as CH-ZH.
CREATE TABLE visits (
  id TEXT PRIMARY KEY,
  app TEXT NOT NULL,
  day TEXT NOT NULL,
  started INTEGER NOT NULL,
  last INTEGER NOT NULL,
  visitor TEXT NOT NULL,
  pageviews INTEGER NOT NULL DEFAULT 0,
  events INTEGER NOT NULL DEFAULT 0,
  entry TEXT,
  exit TEXT,
  channel TEXT NOT NULL,
  source TEXT NOT NULL,
  referrer TEXT,
  medium TEXT,
  campaign TEXT,
  country TEXT,
  browser TEXT NOT NULL,
  os TEXT NOT NULL,
  device TEXT NOT NULL,
  detailed INTEGER NOT NULL DEFAULT 0 CHECK (detailed IN (0, 1)),
  person TEXT,
  language TEXT,
  screen TEXT,
  version TEXT,
  region TEXT,
  CHECK (detailed = 1 OR (person IS NULL AND language IS NULL AND screen IS NULL AND version IS NULL AND region IS NULL))
) WITHOUT ROWID;
CREATE INDEX visits_app_day ON visits(app, day);
CREATE INDEX visits_current ON visits(app, visitor, last);
CREATE INDEX visits_live ON visits(last);
CREATE INDEX visits_person ON visits(app, person) WHERE person IS NOT NULL;
CREATE INDEX visits_detailed ON visits(day) WHERE detailed = 1;

-- Basic events keep the UTC hour only. The exact time (Unix seconds), properties and person need opt-in.
CREATE TABLE events (
  id INTEGER PRIMARY KEY,
  app TEXT NOT NULL,
  day TEXT NOT NULL,
  hour INTEGER NOT NULL CHECK (hour BETWEEN 0 AND 23),
  visit TEXT NOT NULL,
  visitor TEXT NOT NULL,
  name TEXT NOT NULL,
  path TEXT,
  detailed INTEGER NOT NULL DEFAULT 0 CHECK (detailed IN (0, 1)),
  at INTEGER,
  props TEXT,
  person TEXT,
  CHECK (detailed = 1 OR (at IS NULL AND props IS NULL AND person IS NULL))
);
CREATE INDEX events_app_day ON events(app, day, name);
CREATE INDEX events_visit ON events(visit);
CREATE INDEX events_person ON events(app, person) WHERE person IS NOT NULL;
CREATE INDEX events_detailed ON events(day) WHERE detailed = 1;

-- The three existing apps, without hostnames: their service-binding analytics are unchanged
-- and web collection stays off until a hostname is added on the Apps page.
INSERT INTO apps(id, name, site_key, hosts, color, builtin, created_at) VALUES
  ('openzcad', 'OpenZCAD', 'gl_' || lower(hex(randomblob(8))), '[]', 'blue', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  ('openfea', 'OpenFEA', 'gl_' || lower(hex(randomblob(8))), '[]', 'green', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  ('openlattice3d', 'OpenLattice3D', 'gl_' || lower(hex(randomblob(8))), '[]', 'violet', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'));
