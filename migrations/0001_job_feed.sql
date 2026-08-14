-- Canonical pre-release D1 baseline. There is no deployed upgrade path.
PRAGMA foreign_keys = ON;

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
  revision INTEGER NOT NULL DEFAULT 1 CHECK (typeof(revision) = 'integer' AND revision >= 1),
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
  revision INTEGER NOT NULL DEFAULT 1 CHECK (typeof(revision) = 'integer' AND revision >= 1),
  PRIMARY KEY (adapter_id, source_key),
  FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE RESTRICT,
  CHECK (first_seen_at <= last_seen_at)
) WITHOUT ROWID;

CREATE INDEX company_sources_company
  ON company_sources (company_id, status, adapter_id, source_key);

-- Temporary direct-ATS scope: Stage 0/this phase supports one active board
-- source per company. Dynamic multi-source fan-out waits for Stage 1.
CREATE UNIQUE INDEX company_sources_one_active_per_company
  ON company_sources (company_id)
  WHERE status = 'active';

CREATE TRIGGER company_sources_revision_after_update
AFTER UPDATE OF company_id, source_config_json, status ON company_sources
WHEN NEW.company_id IS NOT OLD.company_id
  OR NEW.source_config_json IS NOT OLD.source_config_json
  OR NEW.status IS NOT OLD.status
BEGIN
  UPDATE company_sources
  SET revision = OLD.revision + 1
  WHERE adapter_id = NEW.adapter_id AND source_key = NEW.source_key;
END;

CREATE TABLE company_anchors (
  company_id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL CHECK (kind = 'exact'),
  confidence TEXT NOT NULL CHECK (confidence IN ('verified', 'corroborated', 'likely')),
  label TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 255),
  address TEXT NOT NULL CHECK (length(address) BETWEEN 1 AND 500),
  borough TEXT NOT NULL CHECK (borough IN ('manhattan', 'brooklyn', 'queens', 'bronx', 'staten-island')),
  latitude REAL NOT NULL CHECK (latitude BETWEEN 40.49 AND 40.93),
  longitude REAL NOT NULL CHECK (longitude BETWEEN -74.27 AND -73.68),
  evidence_json TEXT NOT NULL CHECK (json_valid(evidence_json)),
  source TEXT NOT NULL CHECK (source IN ('seed', 'manual')),
  reviewed_at TEXT NOT NULL CHECK (reviewed_at GLOB '????-??-??'),
  FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE RESTRICT
) WITHOUT ROWID;

CREATE TABLE refresh_runs (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) > 0),
  source TEXT NOT NULL CHECK (source IN ('request', 'scheduled', 'bootstrap', 'test')),
  state TEXT NOT NULL CHECK (state IN ('queued', 'running', 'finalizing', 'completed', 'partial', 'failed')),
  expected_count INTEGER NOT NULL CHECK (expected_count >= 0),
  settled_count INTEGER NOT NULL DEFAULT 0 CHECK (settled_count >= 0),
  successful_count INTEGER NOT NULL DEFAULT 0 CHECK (successful_count >= 0),
  failed_count INTEGER NOT NULL DEFAULT 0 CHECK (failed_count >= 0),
  created_at TEXT NOT NULL CHECK (created_at GLOB '????-??-??T??:??:??*Z'),
  started_at TEXT CHECK (started_at IS NULL OR started_at GLOB '????-??-??T??:??:??*Z'),
  completed_at TEXT CHECK (completed_at IS NULL OR completed_at GLOB '????-??-??T??:??:??*Z'),
  published_at TEXT CHECK (published_at IS NULL OR published_at GLOB '????-??-??T??:??:??*Z'),
  publication_key TEXT,
  publication_version INTEGER CHECK (publication_version IS NULL OR publication_version > 0),
  CHECK (settled_count = successful_count + failed_count),
  CHECK (settled_count <= expected_count),
  CHECK (
    (state = 'queued' AND started_at IS NULL AND completed_at IS NULL) OR
    (state IN ('running', 'finalizing') AND started_at IS NOT NULL AND completed_at IS NULL) OR
    (state IN ('completed', 'partial', 'failed') AND started_at IS NOT NULL AND completed_at IS NOT NULL)
  ),
  CHECK (
    (publication_key IS NULL AND publication_version IS NULL AND published_at IS NULL) OR
    (publication_key IS NOT NULL AND publication_version IS NOT NULL AND published_at IS NOT NULL)
  ),
  CHECK (published_at IS NULL OR state IN ('completed', 'partial')),
  CHECK (state != 'completed' OR (settled_count = expected_count AND failed_count = 0)),
  CHECK (state != 'partial' OR (settled_count = expected_count AND failed_count > 0))
);

