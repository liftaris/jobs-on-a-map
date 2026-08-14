import {
  officeAnchorInputSchema,
  officeAnchorProposalSchema,
  researchEvidenceReferenceSchema,
  type OfficeAnchorReasonCode,
  type ResearchEvidenceReference,
} from '../../research-worker/src/contracts'
import type {
  OfficeAnchorResearchCandidate,
  OfficeAnchorResearchDispatchClaim,
  OfficeAnchorResearchReservation,
  OfficeAnchorResearchRun,
  OfficeAnchorResearchTerminalCode,
  PendingOfficeAnchorProposal,
} from './contracts'

export const OFFICE_ANCHOR_RESEARCH_LEASE_MS = 30 * 60 * 1000
export const OFFICE_ANCHOR_RESEARCH_DISPATCH_LEASE_MS = 5 * 60 * 1000
export const OFFICE_ANCHOR_RESEARCH_DAILY_BUDGET = 3

type CandidateRow = {
  company_id: string
  display_name: string
  canonical_domain: string | null
  revision: number
}

type RunRow = {
  id: string
  company_id: string
  company_revision: number
  input_fingerprint: string
  state: OfficeAnchorResearchRun['state']
  terminal_code: OfficeAnchorResearchTerminalCode | null
  terminal_reason_code: OfficeAnchorReasonCode | null
  created_at: string
  updated_at: string
  completed_at: string | null
  cleanup_verified_at: string | null
}

type ReserveOptions = {
  companyId?: string
  now?: string
  dailyBudget?: number
  leaseMilliseconds?: number
  createRunId?: () => string
}

function isoNow(): string {
  return new Date().toISOString()
}

function addMilliseconds(value: string, milliseconds: number): string {
  return new Date(Date.parse(value) + milliseconds).toISOString()
}

