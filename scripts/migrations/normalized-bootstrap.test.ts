import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import companySeed from '../../data/companies.json' with { type: 'json' }
import { buildCompanyBootstrapSql } from '../bootstrap-companies-sql'

const FORBIDDEN_SCHEMA_TERMS = [
  'registry_employers',
  'registry_state',
  'registry_place_state',
  'office_place_',
  'borough-centroid',
  'city-centroid',
  'officePlaceId',
]

const schemaRowSchema = z.object({ sql: z.string() })

function database(): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  db.exec(readFileSync('migrations/0001_job_feed.sql', 'utf8'))
  return db
}

function schemaSql(db: DatabaseSync): string {
  const row = db
    .prepare("SELECT COALESCE(group_concat(sql, '\n'), '') AS sql FROM sqlite_schema")
    .get()
  return schemaRowSchema.parse(row).sql
}

describe('normalized company bootstrap schema', () => {
  it('creates only the clean normalized schema and bootstraps 37 companies with 29 exact anchors', () => {
    const db = database()
    try {
      const bootstrapSql = buildCompanyBootstrapSql(companySeed)
      db.exec(bootstrapSql)

      const schema = schemaSql(db)
      for (const term of FORBIDDEN_SCHEMA_TERMS) {
        expect(schema).not.toContain(term)
        expect(bootstrapSql).not.toContain(term)
      }

      expect(db.prepare('SELECT COUNT(*) AS count FROM companies').get()).toEqual({ count: 37 })
      expect(db.prepare('SELECT COUNT(*) AS count FROM company_sources WHERE status = \'active\'').get()).toEqual({ count: 37 })
      expect(db.prepare('SELECT COUNT(*) AS count FROM company_anchors').get()).toEqual({ count: 29 })
      expect(db.prepare('SELECT COUNT(*) AS count FROM office_anchor_research_input_state').get()).toEqual({ count: 37 })
      expect(
        db
          .prepare(
            `SELECT COUNT(*) AS count
             FROM companies AS company
             LEFT JOIN company_anchors AS anchor ON anchor.company_id = company.id
             WHERE company.seed_sequence IS NOT NULL AND anchor.company_id IS NULL`,
          )
          .get(),
      ).toEqual({ count: 8 })
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
    } finally {
      db.close()
    }
  })

  it('is idempotent and preserves runtime-only companies and sources', () => {
    const db = database()
    const bootstrapSql = buildCompanyBootstrapSql(companySeed)
    try {
      db.exec(bootstrapSql)
      db.exec(`
        INSERT INTO companies (
          id, display_name, canonical_domain, status, first_seen_at, last_seen_at,
          created_by_adapter, seed_sequence, revision
        ) VALUES (
          'runtime-only', 'Runtime Only', 'runtime.example', 'active',
          '2026-08-14T00:00:00.000Z', '2026-08-14T00:00:00.000Z',
          'future-stage-one', NULL, 1
        );
        INSERT INTO company_sources (
          adapter_id, source_key, company_id, source_config_json, status,
          first_seen_at, last_seen_at, revision
        ) VALUES (
          'greenhouse', 'runtime-only', 'runtime-only',
          '{"provider":"greenhouse","boardId":"runtime-only"}', 'active',
          '2026-08-14T00:00:00.000Z', '2026-08-14T00:00:00.000Z', 1
        );
      `)
      db.exec(`
        UPDATE company_anchors
        SET source = 'manual',
            confidence_level = 3,
            label = 'Manual New York office',
            address = '999 Manual Street, New York, NY 10001',
            borough = NULL,
            latitude = NULL,
            longitude = NULL,
            evidence_json = '[{"url":"https://runtime.example/manual","kind":"office-address","verifiedAt":"2026-08-14"}]',
            reviewed_at = '2026-08-14'
        WHERE company_id = 'airtable';
      `)

      db.exec(bootstrapSql)

      expect(db.prepare("SELECT status, seed_sequence FROM companies WHERE id = 'runtime-only'").get()).toEqual({
        status: 'active',
        seed_sequence: null,
      })
      expect(
        db.prepare("SELECT status FROM company_sources WHERE company_id = 'runtime-only'").get(),
      ).toEqual({ status: 'active' })
      expect(
        db.prepare("SELECT source, address, borough FROM company_anchors WHERE company_id = 'airtable'").get(),
      ).toEqual({
        source: 'manual',
        address: '999 Manual Street, New York, NY 10001',
        borough: null,
      })
      expect(db.prepare('SELECT COUNT(*) AS count FROM companies').get()).toEqual({ count: 38 })
      expect(db.prepare('SELECT COUNT(*) AS count FROM company_anchors').get()).toEqual({ count: 29 })
      expect(db.prepare('SELECT COUNT(*) AS count FROM office_anchor_research_input_state').get()).toEqual({ count: 38 })
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
    } finally {
      db.close()
    }
  })

  it('documents and enforces one active source per company during the direct ATS phase', () => {
    const db = database()
    try {
      expect(schemaSql(db)).toContain('company_sources_one_active_per_company')
      db.exec(`
        INSERT INTO companies (
          id, display_name, canonical_domain, status, first_seen_at, last_seen_at,
          created_by_adapter, revision
        ) VALUES (
          'one-source', 'One Source', 'one-source.example', 'active',
          '2026-08-14T00:00:00.000Z', '2026-08-14T00:00:00.000Z', 'test', 1
        );
        INSERT INTO company_sources (
          adapter_id, source_key, company_id, source_config_json, status,
          first_seen_at, last_seen_at, revision
        ) VALUES (
          'greenhouse', 'one-source-a', 'one-source', '{}', 'active',
          '2026-08-14T00:00:00.000Z', '2026-08-14T00:00:00.000Z', 1
        );
      `)
      expect(() =>
        db.exec(`
          INSERT INTO company_sources (
            adapter_id, source_key, company_id, source_config_json, status,
            first_seen_at, last_seen_at, revision
          ) VALUES (
            'lever', 'one-source-b', 'one-source', '{}', 'active',
            '2026-08-14T00:00:00.000Z', '2026-08-14T00:00:00.000Z', 1
          );
        `),
      ).toThrow(/UNIQUE constraint failed/i)
    } finally {
      db.close()
    }
  })
})