CREATE UNIQUE INDEX refresh_runs_one_active
  ON refresh_runs ((1))
  WHERE state IN ('queued', 'running', 'finalizing');

CREATE INDEX refresh_runs_active_lookup
  ON refresh_runs (created_at DESC)
  WHERE state IN ('queued', 'running', 'finalizing');

CREATE TABLE board_runs (
  run_id TEXT NOT NULL,
  company_id TEXT NOT NULL CHECK (length(company_id) > 0),
  sequence INTEGER NOT NULL CHECK (sequence >= 1),
  company_revision INTEGER NOT NULL CHECK (company_revision >= 1),
  source_revision INTEGER NOT NULL CHECK (source_revision >= 1),
  provider TEXT NOT NULL CHECK (provider IN ('greenhouse', 'ashby', 'lever')),
  board_id TEXT NOT NULL CHECK (length(board_id) > 0),
  state TEXT NOT NULL CHECK (state IN ('queued', 'running', 'succeeded', 'failed')),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  claim_token TEXT CHECK (claim_token IS NULL OR length(claim_token) > 0),
  lease_expires_at TEXT CHECK (lease_expires_at IS NULL OR lease_expires_at GLOB '????-??-??T??:??:??*Z'),
  started_at TEXT CHECK (started_at IS NULL OR started_at GLOB '????-??-??T??:??:??*Z'),
  finished_at TEXT CHECK (finished_at IS NULL OR finished_at GLOB '????-??-??T??:??:??*Z'),
  fetched_at TEXT CHECK (fetched_at IS NULL OR fetched_at GLOB '????-??-??T??:??:??*Z'),
  job_count INTEGER CHECK (job_count IS NULL OR job_count >= 0),
  error_code TEXT CHECK (
    error_code IS NULL OR
    (length(error_code) BETWEEN 1 AND 128 AND error_code NOT GLOB '*[^a-z0-9-]*')
  ),
  error_message TEXT CHECK (error_message IS NULL OR length(error_message) <= 1000),
  PRIMARY KEY (run_id, company_id),
  UNIQUE (run_id, sequence),
  FOREIGN KEY (run_id) REFERENCES refresh_runs(id) ON DELETE CASCADE,
  FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE RESTRICT,
  FOREIGN KEY (provider, board_id) REFERENCES company_sources(adapter_id, source_key) ON DELETE RESTRICT,
  CHECK (
    (state = 'queued' AND claim_token IS NULL AND lease_expires_at IS NULL AND started_at IS NULL AND finished_at IS NULL AND fetched_at IS NULL AND job_count IS NULL AND error_code IS NULL AND error_message IS NULL) OR
    (state = 'running' AND attempt_count > 0 AND claim_token IS NOT NULL AND lease_expires_at IS NOT NULL AND started_at IS NOT NULL AND finished_at IS NULL AND fetched_at IS NULL AND job_count IS NULL AND error_code IS NULL AND error_message IS NULL) OR
    (state = 'succeeded' AND attempt_count > 0 AND claim_token IS NULL AND lease_expires_at IS NULL AND started_at IS NOT NULL AND finished_at IS NOT NULL AND fetched_at IS NOT NULL AND job_count IS NOT NULL AND error_code IS NULL AND error_message IS NULL) OR
    (state = 'failed' AND attempt_count > 0 AND claim_token IS NULL AND lease_expires_at IS NULL AND started_at IS NOT NULL AND finished_at IS NOT NULL AND fetched_at IS NULL AND job_count IS NULL AND error_code IS NOT NULL)
  )
) WITHOUT ROWID;

CREATE INDEX board_runs_progress
  ON board_runs (run_id, state, sequence);

