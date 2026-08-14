// @vitest-environment node

import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import generatedRegistry from '../../data/registry/employers.json'
import { buildRegistryBootstrapSql } from '../bootstrap-registry-sql'

const MIGRATIONS = [
  '0001_job_feed.sql',
  '0002_generated_employer_registry.sql',
  '0003_google_places_office_anchors.sql',
  '0004_place_state_generation.sql',
  '0005_refresh_queue_outbox.sql',
  '0006_refresh_registry_fence.sql',
  '0007_dynamic_company_registry.sql',
] as const

function migration(name: string): string {
  return readFileSync(new URL(`../../migrations/${name}`, import.meta.url), 'utf8')
}

const T0 = '2026-08-13T10:00:00.000Z'
const T1 = '2026-08-13T10:01:00.000Z'
const FINGERPRINT = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'

describe('registry bootstrap SQL', () => {
  it('reconciles removals and reordering without deleting removed-seed runtime data or Place state', () => {
    const db = new DatabaseSync(':memory:')
    try {
      for (const name of MIGRATIONS) db.exec(migration(name))
      const [firstFixture, secondFixture, removedFixture] = generatedRegistry.employers
      if (!firstFixture || !secondFixture || !removedFixture) {
        throw new Error('Generated registry fixture is incomplete')
      }
      const first = { ...firstFixture, sequence: 1 }
      const second = { ...secondFixture, sequence: 2 }
      const removed = { ...removedFixture, sequence: 3 }
      db.exec(buildRegistryBootstrapSql({
        registryVersion: 'bootstrap-stable',
        generatedOn: '2026-08-13',
        employers: [first, second, removed],
      }))
      db.exec(`
        INSERT INTO companies (
          id, display_name, canonical_domain, logo_json, status, first_seen_at,
          last_seen_at, created_by_adapter, merged_into_company_id, seed_sequence, revision
        ) VALUES (
          'runtime-only', 'Runtime Only', NULL, NULL, 'active', '${T0}', '${T0}',
          'fake-adapter', NULL, NULL, 1
        );
        INSERT INTO company_source_aliases (
          adapter_id, source_employer_id, company_id, observed_name, observed_domain,
          first_seen_at, last_seen_at
        ) VALUES (
          'fake-adapter', 'runtime-source', 'runtime-only', 'Runtime Only', NULL, '${T0}', '${T0}'
        );
        INSERT INTO jobs (
          id, company_id, provider, board_id, title, location_label, team, department,
          workplace_type, source, source_url, published_at, captured_at, borough,
          location_rule_id, location_rule_version, role_eligible, role_family,
          role_rule_id, role_rule_version, first_seen_at, last_seen_at, active
        ) VALUES (
          'runtime-job', 'runtime-only', 'greenhouse', 'runtime-board', 'Engineer', 'New York, NY',
          NULL, NULL, 'remote', 'greenhouse', 'https://boards.greenhouse.io/runtime/jobs/1', NULL,
          '2026-08-13', 'manhattan', 'location-v1', '1', 1, 'engineering', 'role-v1', '1',
          '${T0}', '${T0}', 1
        );

        INSERT INTO office_place_runs (
          id, company_id, run_trigger, registry_version, baseline_anchor_fingerprint,
          query_variant, state, outcome, selected_place_id, attempt_count,
          started_at, completed_at
        ) VALUES (
          'retained-place-run', '${removed.id}', 'test', 'bootstrap-stable', '${FINGERPRINT}',
          'office', 'selected', 'selected', 'retained-place-id', 1, '${T0}', '${T1}'
        );
        INSERT INTO registry_place_state (
          company_id, place_id, selected_run_id, selected_at, registry_version,
          baseline_anchor_fingerprint, next_recheck_at, suppressed, updated_at
        ) VALUES (
          '${removed.id}', 'retained-place-id', 'retained-place-run', '${T1}',
          'bootstrap-stable', '${FINGERPRINT}', '2026-09-13T10:01:00.000Z', 0, '${T1}'
        );
      `)
      const placeGenerationBefore = db
        .prepare('SELECT generation FROM office_place_state_generation WHERE singleton_id = 1')
        .get()

      const bootstrapSql = buildRegistryBootstrapSql({
        registryVersion: 'bootstrap-stable',
        generatedOn: '2026-08-14',
        employers: [
          { ...second, sequence: 1 },
          { ...first, sequence: 2 },
        ],
      })
      db.exec(bootstrapSql)
      db.exec(bootstrapSql)

      expect(db.prepare("SELECT display_name, status FROM companies WHERE id = 'runtime-only'").get()).toEqual({
        display_name: 'Runtime Only',
        status: 'active',
      })
      expect(
        db.prepare("SELECT company_id FROM company_source_aliases WHERE adapter_id = 'fake-adapter'").get(),
      ).toEqual({ company_id: 'runtime-only' })
      expect(db.prepare("SELECT company_id, active FROM jobs WHERE id = 'runtime-job'").get()).toEqual({
        company_id: 'runtime-only',
        active: 1,
      })
      expect(db.prepare('SELECT display_name, status, seed_sequence FROM companies WHERE id = ?').get(removed.id)).toEqual({
        display_name: removed.name,
        status: 'active',
        seed_sequence: 3,
      })
      expect(db.prepare("SELECT company_id, selected_place_id FROM office_place_runs WHERE id = 'retained-place-run'").get()).toEqual({
        company_id: removed.id,
        selected_place_id: 'retained-place-id',
      })
      expect(db.prepare('SELECT company_id, place_id FROM registry_place_state').get()).toEqual({
        company_id: removed.id,
        place_id: 'retained-place-id',
      })
      expect(db.prepare('SELECT generation FROM office_place_state_generation WHERE singleton_id = 1').get()).toEqual(
        placeGenerationBefore,
      )
      expect(db.prepare('SELECT company_id, sequence FROM registry_employers ORDER BY sequence').all()).toEqual([
        { company_id: second.id, sequence: 1 },
        { company_id: first.id, sequence: 2 },
      ])
      expect(db.prepare("SELECT company_id FROM registry_employers WHERE company_id = ?").get(removed.id)).toBeUndefined()
      expect(db.prepare('SELECT registry_version, generated_on, employer_count FROM registry_state').get()).toEqual({
        registry_version: 'bootstrap-stable',
        generated_on: '2026-08-14',
        employer_count: 2,
      })
      expect(db.prepare('SELECT COUNT(*) AS count FROM companies').get()).toEqual({
        count: 4,
      })
      expect(db.prepare('SELECT COUNT(*) AS count FROM company_anchors').get()).toEqual({
        count: 3,
      })
      expect(db.prepare('SELECT COUNT(*) AS count FROM company_sources').get()).toEqual({
        count: 3,
      })
      expect(db.prepare('SELECT COUNT(*) AS count FROM company_source_aliases').get()).toEqual({
        count: 4,
      })
      expect(db.prepare('SELECT COUNT(*) AS count FROM registry_bootstrap_stage').get()).toEqual({ count: 0 })
      expect(db.prepare('SELECT COUNT(*) AS count FROM registry_bootstrap_apply').get()).toEqual({ count: 0 })
      expect(
        db.prepare("PRAGMA foreign_key_list('office_place_runs')").all(),
      ).toEqual(expect.arrayContaining([
        expect.objectContaining({ table: 'companies', from: 'company_id', to: 'id', on_delete: 'CASCADE' }),
      ]))
      expect(
        db.prepare("PRAGMA foreign_key_list('registry_place_state')").all(),
      ).toEqual(expect.arrayContaining([
        expect.objectContaining({ table: 'companies', from: 'company_id', to: 'id', on_delete: 'CASCADE' }),
        expect.objectContaining({ table: 'office_place_runs', from: 'selected_run_id', to: 'id', on_delete: 'CASCADE' }),
        expect.objectContaining({ table: 'office_place_runs', from: 'company_id', to: 'company_id', on_delete: 'CASCADE' }),
      ]))
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
    } finally {
      db.close()
    }
  })

  it('keeps reviewed registry and runtime logos when a seed omits its logo', () => {
    const db = new DatabaseSync(':memory:')
    try {
      for (const name of MIGRATIONS) db.exec(migration(name))
      const reviewed = generatedRegistry.employers.find(({ logo }) => logo !== undefined)
      if (reviewed?.logo === undefined) throw new Error('Generated registry logo fixture is incomplete')
      const { logo, ...withoutLogo } = reviewed

      db.exec(buildRegistryBootstrapSql({
        registryVersion: 'bootstrap-logo',
        generatedOn: '2026-08-13',
        employers: [reviewed],
      }))
      db.exec(buildRegistryBootstrapSql({
        registryVersion: 'bootstrap-logo',
        generatedOn: '2026-08-14',
        employers: [withoutLogo],
      }))

      expect(db.prepare('SELECT logo_json FROM registry_employers WHERE company_id = ?').get(reviewed.id)).toEqual({
        logo_json: JSON.stringify(logo),
      })
      expect(db.prepare('SELECT logo_json FROM companies WHERE id = ?').get(reviewed.id)).toEqual({
        logo_json: JSON.stringify(logo),
      })
    } finally {
      db.close()
    }
  })

  it('rolls back all durable reconciliation changes when the apply statement fails', () => {
    const db = new DatabaseSync(':memory:')
    try {
      for (const name of MIGRATIONS) db.exec(migration(name))
      const [firstFixture, secondFixture] = generatedRegistry.employers
      if (!firstFixture || !secondFixture) throw new Error('Generated registry fixture is incomplete')
      const first = { ...firstFixture, sequence: 1 }
      const second = { ...secondFixture, sequence: 2 }
      db.exec(buildRegistryBootstrapSql({
        registryVersion: 'bootstrap-atomic',
        generatedOn: '2026-08-13',
        employers: [first, second],
      }))
      db.exec(`
        CREATE TRIGGER reject_registry_state_update
        BEFORE UPDATE ON registry_state
        BEGIN
          SELECT RAISE(ABORT, 'injected registry state failure');
        END;
      `)

      expect(() => db.exec(buildRegistryBootstrapSql({
        registryVersion: 'bootstrap-atomic',
        generatedOn: '2026-08-14',
        employers: [{ ...second, sequence: 1 }],
      }))).toThrow(/injected registry state failure/)

      expect(db.prepare('SELECT company_id, sequence FROM registry_employers ORDER BY sequence').all()).toEqual([
        { company_id: first.id, sequence: 1 },
        { company_id: second.id, sequence: 2 },
      ])
      expect(db.prepare('SELECT registry_version, generated_on, employer_count FROM registry_state').get()).toEqual({
        registry_version: 'bootstrap-atomic',
        generated_on: '2026-08-13',
        employer_count: 2,
      })
      expect(db.prepare('SELECT COUNT(*) AS count FROM registry_bootstrap_apply').get()).toEqual({ count: 0 })

      db.exec('DROP TRIGGER reject_registry_state_update')
      db.exec(buildRegistryBootstrapSql({
        registryVersion: 'bootstrap-atomic',
        generatedOn: '2026-08-14',
        employers: [{ ...second, sequence: 1 }],
      }))
      expect(db.prepare('SELECT company_id, sequence FROM registry_employers').all()).toEqual([
        { company_id: second.id, sequence: 1 },
      ])
    } finally {
      db.close()
    }
  })
})
