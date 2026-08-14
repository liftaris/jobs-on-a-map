PRAGMA foreign_keys = ON;

-- A company is a runtime product identity. Optional evidence and presentation
-- data must not block admission of a new identity.
CREATE TABLE companies (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) > 0),
  display_name TEXT NOT NULL CHECK (length(display_name) BETWEEN 1 AND 255),
  canonical_domain TEXT CHECK (
    canonical_domain IS NULL OR (
      length(canonical_domain) BETWEEN 3 AND 253 AND
      canonical_domain = lower(canonical_domain) AND
      canonical_domain = trim(canonical_domain) AND
      instr(canonical_domain, '.') > 1 AND
      canonical_domain NOT GLOB '*[/:@]*' AND
      canonical_domain NOT LIKE '.%' AND
      canonical_domain NOT LIKE '%.'
    )
  ),
  logo_json TEXT CHECK (logo_json IS NULL OR json_valid(logo_json)),
  status TEXT NOT NULL CHECK (status IN ('active', 'merged', 'suppressed')),
  first_seen_at TEXT NOT NULL CHECK (first_seen_at GLOB '????-??-??T??:??:??*Z'),
  last_seen_at TEXT NOT NULL CHECK (last_seen_at GLOB '????-??-??T??:??:??*Z'),
  created_by_adapter TEXT NOT NULL CHECK (length(created_by_adapter) BETWEEN 1 AND 128),
  merged_into_company_id TEXT,
  seed_sequence INTEGER CHECK (
    seed_sequence IS NULL OR (typeof(seed_sequence) = 'integer' AND seed_sequence >= 1)
  ),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (
    typeof(revision) = 'integer' AND revision >= 1
  ),
  FOREIGN KEY (merged_into_company_id) REFERENCES companies(id),
  CHECK (first_seen_at <= last_seen_at),
  CHECK (
    (status = 'merged' AND merged_into_company_id IS NOT NULL AND merged_into_company_id <> id) OR
    (status IN ('active', 'suppressed') AND merged_into_company_id IS NULL)
  )
);

CREATE UNIQUE INDEX companies_canonical_domain_unique
  ON companies (canonical_domain)
  WHERE canonical_domain IS NOT NULL;

CREATE INDEX companies_status_order
  ON companies (status, seed_sequence, id);

CREATE TABLE company_source_aliases (
  adapter_id TEXT NOT NULL CHECK (length(adapter_id) BETWEEN 1 AND 128),
  source_employer_id TEXT NOT NULL CHECK (length(source_employer_id) BETWEEN 1 AND 255),
  company_id TEXT NOT NULL,
  observed_name TEXT NOT NULL CHECK (length(observed_name) BETWEEN 1 AND 255),
  observed_domain TEXT CHECK (observed_domain IS NULL OR length(observed_domain) BETWEEN 3 AND 253),
  first_seen_at TEXT NOT NULL CHECK (first_seen_at GLOB '????-??-??T??:??:??*Z'),
  last_seen_at TEXT NOT NULL CHECK (last_seen_at GLOB '????-??-??T??:??:??*Z'),
  PRIMARY KEY (adapter_id, source_employer_id),
  FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE RESTRICT,
  CHECK (first_seen_at <= last_seen_at)
) WITHOUT ROWID;

CREATE INDEX company_source_aliases_company
  ON company_source_aliases (company_id, adapter_id, source_employer_id);

CREATE TABLE company_sources (
  adapter_id TEXT NOT NULL CHECK (length(adapter_id) BETWEEN 1 AND 128),
  source_key TEXT NOT NULL CHECK (length(source_key) BETWEEN 1 AND 255),
  company_id TEXT NOT NULL,
  source_config_json TEXT NOT NULL CHECK (json_valid(source_config_json)),
  status TEXT NOT NULL CHECK (status IN ('active', 'disabled')),
  first_seen_at TEXT NOT NULL CHECK (first_seen_at GLOB '????-??-??T??:??:??*Z'),
  last_seen_at TEXT NOT NULL CHECK (last_seen_at GLOB '????-??-??T??:??:??*Z'),
  PRIMARY KEY (adapter_id, source_key),
  FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE RESTRICT,
  CHECK (first_seen_at <= last_seen_at)
) WITHOUT ROWID;