CREATE TABLE refresh_run_dispatch (
  run_id TEXT PRIMARY KEY NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('pending', 'sending', 'sent')),
  claim_token TEXT CHECK (claim_token IS NULL OR length(claim_token) > 0),
  lease_expires_at TEXT CHECK (lease_expires_at IS NULL OR lease_expires_at GLOB '????-??-??T??:??:??*Z'),
  dispatched_at TEXT CHECK (dispatched_at IS NULL OR dispatched_at GLOB '????-??-??T??:??:??*Z'),
  FOREIGN KEY (run_id) REFERENCES refresh_runs(id) ON DELETE CASCADE,
  CHECK (
    (state = 'pending' AND claim_token IS NULL AND lease_expires_at IS NULL AND dispatched_at IS NULL) OR
    (state = 'sending' AND claim_token IS NOT NULL AND lease_expires_at IS NOT NULL AND dispatched_at IS NULL) OR
    (state = 'sent' AND claim_token IS NULL AND lease_expires_at IS NULL AND dispatched_at IS NOT NULL)
  )
) WITHOUT ROWID;

CREATE TRIGGER refresh_run_dispatch_after_refresh_run_insert
AFTER INSERT ON refresh_runs
BEGIN
  INSERT INTO refresh_run_dispatch (run_id, state, claim_token, lease_expires_at, dispatched_at)
  VALUES (NEW.id, 'pending', NULL, NULL, NULL);
END;

CREATE TABLE refresh_queue_outbox (
  run_id TEXT NOT NULL,
  company_id TEXT NOT NULL CHECK (length(company_id) > 0),
  sequence INTEGER NOT NULL CHECK (typeof(sequence) = 'integer' AND sequence >= 1),
  sent_at TEXT CHECK (sent_at IS NULL OR sent_at GLOB '????-??-??T??:??:??*Z'),
  PRIMARY KEY (run_id, company_id),
  UNIQUE (run_id, sequence),
  FOREIGN KEY (run_id, company_id) REFERENCES board_runs(run_id, company_id) ON DELETE CASCADE
) WITHOUT ROWID;

CREATE INDEX refresh_queue_outbox_unsent
  ON refresh_queue_outbox (run_id, sequence, company_id)
  WHERE sent_at IS NULL;

CREATE TRIGGER refresh_queue_outbox_after_board_run_insert
AFTER INSERT ON board_runs
BEGIN
  INSERT INTO refresh_queue_outbox (run_id, company_id, sequence, sent_at)
  VALUES (NEW.run_id, NEW.company_id, NEW.sequence, NULL);
END;

CREATE TABLE board_state (
  company_id TEXT PRIMARY KEY NOT NULL CHECK (length(company_id) > 0),
  provider TEXT NOT NULL CHECK (provider IN ('greenhouse', 'ashby', 'lever')),
  board_id TEXT NOT NULL CHECK (length(board_id) > 0),
  last_attempt_run_id TEXT NOT NULL,
  last_attempt_at TEXT NOT NULL CHECK (last_attempt_at GLOB '????-??-??T??:??:??*Z'),
  last_outcome TEXT NOT NULL CHECK (last_outcome IN ('succeeded', 'failed')),
  last_error_code TEXT CHECK (
    last_error_code IS NULL OR
    (length(last_error_code) BETWEEN 1 AND 128 AND last_error_code NOT GLOB '*[^a-z0-9-]*')
  ),
  last_error_message TEXT CHECK (last_error_message IS NULL OR length(last_error_message) <= 1000),
  last_good_run_id TEXT,
  last_good_provider TEXT CHECK (last_good_provider IS NULL OR last_good_provider IN ('greenhouse', 'ashby', 'lever')),
  last_good_board_id TEXT CHECK (last_good_board_id IS NULL OR length(last_good_board_id) > 0),
  last_good_fetched_at TEXT CHECK (last_good_fetched_at IS NULL OR last_good_fetched_at GLOB '????-??-??T??:??:??*Z'),
  last_good_job_count INTEGER CHECK (last_good_job_count IS NULL OR last_good_job_count >= 0),
  FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE RESTRICT,
  FOREIGN KEY (provider, board_id) REFERENCES company_sources(adapter_id, source_key) ON DELETE RESTRICT,
  FOREIGN KEY (last_good_provider, last_good_board_id) REFERENCES company_sources(adapter_id, source_key) ON DELETE RESTRICT,
  FOREIGN KEY (last_attempt_run_id, company_id) REFERENCES board_runs(run_id, company_id),
  FOREIGN KEY (last_good_run_id, company_id) REFERENCES board_runs(run_id, company_id),
  CHECK (
    (last_outcome = 'succeeded' AND last_error_code IS NULL AND last_error_message IS NULL) OR
    (last_outcome = 'failed' AND last_error_code IS NOT NULL)
  ),
  CHECK (
    (last_good_run_id IS NULL AND last_good_provider IS NULL AND last_good_board_id IS NULL AND last_good_fetched_at IS NULL AND last_good_job_count IS NULL) OR
    (last_good_run_id IS NOT NULL AND last_good_provider IS NOT NULL AND last_good_board_id IS NOT NULL AND last_good_fetched_at IS NOT NULL AND last_good_job_count IS NOT NULL)
  )
);

