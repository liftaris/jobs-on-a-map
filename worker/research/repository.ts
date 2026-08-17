import {
  officeAnchorInputSchema,
  officeAnchorProposalSchema,
  researchEvidenceReferenceSchema,
  type OfficeAnchorReasonCode,
  type ResearchEvidenceReference,
} from '../../research-worker/src/contracts'
import type { NycBorough } from '../../src/data/types'
import { getDomain } from 'tldts'
import type {
  OfficeAnchorResearchCandidate,
  OfficeAnchorResearchDispatchClaim,
  OfficeAnchorResearchReservation,
  OfficeAnchorResearchRun,
  OfficeAnchorResearchTerminalCode,
  PendingOfficeAnchorProposal,
  StoredOfficeAnchorProposal,
} from './contracts'
import type { CensusAudit } from './census-geocoder'

export const OFFICE_ANCHOR_RESEARCH_LEASE_MS = 30 * 60 * 1000
export const OFFICE_ANCHOR_RESEARCH_DISPATCH_LEASE_MS = 5 * 60 * 1000
export const OFFICE_ANCHOR_RESEARCH_DAILY_BUDGET = 3

type CandidateRow = {
  company_id: string
  display_name: string
  canonical_domain: string | null
  revision: number
  input_generation: number
}

type RunRow = {
  id: string
  company_id: string
  company_revision: number
  input_generation: number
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

type JsonSerializable =
  | string
  | number
  | boolean
  | null
  | readonly JsonSerializable[]
  | { readonly [key: string]: JsonSerializable }

export type OfficeAnchorPlacement = {
  borough: NycBorough
  latitude: number
  longitude: number
  matchedAddress: string
  audit: CensusAudit
}

export type GeocodeRetryCode =
  | 'http-error'
  | 'aborted'
  | 'malformed-response'
  | 'oversized-response'
  | 'network-error'

export type OfficeAnchorActivationResult =
  | { status: 'activated'; contentGeneration: number }
  | { status: 'already-activated'; contentGeneration: number }
  | { status: 'stale-company' | 'missing-run' | 'missing-proposal' }

export type OfficeAnchorPlacementResult =
  | { status: 'placed'; contentGeneration: number }
  | { status: 'already-placed' | 'stale-company' | 'missing-run' | 'missing-anchor' }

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
    inputGeneration: row.input_generation,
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
    SELECT company.id AS company_id, company.display_name, company.canonical_domain,
           company.revision, input_state.generation AS input_generation
    FROM companies AS company
    JOIN office_anchor_research_input_state AS input_state
      ON input_state.company_id = company.id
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
  const fingerprintInput = {
    contractVersion: 'office-anchor-input-v1',
    companyId: row.company_id,
    companyName: input.companyName,
    knownDomain: input.knownDomain ?? null,
    knownAliases: input.knownAliases,
    canonicalJobUrls: input.canonicalJobUrls,
    observedNycLocationLabels: input.observedNycLocationLabels,
  }
  const inputFingerprint = await sha256Hex(JSON.stringify(fingerprintInput))
  return {
    companyId: row.company_id,
    companyRevision: row.revision,
    inputGeneration: row.input_generation,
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
             id, company_id, company_revision, input_generation, input_fingerprint, state,
             terminal_code, terminal_reason_code, created_at, updated_at, completed_at, cleanup_verified_at
           )
           SELECT ?, company.id, ?, input_state.generation, ?, 'admitted', NULL, NULL, ?, ?, NULL, NULL
           FROM companies AS company
           JOIN office_anchor_research_input_state AS input_state
             ON input_state.company_id = company.id
           WHERE company.id = ?
             AND company.status = 'active'
             AND company.revision = ?
             AND input_state.generation = ?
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
          candidate.inputGeneration,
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
       JOIN office_anchor_research_input_state AS input_state
         ON input_state.company_id = company.id
       WHERE company.id = ?
         AND company.status = 'active'
         AND company.revision = ?
         AND input_state.generation = ?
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
    .bind(run.companyId, run.companyRevision, run.inputGeneration, run.id)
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

export async function readStoredOfficeAnchorProposal(
  db: D1Database,
  runId: string,
): Promise<StoredOfficeAnchorProposal | null> {
  const proposal = await db
    .prepare(
      `SELECT proposal.run_id, proposal.company_id, proposal.address, proposal.claimed_confidence
       FROM office_anchor_research_proposals AS proposal
       WHERE proposal.run_id = ?
       LIMIT 1`,
    )
    .bind(runId)
    .first<{
      run_id: string
      company_id: string
      address: string
      claimed_confidence: PendingOfficeAnchorProposal['claimedConfidence']
    }>()
  if (proposal === null) return null
  const evidence = await db
    .prepare(
      `SELECT evidence_id, url, source_domain
       FROM office_anchor_research_proposal_evidence
       WHERE proposal_run_id = ?
       ORDER BY sequence`,
    )
    .bind(runId)
    .all<{ evidence_id: string; url: string; source_domain: string }>()
  return {
    runId: proposal.run_id,
    companyId: proposal.company_id,
    address: proposal.address,
    claimedConfidence: proposal.claimed_confidence,
    evidence: evidence.results.map((reference) => ({
      evidenceId: reference.evidence_id,
      url: reference.url,
      sourceDomain: reference.source_domain,
    })),
  }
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
           AND input_generation = ?
           AND EXISTS (
             SELECT 1 FROM office_anchor_research_input_state AS input_state
             WHERE input_state.company_id = office_anchor_research_runs.company_id
               AND input_state.generation = office_anchor_research_runs.input_generation
           )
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
      .bind(now, run.id, run.companyRevision, run.inputGeneration),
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
  const finalState = hasProposal === null ? 'closed' : 'activation-pending'
  const results = await db.batch([
    db
      .prepare(
        `UPDATE office_anchor_research_runs
         SET state = ?,
             updated_at = ?,
             completed_at = CASE WHEN ? = 'activation-pending' THEN NULL ELSE ? END,
             cleanup_verified_at = ?
         WHERE id = ?
           AND state = 'cleanup-pending'
           AND (
             (? = 'activation-pending' AND terminal_code IS NULL AND EXISTS (
               SELECT 1 FROM office_anchor_research_proposals AS proposal
               WHERE proposal.run_id = office_anchor_research_runs.id
             )) OR
             (? = 'closed' AND terminal_code IS NOT NULL AND NOT EXISTS (
               SELECT 1 FROM office_anchor_research_proposals AS proposal
               WHERE proposal.run_id = office_anchor_research_runs.id
             ))
           )`,
      )
      .bind(finalState, now, finalState, now, now, runId, finalState, finalState),
    hasProposal === null
      ? db
        .prepare('DELETE FROM office_anchor_research_leases WHERE company_id = ? AND run_id = ?')
        .bind(run.companyId, run.id)
      : db.prepare('SELECT 0'),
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

function dateOnly(value: string): string {
  return value.slice(0, 10)
}

function boundedJson(value: JsonSerializable, name: string, maximumBytes = 10_000): string {
  const text = JSON.stringify(value)
  if (new TextEncoder().encode(text).byteLength > maximumBytes) {
    throw new Error(`${name} exceeds ${maximumBytes} bytes`)
  }
  return text
}

function publisherIdentity(sourceDomain: string): string {
  const hostname = sourceDomain.toLowerCase().replace(/\.+$/, '')
  return getDomain(hostname, { allowPrivateDomains: true }) ?? hostname
}

function claimedConfidenceLevel(claimedConfidence: PendingOfficeAnchorProposal['claimedConfidence']): 1 | 2 | 3 {
  if (claimedConfidence === 'verified') return 3
  if (claimedConfidence === 'corroborated') return 2
  return 1
}

export function deriveOfficeAnchorConfidenceLevel(
  claimedConfidence: PendingOfficeAnchorProposal['claimedConfidence'],
  evidence: readonly ResearchEvidenceReference[],
  canonicalDomain: string | null,
): 1 | 2 | 3 {
  const publisherDomains = new Set(evidence.map(({ sourceDomain }) => publisherIdentity(sourceDomain)))
  const companyDomain = canonicalDomain === null ? null : publisherIdentity(canonicalDomain)
  const cap: 1 | 2 | 3 = companyDomain !== null && publisherDomains.has(companyDomain)
    ? 3
    : publisherDomains.size >= 2
      ? 2
      : 1
  const claimed = claimedConfidenceLevel(claimedConfidence)
  return claimed < cap ? claimed : cap
}

async function readCompanyCanonicalDomain(db: D1Database, companyId: string): Promise<string | null> {
  const row = await db
    .prepare('SELECT canonical_domain FROM companies WHERE id = ?')
    .bind(companyId)
    .first<{ canonical_domain: string | null }>()
  return row?.canonical_domain ?? null
}

async function closeActivationRun(
  db: D1Database,
  run: OfficeAnchorResearchRun,
  terminalCode: OfficeAnchorResearchTerminalCode,
  now: string,
): Promise<boolean> {
  const results = await db.batch([
    db
      .prepare(
        `UPDATE office_anchor_research_runs
         SET state = 'closed',
             terminal_code = ?,
             terminal_reason_code = NULL,
             updated_at = ?,
             completed_at = ?,
             cleanup_verified_at = COALESCE(cleanup_verified_at, ?)
         WHERE id = ?
           AND state IN ('activation-pending', 'publication-pending')
           AND cleanup_verified_at IS NOT NULL`,
      )
      .bind(terminalCode, now, now, now, run.id),
    db
      .prepare(
        `DELETE FROM office_anchor_research_leases
         WHERE company_id = ? AND run_id = ?`,
      )
      .bind(run.companyId, run.id),
  ])
  return results[0]?.meta.changes === 1
}

export async function closeOfficeAnchorResearchActivationRun(
  db: D1Database,
  runId: string,
  terminalCode: Extract<OfficeAnchorResearchTerminalCode, 'stale-company'>,
  now = isoNow(),
): Promise<boolean> {
  const run = await readOfficeAnchorResearchRun(db, runId)
  if (run === null) return false
  return closeActivationRun(db, run, terminalCode, now)
}

async function readActivationRow(
  db: D1Database,
  runId: string,
): Promise<{
  state: 'pending-anchor' | 'activated' | 'superseded'
  company_id: string
  address: string
  anchor_generation: number | null
} | null> {
  return db
    .prepare(
      `SELECT state, company_id, address, anchor_generation
       FROM office_anchor_research_activations
       WHERE run_id = ?`,
    )
    .bind(runId)
    .first<{
      state: 'pending-anchor' | 'activated' | 'superseded'
      company_id: string
      address: string
      anchor_generation: number | null
    }>()
}

export async function activateOfficeAnchorResearchRun(
  db: D1Database,
  runId: string,
  now = isoNow(),
): Promise<OfficeAnchorActivationResult> {
  const run = await readOfficeAnchorResearchRun(db, runId)
  if (run === null) return { status: 'missing-run' }
  if (run.state !== 'activation-pending') {
    const existing = await readActivationRow(db, runId)
    if (
      (run.state === 'publication-pending' ||
        (run.state === 'closed' && run.terminalCode === 'activated')) &&
      existing !== null &&
      existing.state === 'activated' &&
      existing.anchor_generation !== null
    ) {
      return { status: 'already-activated', contentGeneration: existing.anchor_generation }
    }
    return { status: 'stale-company' }
  }
  const proposal = await readStoredOfficeAnchorProposal(db, runId)
  if (proposal === null) return { status: 'missing-proposal' }
  const candidate = await buildOfficeAnchorResearchCandidate(db, run.companyId)
  if (
    candidate === null ||
    candidate.companyRevision !== run.companyRevision ||
    candidate.inputGeneration !== run.inputGeneration ||
    candidate.inputFingerprint !== run.inputFingerprint
  ) {
    await closeActivationRun(db, run, 'stale-company', now)
    return { status: 'stale-company' }
  }
  const canonicalDomain = await readCompanyCanonicalDomain(db, run.companyId)
  const confidenceLevel = deriveOfficeAnchorConfidenceLevel(
    proposal.claimedConfidence,
    proposal.evidence,
    canonicalDomain,
  )

  const evidenceJson = boundedJson({
    kind: 'office-address',
    runId,
    evidence: proposal.evidence,
  }, 'office anchor evidence')

  const activationInsert = await db
    .prepare(
      `INSERT OR IGNORE INTO office_anchor_research_activations (
         run_id, company_id, state, address, confidence_level, borough, latitude, longitude,
         census_matched_address, census_audit_json, evidence_json,
         anchor_generation, created_at, activated_at
       )
       SELECT run.id, run.company_id, 'pending-anchor', proposal.address,
              ?, NULL, NULL, NULL, NULL, NULL, json(?), NULL, ?, NULL
       FROM office_anchor_research_runs AS run
       JOIN office_anchor_research_proposals AS proposal ON proposal.run_id = run.id
       WHERE run.id = ?
         AND run.company_id = ?
         AND run.company_revision = ?
         AND run.input_generation = ?
         AND run.input_fingerprint = ?
         AND run.state = 'activation-pending'
         AND run.cleanup_verified_at IS NOT NULL
         AND EXISTS (
           SELECT 1 FROM office_anchor_research_leases AS lease
           WHERE lease.company_id = run.company_id AND lease.run_id = run.id
         )
         AND EXISTS (
           SELECT 1 FROM companies AS company
           JOIN office_anchor_research_input_state AS input_state
             ON input_state.company_id = company.id
           WHERE company.id = run.company_id
             AND company.status = 'active'
             AND company.revision = run.company_revision
             AND input_state.generation = run.input_generation
         )
         AND EXISTS (
           SELECT 1 FROM jobs AS job
           WHERE job.company_id = run.company_id AND job.active = 1 AND job.role_eligible = 1
         )
         AND NOT EXISTS (
           SELECT 1 FROM company_anchors AS anchor
           WHERE anchor.company_id = run.company_id AND anchor.kind = 'exact'
         )`,
    )
    .bind(
      confidenceLevel,
      evidenceJson,
      now,
      run.id,
      run.companyId,
      run.companyRevision,
      run.inputGeneration,
      run.inputFingerprint,
    )
    .run()

  const activation = await readActivationRow(db, runId)
  if (activationInsert.meta.changes !== 1 && activation?.state !== 'pending-anchor') {
    await closeActivationRun(db, run, 'stale-company', now)
    return { status: 'stale-company' }
  }

  const results = await db.batch([
    db
      .prepare(
        `INSERT INTO company_anchors (
           company_id, kind, confidence_level, label, address, borough, latitude, longitude,
           evidence_json, source, reviewed_at
         )
         SELECT activation.company_id, 'exact', activation.confidence_level, 'Likely New York office',
                activation.address, NULL, NULL, NULL,
                json(activation.evidence_json), 'research', ?
         FROM office_anchor_research_activations AS activation
         JOIN office_anchor_research_runs AS run ON run.id = activation.run_id
         WHERE activation.run_id = ?
           AND activation.state = 'pending-anchor'
           AND run.state = 'activation-pending'
           AND run.company_revision = ?
           AND run.input_generation = ?
           AND run.input_fingerprint = ?
           AND EXISTS (
             SELECT 1 FROM office_anchor_research_leases AS lease
             WHERE lease.company_id = run.company_id AND lease.run_id = run.id
           )
           AND EXISTS (
             SELECT 1 FROM companies AS company
             JOIN office_anchor_research_input_state AS input_state
               ON input_state.company_id = company.id
             WHERE company.id = run.company_id
               AND company.status = 'active'
               AND company.revision = run.company_revision
               AND input_state.generation = run.input_generation
           )
           AND EXISTS (
             SELECT 1 FROM jobs AS job
             WHERE job.company_id = run.company_id AND job.active = 1 AND job.role_eligible = 1
           )
           AND NOT EXISTS (
             SELECT 1 FROM company_anchors AS anchor
             WHERE anchor.company_id = run.company_id AND anchor.kind = 'exact'
           )`,
      )
      .bind(dateOnly(now), run.id, run.companyRevision, run.inputGeneration, run.inputFingerprint),
    db
      .prepare(
        `UPDATE office_anchor_research_activations
         SET state = 'activated',
             anchor_generation = (
               SELECT content_generation FROM publication_state WHERE singleton_id = 1
             ),
             activated_at = ?
         WHERE run_id = ? AND state = 'pending-anchor'
           AND EXISTS (
             SELECT 1 FROM company_anchors AS anchor
             WHERE anchor.company_id = office_anchor_research_activations.company_id
               AND anchor.source = 'research'
               AND anchor.address = office_anchor_research_activations.address
               AND anchor.confidence_level = office_anchor_research_activations.confidence_level
               AND anchor.evidence_json = office_anchor_research_activations.evidence_json
           )`,
      )
      .bind(now, run.id),
    db
      .prepare(
        `INSERT OR IGNORE INTO office_anchor_geocode_debt (
           run_id, company_id, address, retry_count, last_error_code,
           next_retry_at, created_at, updated_at
         )
         SELECT activation.run_id, activation.company_id, activation.address,
                0, NULL, ?, ?, ?
         FROM office_anchor_research_activations AS activation
         JOIN company_anchors AS anchor ON anchor.company_id = activation.company_id
         WHERE activation.run_id = ?
           AND activation.state = 'activated'
           AND anchor.source = 'research'
           AND anchor.address = activation.address
           AND anchor.borough IS NULL
           AND anchor.latitude IS NULL
           AND anchor.longitude IS NULL`,
      )
      .bind(now, now, now, run.id),
    db
      .prepare(
        `UPDATE office_anchor_research_runs
         SET state = 'publication-pending', updated_at = ?
         WHERE id = ? AND state = 'activation-pending'
           AND EXISTS (
             SELECT 1 FROM office_anchor_research_activations AS activation
             WHERE activation.run_id = office_anchor_research_runs.id
               AND activation.state = 'activated'
               AND activation.anchor_generation IS NOT NULL
           )`,
      )
      .bind(now, run.id),
  ])
  if (
    results[1]?.meta.changes !== 1 ||
    results[2]?.meta.changes !== 1 ||
    results[3]?.meta.changes !== 1
  ) {
    const [latestRun, latestActivation] = await Promise.all([
      readOfficeAnchorResearchRun(db, run.id),
      readActivationRow(db, run.id),
    ])
    if (
      latestRun !== null &&
      (latestRun.state === 'publication-pending' ||
        (latestRun.state === 'closed' && latestRun.terminalCode === 'activated')) &&
      latestActivation?.state === 'activated' &&
      latestActivation.anchor_generation !== null
    ) {
      return {
        status: 'already-activated',
        contentGeneration: latestActivation.anchor_generation,
      }
    }
    await db
      .prepare(
        `UPDATE office_anchor_research_activations
         SET state = 'superseded'
         WHERE run_id = ? AND state = 'pending-anchor'`,
      )
      .bind(run.id)
      .run()
    await closeActivationRun(db, run, 'stale-company', now)
    return { status: 'stale-company' }
  }
  const activated = await readActivationRow(db, run.id)
  const anchorGeneration = activated?.anchor_generation
  if (anchorGeneration === undefined || anchorGeneration === null || !Number.isInteger(anchorGeneration) || anchorGeneration < 1) {
    throw new Error('publication generation did not advance for research anchor')
  }
  return { status: 'activated', contentGeneration: anchorGeneration }
}

function nextGeocodeRetryAt(now: string, retryCount: number): string {
  const minutes = Math.min(24 * 60, 15 * 2 ** Math.max(0, retryCount))
  return new Date(Date.parse(now) + minutes * 60_000).toISOString()
}

export async function recordOfficeAnchorGeocodeRetryDebt(
  db: D1Database,
  runId: string,
  code: GeocodeRetryCode,
  now = isoNow(),
): Promise<boolean> {
  const activation = await readActivationRow(db, runId)
  if (activation === null || activation.state !== 'activated') return false
  const result = await db
    .prepare(
      `INSERT INTO office_anchor_geocode_debt (
         run_id, company_id, address, retry_count, last_error_code, next_retry_at, created_at, updated_at
       )
       SELECT ?, ?, ?, 0, ?, ?, ?, ?
       WHERE EXISTS (
         SELECT 1 FROM company_anchors AS anchor
         WHERE anchor.company_id = ?
           AND anchor.source = 'research'
           AND anchor.address = ?
           AND anchor.borough IS NULL
           AND anchor.latitude IS NULL
           AND anchor.longitude IS NULL
       )
         ON CONFLICT(run_id) DO UPDATE SET
           retry_count = MIN(
             5,
             office_anchor_geocode_debt.retry_count +
               CASE WHEN office_anchor_geocode_debt.last_error_code IS NULL THEN 0 ELSE 1 END
           ),
           last_error_code = excluded.last_error_code,
           next_retry_at = CASE
             WHEN office_anchor_geocode_debt.last_error_code IS NULL THEN excluded.next_retry_at
             WHEN office_anchor_geocode_debt.retry_count = 0 THEN ?
             WHEN office_anchor_geocode_debt.retry_count = 1 THEN ?
             WHEN office_anchor_geocode_debt.retry_count = 2 THEN ?
             WHEN office_anchor_geocode_debt.retry_count = 3 THEN ?
             ELSE office_anchor_geocode_debt.next_retry_at
           END,
         updated_at = excluded.updated_at
       WHERE office_anchor_geocode_debt.retry_count < 5`,
    )
    .bind(
      runId,
      activation.company_id,
      activation.address,
      code,
      nextGeocodeRetryAt(now, 0),
      now,
      now,
      activation.company_id,
      activation.address,
      nextGeocodeRetryAt(now, 1),
      nextGeocodeRetryAt(now, 2),
      nextGeocodeRetryAt(now, 3),
      nextGeocodeRetryAt(now, 4),
    )
    .run()
  return result.meta.changes >= 1
}

export async function clearOfficeAnchorGeocodeDebt(
  db: D1Database,
  runId: string,
): Promise<void> {
  await db.prepare('DELETE FROM office_anchor_geocode_debt WHERE run_id = ?').bind(runId).run()
}

export async function listDueOfficeAnchorGeocodeDebt(
  db: D1Database,
  now = isoNow(),
  limit = 10,
): Promise<Array<{ runId: string; address: string }>> {
  const rows = await db
    .prepare(
      `SELECT debt.run_id, debt.address
       FROM office_anchor_geocode_debt AS debt
       JOIN company_anchors AS anchor ON anchor.company_id = debt.company_id
       WHERE debt.next_retry_at <= ?
         AND debt.retry_count < 5
         AND anchor.source = 'research'
         AND anchor.address = debt.address
         AND anchor.borough IS NULL
         AND anchor.latitude IS NULL
         AND anchor.longitude IS NULL
       ORDER BY debt.next_retry_at, debt.run_id
       LIMIT ?`,
    )
    .bind(now, limit)
    .all<{ run_id: string; address: string }>()
  return rows.results.map((row) => ({ runId: row.run_id, address: row.address }))
}

export async function enrichOfficeAnchorResearchPlacement(
  db: D1Database,
  runId: string,
  placement: OfficeAnchorPlacement,
  _now = isoNow(),
): Promise<OfficeAnchorPlacementResult> {
  const run = await readOfficeAnchorResearchRun(db, runId)
  if (run === null) return { status: 'missing-run' }
  const activation = await readActivationRow(db, runId)
  if (activation === null || activation.state !== 'activated') return { status: 'missing-anchor' }
  if (placement.matchedAddress.length < 1 || placement.matchedAddress.length > 500) {
    throw new Error('census matched address must be between 1 and 500 characters')
  }
  if (
    !Number.isFinite(placement.latitude) ||
    !Number.isFinite(placement.longitude) ||
    placement.latitude < 40.49 ||
    placement.latitude > 40.93 ||
    placement.longitude < -74.27 ||
    placement.longitude > -73.68
  ) {
    throw new Error('census placement coordinates must be inside NYC bounds')
  }
  const censusAuditJson = boundedJson(placement.audit, 'census audit')
  const current = await db
    .prepare(
      `SELECT anchor.borough AS anchor_borough,
              anchor.latitude AS anchor_latitude,
              anchor.longitude AS anchor_longitude,
              activation.borough AS activation_borough,
              activation.latitude AS activation_latitude,
              activation.longitude AS activation_longitude
       FROM office_anchor_research_activations AS activation
       JOIN company_anchors AS anchor ON anchor.company_id = activation.company_id
       WHERE activation.run_id = ?
         AND activation.state = 'activated'
         AND anchor.source = 'research'
         AND anchor.address = activation.address`,
    )
    .bind(runId)
    .first<{
      anchor_borough: NycBorough | null
      anchor_latitude: number | null
      anchor_longitude: number | null
      activation_borough: NycBorough | null
      activation_latitude: number | null
      activation_longitude: number | null
    }>()
  if (current === null) return { status: 'missing-anchor' }
  const alreadyPlaced = current.anchor_borough !== null
  if (
    (current.anchor_borough !== null && current.anchor_borough !== placement.borough) ||
    (current.anchor_latitude !== null && current.anchor_latitude !== placement.latitude) ||
    (current.anchor_longitude !== null && current.anchor_longitude !== placement.longitude) ||
    (current.activation_borough !== null && current.activation_borough !== placement.borough) ||
    (current.activation_latitude !== null && current.activation_latitude !== placement.latitude) ||
    (current.activation_longitude !== null && current.activation_longitude !== placement.longitude)
  ) {
    return { status: 'stale-company' }
  }

  const results = await db.batch([
    db
      .prepare(
        `UPDATE office_anchor_research_activations
         SET borough = ?, latitude = ?, longitude = ?,
             census_matched_address = ?, census_audit_json = json(?)
         WHERE run_id = ? AND state = 'activated' AND address = ?
           AND (borough IS NULL OR borough = ?)
           AND (latitude IS NULL OR latitude = ?)
           AND (longitude IS NULL OR longitude = ?)
           AND EXISTS (
             SELECT 1 FROM company_anchors AS anchor
             WHERE anchor.company_id = office_anchor_research_activations.company_id
               AND anchor.source = 'research'
               AND anchor.address = office_anchor_research_activations.address
               AND (anchor.borough IS NULL OR anchor.borough = ?)
               AND (anchor.latitude IS NULL OR anchor.latitude = ?)
               AND (anchor.longitude IS NULL OR anchor.longitude = ?)
           )`,
      )
      .bind(
        placement.borough,
        placement.latitude,
        placement.longitude,
        placement.matchedAddress,
        censusAuditJson,
        runId,
        activation.address,
        placement.borough,
        placement.latitude,
        placement.longitude,
        placement.borough,
        placement.latitude,
        placement.longitude,
      ),
    db
      .prepare(
        `UPDATE company_anchors
         SET borough = ?, latitude = ?, longitude = ?
         WHERE company_id = ?
           AND source = 'research'
           AND address = ?
           AND (borough IS NULL OR borough = ?)
           AND (latitude IS NULL OR latitude = ?)
           AND (longitude IS NULL OR longitude = ?)
           AND EXISTS (
             SELECT 1 FROM office_anchor_research_activations AS activation
             WHERE activation.run_id = ?
               AND activation.company_id = company_anchors.company_id
               AND activation.address = company_anchors.address
               AND activation.state = 'activated'
               AND activation.borough = ?
               AND activation.latitude = ?
               AND activation.longitude = ?
               AND activation.census_matched_address = ?
               AND activation.census_audit_json = json(?)
           )`,
      )
      .bind(
        placement.borough,
        placement.latitude,
        placement.longitude,
        activation.company_id,
        activation.address,
        placement.borough,
        placement.latitude,
        placement.longitude,
        runId,
        placement.borough,
        placement.latitude,
        placement.longitude,
        placement.matchedAddress,
        censusAuditJson,
      ),
    db
      .prepare(
        `DELETE FROM office_anchor_geocode_debt
         WHERE run_id = ?
           AND EXISTS (
             SELECT 1 FROM office_anchor_research_activations AS activation
             JOIN company_anchors AS anchor ON anchor.company_id = activation.company_id
             WHERE activation.run_id = office_anchor_geocode_debt.run_id
               AND activation.state = 'activated'
               AND activation.address = anchor.address
               AND activation.borough = anchor.borough
               AND activation.latitude = anchor.latitude
               AND activation.longitude = anchor.longitude
               AND activation.census_audit_json IS NOT NULL
           )`,
      )
      .bind(runId),
  ])
  if (results[0]?.meta.changes !== 1 || (results[1]?.meta.changes ?? 0) < 1) {
    return { status: 'stale-company' }
  }

  const generation = await db
    .prepare('SELECT content_generation FROM publication_state WHERE singleton_id = 1')
    .first<{ content_generation: number }>()
  const contentGeneration = generation?.content_generation ?? null
  if (contentGeneration === null || !Number.isInteger(contentGeneration) || contentGeneration < 1) {
    throw new Error('publication generation did not advance for research placement')
  }
  return alreadyPlaced
    ? { status: 'already-placed' }
    : { status: 'placed', contentGeneration }
}

export async function completeOfficeAnchorResearchPublication(
  db: D1Database,
  runId: string,
  now = isoNow(),
): Promise<'completed' | 'pending' | 'missing-run'> {
  const run = await readOfficeAnchorResearchRun(db, runId)
  if (run === null) return 'missing-run'
  if (run.state === 'closed' && run.terminalCode === 'activated') return 'completed'
  if (run.state !== 'publication-pending') return 'pending'
  const row = await db
    .prepare(
      `SELECT activation.anchor_generation, publication.published_generation
       FROM office_anchor_research_activations AS activation
       JOIN publication_state AS publication ON publication.singleton_id = 1
       WHERE activation.run_id = ?
         AND activation.state = 'activated'
         AND activation.anchor_generation IS NOT NULL`,
    )
    .bind(runId)
    .first<{ anchor_generation: number; published_generation: number }>()
  if (row === null || row.published_generation < row.anchor_generation) return 'pending'
  return (await closeActivationRun(db, run, 'activated', now)) ? 'completed' : 'pending'
}
