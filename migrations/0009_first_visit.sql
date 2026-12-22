-- The UTC day of each app's first visit ever, NULL until there is one. Retention deletes old visits,
-- so the oldest row left does not say whether an earlier period is complete.
ALTER TABLE apps ADD COLUMN first_day TEXT;
UPDATE apps SET first_day = (SELECT MIN(day) FROM visits WHERE visits.app = apps.id);