CREATE INDEX company_sources_company
  ON company_sources (company_id, status, adapter_id, source_key);

-- This table stores only seed or manual anchor content. Google-derived durable
-- content stays in registry_place_state, where the Place ID is the only value.
CREATE TABLE company_anchors (
  company_id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('exact', 'borough-centroid', 'city-centroid')),
  confidence TEXT NOT NULL CHECK (confidence IN ('verified', 'corroborated', 'likely', 'borough', 'city')),
  label TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 255),
  address TEXT,
  borough TEXT CHECK (borough IS NULL OR borough IN ('manhattan', 'brooklyn', 'queens', 'bronx', 'staten-island')),
  latitude REAL NOT NULL CHECK (latitude BETWEEN 40.49 AND 40.93),
  longitude REAL NOT NULL CHECK (longitude BETWEEN -74.27 AND -73.68),
  evidence_json TEXT NOT NULL CHECK (json_valid(evidence_json)),
  source TEXT NOT NULL CHECK (source IN ('seed', 'manual')),
  reviewed_at TEXT NOT NULL CHECK (reviewed_at GLOB '????-??-??'),
  FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE RESTRICT,
  CHECK (
    (kind = 'exact' AND confidence IN ('verified', 'corroborated', 'likely') AND address IS NOT NULL AND borough IS NOT NULL) OR
    (kind = 'borough-centroid' AND confidence = 'borough' AND address IS NULL AND borough IS NOT NULL) OR
    (kind = 'city-centroid' AND confidence = 'city' AND address IS NULL AND borough IS NULL)
  )
) WITHOUT ROWID;

-- Backfill every checked-in registry identity without changing seed values.
INSERT INTO companies (
  id, display_name, canonical_domain, logo_json, status, first_seen_at,
  last_seen_at, created_by_adapter, merged_into_company_id, seed_sequence, revision
)
SELECT
  company_id,
  company_name,
  company_domain,
  logo_json,
  'active',
  anchor_reviewed_at || 'T00:00:00.000Z',
  anchor_reviewed_at || 'T00:00:00.000Z',
  provider,
  NULL,
  sequence,
  1
FROM registry_employers
ORDER BY sequence, company_id;

-- Place runs and selected Place IDs are runtime company state. Rebuild both
-- tables so seed reconciliation cannot cascade-delete durable Place history.
-- Copy rows before recreating triggers to preserve admissions and generation.
DROP TRIGGER office_place_runs_record_admission;
DROP TRIGGER office_place_runs_acquire_active_lease;
DROP TRIGGER office_place_runs_release_active_lease;
DROP TRIGGER office_place_runs_keep_identity;
DROP TRIGGER office_place_runs_terminal_immutable;
DROP TRIGGER registry_place_state_keep_company;
DROP TRIGGER registry_place_state_generation_after_insert;
DROP TRIGGER registry_place_state_generation_after_update;
DROP TRIGGER registry_place_state_generation_after_delete;
DROP INDEX office_place_runs_one_active;
DROP INDEX office_place_runs_company_due;
DROP INDEX registry_place_state_recheck;

ALTER TABLE registry_place_state RENAME TO registry_place_state_seed_owned;
ALTER TABLE office_place_runs RENAME TO office_place_runs_seed_owned;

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
  FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE,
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
  FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE,
  FOREIGN KEY (selected_run_id, company_id)
    REFERENCES office_place_runs(id, company_id) ON DELETE CASCADE
) WITHOUT ROWID;

INSERT INTO office_place_runs (
  id, company_id, run_trigger, registry_version, baseline_anchor_fingerprint,
  query_variant, state, outcome, selected_place_id, attempt_count, started_at,
  completed_at, next_eligible_at, error_code
)
SELECT
  id, company_id, run_trigger, registry_version, baseline_anchor_fingerprint,
  query_variant, state, outcome, selected_place_id, attempt_count, started_at,
  completed_at, next_eligible_at, error_code
FROM office_place_runs_seed_owned;

INSERT INTO registry_place_state (
  company_id, place_id, selected_run_id, selected_at, registry_version,
  baseline_anchor_fingerprint, next_recheck_at, suppressed, updated_at
)
SELECT
  company_id, place_id, selected_run_id, selected_at, registry_version,
  baseline_anchor_fingerprint, next_recheck_at, suppressed, updated_at
