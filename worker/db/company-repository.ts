import type {
  CompanyAnchor,
  CompanySource,
  CompanySourceAlias,
  CompanySourceConfig,
  CompanySourceStatus,
  RuntimeCompany,
  RuntimeCompanyStatus,
} from './types'
import { z } from 'zod'

const DOMAIN_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const IPV4_LITERAL = /^(?:[0-9]{1,3}\.){3}[0-9]{1,3}$/
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/
const BLOCKED_FINAL_LABELS = new Set(['internal', 'invalid', 'local', 'localhost', 'test'])
const COMPANY_STATUSES = new Set<RuntimeCompanyStatus>(['active', 'merged', 'suppressed'])
const SOURCE_STATUSES = new Set<CompanySourceStatus>(['active', 'disabled'])
const ANCHOR_KINDS = new Set<CompanyAnchor['kind']>(['exact'])
const BOROUGHS = new Set<NonNullable<CompanyAnchor['borough']>>([
  'manhattan',
  'brooklyn',
  'queens',
  'bronx',
  'staten-island',
])
const COMPANY_MERGE_HOP_LIMIT = 3
const JSON_VALUE_SCHEMA = z.json()
const COMPANY_SOURCE_CONFIG_SCHEMA = z.record(z.string(), JSON_VALUE_SCHEMA)

export type ResolveRuntimeCompanyInput = {
  adapterId: string
  sourceEmployerId: string
  observedName: string
  observedDomain: string | null
  observedAt: string
}

export type ResolveRuntimeCompanyResult = {
  company: RuntimeCompany
  created: boolean
  aliasCreated: boolean
}

export type UpsertCompanySourceInput = {
  companyId: string
  adapterId: string
  sourceKey: string
  sourceConfig: CompanySourceConfig
  observedAt: string
  status?: CompanySourceStatus
}

export type MergeRuntimeCompaniesInput = {
  sourceCompanyId: string
  targetCompanyId: string
  expectedSourceRevision: number
  expectedTargetRevision: number
  mergedAt: string
}

export type MergeRuntimeCompaniesResult =
  | { status: 'merged'; company: RuntimeCompany }
  | { status: 'rejected'; reason: 'invalid-target' | 'stale-or-invalid' }

export type CompanyStatusUpdateResult =
  | { status: 'updated'; company: RuntimeCompany }
  | { status: 'rejected'; reason: 'stale-or-invalid' }

const COMPANY_ROW_SCHEMA = z.object({
  id: z.string(),
  display_name: z.string(),
  canonical_domain: z.string().nullable(),
  logo_json: z.string().nullable(),
  status: z.enum(['active', 'merged', 'suppressed']),
  first_seen_at: z.string(),
  last_seen_at: z.string(),
  created_by_adapter: z.string(),
  merged_into_company_id: z.string().nullable(),
  seed_sequence: z.number().nullable(),
  revision: z.number(),
})
type CompanyRow = z.infer<typeof COMPANY_ROW_SCHEMA>

const COMPANY_SOURCE_ALIAS_ROW_SCHEMA = z.object({
  adapter_id: z.string(),
  source_employer_id: z.string(),
  company_id: z.string(),
  observed_name: z.string(),
  observed_domain: z.string().nullable(),
  first_seen_at: z.string(),
  last_seen_at: z.string(),
})
type CompanySourceAliasRow = z.infer<typeof COMPANY_SOURCE_ALIAS_ROW_SCHEMA>

const COMPANY_SOURCE_ROW_SCHEMA = z.object({
  company_id: z.string(),
  adapter_id: z.string(),
  source_key: z.string(),
  source_config_json: z.string(),
  status: z.enum(['active', 'disabled']),
  first_seen_at: z.string(),
  last_seen_at: z.string(),
})
type CompanySourceRow = z.infer<typeof COMPANY_SOURCE_ROW_SCHEMA>

const COMPANY_ANCHOR_ROW_SCHEMA = z.object({
  company_id: z.string(),
  kind: z.literal('exact'),
  confidence_level: z.number(),
  label: z.string(),
  address: z.string(),
  borough: z.enum(['manhattan', 'brooklyn', 'queens', 'bronx', 'staten-island']).nullable(),
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
  evidence_json: z.string(),
  source: z.enum(['seed', 'manual', 'research']),
  reviewed_at: z.string(),
})
type CompanyAnchorRow = z.infer<typeof COMPANY_ANCHOR_ROW_SCHEMA>

