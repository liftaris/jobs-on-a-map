// @vitest-environment node

import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

const PRE_DYNAMIC_MIGRATIONS = [
  '0001_job_feed.sql',
  '0002_generated_employer_registry.sql',
  '0003_google_places_office_anchors.sql',
  '0004_place_state_generation.sql',
  '0005_refresh_queue_outbox.sql',
  '0006_refresh_registry_fence.sql',
] as const

function migration(name: string): string {
  return readFileSync(new URL(`../../migrations/${name}`, import.meta.url), 'utf8')
}

const T0 = '2026-08-13T09:00:00.000Z'
const T1 = '2026-08-13T09:01:00.000Z'
const FINGERPRINT = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'

function seedPopulatedPreMigrationDatabase(db: DatabaseSync): void {
  for (const name of PRE_DYNAMIC_MIGRATIONS) db.exec(migration(name))
  db.exec(`
    INSERT INTO registry_state (singleton_id, registry_version, generated_on, employer_count)
    VALUES (1, 'pre-dynamic', '2026-08-13', 2);

    INSERT INTO registry_employers (
      company_id, registry_version, sequence, company_name, company_domain,
      evidence_domains_json, logo_json, anchor_kind, anchor_confidence, anchor_label,
      anchor_address, anchor_borough, anchor_latitude, anchor_longitude,
      anchor_evidence_json, anchor_reviewed_at, provider, board_id,
      board_source_url, board_verified_at, representative_role_json,
      location_overrides_json, role_overrides_json
    ) VALUES
      (
        'exact-seed', 'pre-dynamic', 1, 'Exact Seed', 'exact.example', '[]',
        '{"path":"/logos/exact.png","sourceUrl":"https://exact.example/logo.png","sha256":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","mediaType":"image/png","width":32,"height":32,"verifiedAt":"2026-08-13"}',
        'exact', 'verified', 'Exact office', '1 Exact Street', 'manhattan', 40.75, -73.99,
        '[{"url":"https://exact.example/office","kind":"office-address","verifiedAt":"2026-08-13"}]',
        '2026-08-13', 'greenhouse', 'exact-board',
        'https://boards.greenhouse.io/exact-board', '2026-08-13',
        '{"providerJobId":"1"}', '[]', '[]'
      ),
      (
        'centroid-seed', 'pre-dynamic', 2, 'Centroid Seed', 'centroid.example', '[]', NULL,
        'borough-centroid', 'borough', 'Brooklyn', NULL, 'brooklyn', 40.6782, -73.9442,
        '[{"url":"https://centroid.example/careers","kind":"careers","verifiedAt":"2026-08-13"}]',
        '2026-08-13', 'lever', 'centroid-board',
        'https://jobs.lever.co/centroid-board', '2026-08-13',
        '{"providerJobId":"2"}', '[]', '[]'
      );

    INSERT INTO refresh_runs (
      id, registry_version, source, state, expected_count, settled_count,
      successful_count, failed_count, created_at, started_at, completed_at
    ) VALUES ('old-refresh', 'pre-dynamic', 'test', 'completed', 1, 1, 1, 0, '${T0}', '${T0}', '${T1}');

    INSERT INTO board_runs (
      run_id, company_id, sequence, provider, board_id, state, attempt_count,
      started_at, finished_at, fetched_at, job_count
    ) VALUES (
      'old-refresh', 'exact-seed', 1, 'greenhouse', 'exact-board', 'succeeded', 1,
      '${T0}', '${T1}', '${T1}', 1
    );

    INSERT INTO jobs (
      id, company_id, provider, board_id, title, location_label, team, department,
      workplace_type, source, source_url, published_at, captured_at, borough,
      location_rule_id, location_rule_version, role_eligible, role_family,
      role_rule_id, role_rule_version, first_seen_at, last_seen_at, active
    ) VALUES (
      'old-job', 'exact-seed', 'greenhouse', 'exact-board', 'Engineer', 'New York, NY',
      NULL, NULL, 'hybrid', 'greenhouse', 'https://boards.greenhouse.io/exact-board/jobs/1',
      NULL, '2026-08-13', 'manhattan', 'location-v1', '1', 1, 'engineering',
      'role-v1', '1', '${T0}', '${T1}', 1
    );

    INSERT INTO job_observations (run_id, company_id, job_id, observed_at)
    VALUES ('old-refresh', 'exact-seed', 'old-job', '${T1}');

    INSERT INTO office_place_runs (
      id, company_id, run_trigger, registry_version, baseline_anchor_fingerprint,
      query_variant, state, outcome, selected_place_id, attempt_count,
      started_at, completed_at
    ) VALUES (
      'old-place-run', 'centroid-seed', 'test', 'pre-dynamic', '${FINGERPRINT}',
      'office', 'selected', 'selected', 'place-id-only-google-content', 1,
      '${T0}', '${T1}'
    );

    INSERT INTO office_place_runs (
      id, company_id, run_trigger, registry_version, baseline_anchor_fingerprint,
      state, started_at
    ) VALUES (
      'active-place-run', 'exact-seed', 'test', 'pre-dynamic', '${FINGERPRINT}',
      'running', '${T0}'
    );

    INSERT INTO registry_place_state (
      company_id, place_id, selected_run_id, selected_at, registry_version,
      baseline_anchor_fingerprint, next_recheck_at, suppressed, updated_at
    ) VALUES (
      'centroid-seed', 'place-id-only-google-content', 'old-place-run', '${T1}',
      'pre-dynamic', '${FINGERPRINT}', '2026-09-13T09:01:00.000Z', 0, '${T1}'
    );
  `)
}

