import type { BoardSnapshot } from '../../src/data/job-boards/types'
import type { CompanySourceConfig, LocationOverride, RoleOverride } from '../../src/data/company-seed/types'
import type { Job, NycBorough } from '../../src/data/types'
import { ROLE_RULE_VERSION } from '../../src/data/roles/classifier'
import type { ClassifiedJob, CompanySourceSnapshot } from '../db/types'
import { readSourceSnapshot } from '../db/source-snapshot-repository'

export const T0 = '2026-08-13T12:00:00.000Z'
export const T1 = '2026-08-13T12:01:00.000Z'
export const T2 = '2026-08-13T12:02:00.000Z'
export const T3 = '2026-08-13T12:03:00.000Z'

export type SeedCompanyOptions = {
  id: string
  name?: string
  domain?: string
  sequence?: number | null
  provider?: 'greenhouse' | 'ashby' | 'lever'
  sourceKey?: string
  anchor?: boolean
  borough?: NycBorough
  locationOverrides?: LocationOverride[]
  roleOverrides?: RoleOverride[]
}

type NormalizedSeedSourceConfig = CompanySourceConfig & {
  sourceUrl: string
  verifiedAt: string
}

function sourceConfig(options: SeedCompanyOptions): NormalizedSeedSourceConfig {
  const provider = options.provider ?? 'greenhouse'
  const sourceKey = options.sourceKey ?? `${options.id}-board`
  return {
    sourceUrl:
      provider === 'greenhouse'
        ? `https://boards.greenhouse.io/${sourceKey}`
        : provider === 'ashby'
          ? `https://jobs.ashbyhq.com/${sourceKey}`
          : `https://jobs.lever.co/${sourceKey}`,
    verifiedAt: '2026-08-13',
    locationOverrides: options.locationOverrides ?? [],
    roleOverrides: options.roleOverrides ?? [],
  }
}

export async function seedCompany(
  db: D1Database,
  options: SeedCompanyOptions,
): Promise<CompanySourceSnapshot> {
  const provider = options.provider ?? 'greenhouse'
  const sourceKey = options.sourceKey ?? `${options.id}-board`
  const domain = options.domain ?? `${options.id}.example`
  await db.batch([
    db
      .prepare(
        `INSERT INTO companies (
           id, display_name, canonical_domain, logo_json, status, first_seen_at,
           last_seen_at, created_by_adapter, merged_into_company_id, seed_sequence, revision
         ) VALUES (?, ?, ?, ?, 'active', ?, ?, ?, NULL, ?, 1)`,
      )
      .bind(
        options.id,
        options.name ?? `${options.id} Incorporated`,
        domain,
        JSON.stringify({ path: `/logos/${options.id}.png` }),
        T0,
        T0,
        provider,
        options.sequence ?? null,
      ),
    db
      .prepare(
        `INSERT INTO company_source_aliases (
           adapter_id, source_employer_id, company_id, observed_name,
           observed_domain, first_seen_at, last_seen_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        provider,
        sourceKey,
        options.id,
        options.name ?? `${options.id} Incorporated`,
        domain,
        T0,
        T0,
      ),
    db
      .prepare(
        `INSERT INTO company_sources (
           adapter_id, source_key, company_id, source_config_json, status,
           first_seen_at, last_seen_at, revision
         ) VALUES (?, ?, ?, ?, 'active', ?, ?, 1)`,
      )
      .bind(provider, sourceKey, options.id, JSON.stringify(sourceConfig(options)), T0, T0),
  ])

  if (options.anchor ?? true) {
    await db
      .prepare(
        `INSERT INTO company_anchors (
           company_id, kind, confidence_level, label, address, borough, latitude,
           longitude, evidence_json, source, reviewed_at
         ) VALUES (?, 'exact', 3, ?, ?, ?, ?, ?, ?, 'seed', '2026-08-13')`,
      )
      .bind(
        options.id,
        `${options.name ?? options.id} NYC office`,
        `${(options.sequence ?? 1) + 10} Broadway, New York, NY`,
        options.borough ?? 'manhattan',
        40.71 + (options.sequence ?? 1) / 1000,
        -74.01 - (options.sequence ?? 1) / 1000,
        JSON.stringify([{ url: `https://${domain}/office`, kind: 'office', verifiedAt: '2026-08-13' }]),
      )
      .run()
  }

  const snapshot = await readSourceSnapshot(db)
  const company = snapshot.companies.find((candidate) => candidate.id === options.id)
  if (company === undefined) throw new Error(`Seeded company not found: ${options.id}`)
  return company
}

export function boardId(company: CompanySourceSnapshot): string {
  switch (company.board.provider) {
    case 'greenhouse':
      return company.board.boardToken
    case 'ashby':
      return company.board.boardName
    case 'lever':
      return company.board.site
  }
}

export function job(company: CompanySourceSnapshot, suffix = 'job-1'): Job {
  return {
    id: `${company.board.provider}:${boardId(company)}:${suffix}`,
    companyId: company.id,
    title: `Software Engineer ${suffix}`,
    locationLabel: 'New York, NY',
    workplaceType: 'hybrid',
    source: company.board.provider,
    sourceUrl: `https://example.com/${company.id}/${suffix}`,
    publishedAt: '2026-08-13T10:00:00.000Z',
    capturedAt: '2026-08-13',
    borough: 'manhattan',
    locationRuleId: 'alias.manhattan',
    locationRuleVersion: 'test-location-v1',
  }
}

export function snapshot(company: CompanySourceSnapshot, jobs: readonly Job[]): BoardSnapshot {
  return {
    cacheKey: `${company.board.provider}:${boardId(company)}`,
    companyId: company.id,
    provider: company.board.provider,
    fetchedAt: T2,
    jobs: [...jobs],
  }
}

export function classified(value: Job): ClassifiedJob {
  return {
    job: value,
    decision: {
      eligible: true,
      roleFamily: 'engineering',
      ruleId: 'include.engineering',
      ruleVersion: ROLE_RULE_VERSION,
    },
  }
}