function boundedText(value: string, label: string, maximum: number): string {
  if (value.length === 0 || value.length > maximum || value.trim() !== value) {
    throw new Error(`${label} must be a bounded non-empty string`)
  }
  return value
}

function integer(value: number, label: string): number {
  if (!Number.isSafeInteger(value)) {
    throw new Error(`${label} must be a safe integer`)
  }
  return value
}

function nullableInteger(value: number | null, label: string): number | null {
  if (value === null) return null
  return integer(value, label)
}

function number(value: number, label: string): number {
  if (!Number.isFinite(value)) {
    throw new Error(`${label} must be finite`)
  }
  return value
}

function nullableNumber(value: number | null, label: string): number | null {
  if (value === null) return null
  return number(value, label)
}

function confidenceLevel(value: number, label: string): 1 | 2 | 3 {
  if (value !== 1 && value !== 2 && value !== 3) {
    throw new Error(`${label} must be 1, 2, or 3`)
  }
  return value
}

function companyStatus(value: RuntimeCompanyStatus): RuntimeCompanyStatus {
  if (!COMPANY_STATUSES.has(value)) throw new Error('companies.status is invalid')
  return value
}

function sourceStatus(value: CompanySourceStatus): CompanySourceStatus {
  if (!SOURCE_STATUSES.has(value)) throw new Error('company_sources.status is invalid')
  return value
}

function anchorKind(value: CompanyAnchor['kind']): CompanyAnchor['kind'] {
  if (!ANCHOR_KINDS.has(value)) throw new Error('company_anchors.kind is invalid')
  return value
}

function anchorBorough(value: CompanyAnchor['borough']): CompanyAnchor['borough'] {
  if (value === null) return null
  if (!BOROUGHS.has(value)) throw new Error('company_anchors.borough is invalid')
  return value
}

function anchorSource(value: CompanyAnchor['source']): CompanyAnchor['source'] {
  if (value !== 'seed' && value !== 'manual' && value !== 'research') {
    throw new Error('company_anchors.source is invalid')
  }
  return value
}

function parsedJson(value: string, label: string): z.infer<typeof JSON_VALUE_SCHEMA> {
  try {
    return JSON_VALUE_SCHEMA.parse(JSON.parse(value))
  } catch {
    throw new Error(`${label} must contain valid JSON`)
  }
}

function companySourceConfig(value: CompanySourceConfig, label: string): CompanySourceConfig {
  const parsed = COMPANY_SOURCE_CONFIG_SCHEMA.safeParse(value)
  if (!parsed.success) throw new Error(`${label} must be an object containing JSON values`)
  return parsed.data
}

function parsedCompanySourceConfig(value: string, label: string): CompanySourceConfig {
  try {
    return COMPANY_SOURCE_CONFIG_SCHEMA.parse(JSON.parse(value))
  } catch {
    throw new Error(`${label} must contain a JSON object`)
  }
}

function timestamp(value: string, label: string): string {
  if (!ISO_UTC.test(value) || Number.isNaN(Date.parse(value))) {
    throw new Error(`${label} must be an ISO UTC timestamp`)
  }
  return value
}

function revision(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error(`${label} must be a positive safe integer`)
  }
  return value
}

export function validateCanonicalCompanyDomain(value: string): string {
  if (
    value.length < 3 ||
    value.length > 253 ||
    value !== value.trim() ||
    value !== value.toLowerCase()
  ) {
    throw new Error('Company domain must be a canonical registrable domain')
  }
  const labels = value.split('.')
  const finalLabel = labels.at(-1)
  if (
    labels.length < 2 ||
    finalLabel === undefined ||
    BLOCKED_FINAL_LABELS.has(finalLabel) ||
    labels.some((label) => !DOMAIN_LABEL.test(label))
  ) {
    throw new Error('Company domain must be a canonical registrable domain')
  }

  let normalizedHostname: string
  try {
    normalizedHostname = new URL(`http://${value}/`).hostname
  } catch {
    throw new Error('Company domain must be a canonical registrable domain')
  }
  if (
    normalizedHostname !== value ||
    IPV4_LITERAL.test(normalizedHostname) ||
    /^\d+$/.test(finalLabel)
  ) {
    throw new Error('Company domain must be a canonical registrable domain')
  }
  return value
}

