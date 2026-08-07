import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import generatedRegistry from '../data/registry/employers.json' with { type: 'json' }
import { assertApprovedEmployerRegistry } from '../src/data/registry/validation'

function sql(value: unknown): string {
  if (value === null || value === undefined) return 'NULL'
  if (typeof value === 'number') return String(value)
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  return `'${text.replaceAll("'", "''")}'`
}

function boardId(employer: ReturnType<typeof assertApprovedEmployerRegistry>[number]): string {
  switch (employer.board.provider) {
    case 'greenhouse':
      return employer.board.boardToken
    case 'ashby':
      return employer.board.boardName
    case 'lever':
      return employer.board.site
  }
}

const employers = assertApprovedEmployerRegistry(generatedRegistry.employers)
const statements = employers.map((employer) => `INSERT INTO registry_employers (
  company_id, registry_version, sequence, company_name, company_domain,
  evidence_domains_json, logo_json, anchor_kind, anchor_confidence, anchor_label,
  anchor_address, anchor_borough, anchor_latitude, anchor_longitude,
  anchor_evidence_json, anchor_reviewed_at, provider, board_id,
  board_source_url, board_verified_at, representative_role_json,
  location_overrides_json, role_overrides_json
) VALUES (
  ${sql(employer.id)}, ${sql(generatedRegistry.registryVersion)}, ${employer.sequence},
  ${sql(employer.name)}, ${sql(employer.domain)}, ${sql(employer.evidenceDomains ?? [])},
  ${sql(employer.logo ?? null)}, ${sql(employer.anchor.kind)}, ${sql(employer.anchor.confidence)},
  ${sql(employer.anchor.label)}, ${sql(employer.anchor.address)}, ${sql(employer.anchor.borough)},
  ${employer.anchor.latitude}, ${employer.anchor.longitude}, ${sql(employer.anchor.evidence)},
  ${sql(employer.anchor.reviewedAt)}, ${sql(employer.board.provider)}, ${sql(boardId(employer))},
  ${sql(employer.board.sourceUrl)}, ${sql(employer.board.verifiedAt)},
  ${sql(employer.representativeRole)}, ${sql(employer.locationOverrides ?? [])},
  ${sql(employer.roleOverrides ?? [])}
) ON CONFLICT(company_id) DO UPDATE SET
  registry_version=excluded.registry_version, sequence=excluded.sequence,
  company_name=excluded.company_name, company_domain=excluded.company_domain,
  evidence_domains_json=excluded.evidence_domains_json, logo_json=excluded.logo_json,
  anchor_kind=excluded.anchor_kind, anchor_confidence=excluded.anchor_confidence,
  anchor_label=excluded.anchor_label, anchor_address=excluded.anchor_address,
  anchor_borough=excluded.anchor_borough, anchor_latitude=excluded.anchor_latitude,
  anchor_longitude=excluded.anchor_longitude, anchor_evidence_json=excluded.anchor_evidence_json,
  anchor_reviewed_at=excluded.anchor_reviewed_at, provider=excluded.provider,
  board_id=excluded.board_id, board_source_url=excluded.board_source_url,
  board_verified_at=excluded.board_verified_at,
  representative_role_json=excluded.representative_role_json,
  location_overrides_json=excluded.location_overrides_json,
  role_overrides_json=excluded.role_overrides_json;`)
statements.push(`DELETE FROM registry_employers WHERE registry_version <> ${sql(generatedRegistry.registryVersion)};`)
statements.push(`INSERT INTO registry_state (singleton_id, registry_version, generated_on, employer_count)
VALUES (1, ${sql(generatedRegistry.registryVersion)}, ${sql(generatedRegistry.generatedOn)}, ${employers.length})
ON CONFLICT(singleton_id) DO UPDATE SET registry_version=excluded.registry_version,
  generated_on=excluded.generated_on, employer_count=excluded.employer_count;`)

const directory = await mkdtemp(path.join(os.tmpdir(), 'joam-registry-bootstrap-'))
const sqlPath = path.join(directory, 'registry.sql')
try {
  await writeFile(sqlPath, `PRAGMA foreign_keys = ON;\n${statements.join('\n')}\n`)
  const child = spawn(
    'bunx',
    ['wrangler', 'd1', 'execute', 'DB', '--local', '--config', 'wrangler.jsonc', '--file', sqlPath],
    { stdio: 'inherit' },
  )
  const exitCode = await new Promise<number>((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', (code) => resolve(code ?? 1))
  })
  if (exitCode !== 0) throw new Error(`Registry bootstrap exited with ${exitCode}`)
  console.info(JSON.stringify({ registryVersion: generatedRegistry.registryVersion, employerCount: employers.length }))
} finally {
  await rm(directory, { recursive: true, force: true })
}