CREATE TABLE jobs (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) > 0),
  company_id TEXT NOT NULL CHECK (length(company_id) > 0),
  provider TEXT NOT NULL CHECK (provider IN ('greenhouse', 'ashby', 'lever')),
  board_id TEXT NOT NULL CHECK (length(board_id) > 0),
  title TEXT NOT NULL CHECK (length(title) > 0),
  location_label TEXT NOT NULL CHECK (length(location_label) > 0),
  team TEXT,
  department TEXT,
  workplace_type TEXT NOT NULL CHECK (workplace_type IN ('onsite', 'hybrid', 'remote', 'unknown')),
  source TEXT NOT NULL CHECK (source IN ('greenhouse', 'ashby', 'lever', 'company')),
  source_url TEXT NOT NULL CHECK (substr(source_url, 1, 8) = 'https://'),
  published_at TEXT CHECK (published_at IS NULL OR julianday(published_at) IS NOT NULL),
  captured_at TEXT NOT NULL CHECK (captured_at GLOB '????-??-??'),
  borough TEXT NOT NULL CHECK (borough IN ('manhattan', 'brooklyn', 'queens', 'bronx', 'staten-island')),
  location_rule_id TEXT NOT NULL CHECK (length(location_rule_id) > 0),
  location_rule_version TEXT NOT NULL CHECK (length(location_rule_version) > 0),
  role_eligible INTEGER NOT NULL CHECK (role_eligible IN (0, 1)),
  role_family TEXT CHECK (role_family IS NULL OR role_family IN ('engineering', 'data-ai', 'infrastructure-sre-devops', 'security', 'it-qa', 'product', 'product-ux-design', 'solutions-architecture-engineering', 'technical-support')),
  role_rule_id TEXT NOT NULL CHECK (length(role_rule_id) > 0),
  role_rule_version TEXT NOT NULL CHECK (length(role_rule_version) > 0),
  first_seen_at TEXT NOT NULL CHECK (first_seen_at GLOB '????-??-??T??:??:??*Z'),
  last_seen_at TEXT NOT NULL CHECK (last_seen_at GLOB '????-??-??T??:??:??*Z'),
  active INTEGER NOT NULL CHECK (active IN (0, 1)),
  UNIQUE (id, company_id),
  FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE RESTRICT,
  FOREIGN KEY (provider, board_id) REFERENCES company_sources(adapter_id, source_key) ON DELETE RESTRICT,
  CHECK ((role_eligible = 1 AND role_family IS NOT NULL) OR (role_eligible = 0 AND role_family IS NULL)),
  CHECK (first_seen_at <= last_seen_at)
);

CREATE INDEX jobs_active_eligible
  ON jobs (company_id, title, id)
  WHERE active = 1 AND role_eligible = 1;

CREATE INDEX jobs_active_board
  ON jobs (company_id, provider, board_id, active);

CREATE TABLE job_observations (
  run_id TEXT NOT NULL,
  company_id TEXT NOT NULL,
  job_id TEXT NOT NULL,
  observed_at TEXT NOT NULL CHECK (observed_at GLOB '????-??-??T??:??:??*Z'),
  PRIMARY KEY (run_id, company_id, job_id),
  FOREIGN KEY (run_id, company_id) REFERENCES board_runs(run_id, company_id) ON DELETE CASCADE,
  FOREIGN KEY (job_id, company_id) REFERENCES jobs(id, company_id) ON DELETE CASCADE
) WITHOUT ROWID;

CREATE INDEX job_observations_job ON job_observations (job_id, run_id);

