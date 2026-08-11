PRAGMA foreign_keys = ON;

CREATE TABLE office_place_active_lease (
  singleton_id INTEGER PRIMARY KEY NOT NULL CHECK (singleton_id = 1),
  run_id TEXT NOT NULL CHECK (length(run_id) BETWEEN 1 AND 128),
  started_at TEXT NOT NULL CHECK (started_at GLOB '????-??-??T??:??:??.???Z'),
  expires_at TEXT NOT NULL CHECK (
    expires_at GLOB '????-??-??T??:??:??.???Z' AND
    expires_at > started_at
  )
);

CREATE TABLE office_place_runs (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) BETWEEN 1 AND 128),
  company_id TEXT NOT NULL CHECK (length(company_id) BETWEEN 1 AND 128),
  run_trigger TEXT NOT NULL CHECK (run_trigger IN ('scheduled', 'manual', 'test')),
  registry_version TEXT NOT NULL CHECK (length(registry_version) BETWEEN 1 AND 128),
  baseline_anchor_fingerprint TEXT NOT NULL CHECK (
    length(baseline_anchor_fingerprint) = 64 AND
    baseline_anchor_fingerprint NOT GLOB '*[^0-9a-f]*'
  ),
  query_variant TEXT CHECK (query_variant IS NULL OR query_variant IN ('office', 'corporate-office')),
  state TEXT NOT NULL CHECK (state IN ('running', 'selected', 'completed', 'stale', 'failed')),
  outcome TEXT CHECK (outcome IS NULL OR outcome IN ('selected', 'no-selection', 'provider-unavailable', 'budget-exhausted', 'stale-registry')),
  selected_place_id TEXT CHECK (
    selected_place_id IS NULL OR length(selected_place_id) BETWEEN 1 AND 255
  ),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count IN (0, 1, 2)),
  started_at TEXT NOT NULL CHECK (started_at GLOB '????-??-??T??:??:??.???Z'),
  completed_at TEXT CHECK (completed_at IS NULL OR completed_at GLOB '????-??-??T??:??:??.???Z'),
  next_eligible_at TEXT CHECK (
    next_eligible_at IS NULL OR next_eligible_at GLOB '????-??-??T??:??:??.???Z'
  ),
  error_code TEXT CHECK (
    error_code IS NULL OR
    (length(error_code) BETWEEN 1 AND 128 AND error_code NOT GLOB '*[^a-z0-9-]*')
  ),
  UNIQUE (id, company_id),
  FOREIGN KEY (company_id) REFERENCES registry_employers(company_id) ON DELETE CASCADE,
  CHECK (
    (
      state = 'running' AND outcome IS NULL AND selected_place_id IS NULL AND
      completed_at IS NULL AND next_eligible_at IS NULL AND error_code IS NULL
    ) OR
    (
      state = 'selected' AND outcome = 'selected' AND selected_place_id IS NOT NULL AND
      query_variant IS NOT NULL AND attempt_count > 0 AND completed_at IS NOT NULL AND
      next_eligible_at IS NULL AND error_code IS NULL
    ) OR
    (
      state = 'completed' AND outcome IN ('no-selection', 'budget-exhausted') AND
      selected_place_id IS NULL AND query_variant IS NOT NULL AND attempt_count > 0 AND
      completed_at IS NOT NULL AND next_eligible_at IS NOT NULL AND error_code IS NULL
    ) OR
    (
      state = 'stale' AND outcome = 'stale-registry' AND selected_place_id IS NULL AND
      query_variant IS NOT NULL AND attempt_count > 0 AND completed_at IS NOT NULL AND
      next_eligible_at IS NOT NULL AND error_code IS NULL
    ) OR
    (
      state = 'failed' AND outcome = 'provider-unavailable' AND selected_place_id IS NULL AND
      query_variant IS NOT NULL AND attempt_count > 0 AND completed_at IS NOT NULL AND
      next_eligible_at IS NOT NULL AND error_code IS NOT NULL
    )
  )
);

CREATE TABLE office_place_admissions (
  run_id TEXT PRIMARY KEY NOT NULL CHECK (length(run_id) BETWEEN 1 AND 128),
  admitted_day TEXT NOT NULL CHECK (admitted_day GLOB '????-??-??'),
  admitted_at TEXT NOT NULL CHECK (
    admitted_at GLOB '????-??-??T??:??:??.???Z' AND
    substr(admitted_at, 1, 10) = admitted_day
  )
) WITHOUT ROWID;

CREATE INDEX office_place_admissions_day
  ON office_place_admissions (admitted_day);