FROM registry_place_state_seed_owned;

DROP TABLE registry_place_state_seed_owned;
DROP TABLE office_place_runs_seed_owned;

CREATE UNIQUE INDEX office_place_runs_one_active
  ON office_place_runs ((1))
  WHERE state = 'running';

CREATE INDEX office_place_runs_company_due
  ON office_place_runs (company_id, next_eligible_at, started_at DESC);

CREATE INDEX registry_place_state_recheck
  ON registry_place_state (next_recheck_at, company_id)
  WHERE suppressed = 0;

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

CREATE TRIGGER registry_place_state_generation_after_insert
AFTER INSERT ON registry_place_state
BEGIN
  UPDATE office_place_state_generation
  SET generation = generation + 1
  WHERE singleton_id = 1;
END;

CREATE TRIGGER registry_place_state_generation_after_update
AFTER UPDATE ON registry_place_state
BEGIN
  UPDATE office_place_state_generation
  SET generation = generation + 1
  WHERE singleton_id = 1;
END;

CREATE TRIGGER registry_place_state_generation_after_delete
AFTER DELETE ON registry_place_state
BEGIN
  UPDATE office_place_state_generation
  SET generation = generation + 1
  WHERE singleton_id = 1;
END;

INSERT INTO company_source_aliases (
  adapter_id, source_employer_id, company_id, observed_name, observed_domain,
  first_seen_at, last_seen_at
)
SELECT
  provider,
  board_id,
  company_id,
  company_name,
  company_domain,
  board_verified_at || 'T00:00:00.000Z',
  board_verified_at || 'T00:00:00.000Z'
FROM registry_employers
ORDER BY sequence, company_id;

INSERT INTO company_sources (
  adapter_id, source_key, company_id, source_config_json, status,
  first_seen_at, last_seen_at
)
SELECT
  provider,
  board_id,
  company_id,
  json_object(
    'provider', provider,
    'boardId', board_id,
    'sourceUrl', board_source_url,
    'verifiedAt', board_verified_at,
    'representativeRole', json(representative_role_json),
    'locationOverrides', json(location_overrides_json),
    'roleOverrides', json(role_overrides_json)
  ),
  'active',
  board_verified_at || 'T00:00:00.000Z',
  board_verified_at || 'T00:00:00.000Z'
FROM registry_employers
ORDER BY sequence, company_id;

INSERT INTO company_anchors (
  company_id, kind, confidence, label, address, borough, latitude, longitude,
  evidence_json, source, reviewed_at
)
SELECT
  company_id,
  anchor_kind,
  anchor_confidence,
  anchor_label,
  anchor_address,
  anchor_borough,
  anchor_latitude,
  anchor_longitude,
  anchor_evidence_json,
  'seed',
  anchor_reviewed_at
FROM registry_employers
ORDER BY sequence, company_id;