function mapCompany(value: CompanyRow): RuntimeCompany {
  const row = COMPANY_ROW_SCHEMA.parse(value)
  return {
    id: row.id,
    displayName: row.display_name,
    canonicalDomain: row.canonical_domain,
    logo: row.logo_json === null ? null : parsedJson(row.logo_json, 'companies.logo_json'),
    status: companyStatus(row.status),
    firstSeenAt: row.first_seen_at,
    lastSeenAt: row.last_seen_at,
    createdByAdapter: row.created_by_adapter,
    mergedIntoCompanyId: row.merged_into_company_id,
    seedSequence: nullableInteger(row.seed_sequence, 'companies.seed_sequence'),
    revision: integer(row.revision, 'companies.revision'),
  }
}

function mapAlias(value: CompanySourceAliasRow): CompanySourceAlias {
  const row = COMPANY_SOURCE_ALIAS_ROW_SCHEMA.parse(value)
  return {
    adapterId: row.adapter_id,
    sourceEmployerId: row.source_employer_id,
    companyId: row.company_id,
    observedName: row.observed_name,
    observedDomain: row.observed_domain,
    firstSeenAt: row.first_seen_at,
    lastSeenAt: row.last_seen_at,
  }
}

function mapSource(value: CompanySourceRow): CompanySource {
  const row = COMPANY_SOURCE_ROW_SCHEMA.parse(value)
  return {
    companyId: row.company_id,
    adapterId: row.adapter_id,
    sourceKey: row.source_key,
    sourceConfig: parsedCompanySourceConfig(row.source_config_json, 'company_sources.source_config_json'),
    status: sourceStatus(row.status),
    firstSeenAt: row.first_seen_at,
    lastSeenAt: row.last_seen_at,
  }
}

function mapAnchor(value: CompanyAnchorRow): CompanyAnchor {
  const row = COMPANY_ANCHOR_ROW_SCHEMA.parse(value)
  return {
    companyId: row.company_id,
    kind: anchorKind(row.kind),
    confidenceLevel: confidenceLevel(row.confidence_level, 'company_anchors.confidence_level'),
    label: row.label,
    address: row.address,
    borough: anchorBorough(row.borough),
    latitude: nullableNumber(row.latitude, 'company_anchors.latitude'),
    longitude: nullableNumber(row.longitude, 'company_anchors.longitude'),
    evidence: parsedJson(row.evidence_json, 'company_anchors.evidence_json'),
    source: anchorSource(row.source),
    reviewedAt: row.reviewed_at,
  }
}

async function readAliasCompany(
  db: D1Database,
  adapterId: string,
  sourceEmployerId: string,
): Promise<RuntimeCompany | null> {
  const value = await db
    .prepare(
      `SELECT company.*
       FROM company_source_aliases AS alias
       JOIN companies AS company ON company.id = alias.company_id
       WHERE alias.adapter_id = ? AND alias.source_employer_id = ?`,
    )
    .bind(adapterId, sourceEmployerId)
    .first<CompanyRow>()
  return value === null ? null : mapCompany(value)
}

async function followCompanyMergeChain(
  db: D1Database,
  company: RuntimeCompany,
  hopsRemaining: number,
  limitMessage: string,
): Promise<{ company: RuntimeCompany; hopsRemaining: number }> {
  let current = company
  let remaining = hopsRemaining
  while (current.status === 'merged') {
    if (remaining <= 0) throw new Error(limitMessage)
    if (current.mergedIntoCompanyId === null) {
      throw new Error('Merged company target is missing')
    }
    const target = await getRuntimeCompany(db, current.mergedIntoCompanyId)
    if (target === null) throw new Error('Company merge target is missing')
    current = target
    remaining -= 1
  }
  return { company: current, hopsRemaining: remaining }
}