function uniqueSorted(values: readonly string[], maximum: number): string[] {
  const seen = new Map<string, string>()
  for (const raw of values) {
    const value = raw.trim()
    if (value.length === 0) continue
    const key = value.toLowerCase()
    if (!seen.has(key)) seen.set(key, value)
  }
  return [...seen.values()]
    .sort((left, right) => {
      const leftKey = left.toLowerCase()
      const rightKey = right.toLowerCase()
      if (leftKey < rightKey) return -1
      if (leftKey > rightKey) return 1
      if (left < right) return -1
      if (left > right) return 1
      return 0
    })
    .slice(0, maximum)
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

function mapRun(row: RunRow): OfficeAnchorResearchRun {
  return {
    id: row.id,
    companyId: row.company_id,
    companyRevision: row.company_revision,
    inputFingerprint: row.input_fingerprint,
    state: row.state,
    terminalCode: row.terminal_code,
    terminalReasonCode: row.terminal_reason_code,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at,
    cleanupVerifiedAt: row.cleanup_verified_at,
  }
}

async function selectCandidateRow(db: D1Database, companyId?: string): Promise<CandidateRow | null> {
  const sql = `
    SELECT company.id AS company_id, company.display_name, company.canonical_domain, company.revision
    FROM companies AS company
    WHERE company.status = 'active'
      AND NOT EXISTS (
        SELECT 1 FROM company_anchors AS anchor
        WHERE anchor.company_id = company.id AND anchor.kind = 'exact'
      )
      AND EXISTS (
        SELECT 1 FROM jobs AS job
        WHERE job.company_id = company.id
          AND job.active = 1
          AND job.role_eligible = 1
      )
      ${companyId === undefined ? '' : 'AND company.id = ?'}
    ORDER BY company.seed_sequence IS NULL, company.seed_sequence, company.id
    LIMIT 1`
  const statement = db.prepare(sql)
  return (companyId === undefined ? statement : statement.bind(companyId)).first<CandidateRow>()
}

export async function buildOfficeAnchorResearchCandidate(
  db: D1Database,
  companyId?: string,
): Promise<OfficeAnchorResearchCandidate | null> {
  const row = await selectCandidateRow(db, companyId)
  if (row === null) return null
  const [aliasRows, jobRows, labelRows] = await Promise.all([
    db
      .prepare(
        `SELECT observed_name
         FROM company_source_aliases
         WHERE company_id = ?
         ORDER BY observed_name
         LIMIT 50`,
      )
      .bind(row.company_id)
      .all<{ observed_name: string }>(),
    db
      .prepare(
        `SELECT source_url
         FROM jobs
         WHERE company_id = ? AND active = 1 AND role_eligible = 1
         ORDER BY source_url, id
         LIMIT 50`,
      )
      .bind(row.company_id)
      .all<{ source_url: string }>(),
    db
      .prepare(
        `SELECT location_label
         FROM jobs
         WHERE company_id = ? AND active = 1 AND role_eligible = 1
         ORDER BY location_label
         LIMIT 50`,
      )
      .bind(row.company_id)
      .all<{ location_label: string }>(),
  ])

  const input = officeAnchorInputSchema.parse({
    companyName: row.display_name,
    knownDomain: row.canonical_domain ?? undefined,
    knownAliases: uniqueSorted([
      row.display_name,
      ...aliasRows.results.map(({ observed_name }) => observed_name),
    ], 10),
    canonicalJobUrls: uniqueSorted(jobRows.results.map(({ source_url }) => source_url), 10),
    observedNycLocationLabels: uniqueSorted(labelRows.results.map(({ location_label }) => location_label), 10),
    caseId: row.company_id,
  })
  const fingerprintInput = { ...input, caseId: '' }
  const inputFingerprint = await sha256Hex(JSON.stringify(fingerprintInput))
  return {
    companyId: row.company_id,
    companyRevision: row.revision,
    input,
    inputFingerprint,
  }
}

export async function reserveOfficeAnchorResearchRun(
  db: D1Database,
  options: ReserveOptions = {},
): Promise<OfficeAnchorResearchReservation> {
  const now = options.now ?? isoNow()
  const candidate = await buildOfficeAnchorResearchCandidate(db, options.companyId)
  if (candidate === null) return { status: options.companyId === undefined ? 'no-candidate' : 'stale-or-ineligible' }

  const leaseExpiresAt = addMilliseconds(now, options.leaseMilliseconds ?? OFFICE_ANCHOR_RESEARCH_LEASE_MS)
  const runId = options.createRunId?.() ?? crypto.randomUUID()
  const admittedOn = now.slice(0, 10)
  const dailyBudget = options.dailyBudget ?? OFFICE_ANCHOR_RESEARCH_DAILY_BUDGET

  try {
    const results = await db.batch([
      db
        .prepare('DELETE FROM office_anchor_research_leases WHERE company_id = ? AND lease_expires_at <= ?')
        .bind(candidate.companyId, now),
      db
        .prepare(
          `INSERT INTO office_anchor_research_leases (company_id, run_id, lease_expires_at, claimed_at)
           VALUES (?, ?, ?, ?)`,
        )
        .bind(candidate.companyId, runId, leaseExpiresAt, now),
      db
        .prepare(
          `INSERT INTO office_anchor_research_admissions (
             run_id, company_id, admitted_on, admission_slot, admitted_at
           ) VALUES (
             CASE WHEN (
               SELECT COUNT(*) FROM office_anchor_research_admissions WHERE admitted_on = ?
             ) < ? THEN ? ELSE NULL END,
             ?, ?,
             (SELECT COALESCE(MAX(admission_slot), 0) + 1
              FROM office_anchor_research_admissions
              WHERE admitted_on = ?),
             ?
           )`,
        )
        .bind(admittedOn, dailyBudget, runId, candidate.companyId, admittedOn, admittedOn, now),
      db
        .prepare(
          `INSERT INTO office_anchor_research_runs (
             id, company_id, company_revision, input_fingerprint, state,
             terminal_code, terminal_reason_code, created_at, updated_at, completed_at, cleanup_verified_at
           )
           SELECT ?, company.id, ?, ?, 'admitted', NULL, NULL, ?, ?, NULL, NULL
           FROM companies AS company
           WHERE company.id = ?
             AND company.status = 'active'
             AND company.revision = ?
             AND EXISTS (
               SELECT 1 FROM office_anchor_research_leases AS lease
               WHERE lease.company_id = company.id AND lease.run_id = ? AND lease.lease_expires_at > ?
             )
             AND NOT EXISTS (
               SELECT 1 FROM company_anchors AS anchor
               WHERE anchor.company_id = company.id AND anchor.kind = 'exact'
             )
             AND EXISTS (
               SELECT 1 FROM jobs AS job
               WHERE job.company_id = company.id
                 AND job.active = 1
                 AND job.role_eligible = 1
             )`,
        )
        .bind(
          runId,
          candidate.companyRevision,
          candidate.inputFingerprint,
          now,
          now,
          candidate.companyId,
          candidate.companyRevision,
          runId,
          now,
        ),
      db
        .prepare(
          `INSERT INTO office_anchor_research_dispatch (
             run_id, state, claim_token, lease_expires_at, dispatched_at
           ) VALUES (?, 'pending', NULL, NULL, NULL)`,
        )
        .bind(runId),
    ])
    if (
      results[1]?.meta.changes !== 1 ||
      results[2]?.meta.changes !== 1 ||
      results[3]?.meta.changes !== 1 ||
      results[4]?.meta.changes !== 1
    ) {
      await releaseOfficeAnchorResearchLease(db, candidate.companyId, runId)
      return { status: 'stale-or-ineligible' }
    }
  } catch {
    const owner = await db
      .prepare(
        `SELECT run_id FROM office_anchor_research_leases
         WHERE company_id = ? AND lease_expires_at > ?
         LIMIT 1`,
      )
      .bind(candidate.companyId, now)
      .first<{ run_id: string }>()
    if (owner !== null && owner.run_id !== runId) {
      return { status: 'busy', companyId: candidate.companyId, runId: owner.run_id }
    }
    const budget = await db
      .prepare('SELECT COUNT(*) AS count FROM office_anchor_research_admissions WHERE admitted_on = ?')
      .bind(admittedOn)
      .first<{ count: number }>()
    if ((budget?.count ?? 0) >= dailyBudget) {
      await releaseOfficeAnchorResearchLease(db, candidate.companyId, runId)
      return { status: 'daily-budget-exhausted' }
    }
    await releaseOfficeAnchorResearchLease(db, candidate.companyId, runId)
    return { status: 'stale-or-ineligible' }
  }
  const run = await readOfficeAnchorResearchRun(db, runId)
  if (run === null) throw new Error('office anchor research run was not written')
  return { status: 'reserved', run, candidate }
}

export async function readOfficeAnchorResearchRun(
  db: D1Database,
  runId: string,
): Promise<OfficeAnchorResearchRun | null> {
  const row = await db
    .prepare('SELECT * FROM office_anchor_research_runs WHERE id = ?')
    .bind(runId)
    .first<RunRow>()
  return row === null ? null : mapRun(row)
}

export async function releaseOfficeAnchorResearchLease(
  db: D1Database,
  companyId: string,
  runId: string,
): Promise<boolean> {
  const result = await db
    .prepare('DELETE FROM office_anchor_research_leases WHERE company_id = ? AND run_id = ?')
    .bind(companyId, runId)
    .run()
  return result.meta.changes === 1
}

export async function claimOfficeAnchorResearchDispatch(
  db: D1Database,
  now = isoNow(),
  leaseMilliseconds = OFFICE_ANCHOR_RESEARCH_DISPATCH_LEASE_MS,
  createToken: () => string = () => crypto.randomUUID(),
): Promise<OfficeAnchorResearchDispatchClaim | null> {
  return claimOfficeAnchorResearchDispatchForRun(db, undefined, now, leaseMilliseconds, createToken)
}

export async function claimOfficeAnchorResearchDispatchForRun(
  db: D1Database,
  runId: string | undefined,
  now = isoNow(),
  leaseMilliseconds = OFFICE_ANCHOR_RESEARCH_DISPATCH_LEASE_MS,
  createToken: () => string = () => crypto.randomUUID(),
): Promise<OfficeAnchorResearchDispatchClaim | null> {
  const token = createToken()
  const leaseExpiresAt = addMilliseconds(now, leaseMilliseconds)
  const rows = await db
    .prepare(
      `UPDATE office_anchor_research_dispatch
       SET state = 'sending', claim_token = ?, lease_expires_at = ?
       WHERE run_id = (
         SELECT run_id
         FROM office_anchor_research_dispatch
         WHERE (? IS NULL OR run_id = ?)
           AND (state = 'pending' OR (state = 'sending' AND lease_expires_at <= ?))
         ORDER BY run_id
         LIMIT 1
       )
       RETURNING run_id`,
    )
    .bind(token, leaseExpiresAt, runId ?? null, runId ?? null, now)
    .all<{ run_id: string }>()
  const row = rows.results[0]
  return row === undefined ? null : { runId: row.run_id, token, leaseExpiresAt }
}

export async function completeOfficeAnchorResearchDispatch(
  db: D1Database,
  runId: string,
  token: string,
  now = isoNow(),
): Promise<boolean> {
  const results = await db.batch([
    db
      .prepare(
        `UPDATE office_anchor_research_runs
         SET state = 'running', updated_at = ?
         WHERE id = ? AND state IN ('admitted', 'dispatching')
           AND EXISTS (
             SELECT 1 FROM office_anchor_research_dispatch AS dispatch
             WHERE dispatch.run_id = office_anchor_research_runs.id
               AND dispatch.state = 'sending'
               AND dispatch.claim_token = ?
           )`,
      )
      .bind(now, runId, token),
    db
      .prepare(
        `UPDATE office_anchor_research_dispatch
         SET state = 'sent', claim_token = NULL, lease_expires_at = NULL, dispatched_at = ?
         WHERE run_id = ? AND state = 'sending' AND claim_token = ?
           AND EXISTS (
             SELECT 1 FROM office_anchor_research_runs AS run
             WHERE run.id = office_anchor_research_dispatch.run_id
               AND run.state = 'running'
           )`,
      )
      .bind(now, runId, token),
  ])
  return results[0]?.meta.changes === 1 && results[1]?.meta.changes === 1
}

export async function releaseOfficeAnchorResearchDispatch(
  db: D1Database,
  runId: string,
  token: string,
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE office_anchor_research_dispatch
       SET state = 'pending', claim_token = NULL, lease_expires_at = NULL
       WHERE run_id = ? AND state = 'sending' AND claim_token = ?`,
    )
    .bind(runId, token)
    .run()
  return result.meta.changes === 1
}

export async function cancelOfficeAnchorResearchDispatch(
  db: D1Database,
  runId: string,
  token?: string,
): Promise<boolean> {
  const result = await (token === undefined
    ? db
      .prepare(
        `UPDATE office_anchor_research_dispatch
         SET state = 'canceled', claim_token = NULL, lease_expires_at = NULL
         WHERE run_id = ? AND state IN ('pending', 'sending')`,
      )
      .bind(runId)
    : db
      .prepare(
        `UPDATE office_anchor_research_dispatch
         SET state = 'canceled', claim_token = NULL, lease_expires_at = NULL
         WHERE run_id = ? AND state = 'sending' AND claim_token = ?`,
      )
      .bind(runId, token)
  ).run()
  return result.meta.changes === 1
}

async function runStillAcceptsProposal(db: D1Database, run: OfficeAnchorResearchRun): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT company.revision
       FROM companies AS company
       WHERE company.id = ?
         AND company.status = 'active'
         AND company.revision = ?
         AND EXISTS (
           SELECT 1 FROM office_anchor_research_leases AS lease
           WHERE lease.company_id = company.id AND lease.run_id = ?
         )
         AND NOT EXISTS (
           SELECT 1 FROM company_anchors AS anchor
           WHERE anchor.company_id = company.id AND anchor.kind = 'exact'
         )
         AND EXISTS (
           SELECT 1 FROM jobs AS job
           WHERE job.company_id = company.id AND job.active = 1 AND job.role_eligible = 1
         )
       LIMIT 1`,
    )
    .bind(run.companyId, run.companyRevision, run.id)
    .first<{ revision: number }>()
  return row !== null
}