-- Registry writes keep the checked-in baseline projection and the separated
-- runtime records in one SQLite statement. Deletes do not cascade into runtime
-- identity because the registry is reference data, not the runtime universe.
CREATE TRIGGER registry_employers_sync_runtime_after_insert
AFTER INSERT ON registry_employers
BEGIN
  INSERT INTO companies (
    id, display_name, canonical_domain, logo_json, status, first_seen_at,
    last_seen_at, created_by_adapter, merged_into_company_id, seed_sequence, revision
  ) VALUES (
    NEW.company_id, NEW.company_name, NEW.company_domain, NEW.logo_json, 'active',
    NEW.anchor_reviewed_at || 'T00:00:00.000Z',
    NEW.anchor_reviewed_at || 'T00:00:00.000Z', NEW.provider, NULL, NEW.sequence, 1
  )
  ON CONFLICT(id) DO UPDATE SET
    display_name = excluded.display_name,
    canonical_domain = excluded.canonical_domain,
    logo_json = COALESCE(excluded.logo_json, companies.logo_json),
    seed_sequence = excluded.seed_sequence,
    last_seen_at = CASE WHEN companies.last_seen_at < excluded.last_seen_at
      THEN excluded.last_seen_at ELSE companies.last_seen_at END,
    revision = companies.revision + CASE WHEN
      companies.display_name IS NOT excluded.display_name OR
      companies.canonical_domain IS NOT excluded.canonical_domain OR
      companies.logo_json IS NOT COALESCE(excluded.logo_json, companies.logo_json) OR
      companies.seed_sequence IS NOT excluded.seed_sequence
      THEN 1 ELSE 0 END
  WHERE companies.status <> 'merged';

  INSERT INTO company_source_aliases (
    adapter_id, source_employer_id, company_id, observed_name, observed_domain,
    first_seen_at, last_seen_at
  ) VALUES (
    NEW.provider, NEW.board_id, NEW.company_id, NEW.company_name, NEW.company_domain,
    NEW.board_verified_at || 'T00:00:00.000Z', NEW.board_verified_at || 'T00:00:00.000Z'
  )
  ON CONFLICT(adapter_id, source_employer_id) DO UPDATE SET
    observed_name = excluded.observed_name,
    observed_domain = excluded.observed_domain,
    last_seen_at = CASE WHEN company_source_aliases.last_seen_at < excluded.last_seen_at
      THEN excluded.last_seen_at ELSE company_source_aliases.last_seen_at END
  WHERE company_source_aliases.company_id = excluded.company_id;

  INSERT INTO company_sources (
    adapter_id, source_key, company_id, source_config_json, status,
    first_seen_at, last_seen_at
  ) VALUES (
    NEW.provider, NEW.board_id, NEW.company_id,
    json_object(
      'provider', NEW.provider,
      'boardId', NEW.board_id,
      'sourceUrl', NEW.board_source_url,
      'verifiedAt', NEW.board_verified_at,
      'representativeRole', json(NEW.representative_role_json),
      'locationOverrides', json(NEW.location_overrides_json),
      'roleOverrides', json(NEW.role_overrides_json)
    ),
    'active', NEW.board_verified_at || 'T00:00:00.000Z',
    NEW.board_verified_at || 'T00:00:00.000Z'
  )
  ON CONFLICT(adapter_id, source_key) DO UPDATE SET
    source_config_json = excluded.source_config_json,
    status = excluded.status,
    last_seen_at = CASE WHEN company_sources.last_seen_at < excluded.last_seen_at
      THEN excluded.last_seen_at ELSE company_sources.last_seen_at END
  WHERE company_sources.company_id = excluded.company_id;

  INSERT INTO company_anchors (
    company_id, kind, confidence, label, address, borough, latitude, longitude,
    evidence_json, source, reviewed_at
  ) VALUES (
    NEW.company_id, NEW.anchor_kind, NEW.anchor_confidence, NEW.anchor_label,
    NEW.anchor_address, NEW.anchor_borough, NEW.anchor_latitude, NEW.anchor_longitude,
    NEW.anchor_evidence_json, 'seed', NEW.anchor_reviewed_at
  )
  ON CONFLICT(company_id) DO UPDATE SET
    kind = excluded.kind,
    confidence = excluded.confidence,
    label = excluded.label,
    address = excluded.address,
    borough = excluded.borough,
    latitude = excluded.latitude,
    longitude = excluded.longitude,
    evidence_json = excluded.evidence_json,
    source = excluded.source,
    reviewed_at = excluded.reviewed_at;
END;

CREATE TRIGGER registry_employers_sync_runtime_after_update
AFTER UPDATE OF
  registry_version, company_name, company_domain, evidence_domains_json, logo_json,
  anchor_kind, anchor_confidence, anchor_label, anchor_address, anchor_borough,
  anchor_latitude, anchor_longitude, anchor_evidence_json, anchor_reviewed_at,
  provider, board_id, board_source_url, board_verified_at,
  representative_role_json, location_overrides_json, role_overrides_json
