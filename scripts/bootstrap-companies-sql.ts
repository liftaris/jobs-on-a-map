import { assertCompanySeedArtifact } from '../src/data/company-seed/validation'
import type {
  CompanySeedArtifact,
  ExactSeedAnchor,
  SeedCompany,
  SeedCompanySource,
} from '../src/data/company-seed/types'
import type { JsonRecord, ParsedJson } from '../src/data/types'

const MAX_BOOTSTRAP_COMPANIES = 300

function isNumber(value: ParsedJson): value is number {
  return typeof value === 'number'
}

function isString(value: ParsedJson): value is string {
  return typeof value === 'string'
}

function sql(value: ParsedJson): string {
  if (value === null) return 'NULL'
  if (isNumber(value)) return String(value)
  const text = isString(value) ? value : JSON.stringify(value)
  if (text === undefined) throw new Error('SQL value must be JSON serializable')
  return `'${text.replaceAll("'", "''")}'`
}

function timestamp(date: string): string {
  return `${date}T00:00:00.000Z`
}

function sourceConfig(source: SeedCompanySource): JsonRecord {
  const config: JsonRecord = {
    seed: true,
    provider: source.provider,
    boardId: source.sourceKey,
    sourceUrl: source.sourceUrl,
    verifiedAt: source.verifiedAt,
  }

  if (source.config.representativeRole !== undefined) {
    config.representativeRole = { ...source.config.representativeRole }
  }
  if (source.config.locationOverrides !== undefined) {
    config.locationOverrides = source.config.locationOverrides.map((override) => ({ ...override }))
  }
  if (source.config.roleOverrides !== undefined) {
    config.roleOverrides = source.config.roleOverrides.map((override) => {
      const value: JsonRecord = {
        providerJobId: override.providerJobId,
        decision: override.decision,
        reason: override.reason,
        reviewedAt: override.reviewedAt,
      }
      if (override.decision === 'include') value.roleFamily = override.roleFamily
      return value
    })
  }

  return config
}

function confidenceLevel(confidence: ExactSeedAnchor['confidence']): 1 | 2 | 3 {
  if (confidence === 'likely') return 1
  if (confidence === 'corroborated') return 2
  return 3
}

function companyRow(company: SeedCompany, seed: CompanySeedArtifact): JsonRecord {
  const firstSeenAt = timestamp(company.sources[0]?.verifiedAt ?? seed.generatedOn)
  const logo: JsonRecord | null = company.logo === undefined
    ? null
    : { ...company.logo }
  return {
    id: company.id,
    displayName: company.name,
    canonicalDomain: company.domain,
    logo,
    firstSeenAt,
    lastSeenAt: firstSeenAt,
    createdByAdapter: company.sources[0]?.provider ?? 'seed',
    seedSequence: company.sequence,
  }
}

