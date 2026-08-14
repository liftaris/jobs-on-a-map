import type { ApprovedEmployer } from '../../src/data/registry/types'
import { assertApprovedEmployer, assertApprovedEmployerRegistry } from '../../src/data/registry/validation'

const REGISTRY_CHUNK_SIZE = 300
const MAX_BATCH_STATEMENTS = 50

export type RegistrySnapshot = {
  version: string
  employers: ApprovedEmployer[]
}

function boardId(employer: ApprovedEmployer): string {
  switch (employer.board.provider) {
    case 'greenhouse':
      return employer.board.boardToken
    case 'ashby':
      return employer.board.boardName
    case 'lever':
      return employer.board.site
  }
}

function row(employer: ApprovedEmployer, registryVersion: string): Record<string, unknown> {
  return {
    companyId: employer.id,
    registryVersion,
    sequence: employer.sequence,
    companyName: employer.name,
    companyDomain: employer.domain,
    evidenceDomains: employer.evidenceDomains ?? [],
    logo: employer.logo ?? null,
    anchorKind: employer.anchor.kind,
    anchorConfidence: employer.anchor.confidence,
    anchorLabel: employer.anchor.label,
    anchorAddress: employer.anchor.address,
    anchorBorough: employer.anchor.borough,
    anchorLatitude: employer.anchor.latitude,
    anchorLongitude: employer.anchor.longitude,
    anchorEvidence: employer.anchor.evidence,
    anchorReviewedAt: employer.anchor.reviewedAt,
    provider: employer.board.provider,
    boardId: boardId(employer),
    boardSourceUrl: employer.board.sourceUrl,
    boardVerifiedAt: employer.board.verifiedAt,
    representativeRole: employer.representativeRole,
    locationOverrides: employer.locationOverrides ?? [],
    roleOverrides: employer.roleOverrides ?? [],
  }
}