ON registry_employers
BEGIN
  INSERT INTO companies (
    id, display_name, canonical_domain, logo_json, status, first_seen_at,
    last_seen_at, created_by_adapter, merged_into_company_id, seed_sequence, revision
  ) VALUES (
    NEW.company_id, NEW.company_name, NEW.company_domain, NEW.logo_json, 'active',
    NEW.anchor_reviewed_at || 'T00:00:00.000Z',
    NEW.anchor_reviewed_at || 'T00:00:00.000Z', NEW.provider, NULL, NEW.sequence, 1
  )
  ON CONFLICT(id) DO UPDATE SET
    display_name = excluded.display_name,
    canonical_domain = excluded.canonical_domain,
    logo_json = COALESCE(excluded.logo_json, companies.logo_json),
    seed_sequence = excluded.seed_sequence,
    last_seen_at = CASE WHEN companies.last_seen_at < excluded.last_seen_at
      THEN excluded.last_seen_at ELSE companies.last_seen_at END,
    revision = companies.revision + CASE WHEN
      companies.display_name IS NOT excluded.display_name OR
      companies.canonical_domain IS NOT excluded.canonical_domain OR
      companies.logo_json IS NOT COALESCE(excluded.logo_json, companies.logo_json) OR
      companies.seed_sequence IS NOT excluded.seed_sequence
      THEN 1 ELSE 0 END
  WHERE companies.status <> 'merged';

  INSERT INTO company_source_aliases (
    adapter_id, source_employer_id, company_id, observed_name, observed_domain,
    first_seen_at, last_seen_at
  ) VALUES (
    NEW.provider, NEW.board_id, NEW.company_id, NEW.company_name, NEW.company_domain,
    NEW.board_verified_at || 'T00:00:00.000Z', NEW.board_verified_at || 'T00:00:00.000Z'
  )
  ON CONFLICT(adapter_id, source_employer_id) DO UPDATE SET
    observed_name = excluded.observed_name,
    observed_domain = excluded.observed_domain,
    last_seen_at = CASE WHEN company_source_aliases.last_seen_at < excluded.last_seen_at
      THEN excluded.last_seen_at ELSE company_source_aliases.last_seen_at END
  WHERE company_source_aliases.company_id = excluded.company_id;

  INSERT INTO company_sources (
    adapter_id, source_key, company_id, source_config_json, status,
    first_seen_at, last_seen_at
  ) VALUES (
    NEW.provider, NEW.board_id, NEW.company_id,
    json_object(
      'provider', NEW.provider,
      'boardId', NEW.board_id,
      'sourceUrl', NEW.board_source_url,
      'verifiedAt', NEW.board_verified_at,
      'representativeRole', json(NEW.representative_role_json),
      'locationOverrides', json(NEW.location_overrides_json),
      'roleOverrides', json(NEW.role_overrides_json)
    ),
    'active', NEW.board_verified_at || 'T00:00:00.000Z',
    NEW.board_verified_at || 'T00:00:00.000Z'
  )
  ON CONFLICT(adapter_id, source_key) DO UPDATE SET
    source_config_json = excluded.source_config_json,
    status = excluded.status,
    last_seen_at = CASE WHEN company_sources.last_seen_at < excluded.last_seen_at
      THEN excluded.last_seen_at ELSE company_sources.last_seen_at END
  WHERE company_sources.company_id = excluded.company_id;

  INSERT INTO company_anchors (
    company_id, kind, confidence, label, address, borough, latitude, longitude,
    evidence_json, source, reviewed_at
  ) VALUES (
    NEW.company_id, NEW.anchor_kind, NEW.anchor_confidence, NEW.anchor_label,
    NEW.anchor_address, NEW.anchor_borough, NEW.anchor_latitude, NEW.anchor_longitude,
    NEW.anchor_evidence_json, 'seed', NEW.anchor_reviewed_at
  )
  ON CONFLICT(company_id) DO UPDATE SET
    kind = excluded.kind,
    confidence = excluded.confidence,
    label = excluded.label,
    address = excluded.address,
    borough = excluded.borough,
    latitude = excluded.latitude,
    longitude = excluded.longitude,
    evidence_json = excluded.evidence_json,
    source = excluded.source,
    reviewed_at = excluded.reviewed_at;
END;

