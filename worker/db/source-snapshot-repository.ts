import type {
  LocationOverride,
  RepresentativeRole,
  RoleOverride,
} from '../../src/data/company-seed/types'
import type { BoardConfig, CompanyOffice, NycBorough, RoleFamily } from '../../src/data/types'
import type { CompanySourceSnapshot } from './types'
import { z } from 'zod'

export type SourceSnapshot = {
  companies: CompanySourceSnapshot[]
}

const SOURCE_SNAPSHOT_ROW_SCHEMA = z.object({
  sequence: z.number(),
  company_id: z.string(),
  display_name: z.string(),
  canonical_domain: z.string(),
  logo_json: z.string().nullable(),
  company_revision: z.number(),
  adapter_id: z.string(),
  source_key: z.string(),
  source_config_json: z.string(),
  source_revision: z.number(),
  anchor_kind: z.string().nullable(),
  anchor_confidence_level: z.number().nullable(),
  anchor_label: z.string().nullable(),
  anchor_address: z.string().nullable(),
  anchor_borough: z.string().nullable(),
  anchor_latitude: z.number().nullable(),
  anchor_longitude: z.number().nullable(),
  anchor_reviewed_at: z.string().nullable(),
})
type SourceSnapshotRow = z.infer<typeof SOURCE_SNAPSHOT_ROW_SCHEMA>

type JsonValue = string | number | boolean | null | JsonArray | JsonObject
type JsonArray = readonly JsonValue[]
type JsonObject = {
  readonly [key: string]: JsonValue | undefined
}
type SourceAnchor = NonNullable<CompanySourceSnapshot['anchor']>
type PlacedSourceAnchor = CompanyOffice

function isString(value: JsonValue | undefined): value is string {
  return typeof value === 'string'
}

function isJsonObject(value: JsonValue): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value: string, label: string): string {
  if (value.length === 0) throw new Error(`${label} must be a string`)
  return value
}

function nullableText(value: string | null, label: string): string | null {
  if (value === null) return null
  return text(value, label)
}

function requiredText(value: string | null, label: string): string {
  if (value === null) throw new Error(`${label} must be a string`)
  return text(value, label)
}

function jsonText(value: JsonValue | undefined, label: string): string {
  if (!isString(value) || value.length === 0) throw new Error(`${label} must be a string`)
  return value
}

function number(value: number, label: string): number {
  if (!Number.isFinite(value)) throw new Error(`${label} must be finite`)
  return value
}

function requiredNumber(value: number | null, label: string): number {
  if (value === null) throw new Error(`${label} must be finite`)
  return number(value, label)
}

function integer(value: number, label: string): number {
  const valueNumber = number(value, label)
  if (!Number.isSafeInteger(valueNumber)) throw new Error(`${label} must be an integer`)
  return valueNumber
}

function confidenceLevel(value: number | null, label: string): 1 | 2 | 3 {
  if (value === null) throw new Error(`${label} must be finite`)
  const level = integer(value, label)
  if (level !== 1 && level !== 2 && level !== 3) {
    throw new Error(`${label} must be 1, 2, or 3`)
  }
  return level
}

function json(value: string, label: string): JsonValue {
  return JSON.parse(text(value, label))
}

function jsonRecord(value: JsonValue, label: string): JsonObject {
  if (!isJsonObject(value)) throw new Error(`${label} must be an object`)
  return value
}

function optionalJsonRecord(value: JsonValue | undefined, label: string): JsonObject | undefined {
  if (value === undefined) return undefined
  return jsonRecord(value, label)
}

function isAllowedValue<T extends string>(value: string, allowed: readonly T[]): value is T {
  return allowed.some((candidate) => candidate === value)
}

function enumValue<T extends string>(value: string, label: string, allowed: readonly T[]): T {
  if (!isAllowedValue(value, allowed)) throw new Error(`${label} is invalid`)
  return value
}

function jsonEnumValue<T extends string>(
  value: JsonValue | undefined,
  label: string,
  allowed: readonly T[],
): T {
  if (!isString(value)) throw new Error(`${label} is invalid`)
  return enumValue(value, label, allowed)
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

function dateOnly(value: JsonValue | undefined, label: string): string {
  const date = jsonText(value, label)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`${label} must be a date`)
  return date
}

function locationOverrides(value: JsonValue | undefined): LocationOverride[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw new Error('sourceConfig.locationOverrides must be an array')
  return value.map((entry, index) => {
    const override = jsonRecord(entry, `sourceConfig.locationOverrides[${index}]`)
    return {
      label: jsonText(override.label, `sourceConfig.locationOverrides[${index}].label`),
      borough: jsonEnumValue(
        override.borough,
        `sourceConfig.locationOverrides[${index}].borough`,
        BOROUGHS,
      ),
      reason: jsonText(override.reason, `sourceConfig.locationOverrides[${index}].reason`),
      reviewedAt: dateOnly(
        override.reviewedAt,
        `sourceConfig.locationOverrides[${index}].reviewedAt`,
      ),
    }
  })
}

