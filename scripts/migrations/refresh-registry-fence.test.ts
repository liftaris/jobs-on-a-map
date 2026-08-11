// @vitest-environment node

import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

const MIGRATIONS = [
  '0001_job_feed.sql',
  '0002_generated_employer_registry.sql',
  '0003_google_places_office_anchors.sql',
  '0004_place_state_generation.sql',
  '0005_refresh_queue_outbox.sql',
] as const

function migration(name: string): string {
  return readFileSync(new URL(`../../migrations/${name}`, import.meta.url), 'utf8')
}

const T0 = '2026-08-11T20:00:00.000Z'
const T1 = '2026-08-11T20:01:00.000Z'

describe('refresh registry fence migration upgrade', () => {
  it('backfills existing runs and composes strict dispatch/outbox triggers transactionally', () => {
    const db = new DatabaseSync(':memory:')
    try {
      for (const name of MIGRATIONS) db.exec(migration(name))
      db.exec(`
        INSERT INTO registry_state (singleton_id, registry_version, generated_on, employer_count)
        VALUES (1, 'registry-upgrade', '2026-08-11', 1);

        INSERT INTO refresh_runs (
          id, source, state, expected_count, settled_count, successful_count,
          failed_count, created_at, started_at
        ) VALUES ('run-active', 'test', 'running', 1, 0, 0, 0, '${T0}', '${T0}');

        INSERT INTO refresh_runs (
          id, source, state, expected_count, settled_count, successful_count,
          failed_count, created_at, started_at, completed_at
        ) VALUES ('run-history', 'test', 'completed', 0, 0, 0, 0, '${T0}', '${T0}', '${T1}');

        INSERT INTO refresh_run_dispatch (
          run_id, state, claim_token, lease_expires_at, dispatched_at
        ) VALUES
          ('run-active', 'pending', NULL, NULL, NULL),
          ('run-history', 'sent', NULL, NULL, '${T1}');

        INSERT INTO board_runs (
          run_id, company_id, sequence, provider, board_id, state, attempt_count
        ) VALUES ('run-active', 'alpha', 1, 'greenhouse', 'alpha-board', 'queued', 0);
      `)

      db.exec(migration('0006_refresh_registry_fence.sql'))

      expect(
        db.prepare('SELECT id, registry_version FROM refresh_runs ORDER BY id').all(),
      ).toEqual([
        { id: 'run-active', registry_version: 'registry-upgrade' },
        { id: 'run-history', registry_version: 'registry-upgrade' },
      ])
      expect(
        db.prepare('SELECT run_id, state FROM refresh_run_dispatch ORDER BY run_id').all(),
      ).toEqual([
        { run_id: 'run-active', state: 'pending' },
        { run_id: 'run-history', state: 'sent' },
      ])
      expect(
        db.prepare('SELECT run_id, company_id, sent_at FROM refresh_queue_outbox').all(),
      ).toEqual([{ run_id: 'run-active', company_id: 'alpha', sent_at: null }])

      expect(() =>
        db.exec(`
          INSERT INTO refresh_runs (
            id, source, state, expected_count, settled_count, successful_count,
            failed_count, created_at, started_at
          ) VALUES ('run-missing-version', 'test', 'running', 0, 0, 0, 0, '${T0}', '${T0}');
        `),
      ).toThrow(/registry_version is required/)
      expect(() =>
        db.exec("UPDATE refresh_runs SET registry_version = NULL WHERE id = 'run-history'"),
      ).toThrow(/registry_version is required/)

      db.exec(`
        UPDATE board_runs
        SET state = 'failed', attempt_count = 1, started_at = '${T0}', finished_at = '${T1}',
            error_code = 'registry-drift', error_message = 'registry changed'
        WHERE run_id = 'run-active';
        UPDATE refresh_runs
        SET state = 'failed', settled_count = 1, failed_count = 1, completed_at = '${T1}'
        WHERE id = 'run-active';
      `)

      expect(() => {
        try {
          db.exec(`
            BEGIN;
            INSERT INTO refresh_runs (
              id, registry_version, source, state, expected_count, settled_count,
              successful_count, failed_count, created_at, started_at
            ) VALUES (
              'run-rollback', 'registry-upgrade', 'test', 'running', 1, 0, 0, 0,
              '${T0}', '${T0}'
            );
            INSERT INTO board_runs (
              run_id, company_id, sequence, provider, board_id, state, attempt_count
            ) VALUES ('run-rollback', 'bad', 1, 'invalid', 'bad-board', 'queued', 0);
            COMMIT;
          `)
        } catch (error) {
          db.exec('ROLLBACK;')
          throw error
        }
      }).toThrow()
      expect(
        db.prepare("SELECT COUNT(*) AS count FROM refresh_runs WHERE id = 'run-rollback'").get(),
      ).toEqual({ count: 0 })
      expect(
        db.prepare("SELECT COUNT(*) AS count FROM refresh_run_dispatch WHERE run_id = 'run-rollback'").get(),
      ).toEqual({ count: 0 })

      db.exec(`
        INSERT INTO refresh_runs (
          id, registry_version, source, state, expected_count, settled_count,
          successful_count, failed_count, created_at, started_at
        ) VALUES (
          'run-fresh', 'registry-upgrade', 'test', 'running', 1, 0, 0, 0,
          '${T0}', '${T0}'
        );
        INSERT INTO board_runs (
          run_id, company_id, sequence, provider, board_id, state, attempt_count
        ) VALUES ('run-fresh', 'fresh', 1, 'greenhouse', 'fresh-board', 'queued', 0);
      `)
      expect(
        db.prepare("SELECT state FROM refresh_run_dispatch WHERE run_id = 'run-fresh'").get(),
      ).toEqual({ state: 'pending' })
      expect(
        db.prepare("SELECT company_id, sent_at FROM refresh_queue_outbox WHERE run_id = 'run-fresh'").get(),
      ).toEqual({ company_id: 'fresh', sent_at: null })
    } finally {
      db.close()
    }
  })
})