-- The CLI bootstrap path cannot issue SQL transaction-control statements. It
-- writes one bounded batch into this staging table, then inserts one apply row.
-- The apply trigger makes every durable registry change one SQLite statement.
CREATE TABLE registry_bootstrap_stage (
  batch_id TEXT NOT NULL CHECK (length(batch_id) > 0),
  company_id TEXT NOT NULL CHECK (length(company_id) > 0),
  sequence INTEGER NOT NULL CHECK (sequence >= 1),
  company_name TEXT NOT NULL CHECK (length(company_name) > 0),
  company_domain TEXT NOT NULL CHECK (length(company_domain) > 0),
  evidence_domains_json TEXT NOT NULL CHECK (json_valid(evidence_domains_json)),
  logo_json TEXT CHECK (logo_json IS NULL OR json_valid(logo_json)),
  anchor_kind TEXT NOT NULL CHECK (anchor_kind IN ('exact', 'borough-centroid', 'city-centroid')),
  anchor_confidence TEXT NOT NULL CHECK (anchor_confidence IN ('verified', 'corroborated', 'likely', 'borough', 'city')),
  anchor_label TEXT NOT NULL CHECK (length(anchor_label) > 0),
  anchor_address TEXT,
  anchor_borough TEXT CHECK (anchor_borough IS NULL OR anchor_borough IN ('manhattan', 'brooklyn', 'queens', 'bronx', 'staten-island')),
  anchor_latitude REAL NOT NULL CHECK (anchor_latitude BETWEEN 40.49 AND 40.93),
  anchor_longitude REAL NOT NULL CHECK (anchor_longitude BETWEEN -74.27 AND -73.68),
  anchor_evidence_json TEXT NOT NULL CHECK (json_valid(anchor_evidence_json)),
  anchor_reviewed_at TEXT NOT NULL CHECK (anchor_reviewed_at GLOB '????-??-??'),
  provider TEXT NOT NULL CHECK (provider IN ('greenhouse', 'ashby', 'lever')),
  board_id TEXT NOT NULL CHECK (length(board_id) > 0),
  board_source_url TEXT NOT NULL CHECK (substr(board_source_url, 1, 8) = 'https://'),
  board_verified_at TEXT NOT NULL CHECK (board_verified_at GLOB '????-??-??'),
  representative_role_json TEXT NOT NULL CHECK (json_valid(representative_role_json)),
  location_overrides_json TEXT NOT NULL CHECK (json_valid(location_overrides_json)),
  role_overrides_json TEXT NOT NULL CHECK (json_valid(role_overrides_json)),
  PRIMARY KEY (batch_id, company_id),
  UNIQUE (batch_id, sequence)
) WITHOUT ROWID;

CREATE TABLE registry_bootstrap_apply (
  batch_id TEXT PRIMARY KEY NOT NULL CHECK (length(batch_id) > 0),
  registry_version TEXT NOT NULL CHECK (length(registry_version) > 0),
  generated_on TEXT NOT NULL CHECK (generated_on GLOB '????-??-??'),
  employer_count INTEGER NOT NULL CHECK (employer_count >= 0)
) WITHOUT ROWID;