CREATE TABLE publication_state (
  singleton_id INTEGER PRIMARY KEY NOT NULL CHECK (singleton_id = 1),
  current_kv_key TEXT,
  current_schema_version INTEGER CHECK (current_schema_version IS NULL OR current_schema_version > 0),
  current_run_id TEXT,
  generated_at TEXT CHECK (generated_at IS NULL OR generated_at GLOB '????-??-??T??:??:??*Z'),
  total_companies INTEGER NOT NULL DEFAULT 0 CHECK (total_companies >= 0),
  total_jobs INTEGER NOT NULL DEFAULT 0 CHECK (total_jobs >= 0),
  FOREIGN KEY (current_run_id) REFERENCES refresh_runs(id),
  CHECK (
    (current_kv_key IS NULL AND current_schema_version IS NULL AND current_run_id IS NULL AND generated_at IS NULL AND total_companies = 0 AND total_jobs = 0) OR
    (current_kv_key IS NOT NULL AND current_schema_version IS NOT NULL AND current_run_id IS NOT NULL AND generated_at IS NOT NULL)
  )
);

CREATE TABLE office_anchor_research_runs (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) BETWEEN 1 AND 100),
  company_id TEXT NOT NULL CHECK (length(company_id) > 0),
  company_revision INTEGER NOT NULL CHECK (typeof(company_revision) = 'integer' AND company_revision >= 1),
  input_fingerprint TEXT NOT NULL CHECK (
    length(input_fingerprint) = 64 AND input_fingerprint NOT GLOB '*[^0-9a-f]*'
  ),
  state TEXT NOT NULL CHECK (
    state IN (
      'admitted', 'dispatching', 'running', 'cleanup-pending',
      'pending-review', 'closed'
    )
  ),
  terminal_code TEXT CHECK (
    terminal_code IS NULL OR terminal_code IN (
      'no-result', 'ambiguous', 'blocked', 'budget-exhausted',
      'workflow-failed', 'invalid-result', 'stale-company'
    )
  ),
  terminal_reason_code TEXT CHECK (
    terminal_reason_code IS NULL OR terminal_reason_code IN (
      'no-supported-source', 'conflicting-addresses', 'source-blocked',
      'budget-exhausted', 'provider-unavailable', 'invalid-company-context',
      'not-nyc'
    )
  ),
  created_at TEXT NOT NULL CHECK (created_at GLOB '????-??-??T??:??:??*Z'),
  updated_at TEXT NOT NULL CHECK (updated_at GLOB '????-??-??T??:??:??*Z'),
  completed_at TEXT CHECK (completed_at IS NULL OR completed_at GLOB '????-??-??T??:??:??*Z'),
  cleanup_verified_at TEXT CHECK (cleanup_verified_at IS NULL OR cleanup_verified_at GLOB '????-??-??T??:??:??*Z'),
  FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE RESTRICT,
  CHECK (created_at <= updated_at),
  CHECK (completed_at IS NULL OR updated_at <= completed_at),
  CHECK (
    (state IN ('admitted', 'dispatching', 'running') AND terminal_code IS NULL AND terminal_reason_code IS NULL AND completed_at IS NULL AND cleanup_verified_at IS NULL) OR
    (state = 'cleanup-pending' AND completed_at IS NULL AND cleanup_verified_at IS NULL) OR
    (state = 'pending-review' AND terminal_code IS NULL AND terminal_reason_code IS NULL AND completed_at IS NOT NULL AND cleanup_verified_at IS NOT NULL) OR
    (state = 'closed' AND terminal_code IS NOT NULL AND completed_at IS NOT NULL AND cleanup_verified_at IS NOT NULL)
  )
);

CREATE INDEX office_anchor_research_runs_company_active
  ON office_anchor_research_runs (company_id, created_at)
  WHERE state IN ('admitted', 'dispatching', 'running', 'cleanup-pending');

CREATE TABLE office_anchor_research_admissions (
  run_id TEXT PRIMARY KEY NOT NULL CHECK (length(run_id) BETWEEN 1 AND 100),
  company_id TEXT NOT NULL CHECK (length(company_id) > 0),
  admitted_on TEXT NOT NULL CHECK (admitted_on GLOB '????-??-??'),
  admission_slot INTEGER NOT NULL CHECK (typeof(admission_slot) = 'integer' AND admission_slot >= 1),
  admitted_at TEXT NOT NULL CHECK (admitted_at GLOB '????-??-??T??:??:??*Z')
) WITHOUT ROWID;