CREATE TRIGGER office_place_runs_record_admission
AFTER INSERT ON office_place_runs
BEGIN
  INSERT INTO office_place_admissions (run_id, admitted_day, admitted_at)
  VALUES (NEW.id, substr(NEW.started_at, 1, 10), NEW.started_at);
END;

CREATE TRIGGER office_place_runs_acquire_active_lease
BEFORE INSERT ON office_place_runs
WHEN NEW.state = 'running'
BEGIN
  SELECT CASE
    WHEN EXISTS (
      SELECT 1
      FROM office_place_active_lease
      WHERE singleton_id = 1 AND expires_at > NEW.started_at
    ) THEN RAISE(ABORT, 'office place operation already active')
  END;

  DELETE FROM office_place_runs
  WHERE state = 'running'
    AND id IN (
      SELECT run_id
      FROM office_place_active_lease
      WHERE singleton_id = 1 AND expires_at <= NEW.started_at
    );

  DELETE FROM office_place_active_lease
  WHERE singleton_id = 1 AND expires_at <= NEW.started_at;

  INSERT INTO office_place_active_lease (singleton_id, run_id, started_at, expires_at)
  VALUES (
    1,
    NEW.id,
    NEW.started_at,
    strftime('%Y-%m-%dT%H:%M:%fZ', NEW.started_at, '+60 seconds')
  );
END;

CREATE TRIGGER office_place_runs_release_active_lease
AFTER UPDATE OF state ON office_place_runs
WHEN OLD.state = 'running' AND NEW.state <> 'running'
BEGIN
  DELETE FROM office_place_active_lease
  WHERE singleton_id = 1 AND run_id = OLD.id;
END;

CREATE UNIQUE INDEX office_place_runs_one_active
  ON office_place_runs ((1))
  WHERE state = 'running';

CREATE INDEX office_place_runs_company_due
  ON office_place_runs (company_id, next_eligible_at, started_at DESC);

CREATE TABLE registry_place_state (
  company_id TEXT PRIMARY KEY NOT NULL CHECK (length(company_id) BETWEEN 1 AND 128),
  place_id TEXT NOT NULL CHECK (length(place_id) BETWEEN 1 AND 255),
  selected_run_id TEXT NOT NULL UNIQUE,
  selected_at TEXT NOT NULL CHECK (selected_at GLOB '????-??-??T??:??:??.???Z'),
  registry_version TEXT NOT NULL CHECK (length(registry_version) BETWEEN 1 AND 128),
  baseline_anchor_fingerprint TEXT NOT NULL CHECK (
    length(baseline_anchor_fingerprint) = 64 AND
    baseline_anchor_fingerprint NOT GLOB '*[^0-9a-f]*'
  ),
  next_recheck_at TEXT NOT NULL CHECK (next_recheck_at GLOB '????-??-??T??:??:??.???Z'),
  suppressed INTEGER NOT NULL DEFAULT 0 CHECK (suppressed IN (0, 1)),
  updated_at TEXT NOT NULL CHECK (updated_at GLOB '????-??-??T??:??:??.???Z'),
  FOREIGN KEY (company_id) REFERENCES registry_employers(company_id) ON DELETE CASCADE,
  FOREIGN KEY (selected_run_id, company_id)
    REFERENCES office_place_runs(id, company_id) ON DELETE CASCADE
) WITHOUT ROWID;

CREATE INDEX registry_place_state_recheck
  ON registry_place_state (next_recheck_at, company_id)
  WHERE suppressed = 0;

CREATE TRIGGER office_place_runs_keep_identity
BEFORE UPDATE ON office_place_runs
WHEN
  NEW.id IS NOT OLD.id OR
  NEW.company_id IS NOT OLD.company_id OR
  NEW.run_trigger IS NOT OLD.run_trigger OR
  NEW.registry_version IS NOT OLD.registry_version OR
  NEW.baseline_anchor_fingerprint IS NOT OLD.baseline_anchor_fingerprint OR
  NEW.started_at IS NOT OLD.started_at
BEGIN
  SELECT RAISE(ABORT, 'office place run identity is immutable');
END;

CREATE TRIGGER office_place_runs_terminal_immutable
BEFORE UPDATE ON office_place_runs
WHEN OLD.state <> 'running'
BEGIN
  SELECT RAISE(ABORT, 'terminal office place runs are immutable');
END;

CREATE TRIGGER registry_place_state_keep_company
BEFORE UPDATE ON registry_place_state
WHEN NEW.company_id IS NOT OLD.company_id
BEGIN
  SELECT RAISE(ABORT, 'registry place state company is immutable');
END;
