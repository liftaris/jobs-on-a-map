PRAGMA foreign_keys = ON;

ALTER TABLE refresh_runs
ADD COLUMN registry_version TEXT CHECK (
  registry_version IS NULL OR length(registry_version) > 0
);

-- The deployed migration environment has one authoritative registry_state row.
-- Existing runs inherit only its app-owned opaque version string; no provider or
-- registry content is copied into refresh metadata.
UPDATE refresh_runs
SET registry_version = (
  SELECT registry_version
  FROM registry_state
  WHERE singleton_id = 1
)
WHERE registry_version IS NULL;

-- SQLite cannot strengthen an added column to NOT NULL in place. These guards
-- make the post-backfill invariant durable for every subsequent write.
CREATE TRIGGER refresh_runs_registry_version_before_insert
BEFORE INSERT ON refresh_runs
WHEN NEW.registry_version IS NULL OR length(NEW.registry_version) = 0
BEGIN
  SELECT RAISE(ABORT, 'refresh_runs.registry_version is required');
END;

CREATE TRIGGER refresh_runs_registry_version_before_update
BEFORE UPDATE OF registry_version ON refresh_runs
WHEN NEW.registry_version IS NULL OR length(NEW.registry_version) = 0
BEGIN
  SELECT RAISE(ABORT, 'refresh_runs.registry_version is required');
END;

-- Dispatch ownership is part of every run reservation. Creating it from the
-- run insert removes a separate D1 statement while retaining the same atomic
-- transaction boundary used by board/outbox reservation.
CREATE TRIGGER refresh_run_dispatch_after_refresh_run_insert
AFTER INSERT ON refresh_runs
BEGIN
  INSERT INTO refresh_run_dispatch (
    run_id, state, claim_token, lease_expires_at, dispatched_at
  ) VALUES (NEW.id, 'pending', NULL, NULL, NULL);
END;
