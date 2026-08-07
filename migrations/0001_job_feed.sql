-- D1 enables foreign-key enforcement for Worker databases. Keep it enabled for
-- local CLI use too: repository batches rely on the foreign keys below rolling
-- back the whole transition when a relationship is invalid.
PRAGMA foreign_keys = ON;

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

-- A constant expression plus a partial predicate is a durable cross-request
-- mutex: at most one refresh may be queued, running, or finalizing.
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
  CHECK (
    (state = 'queued' AND attempt_count = 0 AND claim_token IS NULL AND lease_expires_at IS NULL AND started_at IS NULL AND finished_at IS NULL AND fetched_at IS NULL AND job_count IS NULL AND error_code IS NULL AND error_message IS NULL) OR
    (state = 'running' AND attempt_count > 0 AND claim_token IS NOT NULL AND lease_expires_at IS NOT NULL AND started_at IS NOT NULL AND finished_at IS NULL AND fetched_at IS NULL AND job_count IS NULL AND error_code IS NULL AND error_message IS NULL) OR
    (state = 'succeeded' AND attempt_count > 0 AND claim_token IS NULL AND lease_expires_at IS NULL AND started_at IS NOT NULL AND finished_at IS NOT NULL AND fetched_at IS NOT NULL AND job_count IS NOT NULL AND error_code IS NULL AND error_message IS NULL) OR
    (state = 'failed' AND attempt_count > 0 AND claim_token IS NULL AND lease_expires_at IS NULL AND started_at IS NOT NULL AND finished_at IS NOT NULL AND fetched_at IS NULL AND job_count IS NULL AND error_code IS NOT NULL)
  )
) WITHOUT ROWID;

CREATE INDEX board_runs_progress
  ON board_runs (run_id, state, sequence);

CREATE TABLE board_state (
  company_id TEXT PRIMARY KEY NOT NULL CHECK (length(company_id) > 0),
  sequence INTEGER NOT NULL CHECK (sequence >= 1),
  company_name TEXT NOT NULL CHECK (length(company_name) > 0),
  company_domain TEXT NOT NULL CHECK (length(company_domain) > 0),
  logo_path TEXT NOT NULL CHECK (length(logo_path) > 0),
  office_label TEXT NOT NULL CHECK (length(office_label) > 0),
  office_address TEXT NOT NULL CHECK (length(office_address) > 0),
  office_borough TEXT NOT NULL CHECK (office_borough IN ('manhattan', 'brooklyn', 'queens', 'bronx', 'staten-island')),
  office_latitude REAL NOT NULL CHECK (office_latitude BETWEEN -90 AND 90),
  office_longitude REAL NOT NULL CHECK (office_longitude BETWEEN -180 AND 180),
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
  last_good_provider TEXT CHECK (
    last_good_provider IS NULL OR last_good_provider IN ('greenhouse', 'ashby', 'lever')
  ),
  last_good_board_id TEXT CHECK (last_good_board_id IS NULL OR length(last_good_board_id) > 0),
  last_good_fetched_at TEXT CHECK (last_good_fetched_at IS NULL OR last_good_fetched_at GLOB '????-??-??T??:??:??*Z'),
  last_good_job_count INTEGER CHECK (last_good_job_count IS NULL OR last_good_job_count >= 0),
  FOREIGN KEY (last_attempt_run_id, company_id) REFERENCES board_runs(run_id, company_id),
  FOREIGN KEY (last_good_run_id, company_id) REFERENCES board_runs(run_id, company_id),
  CHECK (
    (last_outcome = 'succeeded' AND last_error_code IS NULL AND last_error_message IS NULL) OR
    (last_outcome = 'failed' AND last_error_code IS NOT NULL)
  ),
  CHECK (
    (
      last_good_run_id IS NULL AND last_good_provider IS NULL AND
      last_good_board_id IS NULL AND last_good_fetched_at IS NULL AND
      last_good_job_count IS NULL
    ) OR
    (
      last_good_run_id IS NOT NULL AND last_good_provider IS NOT NULL AND
      last_good_board_id IS NOT NULL AND last_good_fetched_at IS NOT NULL AND
      last_good_job_count IS NOT NULL
    )
  )
);

CREATE INDEX board_state_sequence ON board_state (sequence, company_id);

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
  published_at TEXT CHECK (published_at IS NULL OR published_at GLOB '????-??-??T??:??:??*Z'),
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