function proposalEvidenceMatches(
  proposal: PendingOfficeAnchorProposal,
  evidence: readonly ResearchEvidenceReference[],
): boolean {
  if (evidence.length < 1 || evidence.length > 3 || evidence.length !== proposal.evidenceIds.length) return false
  return evidence.every((reference, index) => reference.evidenceId === proposal.evidenceIds[index])
}

export async function storeOfficeAnchorResearchCandidate(
  db: D1Database,
  runId: string,
  proposal: PendingOfficeAnchorProposal,
  evidence: readonly ResearchEvidenceReference[],
  now = isoNow(),
): Promise<'stored' | 'stale-company' | 'missing-run'> {
  const run = await readOfficeAnchorResearchRun(db, runId)
  if (run === null) return 'missing-run'
  const parsedProposal = officeAnchorProposalSchema.parse(proposal)
  if (parsedProposal.status !== 'candidate') throw new Error('office anchor proposal must be a candidate')
  const parsedEvidence = evidence.map((reference) => researchEvidenceReferenceSchema.parse(reference))
  if (!proposalEvidenceMatches(parsedProposal, parsedEvidence)) {
    throw new Error('proposal evidence does not match candidate evidence IDs')
  }
  if (!(await runStillAcceptsProposal(db, run))) {
    await stageOfficeAnchorResearchTerminal(db, runId, 'stale-company', null, now)
    return 'stale-company'
  }

  const statements = [
    db
      .prepare(
        `UPDATE office_anchor_research_runs
         SET state = 'cleanup-pending', updated_at = ?, terminal_code = NULL, terminal_reason_code = NULL
         WHERE id = ?
           AND state IN ('running', 'admitted')
           AND company_revision = ?
           AND EXISTS (
             SELECT 1 FROM office_anchor_research_leases AS lease
             WHERE lease.company_id = office_anchor_research_runs.company_id
               AND lease.run_id = office_anchor_research_runs.id
           )
           AND EXISTS (
             SELECT 1 FROM companies AS company
             WHERE company.id = office_anchor_research_runs.company_id
               AND company.status = 'active'
               AND company.revision = office_anchor_research_runs.company_revision
           )
           AND NOT EXISTS (
             SELECT 1 FROM company_anchors AS anchor
             WHERE anchor.company_id = office_anchor_research_runs.company_id AND anchor.kind = 'exact'
           )
           AND EXISTS (
             SELECT 1 FROM jobs AS job
             WHERE job.company_id = office_anchor_research_runs.company_id
               AND job.active = 1
               AND job.role_eligible = 1
           )`,
      )
      .bind(now, run.id, run.companyRevision),
    db
      .prepare(
        `INSERT INTO office_anchor_research_proposals (
           run_id, company_id, address, claimed_confidence, proposed_at
         )
         SELECT id, company_id, ?, ?, ?
         FROM office_anchor_research_runs
         WHERE id = ? AND state = 'cleanup-pending' AND terminal_code IS NULL`,
      )
      .bind(parsedProposal.address, parsedProposal.claimedConfidence, now, run.id),
    ...parsedEvidence.map((reference, index) => db
      .prepare(
        `INSERT INTO office_anchor_research_proposal_evidence (
           proposal_run_id, sequence, evidence_id, url, source_domain
         )
         SELECT ?, ?, ?, ?, ?
         WHERE EXISTS (
           SELECT 1 FROM office_anchor_research_proposals WHERE run_id = ?
         )`,
      )
      .bind(run.id, index + 1, reference.evidenceId, reference.url, reference.sourceDomain, run.id)),
  ]
  const results = await db.batch(statements)
  if (results[0]?.meta.changes !== 1) {
    await stageOfficeAnchorResearchTerminal(db, runId, 'stale-company', null, now)
    return 'stale-company'
  }
  if (results[1]?.meta.changes !== 1 || results.slice(2).some((result) => result.meta.changes !== 1)) {
    throw new Error('office anchor proposal staging failed')
  }
  return 'stored'
}