async function readCompanyByDomain(
  db: D1Database,
  canonicalDomain: string,
): Promise<RuntimeCompany | null> {
  const value = await db
    .prepare(
      `SELECT * FROM companies WHERE canonical_domain = ?`,
    )
    .bind(canonicalDomain)
    .first<CompanyRow>()
  if (value === null) return null
  return (await followCompanyMergeChain(
    db,
    mapCompany(value),
    COMPANY_MERGE_HOP_LIMIT,
    'Company merge chain exceeded the domain resolution limit',
  )).company
}

async function updateAliasObservation(
  db: D1Database,
  company: RuntimeCompany,
  input: ResolveRuntimeCompanyInput,
  mergeRetriesRemaining = COMPANY_MERGE_HOP_LIMIT,
): Promise<RuntimeCompany> {
  const results = await db.batch([
    db.prepare(
      `UPDATE company_source_aliases
       SET observed_name = ?, observed_domain = ?,
           last_seen_at = CASE WHEN last_seen_at < ? THEN ? ELSE last_seen_at END
       WHERE adapter_id = ? AND source_employer_id = ? AND company_id = ?`,
    ).bind(
      input.observedName,
      input.observedDomain,
      input.observedAt,
      input.observedAt,
      input.adapterId,
      input.sourceEmployerId,
      company.id,
    ),
    db.prepare(
      `UPDATE companies
       SET last_seen_at = ?, revision = revision + 1
       WHERE id = ? AND status <> 'merged' AND last_seen_at < ?`,
    ).bind(input.observedAt, company.id, input.observedAt),
  ])

  const currentAliasOwner = await readAliasCompany(db, input.adapterId, input.sourceEmployerId)
  if (currentAliasOwner === null) {
    throw new Error('Company source alias points to an unavailable company')
  }
  const resolvedOwner = await followCompanyMergeChain(
    db,
    currentAliasOwner,
    mergeRetriesRemaining,
    'Company merge chain exceeded the alias retry limit',
  )
  const aliasUpdate = results[0]
  if (
    aliasUpdate?.success &&
    aliasUpdate.meta.changes >= 1 &&
    resolvedOwner.company.id === company.id
  ) {
    return resolvedOwner.company
  }
  if (resolvedOwner.hopsRemaining <= 0) {
    throw new Error('Company merge chain exceeded the alias retry limit')
  }
  return updateAliasObservation(
    db,
    resolvedOwner.company,
    input,
    resolvedOwner.hopsRemaining - 1,
  )
}

async function attachAlias(
  db: D1Database,
  company: RuntimeCompany,
  input: ResolveRuntimeCompanyInput,
  mergeRetriesRemaining = COMPANY_MERGE_HOP_LIMIT,
): Promise<ResolveRuntimeCompanyResult> {
  const retryMergeTarget = async (): Promise<ResolveRuntimeCompanyResult> => {
    if (mergeRetriesRemaining <= 0) {
      throw new Error('Company merge chain exceeded the alias retry limit')
    }
    const source = await getRuntimeCompany(db, company.id)
    if (source?.status !== 'merged' || source.mergedIntoCompanyId === null) {
      throw new Error('Resolved company became unavailable while adding its alias')
    }
    const target = await getRuntimeCompany(db, source.mergedIntoCompanyId)
    if (target === null) throw new Error('Company merge target is missing')
    return attachAlias(db, target, input, mergeRetriesRemaining - 1)
  }

  let results: D1Result[]
  try {
    results = await db.batch([
      db.prepare(
        `INSERT INTO company_source_aliases (
           adapter_id, source_employer_id, company_id, observed_name, observed_domain,
           first_seen_at, last_seen_at
         )
         SELECT ?, ?, company.id, ?, ?, ?, ?
         FROM companies AS company
         WHERE company.id = ? AND company.status <> 'merged'`,
      ).bind(
        input.adapterId,
        input.sourceEmployerId,
        input.observedName,
        input.observedDomain,
        input.observedAt,
        input.observedAt,
        company.id,
      ),
      db.prepare(
        `UPDATE companies
         SET last_seen_at = ?, revision = revision + 1
         WHERE id = ? AND status <> 'merged' AND last_seen_at < ?`,
      ).bind(input.observedAt, company.id, input.observedAt),
    ])
  } catch (error) {
    const aliasCompany = await readAliasCompany(db, input.adapterId, input.sourceEmployerId)
    if (aliasCompany !== null) {
      return {
        company: await updateAliasObservation(db, aliasCompany, input),
        created: false,
        aliasCreated: false,
      }
    }
    const source = await getRuntimeCompany(db, company.id)
    if (source?.status === 'merged') return retryMergeTarget()
    throw error
  }
  const aliasInsert = results[0]
  if (!aliasInsert?.success || aliasInsert.meta.changes < 1) return retryMergeTarget()
  const current = await getRuntimeCompany(db, company.id)
  if (current === null) throw new Error('Resolved company disappeared while adding its alias')
  if (current.status === 'merged') return retryMergeTarget()
  return { company: current, created: false, aliasCreated: true }
}

