-- Apps bring their own list of events, and a person approves each value (docs/decisions/0004-apps-ask-and-a-person-approves.md).
-- Additive: the totals stay in daily_counts, and no earlier table or row is changed.

-- Every version of an app's glimpse.json that it has sent. hash is the SHA-256 of the file with its
-- keys in order. first_seen and last_seen are hours. reviewed_at is NULL until a person has looked at it.
-- body is last, so that reading the times does not read the texts.
CREATE TABLE app_files (
  app TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  hash TEXT NOT NULL CHECK (length(hash) = 64 AND hash NOT GLOB '*[^0-9a-f]*'),
  first_seen TEXT NOT NULL,
  last_seen TEXT NOT NULL,
  reviewed_at TEXT,
  body TEXT NOT NULL CHECK (json_valid(body) AND length(body) <= 65536),
  PRIMARY KEY (app, hash)
);

-- What a person decided: allowed = 1 counts, 0 does not. Without a row the value waits, and nothing
-- about it is stored. An event without values has the value 'none'. A value that moves to another
-- purpose is another decision, because people agree to a purpose.
CREATE TABLE approvals (
  app TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  event TEXT NOT NULL CHECK (length(event) BETWEEN 1 AND 40 AND event NOT GLOB '*[^a-zA-Z0-9_.-]*'),
  value TEXT NOT NULL CHECK (length(value) BETWEEN 1 AND 40 AND value NOT GLOB '*[^a-zA-Z0-9_.-]*'),
  purpose TEXT NOT NULL CHECK (purpose IN ('usage', 'diagnostics', 'performance')),
  allowed INTEGER NOT NULL CHECK (allowed IN (0, 1)),
  decided_at TEXT NOT NULL,
  PRIMARY KEY (app, event, value, purpose)
) WITHOUT ROWID;

-- What OpenLattice3D sends already, so that its counts have no gap. Anything else waits.
WITH sent(event, value, purpose) AS (
  VALUES
    ('workspace_opened', 'none', 'usage'),
    ('generation_completed', 'none', 'usage'),
    ('export_completed', 'none', 'usage'),
    ('generation_failed', 'none', 'diagnostics'),
    ('export_failed', 'none', 'diagnostics'),
    ('operation_latency', 'lt_100ms', 'performance'),
    ('operation_latency', '100ms_1s', 'performance'),
    ('operation_latency', '1s_10s', 'performance'),
    ('operation_latency', '10s_60s', 'performance'),
    ('operation_latency', 'gte_60s', 'performance'),
    ('feature_category', 'create', 'usage'),
    ('feature_category', 'import', 'usage'),
    ('feature_category', 'export', 'usage'),
    ('feature_category', 'measure', 'usage'),
    ('project_size', 'lt_1mib', 'usage'),
    ('project_size', '1_10mib', 'usage'),
    ('project_size', '10_100mib', 'usage'),
    ('project_size', 'gte_100mib', 'usage'),
    ('lattice_cells', 'lt_1k', 'usage'),
    ('lattice_cells', '1k_10k', 'usage'),
    ('lattice_cells', '10k_100k', 'usage'),
    ('lattice_cells', 'gte_100k', 'usage'),
    ('error_import', 'none', 'diagnostics'),
    ('error_export', 'none', 'diagnostics'),
    ('error_storage', 'none', 'diagnostics'),
    ('error_render', 'none', 'diagnostics'),
    ('error_gpu_lost', 'none', 'diagnostics'),
    ('error_out_of_memory', 'none', 'diagnostics'),
    ('error_worker', 'none', 'diagnostics'),
    ('error_runtime', 'none', 'diagnostics'),
    ('error_unresponsive', 'none', 'diagnostics'),
    ('export_latency', 'lt_100ms', 'performance'),
    ('export_latency', '100ms_1s', 'performance'),
    ('export_latency', '1s_10s', 'performance'),
    ('export_latency', '10s_60s', 'performance'),
    ('export_latency', 'gte_60s', 'performance')
)
INSERT INTO approvals(app, event, value, purpose, allowed, decided_at)
SELECT 'openlattice3d', event, value, purpose, 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now') FROM sent;
