import type {
  LocationOverride,
  RepresentativeRole,
  RoleOverride,
} from '../../src/data/company-seed/types'
import type { BoardConfig, NycBorough, RoleFamily } from '../../src/data/types'
import type { CompanySourceSnapshot } from './types'

export type SourceSnapshot = {
  companies: CompanySourceSnapshot[]
}

function text(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.length === 0) throw new Error(`${label} must be a string`)
  return value
}

function nullableText(value: unknown, label: string): string | null {
  if (value === null) return null
  return text(value, label)
}

function number(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${label} must be finite`)
  return value
}

function integer(value: unknown, label: string): number {
  const valueNumber = number(value, label)
  if (!Number.isSafeInteger(valueNumber)) throw new Error(`${label} must be an integer`)
  return valueNumber
}

function confidenceLevel(value: unknown, label: string): 1 | 2 | 3 {
  const level = integer(value, label)
  if (level !== 1 && level !== 2 && level !== 3) {
    throw new Error(`${label} must be 1, 2, or 3`)
  }
  return level
}

function json(value: unknown, label: string): unknown {
  return JSON.parse(text(value, label))
}

function stringArrayValue<T extends string>(
  value: unknown,
  label: string,
  allowed: readonly T[],
): T {
  if (typeof value !== 'string' || !allowed.includes(value as T)) {
    throw new Error(`${label} is invalid`)
  }
  return value as T
}

const BOROUGHS = [
  'manhattan',
  'brooklyn',
  'queens',
  'bronx',
  'staten-island',
] as const satisfies readonly NycBorough[]

const ROLE_FAMILIES = [
  'engineering',
  'data-ai',
  'infrastructure-sre-devops',
  'security',
  'it-qa',
  'product',
  'product-ux-design',
  'solutions-architecture-engineering',
  'technical-support',
] as const satisfies readonly RoleFamily[]

function boardConfig(provider: string, sourceKey: string): BoardConfig {
  if (provider === 'greenhouse') return { provider, boardToken: sourceKey }
  if (provider === 'ashby') return { provider, boardName: sourceKey }
  if (provider === 'lever') return { provider, site: sourceKey }
  throw new Error(`Unsupported source provider: ${provider}`)
}

function record(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${label} must be an object`)
  }
  return value as Record<string, unknown>
}

function optionalRecord(value: unknown, label: string): Record<string, unknown> | undefined {
  if (value === undefined) return undefined
  return record(value, label)
}

function dateOnly(value: unknown, label: string): string {
  const date = text(value, label)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`${label} must be a date`)
  return date
}

function locationOverrides(value: unknown): LocationOverride[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw new Error('sourceConfig.locationOverrides must be an array')
  return value.map((entry, index) => {
    const override = record(entry, `sourceConfig.locationOverrides[${index}]`)
    return {
      label: text(override.label, `sourceConfig.locationOverrides[${index}].label`),
      borough: stringArrayValue(
        override.borough,
        `sourceConfig.locationOverrides[${index}].borough`,
        BOROUGHS,
      ),
      reason: text(override.reason, `sourceConfig.locationOverrides[${index}].reason`),
      reviewedAt: dateOnly(
        override.reviewedAt,
        `sourceConfig.locationOverrides[${index}].reviewedAt`,
      ),
    }
  })
}

function roleOverrides(value: unknown): RoleOverride[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw new Error('sourceConfig.roleOverrides must be an array')
  return value.map((entry, index) => {
    const override = record(entry, `sourceConfig.roleOverrides[${index}]`)
    const base = {
      providerJobId: text(
        override.providerJobId,
        `sourceConfig.roleOverrides[${index}].providerJobId`,
      ),
      reason: text(override.reason, `sourceConfig.roleOverrides[${index}].reason`),
      reviewedAt: dateOnly(
        override.reviewedAt,
        `sourceConfig.roleOverrides[${index}].reviewedAt`,
      ),
    }
    if (override.decision === 'include') {
      return {
        ...base,
        decision: 'include',
        roleFamily: stringArrayValue(
          override.roleFamily,
          `sourceConfig.roleOverrides[${index}].roleFamily`,
          ROLE_FAMILIES,
        ),
      }
    }
    if (override.decision === 'exclude') return { ...base, decision: 'exclude' }
    throw new Error(`sourceConfig.roleOverrides[${index}].decision is invalid`)
  })
}

