-- Idempotently establish the empty publication pointer. No employers, jobs, or
-- fabricated feed metadata are inserted by local bootstrap.
PRAGMA foreign_keys = ON;

INSERT INTO publication_state (
  singleton_id,
  current_kv_key,
  current_schema_version,
  current_run_id,
  generated_at,
  total_companies,
  total_jobs
) VALUES (1, NULL, NULL, NULL, NULL, 0, 0)
ON CONFLICT(singleton_id) DO NOTHING;