CREATE TRIGGER registry_bootstrap_apply_after_insert
AFTER INSERT ON registry_bootstrap_apply
BEGIN
  SELECT CASE WHEN (
    SELECT COUNT(*) FROM registry_bootstrap_stage WHERE batch_id = NEW.batch_id
  ) <> NEW.employer_count
    THEN RAISE(ABORT, 'registry bootstrap stage count does not match')
  END;

  UPDATE registry_employers
  SET sequence = sequence +
    (SELECT COALESCE(MAX(sequence), 0) FROM registry_employers) +
    (SELECT COALESCE(MAX(sequence), 0)
     FROM registry_bootstrap_stage
     WHERE batch_id = NEW.batch_id)
  WHERE EXISTS (SELECT 1 FROM registry_employers);

  INSERT INTO registry_employers (
    company_id, registry_version, sequence, company_name, company_domain,
    evidence_domains_json, logo_json, anchor_kind, anchor_confidence, anchor_label,
    anchor_address, anchor_borough, anchor_latitude, anchor_longitude,
    anchor_evidence_json, anchor_reviewed_at, provider, board_id,
    board_source_url, board_verified_at, representative_role_json,
    location_overrides_json, role_overrides_json
  )
  SELECT
    company_id, NEW.registry_version, sequence, company_name, company_domain,
    evidence_domains_json, logo_json, anchor_kind, anchor_confidence, anchor_label,
    anchor_address, anchor_borough, anchor_latitude, anchor_longitude,
    anchor_evidence_json, anchor_reviewed_at, provider, board_id,
    board_source_url, board_verified_at, representative_role_json,
    location_overrides_json, role_overrides_json
  FROM registry_bootstrap_stage
  WHERE batch_id = NEW.batch_id
  ON CONFLICT(company_id) DO UPDATE SET
    registry_version = excluded.registry_version,
    sequence = excluded.sequence,
    company_name = excluded.company_name,
    company_domain = excluded.company_domain,
    evidence_domains_json = excluded.evidence_domains_json,
    logo_json = COALESCE(excluded.logo_json, registry_employers.logo_json),
    anchor_kind = excluded.anchor_kind,
    anchor_confidence = excluded.anchor_confidence,
    anchor_label = excluded.anchor_label,
    anchor_address = excluded.anchor_address,
    anchor_borough = excluded.anchor_borough,
    anchor_latitude = excluded.anchor_latitude,
    anchor_longitude = excluded.anchor_longitude,
    anchor_evidence_json = excluded.anchor_evidence_json,
    anchor_reviewed_at = excluded.anchor_reviewed_at,
    provider = excluded.provider,
    board_id = excluded.board_id,
    board_source_url = excluded.board_source_url,
    board_verified_at = excluded.board_verified_at,
    representative_role_json = excluded.representative_role_json,
    location_overrides_json = excluded.location_overrides_json,
    role_overrides_json = excluded.role_overrides_json;

  DELETE FROM registry_employers
  WHERE NOT EXISTS (
    SELECT 1
    FROM registry_bootstrap_stage AS incoming
    WHERE incoming.batch_id = NEW.batch_id
      AND incoming.company_id = registry_employers.company_id
  );

  INSERT INTO registry_state (
    singleton_id, registry_version, generated_on, employer_count
  ) VALUES (1, NEW.registry_version, NEW.generated_on, NEW.employer_count)
  ON CONFLICT(singleton_id) DO UPDATE SET
    registry_version = excluded.registry_version,
    generated_on = excluded.generated_on,
    employer_count = excluded.employer_count;

  DELETE FROM registry_bootstrap_stage WHERE batch_id = NEW.batch_id;
  DELETE FROM registry_bootstrap_apply WHERE batch_id = NEW.batch_id;
END;

CREATE TRIGGER companies_keep_id
BEFORE UPDATE OF id ON companies
WHEN NEW.id IS NOT OLD.id
BEGIN
  SELECT RAISE(ABORT, 'company id is immutable');
END;

CREATE TRIGGER companies_validate_merge_target_before_insert
BEFORE INSERT ON companies
WHEN NEW.status = 'merged' AND NOT EXISTS (
  SELECT 1 FROM companies AS target
  WHERE target.id = NEW.merged_into_company_id AND target.status = 'active'
)
BEGIN
  SELECT RAISE(ABORT, 'company merge target must be active');
END;

CREATE TRIGGER companies_validate_merge_target_before_update
BEFORE UPDATE ON companies
WHEN NEW.status = 'merged' AND NOT EXISTS (
  SELECT 1 FROM companies AS target
  WHERE target.id = NEW.merged_into_company_id AND target.status = 'active'
)
BEGIN
  SELECT RAISE(ABORT, 'company merge target must be active');
END;

CREATE TRIGGER companies_merged_immutable
BEFORE UPDATE ON companies
WHEN OLD.status = 'merged'
BEGIN
  SELECT RAISE(ABORT, 'merged company state is immutable');
END;

CREATE TRIGGER company_source_aliases_keep_identity
BEFORE UPDATE ON company_source_aliases
WHEN
  NEW.adapter_id IS NOT OLD.adapter_id OR
  NEW.source_employer_id IS NOT OLD.source_employer_id
BEGIN
  SELECT RAISE(ABORT, 'company source alias identity is immutable');
END;

CREATE TRIGGER company_sources_keep_identity
BEFORE UPDATE ON company_sources
WHEN NEW.adapter_id IS NOT OLD.adapter_id OR NEW.source_key IS NOT OLD.source_key
BEGIN
  SELECT RAISE(ABORT, 'company source identity is immutable');
END;

CREATE TRIGGER company_anchors_keep_company
BEFORE UPDATE ON company_anchors
WHEN NEW.company_id IS NOT OLD.company_id
BEGIN
  SELECT RAISE(ABORT, 'company anchor identity is immutable');
END;