export async function getRuntimeCompany(
  db: D1Database,
  companyId: string,
): Promise<RuntimeCompany | null> {
  boundedText(companyId, 'companyId', 128)
  const value = await db.prepare('SELECT * FROM companies WHERE id = ?').bind(companyId).first<CompanyRow>()
  return value === null ? null : mapCompany(value)
}

export async function listCompanySourceAliases(
  db: D1Database,
  companyId: string,
): Promise<CompanySourceAlias[]> {
  boundedText(companyId, 'companyId', 128)
  const result = await db
    .prepare(
      `SELECT * FROM company_source_aliases
       WHERE company_id = ?
       ORDER BY adapter_id, source_employer_id`,
    )
    .bind(companyId)
    .all<CompanySourceAliasRow>()
  return result.results.map(mapAlias)
}

export async function getCompanySource(
  db: D1Database,
  adapterId: string,
  sourceKey: string,
): Promise<CompanySource | null> {
  boundedText(adapterId, 'adapterId', 128)
  boundedText(sourceKey, 'sourceKey', 255)
  const value = await db
    .prepare('SELECT * FROM company_sources WHERE adapter_id = ? AND source_key = ?')
    .bind(adapterId, sourceKey)
    .first<CompanySourceRow>()
  return value === null ? null : mapSource(value)
}

export async function getCompanyAnchor(
  db: D1Database,
  companyId: string,
): Promise<CompanyAnchor | null> {
  boundedText(companyId, 'companyId', 128)
  const value = await db
    .prepare('SELECT * FROM company_anchors WHERE company_id = ?')
    .bind(companyId)
    .first<CompanyAnchorRow>()
  return value === null ? null : mapAnchor(value)
}

