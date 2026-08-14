import { assertApprovedEmployerRegistry } from '../src/data/registry/validation'
import type { ApprovedEmployer } from '../src/data/registry/types'

const MAX_BOOTSTRAP_EMPLOYERS = 47

export type RegistryBootstrapData = {
  registryVersion: unknown
  generatedOn: unknown
  employers: unknown
}

function sql(value: unknown): string {
  if (value === null || value === undefined) return 'NULL'
  if (typeof value === 'number') return String(value)
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  return `'${text.replaceAll("'", "''")}'`
}

function requiredText(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.length === 0 || value.trim() !== value) {
    throw new Error(`${label} must be a non-empty string`)
  }
  return value
}

function generatedOn(value: unknown): string {
  const date = requiredText(value, 'generatedOn')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00.000Z`))) {
    throw new Error('generatedOn must be a valid date in YYYY-MM-DD form')
  }
  return date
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

function seedValues(employer: ApprovedEmployer, batchId: string): string {
  return `(
  ${sql(batchId)}, ${sql(employer.id)}, ${employer.sequence},
  ${sql(employer.name)}, ${sql(employer.domain)}, ${sql(employer.evidenceDomains ?? [])},
  ${sql(employer.logo ?? null)}, ${sql(employer.anchor.kind)}, ${sql(employer.anchor.confidence)},
  ${sql(employer.anchor.label)}, ${sql(employer.anchor.address)}, ${sql(employer.anchor.borough)},
  ${employer.anchor.latitude}, ${employer.anchor.longitude}, ${sql(employer.anchor.evidence)},
  ${sql(employer.anchor.reviewedAt)}, ${sql(employer.board.provider)}, ${sql(boardId(employer))},
  ${sql(employer.board.sourceUrl)}, ${sql(employer.board.verifiedAt)},
  ${sql(employer.representativeRole)}, ${sql(employer.locationOverrides ?? [])},
  ${sql(employer.roleOverrides ?? [])}
)`
}

export function buildRegistryBootstrapSql(data: RegistryBootstrapData): string {
  const registryVersion = requiredText(data.registryVersion, 'registryVersion')
  const registryGeneratedOn = generatedOn(data.generatedOn)
  const employers = assertApprovedEmployerRegistry(data.employers)
  if (employers.length > MAX_BOOTSTRAP_EMPLOYERS) {
    throw new Error('Seed registry exceeds the D1 bootstrap statement budget')
  }
  const batchId = `${registryVersion}:${registryGeneratedOn}`
  const stageInsert =
    employers.length === 0
      ? ''
      : `INSERT INTO registry_bootstrap_stage (
  batch_id, company_id, sequence, company_name, company_domain,
  evidence_domains_json, logo_json, anchor_kind, anchor_confidence, anchor_label,
  anchor_address, anchor_borough, anchor_latitude, anchor_longitude,
  anchor_evidence_json, anchor_reviewed_at, provider, board_id,
  board_source_url, board_verified_at, representative_role_json,
  location_overrides_json, role_overrides_json
) VALUES
${employers.map((employer) => seedValues(employer, batchId)).join(',\n')};`

  return `PRAGMA foreign_keys = ON;
DELETE FROM registry_bootstrap_stage WHERE batch_id = ${sql(batchId)};
${stageInsert}
INSERT INTO registry_bootstrap_apply (
  batch_id, registry_version, generated_on, employer_count
) VALUES (
  ${sql(batchId)}, ${sql(registryVersion)}, ${sql(registryGeneratedOn)}, ${employers.length}
);
`
}