function roleOverrides(value: JsonValue | undefined): RoleOverride[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw new Error('sourceConfig.roleOverrides must be an array')
  return value.map((entry, index) => {
    const override = jsonRecord(entry, `sourceConfig.roleOverrides[${index}]`)
    const base = {
      providerJobId: jsonText(
        override.providerJobId,
        `sourceConfig.roleOverrides[${index}].providerJobId`,
      ),
      reason: jsonText(override.reason, `sourceConfig.roleOverrides[${index}].reason`),
      reviewedAt: dateOnly(
        override.reviewedAt,
        `sourceConfig.roleOverrides[${index}].reviewedAt`,
      ),
    }
    if (override.decision === 'include') {
      return {
        ...base,
        decision: 'include',
        roleFamily: jsonEnumValue(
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

function representativeRole(value: JsonValue | undefined): RepresentativeRole | undefined {
  const role = optionalJsonRecord(value, 'sourceConfig.representativeRole')
  if (role === undefined) return undefined
  return {
    providerJobId: jsonText(role.providerJobId, 'sourceConfig.representativeRole.providerJobId'),
    title: jsonText(role.title, 'sourceConfig.representativeRole.title'),
    location: jsonText(role.location, 'sourceConfig.representativeRole.location'),
    url: jsonText(role.url, 'sourceConfig.representativeRole.url'),
    roleFamily: jsonEnumValue(
      role.roleFamily,
      'sourceConfig.representativeRole.roleFamily',
      ROLE_FAMILIES,
    ),
    ruleId: jsonText(role.ruleId, 'sourceConfig.representativeRole.ruleId'),
    ruleVersion: jsonText(role.ruleVersion, 'sourceConfig.representativeRole.ruleVersion'),
  }
}

function logoPath(row: SourceSnapshotRow): string | undefined {
  if (row.logo_json === null) return undefined
  const logo = json(row.logo_json, 'companies.logo_json')
  if (!isJsonObject(logo)) return undefined
  return isString(logo.path) ? logo.path : undefined
}

function anchor(row: SourceSnapshotRow): SourceAnchor | undefined {
  const anchorKind = nullableText(row.anchor_kind, 'company_anchors.kind')
  if (anchorKind === null) return undefined

  const base = {
    kind: 'exact',
    confidenceLevel: confidenceLevel(row.anchor_confidence_level, 'company_anchors.confidence_level'),
    label: requiredText(row.anchor_label, 'company_anchors.label'),
    address: requiredText(row.anchor_address, 'company_anchors.address'),
    evidenceDate: requiredText(row.anchor_reviewed_at, 'company_anchors.reviewed_at'),
  } satisfies SourceAnchor

  if (row.anchor_borough === null) return base
  const placed = {
    ...base,
    borough: enumValue(row.anchor_borough, 'company_anchors.borough', BOROUGHS),
    latitude: requiredNumber(row.anchor_latitude, 'company_anchors.latitude'),
    longitude: requiredNumber(row.anchor_longitude, 'company_anchors.longitude'),
  } satisfies PlacedSourceAnchor
  return placed
}

function mapSource(value: SourceSnapshotRow): CompanySourceSnapshot {
  const row = SOURCE_SNAPSHOT_ROW_SCHEMA.parse(value)
  const provider = text(row.adapter_id, 'company_sources.adapter_id')
  const sourceKey = text(row.source_key, 'company_sources.source_key')
  const config = jsonRecord(
    json(row.source_config_json, 'company_sources.source_config_json'),
    'sourceConfig',
  )
  const path = logoPath(row)
  const sourceAnchor = anchor(row)

  const source = {
    sequence: integer(row.sequence, 'source sequence'),
    id: text(row.company_id, 'companies.id'),
    name: text(row.display_name, 'companies.display_name'),
    domain: text(row.canonical_domain, 'companies.canonical_domain'),
    companyRevision: integer(row.company_revision, 'companies.revision'),
    sourceRevision: integer(row.source_revision, 'company_sources.revision'),
    board: {
      ...boardConfig(provider, sourceKey),
      sourceUrl: jsonText(config.sourceUrl, 'sourceConfig.sourceUrl'),
      verifiedAt: jsonText(config.verifiedAt, 'sourceConfig.verifiedAt'),
    },
    representativeRole: representativeRole(config.representativeRole),
    locationOverrides: locationOverrides(config.locationOverrides),
    roleOverrides: roleOverrides(config.roleOverrides),
  } satisfies CompanySourceSnapshot

  if (path !== undefined && sourceAnchor !== undefined) return { ...source, logo: { path }, anchor: sourceAnchor }
  if (path !== undefined) return { ...source, logo: { path } }
  if (sourceAnchor !== undefined) return { ...source, anchor: sourceAnchor }
  return source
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
    .all<SourceSnapshotRow>()
  const records = rows.results ?? []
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
