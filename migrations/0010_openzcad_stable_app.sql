-- OpenZCAD Beta and Stable are two apps. Their service-binding data has been separate since 0007;
-- this gives Stable its own registry entry, so it is chosen, named and measured by itself.
-- Beta keeps the id 'openzcad' and every stored row. No table changes and nothing starts
-- collecting: Stable has no hostname yet.
INSERT INTO apps(id, name, site_key, hosts, color, builtin, created_at) VALUES
  ('openzcad-stable', 'OpenZCAD Stable', 'gl_' || lower(hex(randomblob(8))), '[]', 'amber', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
  ON CONFLICT(id) DO UPDATE SET builtin = 1;
-- A name somebody chose is kept.
UPDATE apps SET name = 'OpenZCAD Beta' WHERE id = 'openzcad' AND name = 'OpenZCAD';
-- Issues of the Stable Worker were filed under the one OpenZCAD app there was.
UPDATE issues SET app = 'openzcad-stable'
  WHERE app = 'openzcad' AND (lower(service) = 'openzcad-stable' OR lower(service) LIKE 'openzcad-stable-%' OR lower(service) LIKE 'openzcad-stable\_%' ESCAPE '\');
