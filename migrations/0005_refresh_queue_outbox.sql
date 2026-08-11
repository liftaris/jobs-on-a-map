PRAGMA foreign_keys = ON;

ALTER TABLE office_place_state_generation
ADD COLUMN published_generation INTEGER NOT NULL DEFAULT 0 CHECK (
  typeof(published_generation) = 'integer' AND
  published_generation >= 0 AND
  published_generation <= generation
);

CREATE TABLE refresh_run_dispatch (
  run_id TEXT PRIMARY KEY NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('pending', 'sending', 'sent')),
  claim_token TEXT CHECK (claim_token IS NULL OR length(claim_token) > 0),
  lease_expires_at TEXT CHECK (
    lease_expires_at IS NULL OR lease_expires_at GLOB '????-??-??T??:??:??*Z'
  ),
  dispatched_at TEXT CHECK (
    dispatched_at IS NULL OR dispatched_at GLOB '????-??-??T??:??:??*Z'
  ),
  FOREIGN KEY (run_id) REFERENCES refresh_runs(id) ON DELETE CASCADE,
  CHECK (
    (
      state = 'pending' AND claim_token IS NULL AND
      lease_expires_at IS NULL AND dispatched_at IS NULL
    ) OR
    (
      state = 'sending' AND claim_token IS NOT NULL AND
      lease_expires_at IS NOT NULL AND dispatched_at IS NULL
    ) OR
    (
      state = 'sent' AND claim_token IS NULL AND
      lease_expires_at IS NULL AND dispatched_at IS NOT NULL
    )
  )
) WITHOUT ROWID;

CREATE TABLE refresh_queue_outbox (
  run_id TEXT NOT NULL,
  company_id TEXT NOT NULL CHECK (length(company_id) > 0),
  sequence INTEGER NOT NULL CHECK (
    typeof(sequence) = 'integer' AND sequence >= 1
  ),
  sent_at TEXT CHECK (sent_at IS NULL OR sent_at GLOB '????-??-??T??:??:??*Z'),
  PRIMARY KEY (run_id, company_id),
  UNIQUE (run_id, sequence),
  FOREIGN KEY (run_id, company_id)
    REFERENCES board_runs(run_id, company_id) ON DELETE CASCADE
) WITHOUT ROWID;

CREATE INDEX refresh_queue_outbox_unsent
  ON refresh_queue_outbox (run_id, sequence, company_id)
  WHERE sent_at IS NULL;

-- Preserve pending work while upgrading a database that already has an active
-- refresh. A duplicate external send is safe because board settlement is
-- claim-fenced and idempotent; omitting one of these rows would strand work.
INSERT INTO refresh_queue_outbox (run_id, company_id, sequence, sent_at)
SELECT board.run_id, board.company_id, board.sequence, NULL
FROM board_runs AS board
JOIN refresh_runs AS refresh ON refresh.id = board.run_id
WHERE refresh.state IN ('queued', 'running')
  AND board.state IN ('queued', 'running')
ORDER BY board.run_id, board.sequence, board.company_id;

INSERT INTO refresh_run_dispatch (
  run_id, state, claim_token, lease_expires_at, dispatched_at
)
SELECT
  refresh.id,
  CASE
    WHEN EXISTS (
      SELECT 1
      FROM refresh_queue_outbox AS pending
      WHERE pending.run_id = refresh.id AND pending.sent_at IS NULL
    ) THEN 'pending'
    ELSE 'sent'
  END,
  NULL,
  NULL,
  CASE
    WHEN EXISTS (
      SELECT 1
      FROM refresh_queue_outbox AS pending
      WHERE pending.run_id = refresh.id AND pending.sent_at IS NULL
    ) THEN NULL
    ELSE COALESCE(refresh.started_at, refresh.created_at)
  END
FROM refresh_runs AS refresh;

-- Every new board reservation receives its outbox row in the same SQLite
-- transaction, including reservations inserted through json_each batches.
CREATE TRIGGER refresh_queue_outbox_after_board_run_insert
AFTER INSERT ON board_runs
BEGIN
  INSERT INTO refresh_queue_outbox (run_id, company_id, sequence, sent_at)
  VALUES (NEW.run_id, NEW.company_id, NEW.sequence, NULL);
END;