function representativeRole(value: unknown): RepresentativeRole | undefined {
  const role = optionalRecord(value, 'sourceConfig.representativeRole')
  if (role === undefined) return undefined
  return {
    providerJobId: text(role.providerJobId, 'sourceConfig.representativeRole.providerJobId'),
    title: text(role.title, 'sourceConfig.representativeRole.title'),
    location: text(role.location, 'sourceConfig.representativeRole.location'),
    url: text(role.url, 'sourceConfig.representativeRole.url'),
    roleFamily: stringArrayValue(
      role.roleFamily,
      'sourceConfig.representativeRole.roleFamily',
      ROLE_FAMILIES,
    ),
    ruleId: text(role.ruleId, 'sourceConfig.representativeRole.ruleId'),
    ruleVersion: text(role.ruleVersion, 'sourceConfig.representativeRole.ruleVersion'),
  }
}

function mapSource(row: Record<string, unknown>): CompanySourceSnapshot {
  const provider = text(row.adapter_id, 'company_sources.adapter_id')
  const sourceKey = text(row.source_key, 'company_sources.source_key')
  const config = record(
    json(row.source_config_json, 'company_sources.source_config_json'),
    'sourceConfig',
  )
  const logo = row.logo_json === null ? null : json(row.logo_json, 'companies.logo_json')
  const logoPath =
    typeof logo === 'object' && logo !== null && typeof (logo as { path?: unknown }).path === 'string'
      ? (logo as { path: string }).path
      : undefined
  const anchorKind = nullableText(row.anchor_kind, 'company_anchors.kind')
  const anchor =
    anchorKind === null
      ? undefined
      : {
          kind: 'exact' as const,
          confidenceLevel: confidenceLevel(row.anchor_confidence_level, 'company_anchors.confidence_level'),
          label: text(row.anchor_label, 'company_anchors.label'),
          address: text(row.anchor_address, 'company_anchors.address'),
          ...(row.anchor_borough === null
            ? {}
            : {
                borough: stringArrayValue(row.anchor_borough, 'company_anchors.borough', BOROUGHS),
                latitude: number(row.anchor_latitude, 'company_anchors.latitude'),
                longitude: number(row.anchor_longitude, 'company_anchors.longitude'),
              }),
          evidenceDate: text(row.anchor_reviewed_at, 'company_anchors.reviewed_at'),
        }

  return {
    sequence: integer(row.sequence, 'source sequence'),
    id: text(row.company_id, 'companies.id'),
    name: text(row.display_name, 'companies.display_name'),
    domain: text(row.canonical_domain, 'companies.canonical_domain'),
    ...(logoPath === undefined ? {} : { logo: { path: logoPath } }),
    companyRevision: integer(row.company_revision, 'companies.revision'),
    sourceRevision: integer(row.source_revision, 'company_sources.revision'),
    board: {
      ...boardConfig(provider, sourceKey),
      sourceUrl: text(config.sourceUrl, 'sourceConfig.sourceUrl'),
      verifiedAt: text(config.verifiedAt, 'sourceConfig.verifiedAt'),
    },
    representativeRole: representativeRole(config.representativeRole),
    locationOverrides: locationOverrides(config.locationOverrides),
    roleOverrides: roleOverrides(config.roleOverrides),
    ...(anchor === undefined ? {} : { anchor }),
  }
}

export async function readSourceSnapshot(db: D1Database): Promise<SourceSnapshot> {
  const rows = await db
    .prepare(
      `SELECT
         ROW_NUMBER() OVER (
           ORDER BY company.seed_sequence IS NULL, company.seed_sequence, company.id
         ) AS sequence,
         company.id AS company_id,
         company.display_name,
         company.canonical_domain,
         company.logo_json,
         company.seed_sequence,
         company.revision AS company_revision,
         source.adapter_id,
         source.source_key,
         source.source_config_json,
         source.revision AS source_revision,
         anchor.kind AS anchor_kind,
         anchor.confidence_level AS anchor_confidence_level,
         anchor.label AS anchor_label,
         anchor.address AS anchor_address,
         anchor.borough AS anchor_borough,
         anchor.latitude AS anchor_latitude,
         anchor.longitude AS anchor_longitude,
         anchor.reviewed_at AS anchor_reviewed_at
       FROM company_sources AS source
       JOIN companies AS company ON company.id = source.company_id
       LEFT JOIN company_anchors AS anchor ON anchor.company_id = company.id
       WHERE source.status = 'active'
         AND company.status = 'active'
       ORDER BY sequence`,
    )
    .all()
  const records = (rows.results ?? []) as Record<string, unknown>[]
  return {
    companies: records.map((row) => mapSource(row)),
  }
}

export async function getSourceSnapshotCompany(
  db: D1Database,
  companyId: string,
): Promise<CompanySourceSnapshot | null> {
  const snapshot = await readSourceSnapshot(db)
  return snapshot.companies.find((company) => company.id === companyId) ?? null
}