describe('dynamic company registry migration upgrade', () => {
  it('preserves populated schema state and backfills separated runtime records', () => {
    const db = new DatabaseSync(':memory:')
    try {
      seedPopulatedPreMigrationDatabase(db)
      const triggersBefore = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' ORDER BY name")
        .all()
        .map(({ name }) => name)
      const indexesBefore = db
        .prepare(
          `SELECT name FROM sqlite_master
           WHERE type = 'index' AND tbl_name IN ('office_place_runs', 'registry_place_state')
           ORDER BY name`,
        )
        .all()
        .map(({ name }) => name)
      const placeRunsBefore = db.prepare('SELECT * FROM office_place_runs ORDER BY id').all()
      const placeStateBefore = db.prepare('SELECT * FROM registry_place_state ORDER BY company_id').all()
      const placeAdmissionsBefore = db.prepare('SELECT * FROM office_place_admissions ORDER BY run_id').all()
      const activeLeaseBefore = db.prepare('SELECT * FROM office_place_active_lease').get()
      const placeGenerationBefore = db
        .prepare('SELECT generation FROM office_place_state_generation WHERE singleton_id = 1')
        .get()

      db.exec(migration('0007_dynamic_company_registry.sql'))

      expect(db.prepare('SELECT * FROM companies ORDER BY seed_sequence').all()).toEqual([
        expect.objectContaining({
          id: 'exact-seed',
          display_name: 'Exact Seed',
          canonical_domain: 'exact.example',
          logo_json: expect.stringContaining('/logos/exact.png'),
          status: 'active',
          seed_sequence: 1,
        }),
        expect.objectContaining({
          id: 'centroid-seed',
          display_name: 'Centroid Seed',
          canonical_domain: 'centroid.example',
          logo_json: null,
          status: 'active',
          seed_sequence: 2,
        }),
      ])
      const reviewedLogo = db.prepare("SELECT logo_json FROM companies WHERE id = 'exact-seed'").get()
      db.exec("UPDATE registry_employers SET logo_json = NULL WHERE company_id = 'exact-seed'")
      expect(db.prepare("SELECT logo_json FROM companies WHERE id = 'exact-seed'").get()).toEqual(reviewedLogo)
      expect(
        db.prepare(
          `SELECT company_id, kind, confidence, label, address, borough, latitude,
                  longitude, evidence_json, reviewed_at, source
           FROM company_anchors ORDER BY company_id`,
        ).all(),
      ).toEqual([
        {
          company_id: 'centroid-seed',
          kind: 'borough-centroid',
          confidence: 'borough',
          label: 'Brooklyn',
          address: null,
          borough: 'brooklyn',
          latitude: 40.6782,
          longitude: -73.9442,
          evidence_json:
            '[{"url":"https://centroid.example/careers","kind":"careers","verifiedAt":"2026-08-13"}]',
          reviewed_at: '2026-08-13',
          source: 'seed',
        },
        {
          company_id: 'exact-seed',
          kind: 'exact',
          confidence: 'verified',
          label: 'Exact office',
          address: '1 Exact Street',
          borough: 'manhattan',
          latitude: 40.75,
          longitude: -73.99,
          evidence_json:
            '[{"url":"https://exact.example/office","kind":"office-address","verifiedAt":"2026-08-13"}]',
          reviewed_at: '2026-08-13',
          source: 'seed',
        },
      ])
      expect(
        db.prepare(
          `SELECT adapter_id, source_employer_id, company_id, observed_name, observed_domain
           FROM company_source_aliases ORDER BY company_id`,
        ).all(),
      ).toEqual([
        {
          adapter_id: 'lever',
          source_employer_id: 'centroid-board',
          company_id: 'centroid-seed',
          observed_name: 'Centroid Seed',
          observed_domain: 'centroid.example',
        },
        {
          adapter_id: 'greenhouse',
          source_employer_id: 'exact-board',
          company_id: 'exact-seed',
          observed_name: 'Exact Seed',
          observed_domain: 'exact.example',
        },
      ])
      expect(
        db.prepare('SELECT adapter_id, source_key, company_id, status FROM company_sources ORDER BY company_id').all(),
      ).toEqual([
        { adapter_id: 'lever', source_key: 'centroid-board', company_id: 'centroid-seed', status: 'active' },
        { adapter_id: 'greenhouse', source_key: 'exact-board', company_id: 'exact-seed', status: 'active' },
      ])

      expect(db.prepare("SELECT id, company_id, title FROM jobs WHERE id = 'old-job'").get()).toEqual({
        id: 'old-job',
        company_id: 'exact-seed',
        title: 'Engineer',
      })
      expect(db.prepare("SELECT * FROM job_observations WHERE job_id = 'old-job'").get()).toEqual({
        run_id: 'old-refresh',
        company_id: 'exact-seed',
        job_id: 'old-job',
        observed_at: T1,
      })
      expect(db.prepare("SELECT id, state, registry_version FROM refresh_runs WHERE id = 'old-refresh'").get()).toEqual({
        id: 'old-refresh',
        state: 'completed',
        registry_version: 'pre-dynamic',
      })
      expect(db.prepare('SELECT * FROM office_place_runs ORDER BY id').all()).toEqual(placeRunsBefore)
      expect(db.prepare('SELECT * FROM registry_place_state ORDER BY company_id').all()).toEqual(placeStateBefore)
      expect(db.prepare('SELECT * FROM office_place_admissions ORDER BY run_id').all()).toEqual(placeAdmissionsBefore)
      expect(db.prepare('SELECT * FROM office_place_active_lease').get()).toEqual(activeLeaseBefore)
      expect(
        db.prepare("SELECT place_id, selected_run_id, suppressed FROM registry_place_state WHERE company_id = 'centroid-seed'").get(),
      ).toEqual({ place_id: 'place-id-only-google-content', selected_run_id: 'old-place-run', suppressed: 0 })
      expect(db.prepare('SELECT generation FROM office_place_state_generation WHERE singleton_id = 1').get()).toEqual(
        placeGenerationBefore,
      )

      const triggersAfter = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' ORDER BY name")
        .all()
        .map(({ name }) => name)
      expect(triggersAfter).toEqual(expect.arrayContaining(triggersBefore))
      const indexesAfter = db
        .prepare(
          `SELECT name FROM sqlite_master
           WHERE type = 'index' AND tbl_name IN ('office_place_runs', 'registry_place_state')
           ORDER BY name`,
        )
        .all()
        .map(({ name }) => name)
      expect(indexesAfter).toEqual(expect.arrayContaining(indexesBefore))
      expect(db.prepare("PRAGMA foreign_key_list('office_place_runs')").all()).toEqual(expect.arrayContaining([
        expect.objectContaining({ table: 'companies', from: 'company_id', to: 'id', on_delete: 'CASCADE' }),
      ]))
      expect(db.prepare("PRAGMA foreign_key_list('registry_place_state')").all()).toEqual(expect.arrayContaining([
        expect.objectContaining({ table: 'companies', from: 'company_id', to: 'id', on_delete: 'CASCADE' }),
        expect.objectContaining({ table: 'office_place_runs', from: 'selected_run_id', to: 'id', on_delete: 'CASCADE' }),
        expect.objectContaining({ table: 'office_place_runs', from: 'company_id', to: 'company_id', on_delete: 'CASCADE' }),
      ]))
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])

      const anchorColumns = db.prepare("PRAGMA table_info('company_anchors')").all().map(({ name }) => name)
      expect(anchorColumns).not.toEqual(expect.arrayContaining(['google_address', 'google_latitude', 'google_longitude']))
      expect(anchorColumns).not.toContain('google_place_id')
    } finally {
      db.close()
    }
  })
})