export async function stageOfficeAnchorResearchTerminal(
  db: D1Database,
  runId: string,
  terminalCode: OfficeAnchorResearchTerminalCode,
  reasonCode: OfficeAnchorReasonCode | null = null,
  now = isoNow(),
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE office_anchor_research_runs
       SET state = 'cleanup-pending',
           terminal_code = ?,
           terminal_reason_code = ?,
           updated_at = ?,
           completed_at = NULL,
           cleanup_verified_at = NULL
       WHERE id = ? AND state IN ('running', 'admitted', 'cleanup-pending')
         AND NOT EXISTS (
           SELECT 1 FROM office_anchor_research_proposals AS proposal
           WHERE proposal.run_id = office_anchor_research_runs.id
         )`,
    )
    .bind(terminalCode, reasonCode, now, runId)
    .run()
  return result.meta.changes === 1
}

export async function finalizeOfficeAnchorResearchCleanup(
  db: D1Database,
  runId: string,
  now = isoNow(),
): Promise<boolean> {
  const run = await readOfficeAnchorResearchRun(db, runId)
  if (run === null || run.state !== 'cleanup-pending') return false
  const hasProposal = await db
    .prepare('SELECT 1 AS present FROM office_anchor_research_proposals WHERE run_id = ? LIMIT 1')
    .bind(runId)
    .first<{ present: number }>()
  const finalState = hasProposal === null ? 'closed' : 'pending-review'
  const results = await db.batch([
    db
      .prepare(
        `UPDATE office_anchor_research_runs
         SET state = ?,
             updated_at = ?,
             completed_at = ?,
             cleanup_verified_at = ?
         WHERE id = ?
           AND state = 'cleanup-pending'
           AND (
             (? = 'pending-review' AND terminal_code IS NULL AND EXISTS (
               SELECT 1 FROM office_anchor_research_proposals AS proposal
               WHERE proposal.run_id = office_anchor_research_runs.id
             )) OR
             (? = 'closed' AND terminal_code IS NOT NULL AND NOT EXISTS (
               SELECT 1 FROM office_anchor_research_proposals AS proposal
               WHERE proposal.run_id = office_anchor_research_runs.id
             ))
           )`,
      )
      .bind(finalState, now, now, now, runId, finalState, finalState),
    db
      .prepare('DELETE FROM office_anchor_research_leases WHERE company_id = ? AND run_id = ?')
      .bind(run.companyId, run.id),
  ])
  if (results[0]?.meta.changes !== 1) return false
  const updated = await readOfficeAnchorResearchRun(db, runId)
  return updated?.state === finalState && updated.cleanupVerifiedAt === now
}

export async function closeOfficeAnchorResearchRun(
  db: D1Database,
  runId: string,
  terminalCode: OfficeAnchorResearchTerminalCode,
  cleanupVerified: boolean,
  now = isoNow(),
): Promise<boolean> {
  if (!(await stageOfficeAnchorResearchTerminal(db, runId, terminalCode, null, now))) return false
  return cleanupVerified ? finalizeOfficeAnchorResearchCleanup(db, runId, now) : true
}