CREATE INDEX office_anchor_research_admissions_day
  ON office_anchor_research_admissions (admitted_on, run_id);

CREATE UNIQUE INDEX office_anchor_research_admissions_day_slot
  ON office_anchor_research_admissions (admitted_on, admission_slot);

CREATE TABLE office_anchor_research_leases (
  company_id TEXT PRIMARY KEY NOT NULL CHECK (length(company_id) > 0),
  run_id TEXT NOT NULL CHECK (length(run_id) BETWEEN 1 AND 100),
  lease_expires_at TEXT NOT NULL CHECK (lease_expires_at GLOB '????-??-??T??:??:??*Z'),
  claimed_at TEXT NOT NULL CHECK (claimed_at GLOB '????-??-??T??:??:??*Z')
) WITHOUT ROWID;

CREATE INDEX office_anchor_research_leases_run
  ON office_anchor_research_leases (run_id);

CREATE TABLE office_anchor_research_dispatch (
  run_id TEXT PRIMARY KEY NOT NULL CHECK (length(run_id) BETWEEN 1 AND 100),
  state TEXT NOT NULL CHECK (state IN ('pending', 'sending', 'sent', 'canceled')),
  claim_token TEXT CHECK (claim_token IS NULL OR length(claim_token) BETWEEN 1 AND 100),
  lease_expires_at TEXT CHECK (lease_expires_at IS NULL OR lease_expires_at GLOB '????-??-??T??:??:??*Z'),
  dispatched_at TEXT CHECK (dispatched_at IS NULL OR dispatched_at GLOB '????-??-??T??:??:??*Z'),
  FOREIGN KEY (run_id) REFERENCES office_anchor_research_runs(id) ON DELETE RESTRICT,
  CHECK (
    (state = 'pending' AND claim_token IS NULL AND lease_expires_at IS NULL AND dispatched_at IS NULL) OR
    (state = 'sending' AND claim_token IS NOT NULL AND lease_expires_at IS NOT NULL AND dispatched_at IS NULL) OR
    (state = 'sent' AND claim_token IS NULL AND lease_expires_at IS NULL AND dispatched_at IS NOT NULL) OR
    (state = 'canceled' AND claim_token IS NULL AND lease_expires_at IS NULL)
  )
) WITHOUT ROWID;

CREATE TABLE office_anchor_research_proposals (
  run_id TEXT PRIMARY KEY NOT NULL CHECK (length(run_id) BETWEEN 1 AND 100),
  company_id TEXT NOT NULL CHECK (length(company_id) > 0),
  address TEXT NOT NULL CHECK (length(address) BETWEEN 1 AND 500),
  claimed_confidence TEXT NOT NULL CHECK (claimed_confidence IN ('likely', 'corroborated', 'verified')),
  proposed_at TEXT NOT NULL CHECK (proposed_at GLOB '????-??-??T??:??:??*Z'),
  FOREIGN KEY (run_id) REFERENCES office_anchor_research_runs(id) ON DELETE RESTRICT,
  FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE RESTRICT
) WITHOUT ROWID;

CREATE TABLE office_anchor_research_proposal_evidence (
  proposal_run_id TEXT NOT NULL CHECK (length(proposal_run_id) BETWEEN 1 AND 100),
  sequence INTEGER NOT NULL CHECK (sequence BETWEEN 1 AND 3),
  evidence_id TEXT NOT NULL CHECK (length(evidence_id) BETWEEN 1 AND 128),
  url TEXT NOT NULL CHECK (substr(url, 1, 8) = 'https://' AND length(url) <= 2048),
  source_domain TEXT NOT NULL CHECK (
    length(source_domain) BETWEEN 3 AND 253 AND
    source_domain = lower(source_domain) AND
    source_domain = trim(source_domain) AND
    instr(source_domain, '.') > 1 AND
    source_domain NOT GLOB '*[/:@]*' AND
    source_domain NOT LIKE '.%' AND
    source_domain NOT LIKE '%.'
  ),
  PRIMARY KEY (proposal_run_id, sequence),
  UNIQUE (proposal_run_id, evidence_id),
  FOREIGN KEY (proposal_run_id) REFERENCES office_anchor_research_proposals(run_id) ON DELETE RESTRICT
) WITHOUT ROWID;