function text(value: unknown, label: string): string {
  if (typeof value !== 'string') throw new Error(`${label} must be a string`)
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

function json(value: unknown, label: string): unknown {
  return JSON.parse(text(value, label))
}

function mapEmployer(value: Record<string, unknown>): ApprovedEmployer {
  const provider = text(value.provider, 'provider')
  const identity = text(value.board_id, 'board_id')
  const boardReview = {
    sourceUrl: text(value.board_source_url, 'board_source_url'),
    verifiedAt: text(value.board_verified_at, 'board_verified_at'),
  }
  const board =
    provider === 'greenhouse'
      ? { provider, boardToken: identity, ...boardReview }
      : provider === 'ashby'
        ? { provider, boardName: identity, ...boardReview }
        : provider === 'lever'
          ? { provider, site: identity, ...boardReview }
          : (() => {
              throw new Error(`Unsupported registry provider: ${provider}`)
            })()
  const logo = value.logo_json === null ? null : json(value.logo_json, 'logo_json')
  const employer = {
    sequence: number(value.sequence, 'sequence'),
    id: text(value.company_id, 'company_id'),
    name: text(value.company_name, 'company_name'),
    domain: text(value.company_domain, 'company_domain'),
    evidenceDomains: json(value.evidence_domains_json, 'evidence_domains_json'),
    ...(logo === null ? {} : { logo }),
    anchor: {
      kind: text(value.anchor_kind, 'anchor_kind'),
      confidence: text(value.anchor_confidence, 'anchor_confidence'),
      label: text(value.anchor_label, 'anchor_label'),
      address: nullableText(value.anchor_address, 'anchor_address'),
      borough: nullableText(value.anchor_borough, 'anchor_borough'),
      latitude: number(value.anchor_latitude, 'anchor_latitude'),
      longitude: number(value.anchor_longitude, 'anchor_longitude'),
      evidence: json(value.anchor_evidence_json, 'anchor_evidence_json'),
      reviewedAt: text(value.anchor_reviewed_at, 'anchor_reviewed_at'),
    },
    board,
    representativeRole: json(value.representative_role_json, 'representative_role_json'),
    locationOverrides: json(value.location_overrides_json, 'location_overrides_json'),
    roleOverrides: json(value.role_overrides_json, 'role_overrides_json'),
  }
  return assertApprovedEmployer(employer)
}

export async function replaceEmployerRegistry(
  db: D1Database,
  registry: readonly ApprovedEmployer[],
  registryVersion: string,
  generatedOn: string,
): Promise<void> {
  const employers = assertApprovedEmployerRegistry(registry)
  if (!registryVersion || !generatedOn) throw new Error('Registry version and date are required')
  const incomingMaximumSequence = employers.reduce(
    (maximum, employer) => Math.max(maximum, employer.sequence),
    0,
  )
  const chunks: string[] = []
  for (let offset = 0; offset < employers.length; offset += REGISTRY_CHUNK_SIZE) {
    chunks.push(JSON.stringify(employers.slice(offset, offset + REGISTRY_CHUNK_SIZE).map((item) => row(item, registryVersion))))
  }
  if (chunks.length + 3 > MAX_BATCH_STATEMENTS) {
    throw new Error('Generated registry exceeds D1 batch budget')
  }
  const statements: D1PreparedStatement[] = [
    db.prepare(
      `UPDATE registry_employers
       SET sequence = sequence +
         (SELECT COALESCE(MAX(sequence), 0) FROM registry_employers) + ?
       WHERE EXISTS (SELECT 1 FROM registry_employers)`,
    ).bind(incomingMaximumSequence),
    ...chunks.map((chunk) =>
      db.prepare(
      `INSERT INTO registry_employers (
         company_id, registry_version, sequence, company_name, company_domain,
         evidence_domains_json, logo_json, anchor_kind, anchor_confidence, anchor_label,
         anchor_address, anchor_borough, anchor_latitude, anchor_longitude,
         anchor_evidence_json, anchor_reviewed_at, provider, board_id,
         board_source_url, board_verified_at, representative_role_json,
         location_overrides_json, role_overrides_json
       )
       SELECT
         json_extract(value, '$.companyId'), json_extract(value, '$.registryVersion'),
         json_extract(value, '$.sequence'), json_extract(value, '$.companyName'),
         json_extract(value, '$.companyDomain'), json(json_extract(value, '$.evidenceDomains')),
         json_extract(value, '$.logo'), json_extract(value, '$.anchorKind'),
         json_extract(value, '$.anchorConfidence'), json_extract(value, '$.anchorLabel'),
         json_extract(value, '$.anchorAddress'), json_extract(value, '$.anchorBorough'),
         json_extract(value, '$.anchorLatitude'), json_extract(value, '$.anchorLongitude'),
         json(json_extract(value, '$.anchorEvidence')), json_extract(value, '$.anchorReviewedAt'),
         json_extract(value, '$.provider'), json_extract(value, '$.boardId'),
         json_extract(value, '$.boardSourceUrl'), json_extract(value, '$.boardVerifiedAt'),
         json(json_extract(value, '$.representativeRole')),
         json(json_extract(value, '$.locationOverrides')), json(json_extract(value, '$.roleOverrides'))
       FROM json_each(?)
       WHERE true
       ON CONFLICT(company_id) DO UPDATE SET
         registry_version = excluded.registry_version, sequence = excluded.sequence,
         company_name = excluded.company_name, company_domain = excluded.company_domain,
         evidence_domains_json = excluded.evidence_domains_json,
         logo_json = COALESCE(excluded.logo_json, registry_employers.logo_json),
         anchor_kind = excluded.anchor_kind, anchor_confidence = excluded.anchor_confidence,
         anchor_label = excluded.anchor_label, anchor_address = excluded.anchor_address,
         anchor_borough = excluded.anchor_borough, anchor_latitude = excluded.anchor_latitude,
         anchor_longitude = excluded.anchor_longitude, anchor_evidence_json = excluded.anchor_evidence_json,
         anchor_reviewed_at = excluded.anchor_reviewed_at, provider = excluded.provider,
         board_id = excluded.board_id, board_source_url = excluded.board_source_url,
         board_verified_at = excluded.board_verified_at,
         representative_role_json = excluded.representative_role_json,
         location_overrides_json = excluded.location_overrides_json,
         role_overrides_json = excluded.role_overrides_json`,
      ).bind(chunk),
    ),
  ]
  statements.push(
    db.prepare(
      `DELETE FROM registry_employers
       WHERE company_id NOT IN (SELECT value FROM json_each(?))`,
    ).bind(JSON.stringify(employers.map(({ id }) => id))),
  )
  statements.push(
    db.prepare(
      `INSERT INTO registry_state (singleton_id, registry_version, generated_on, employer_count)
       VALUES (1, ?, ?, ?)
       ON CONFLICT(singleton_id) DO UPDATE SET
         registry_version = excluded.registry_version,
         generated_on = excluded.generated_on,
         employer_count = excluded.employer_count`,
    ).bind(registryVersion, generatedOn, employers.length),
  )
  await db.batch(statements)
}

export async function readRegistrySnapshot(db: D1Database): Promise<RegistrySnapshot> {
  const [stateResult, employerResult] = await db.batch([
    db.prepare(
      `SELECT registry_version, employer_count
       FROM registry_state
       WHERE singleton_id = 1`,
    ),
    db.prepare('SELECT * FROM registry_employers ORDER BY sequence, company_id'),
  ])
  const state = stateResult?.results[0] as Record<string, unknown> | undefined
  const rows = (employerResult?.results ?? []) as Record<string, unknown>[]
  if (state === undefined) {
    if (rows.length === 0) return { version: 'empty-registry', employers: [] }
    throw new Error('Employer registry state is missing')
  }
  const version = text(state.registry_version, 'registry_version')
  if (version.length === 0) throw new Error('registry_version must not be empty')
  const expectedCount = number(state.employer_count, 'employer_count')
  if (!Number.isInteger(expectedCount) || expectedCount < 0) {
    throw new Error('employer_count must be a non-negative integer')
  }

  if (rows.length !== expectedCount) {
    throw new Error('Employer registry count does not match registry state')
  }
  for (const stored of rows) {
    if (text(stored.registry_version, 'registry_version') !== version) {
      throw new Error('Employer registry rows do not match registry state')
    }
  }
  return {
    version,
    employers: assertApprovedEmployerRegistry(rows.map(mapEmployer)),
  }
}

export async function listRegistryEmployers(db: D1Database): Promise<ApprovedEmployer[]> {
  return (await readRegistrySnapshot(db)).employers
}

export async function getRegistryEmployer(
  db: D1Database,
  companyId: string,
): Promise<ApprovedEmployer | null> {
  const value = await db.prepare('SELECT * FROM registry_employers WHERE company_id = ?').bind(companyId).first()
  return value === null ? null : mapEmployer(value)
}