export function buildCompanyBootstrapSql(data: ParsedJson): string {
  const seed = assertCompanySeedArtifact(data)
  if (seed.companies.length > MAX_BOOTSTRAP_COMPANIES) {
    throw new Error(`Company seed exceeds maximum count of ${MAX_BOOTSTRAP_COMPANIES}`)
  }

  const companies = seed.companies.map((company) => companyRow(company, seed))
  const aliases = seed.companies.flatMap((company) =>
    company.aliases.map((alias) => ({
      ...alias,
      companyId: company.id,
      firstSeenAt: timestamp(company.sources[0]?.verifiedAt ?? seed.generatedOn),
      lastSeenAt: timestamp(company.sources[0]?.verifiedAt ?? seed.generatedOn),
    })),
  )
  const sources = seed.companies.flatMap((company) =>
    company.sources.map((source) => ({
      companyId: company.id,
      adapterId: source.provider,
      sourceKey: source.sourceKey,
      sourceConfig: sourceConfig(source),
      firstSeenAt: timestamp(source.verifiedAt),
      lastSeenAt: timestamp(source.verifiedAt),
    })),
  )
  const anchors = seed.companies.flatMap((company) =>
    company.anchor
      ? [{
          companyId: company.id,
          ...company.anchor,
          confidenceLevel: confidenceLevel(company.anchor.confidence),
          source: 'seed',
        }]
      : [],
  )
  const activeCompanyIds = seed.companies.map(({ id }) => id)
  const sourceKeys = sources.map(({ adapterId, sourceKey }) => ({ adapterId, sourceKey }))
  const anchoredCompanyIds = anchors.map(({ companyId }) => companyId)

  return `PRAGMA foreign_keys = ON;

INSERT INTO companies (
  id, display_name, canonical_domain, logo_json, status, first_seen_at,
  last_seen_at, created_by_adapter, merged_into_company_id, seed_sequence, revision
)
SELECT
  json_extract(value, '$.id'),
  json_extract(value, '$.displayName'),
  json_extract(value, '$.canonicalDomain'),
  json_extract(value, '$.logo'),
  'active',
  json_extract(value, '$.firstSeenAt'),
  json_extract(value, '$.lastSeenAt'),
  json_extract(value, '$.createdByAdapter'),
  NULL,
  json_extract(value, '$.seedSequence'),
  1
FROM json_each(${sql(companies)})
WHERE true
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

UPDATE companies
SET seed_sequence = NULL,
    revision = revision + 1
WHERE seed_sequence IS NOT NULL
  AND id NOT IN (SELECT value FROM json_each(${sql(activeCompanyIds)}));

INSERT INTO company_source_aliases (
  adapter_id, source_employer_id, company_id, observed_name, observed_domain,
  first_seen_at, last_seen_at
)
SELECT
  json_extract(value, '$.adapterId'),
  json_extract(value, '$.sourceEmployerId'),
  json_extract(value, '$.companyId'),
  json_extract(value, '$.observedName'),
  json_extract(value, '$.observedDomain'),
  json_extract(value, '$.firstSeenAt'),
  json_extract(value, '$.lastSeenAt')
FROM json_each(${sql(aliases)})
WHERE true
ON CONFLICT(adapter_id, source_employer_id) DO UPDATE SET
  observed_name = excluded.observed_name,
  observed_domain = excluded.observed_domain,
  last_seen_at = CASE WHEN company_source_aliases.last_seen_at < excluded.last_seen_at
    THEN excluded.last_seen_at ELSE company_source_aliases.last_seen_at END
WHERE company_source_aliases.company_id = excluded.company_id;

INSERT INTO company_sources (
  adapter_id, source_key, company_id, source_config_json, status,
  first_seen_at, last_seen_at
)
SELECT
  json_extract(value, '$.adapterId'),
  json_extract(value, '$.sourceKey'),
  json_extract(value, '$.companyId'),
  json(json_extract(value, '$.sourceConfig')),
  'active',
  json_extract(value, '$.firstSeenAt'),
  json_extract(value, '$.lastSeenAt')
FROM json_each(${sql(sources)})
WHERE true
ON CONFLICT(adapter_id, source_key) DO UPDATE SET
  company_id = excluded.company_id,
  source_config_json = excluded.source_config_json,
  status = 'active',
  last_seen_at = CASE WHEN company_sources.last_seen_at < excluded.last_seen_at
    THEN excluded.last_seen_at ELSE company_sources.last_seen_at END;

UPDATE company_sources
SET status = 'disabled'
WHERE json_extract(source_config_json, '$.seed') = 1
  AND NOT EXISTS (
  SELECT 1
  FROM json_each(${sql(sourceKeys)}) AS seed_source
  WHERE json_extract(seed_source.value, '$.adapterId') = company_sources.adapter_id
    AND json_extract(seed_source.value, '$.sourceKey') = company_sources.source_key
);

DELETE FROM company_anchors
WHERE source = 'seed'
  AND company_id NOT IN (SELECT value FROM json_each(${sql(anchoredCompanyIds)}));

INSERT INTO company_anchors (
  company_id, kind, confidence_level, label, address, borough, latitude, longitude,
  evidence_json, source, reviewed_at
)
SELECT
  json_extract(value, '$.companyId'),
  'exact',
  json_extract(value, '$.confidenceLevel'),
  json_extract(value, '$.label'),
  json_extract(value, '$.address'),
  json_extract(value, '$.borough'),
  json_extract(value, '$.latitude'),
  json_extract(value, '$.longitude'),
  json(json_extract(value, '$.evidence')),
  'seed',
  json_extract(value, '$.reviewedAt')
FROM json_each(${sql(anchors)})
WHERE true
ON CONFLICT(company_id) DO UPDATE SET
  kind = excluded.kind,
  confidence_level = excluded.confidence_level,
  label = excluded.label,
  address = excluded.address,
  borough = excluded.borough,
  latitude = excluded.latitude,
  longitude = excluded.longitude,
  evidence_json = excluded.evidence_json,
  source = excluded.source,
  reviewed_at = excluded.reviewed_at
WHERE company_anchors.source = 'seed';
`
}