export async function resolveRuntimeCompany(
  db: D1Database,
  input: ResolveRuntimeCompanyInput,
  createCompanyId: () => string = () => crypto.randomUUID(),
): Promise<ResolveRuntimeCompanyResult> {
  boundedText(input.adapterId, 'adapterId', 128)
  boundedText(input.sourceEmployerId, 'sourceEmployerId', 255)
  boundedText(input.observedName, 'observedName', 255)
  timestamp(input.observedAt, 'observedAt')
  if (input.observedDomain !== null) validateCanonicalCompanyDomain(input.observedDomain)

  const aliasCompany = await readAliasCompany(db, input.adapterId, input.sourceEmployerId)
  if (aliasCompany !== null) {
    return {
      company: await updateAliasObservation(db, aliasCompany, input),
      created: false,
      aliasCreated: false,
    }
  }

  if (input.observedDomain !== null) {
    const domainCompany = await readCompanyByDomain(db, input.observedDomain)
    if (domainCompany !== null) return attachAlias(db, domainCompany, input)
  }

  const companyId = boundedText(createCompanyId(), 'generated company id', 128)
  try {
    await db.batch([
      db.prepare(
        `INSERT INTO companies (
           id, display_name, canonical_domain, logo_json, status, first_seen_at,
           last_seen_at, created_by_adapter, merged_into_company_id, seed_sequence, revision
         ) VALUES (?, ?, ?, NULL, 'active', ?, ?, ?, NULL, NULL, 1)`,
      ).bind(
        companyId,
        input.observedName,
        input.observedDomain,
        input.observedAt,
        input.observedAt,
        input.adapterId,
      ),
      db.prepare(
        `INSERT INTO company_source_aliases (
           adapter_id, source_employer_id, company_id, observed_name, observed_domain,
           first_seen_at, last_seen_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        input.adapterId,
        input.sourceEmployerId,
        companyId,
        input.observedName,
        input.observedDomain,
        input.observedAt,
        input.observedAt,
      ),
    ])
  } catch (error) {
    const racedAlias = await readAliasCompany(db, input.adapterId, input.sourceEmployerId)
    if (racedAlias !== null) {
      return {
        company: await updateAliasObservation(db, racedAlias, input),
        created: false,
        aliasCreated: false,
      }
    }
    if (input.observedDomain !== null) {
      const racedDomain = await readCompanyByDomain(db, input.observedDomain)
      if (racedDomain !== null) return attachAlias(db, racedDomain, input)
    }
    throw error
  }

  const created = await getRuntimeCompany(db, companyId)
  if (created === null) throw new Error('New company was not stored')
  return { company: created, created: true, aliasCreated: true }
}

export async function upsertCompanySource(
  db: D1Database,
  input: UpsertCompanySourceInput,
): Promise<CompanySource> {
  boundedText(input.companyId, 'companyId', 128)
  boundedText(input.adapterId, 'adapterId', 128)
  boundedText(input.sourceKey, 'sourceKey', 255)
  timestamp(input.observedAt, 'observedAt')
  const status = input.status ?? 'active'
  if (!SOURCE_STATUSES.has(status)) throw new Error('source status is invalid')
  const sourceConfig = companySourceConfig(input.sourceConfig, 'sourceConfig')
  const sourceConfigJson = JSON.stringify(sourceConfig)
  parsedCompanySourceConfig(sourceConfigJson, 'sourceConfig')

  const existing = await getCompanySource(db, input.adapterId, input.sourceKey)
  if (existing !== null && existing.companyId !== input.companyId) {
    throw new Error('Company source identity already belongs to another company')
  }
  const result = await db
    .prepare(
      `INSERT INTO company_sources (
         adapter_id, source_key, company_id, source_config_json, status,
         first_seen_at, last_seen_at
       )
       SELECT ?, ?, company.id, ?, ?, ?, ?
       FROM companies AS company
       WHERE company.id = ? AND company.status <> 'merged'
       ON CONFLICT(adapter_id, source_key) DO UPDATE SET
         source_config_json = excluded.source_config_json,
         status = excluded.status,
         last_seen_at = CASE
           WHEN company_sources.last_seen_at < excluded.last_seen_at THEN excluded.last_seen_at
           ELSE company_sources.last_seen_at
         END
       WHERE company_sources.company_id = excluded.company_id`,
    )
    .bind(
      input.adapterId,
      input.sourceKey,
      sourceConfigJson,
      status,
      input.observedAt,
      input.observedAt,
      input.companyId,
    )
    .run()
  if (!result.success) throw new Error('Company source could not be stored')
  const stored = await getCompanySource(db, input.adapterId, input.sourceKey)
  if (
    stored === null ||
    stored.companyId !== input.companyId ||
    stored.status !== status ||
    JSON.stringify(stored.sourceConfig) !== sourceConfigJson
  ) {
    throw new Error('Company source was not stored')
  }
  return stored
}

export async function setRuntimeCompanySuppressed(
  db: D1Database,
  companyId: string,
  expectedRevision: number,
  suppressed: boolean,
  changedAt: string,
): Promise<CompanyStatusUpdateResult> {
  boundedText(companyId, 'companyId', 128)
  revision(expectedRevision, 'expectedRevision')
  timestamp(changedAt, 'changedAt')
  const previousStatus: RuntimeCompanyStatus = suppressed ? 'active' : 'suppressed'
  const nextStatus: RuntimeCompanyStatus = suppressed ? 'suppressed' : 'active'
  const result = await db
    .prepare(
      `UPDATE companies
       SET status = ?,
           last_seen_at = CASE WHEN last_seen_at < ? THEN ? ELSE last_seen_at END,
           revision = revision + 1
       WHERE id = ? AND revision = ? AND status = ? AND merged_into_company_id IS NULL`,
    )
    .bind(nextStatus, changedAt, changedAt, companyId, expectedRevision, previousStatus)
    .run()
  if (!result.success || result.meta.changes < 1) {
    return { status: 'rejected', reason: 'stale-or-invalid' }
  }
  const company = await getRuntimeCompany(db, companyId)
  if (company === null) throw new Error('Updated company is missing')
  return { status: 'updated', company }
}

export async function mergeRuntimeCompanies(
  db: D1Database,
  input: MergeRuntimeCompaniesInput,
): Promise<MergeRuntimeCompaniesResult> {
  boundedText(input.sourceCompanyId, 'sourceCompanyId', 128)
  boundedText(input.targetCompanyId, 'targetCompanyId', 128)
  revision(input.expectedSourceRevision, 'expectedSourceRevision')
  revision(input.expectedTargetRevision, 'expectedTargetRevision')
  timestamp(input.mergedAt, 'mergedAt')
  if (input.sourceCompanyId === input.targetCompanyId) {
    return { status: 'rejected', reason: 'invalid-target' }
  }

  const results = await db.batch([
    db.prepare(
      `UPDATE companies AS source
       SET status = 'merged', merged_into_company_id = ?,
           last_seen_at = CASE WHEN last_seen_at < ? THEN ? ELSE last_seen_at END,
           revision = revision + 1
       WHERE source.id = ?
         AND source.revision = ?
         AND source.status IN ('active', 'suppressed')
         AND source.merged_into_company_id IS NULL
         AND EXISTS (
           SELECT 1 FROM companies AS target
           WHERE target.id = ? AND target.revision = ?
             AND target.status = 'active' AND target.merged_into_company_id IS NULL
         )`,
    ).bind(
      input.targetCompanyId,
      input.mergedAt,
      input.mergedAt,
      input.sourceCompanyId,
      input.expectedSourceRevision,
      input.targetCompanyId,
      input.expectedTargetRevision,
    ),
    db.prepare(
      `UPDATE company_source_aliases
       SET company_id = ?
       WHERE company_id = ? AND EXISTS (
         SELECT 1 FROM companies AS source
         WHERE source.id = ? AND source.status = 'merged'
           AND source.merged_into_company_id = ? AND source.revision = ?
       )`,
    ).bind(
      input.targetCompanyId,
      input.sourceCompanyId,
      input.sourceCompanyId,
      input.targetCompanyId,
      input.expectedSourceRevision + 1,
    ),
    db.prepare(
      `UPDATE company_sources
       SET company_id = ?
       WHERE company_id = ? AND EXISTS (
         SELECT 1 FROM companies AS source
         WHERE source.id = ? AND source.status = 'merged'
           AND source.merged_into_company_id = ? AND source.revision = ?
       )`,
    ).bind(
      input.targetCompanyId,
      input.sourceCompanyId,
      input.sourceCompanyId,
      input.targetCompanyId,
      input.expectedSourceRevision + 1,
    ),
    db.prepare(
      `UPDATE companies
       SET last_seen_at = CASE WHEN last_seen_at < ? THEN ? ELSE last_seen_at END,
           revision = revision + 1
       WHERE id = ? AND revision = ? AND status = 'active'
         AND EXISTS (
           SELECT 1 FROM companies AS source
           WHERE source.id = ? AND source.status = 'merged'
             AND source.merged_into_company_id = ? AND source.revision = ?
         )`,
    ).bind(
      input.mergedAt,
      input.mergedAt,
      input.targetCompanyId,
      input.expectedTargetRevision,
      input.sourceCompanyId,
      input.targetCompanyId,
      input.expectedSourceRevision + 1,
    ),
  ])

  const sourceUpdate = results[0]
  if (!sourceUpdate?.success || sourceUpdate.meta.changes < 1) {
    return { status: 'rejected', reason: 'stale-or-invalid' }
  }
  const company = await getRuntimeCompany(db, input.sourceCompanyId)
  if (company === null || company.status !== 'merged') {
    throw new Error('Merged company state is missing')
  }
  return { status: 'merged', company }
}
