import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { ROLE_RULE_VERSION } from '../../src/data/roles/classifier'
import { boardId, seedCompany, T0, T1, T2, T3 } from '../test/normalized-seed'
import type { PendingOfficeAnchorProposal } from './contracts'
import {
  activateOfficeAnchorResearchRun,
  buildOfficeAnchorResearchCandidate,
  cancelOfficeAnchorResearchDispatch,
  claimOfficeAnchorResearchDispatch,
  claimOfficeAnchorResearchDispatchForRun,
  closeOfficeAnchorResearchRun,
  completeOfficeAnchorResearchDispatch,
  deriveOfficeAnchorConfidenceLevel,
  enrichOfficeAnchorResearchPlacement,
  finalizeOfficeAnchorResearchCleanup,
  readOfficeAnchorResearchRun,
  recordOfficeAnchorGeocodeRetryDebt,
  releaseOfficeAnchorResearchLease,
  reserveOfficeAnchorResearchRun,
  stageOfficeAnchorResearchTerminal,
  storeOfficeAnchorResearchCandidate,
} from './repository'

type ConfidenceCase = readonly [
  label: string,
  claimedConfidence: PendingOfficeAnchorProposal['claimedConfidence'],
  domains: readonly { sourceDomain: string }[],
  canonicalDomain: string,
  expected: 1 | 2 | 3,
]

type D1AuditCell = string | number | null | ArrayBuffer
type D1AuditRow = { readonly [column: string]: D1AuditCell }

const sqliteTextCellSchema = z.string()

function sqliteTextCell(cell: D1AuditCell): string | null {
  const parsed = sqliteTextCellSchema.safeParse(cell)
  return parsed.success ? parsed.data : null
}

async function seedEligibleCompany(id: string, options: { anchor?: boolean } = {}) {
  const company = await seedCompany(env.DB, { id, sequence: null, anchor: options.anchor ?? false })
  await env.DB
    .prepare(
      `INSERT INTO jobs (
         id, company_id, provider, board_id, title, location_label, team, department,
         workplace_type, source, source_url, published_at, captured_at, borough,
         location_rule_id, location_rule_version, role_eligible, role_family,
         role_rule_id, role_rule_version, first_seen_at, last_seen_at, active
       ) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, 'hybrid', ?, ?, ?, ?, 'manhattan',
         'alias.manhattan', 'test-location-v1', 1, 'engineering',
         'include.engineering', ?, ?, ?, 1)`,
    )
    .bind(
      `${id}:job-1`,
      company.id,
      company.board.provider,
      boardId(company),
      'Senior Software Engineer',
      'New York, NY',
      company.board.provider,
      `https://jobs.example.com/${id}/job-1`,
      '2026-08-13T10:00:00.000Z',
      '2026-08-13',
      ROLE_RULE_VERSION,
      T0,
      T0,
    )
    .run()
  return company
}

describe('office anchor research repository', () => {
  it.each([
    ['one public source caps at level 1', 'verified', [{ sourceDomain: 'publisher.example' }], 'company.example', 1],
    ['two independent public sources cap at level 2', 'verified', [{ sourceDomain: 'first.example' }, { sourceDomain: 'second.example' }], 'company.example', 2],
    ['employer-owned evidence caps at level 3', 'verified', [{ sourceDomain: 'www.company.example' }], 'company.example', 3],
    ['lower model claim lowers the derived level', 'likely', [{ sourceDomain: 'www.company.example' }], 'company.example', 1],
    ['private-suffix tenants do not count as employer-owned', 'verified', [{ sourceDomain: 'bar.github.io' }], 'foo.github.io', 1],
  ] satisfies readonly ConfidenceCase[])('derives confidence level: %s', (_label, claimedConfidence, domains, canonicalDomain, expected) => {
    expect(deriveOfficeAnchorConfidenceLevel(
      claimedConfidence,
      domains.map((domain, index) => ({
        evidenceId: `ev_${index}`,
        sourceDomain: domain.sourceDomain,
        url: `https://${domain.sourceDomain}/office`,
      })),
      canonicalDomain,
    )).toBe(expected)
  })

  it('selects active unanchored companies with active eligible jobs only', async () => {
    await seedEligibleCompany('eligible')
    await seedEligibleCompany('anchored', { anchor: true })
    await seedCompany(env.DB, { id: 'no-jobs', sequence: null, anchor: false })

    const candidate = await buildOfficeAnchorResearchCandidate(env.DB)

    expect(candidate).toMatchObject({
      companyId: 'eligible',
      input: {
        companyName: 'eligible Incorporated',
        knownDomain: 'eligible.example',
        canonicalJobUrls: ['https://jobs.example.com/eligible/job-1'],
        observedNycLocationLabels: ['New York, NY'],
      },
    })
  })

  it('builds stable bounded input and fingerprint ordering', async () => {
    await seedEligibleCompany('stable')
    await env.DB
      .prepare(
        `INSERT INTO company_source_aliases (
           adapter_id, source_employer_id, company_id, observed_name, observed_domain,
           first_seen_at, last_seen_at
         ) VALUES ('lever', 'stable-extra', 'stable', 'AAA Stable', 'stable.example', ?, ?)`,
      )
      .bind(T0, T0)
      .run()
    await env.DB
      .prepare(
        `INSERT INTO jobs (
           id, company_id, provider, board_id, title, location_label, workplace_type,
           source, source_url, published_at, captured_at, borough, location_rule_id,
           location_rule_version, role_eligible, role_family, role_rule_id,
           role_rule_version, first_seen_at, last_seen_at, active
         ) VALUES (
           'stable:job-2', 'stable', 'greenhouse', 'stable-board', 'Staff Engineer',
           'Manhattan, NY', 'hybrid', 'greenhouse', 'https://jobs.example.com/stable/job-0',
           '2026-08-13T10:00:00.000Z', '2026-08-13', 'manhattan',
           'alias.manhattan', 'test-location-v1', 1, 'engineering',
           'include.engineering', ?, ?, ?, 1
         )`,
      )
      .bind(ROLE_RULE_VERSION, T0, T0)
      .run()

    const first = await buildOfficeAnchorResearchCandidate(env.DB, 'stable')
    const second = await buildOfficeAnchorResearchCandidate(env.DB, 'stable')

    expect(first).toEqual(second)
    expect(first?.input.knownAliases).toEqual(['AAA Stable', 'stable Incorporated'])
    expect(first?.input.canonicalJobUrls).toEqual([
      'https://jobs.example.com/stable/job-0',
      'https://jobs.example.com/stable/job-1',
    ])
    expect(first?.input.observedNycLocationLabels).toEqual(['Manhattan, NY', 'New York, NY'])
    expect(first?.inputFingerprint).toMatch(/^[0-9a-f]{64}$/)
  })

  it('does not include the run ID caseId in the input fingerprint', async () => {
    await seedEligibleCompany('fingerprint')
    const candidate = await buildOfficeAnchorResearchCandidate(env.DB, 'fingerprint')
    expect(candidate).not.toBeNull()
    const first = { ...candidate!.input, caseId: 'run-first' }
    const second = { ...candidate!.input, caseId: 'run-second' }
    const firstFingerprint = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify({ ...first, caseId: '' })))
    const secondFingerprint = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify({ ...second, caseId: '' })))
    expect([...new Uint8Array(firstFingerprint)]).toEqual([...new Uint8Array(secondFingerprint)])
    expect(candidate!.input.caseId).toBe('fingerprint')
  })

  it('admits one reservation per leased company and keeps daily budget after run deletion', async () => {
    await seedEligibleCompany('once')
    await seedEligibleCompany('budget-two')

    const first = await reserveOfficeAnchorResearchRun(env.DB, {
      companyId: 'once',
      now: T1,
      dailyBudget: 1,
      createRunId: () => 'run-once',
    })
    expect(first.status).toBe('reserved')

    const duplicate = await reserveOfficeAnchorResearchRun(env.DB, {
      companyId: 'once',
      now: T1,
      dailyBudget: 1,
      createRunId: () => 'run-duplicate',
    })
    expect(duplicate).toEqual({ status: 'busy', companyId: 'once', runId: 'run-once' })

    await releaseOfficeAnchorResearchLease(env.DB, 'once', 'run-once')
    await env.DB.prepare('DELETE FROM office_anchor_research_dispatch WHERE run_id = ?').bind('run-once').run()
    await env.DB.prepare('DELETE FROM office_anchor_research_runs WHERE id = ?').bind('run-once').run()

    const exhausted = await reserveOfficeAnchorResearchRun(env.DB, {
      companyId: 'budget-two',
      now: T1,
      dailyBudget: 1,
      createRunId: () => 'run-budget-two',
    })
    expect(exhausted.status).toBe('daily-budget-exhausted')
  })

  it('recovers expired leases and rejects stale-owner release', async () => {
    await seedEligibleCompany('lease')
    const first = await reserveOfficeAnchorResearchRun(env.DB, {
      companyId: 'lease',
      now: T1,
      leaseMilliseconds: 1,
      createRunId: () => 'run-old',
    })
    expect(first.status).toBe('reserved')

    const second = await reserveOfficeAnchorResearchRun(env.DB, {
      companyId: 'lease',
      now: T2,
      createRunId: () => 'run-new',
    })
    expect(second.status).toBe('reserved')
    await expect(releaseOfficeAnchorResearchLease(env.DB, 'lease', 'run-old')).resolves.toBe(false)
  })

  it('concurrent daily-budget reservations admit at most the allowed count and do not leave failed leases', async () => {
    await seedEligibleCompany('budget-a')
    await seedEligibleCompany('budget-b')

    const results = await Promise.all([
      reserveOfficeAnchorResearchRun(env.DB, {
        companyId: 'budget-a',
        now: T1,
        dailyBudget: 1,
        createRunId: () => 'run-budget-a',
      }),
      reserveOfficeAnchorResearchRun(env.DB, {
        companyId: 'budget-b',
        now: T1,
        dailyBudget: 1,
        createRunId: () => 'run-budget-b',
      }),
    ])

    expect(results.filter((result) => result.status === 'reserved')).toHaveLength(1)
    expect(results.filter((result) => result.status === 'daily-budget-exhausted')).toHaveLength(1)
    await expect(
      env.DB.prepare('SELECT COUNT(*) AS count FROM office_anchor_research_admissions WHERE admitted_on = ?').bind(T1.slice(0, 10)).first(),
    ).resolves.toEqual({ count: 1 })
    await expect(
      env.DB.prepare('SELECT COUNT(*) AS count FROM office_anchor_research_leases').first(),
    ).resolves.toEqual({ count: 1 })
  })

  it('claims dispatch with run-specific token fencing', async () => {
    await seedEligibleCompany('dispatch')
    await seedEligibleCompany('dispatch-other')
    const reservation = await reserveOfficeAnchorResearchRun(env.DB, {
      companyId: 'dispatch',
      now: T1,
      createRunId: () => 'run-dispatch',
    })
    expect(reservation.status).toBe('reserved')
    await reserveOfficeAnchorResearchRun(env.DB, {
      companyId: 'dispatch-other',
      now: T1,
      createRunId: () => 'run-dispatch-other',
    })
    const claim = await claimOfficeAnchorResearchDispatchForRun(env.DB, 'run-dispatch', T2, 60_000, () => 'dispatch-token')
    expect(claim).toMatchObject({ runId: 'run-dispatch', token: 'dispatch-token' })
    await expect(completeOfficeAnchorResearchDispatch(env.DB, 'run-dispatch', 'wrong-token', T3)).resolves.toBe(false)
    await expect(completeOfficeAnchorResearchDispatch(env.DB, 'run-dispatch', 'dispatch-token', T3)).resolves.toBe(true)
    await expect(readOfficeAnchorResearchRun(env.DB, 'run-dispatch')).resolves.toMatchObject({ state: 'running' })
    const otherClaim = await claimOfficeAnchorResearchDispatch(env.DB, T2, 60_000, () => 'other-token')
    expect(otherClaim).toMatchObject({ runId: 'run-dispatch-other' })
    await expect(cancelOfficeAnchorResearchDispatch(env.DB, 'run-dispatch-other', 'other-token')).resolves.toBe(true)
    await expect(
      env.DB.prepare('SELECT state FROM office_anchor_research_dispatch WHERE run_id = ?').bind('run-dispatch-other').first(),
    ).resolves.toEqual({ state: 'canceled' })
  })

  it('rejects late proposals after an exact anchor appears and never writes anchors', async () => {
    await seedEligibleCompany('late')
    const reservation = await reserveOfficeAnchorResearchRun(env.DB, {
      companyId: 'late',
      now: T1,
      createRunId: () => 'run-late',
    })
    expect(reservation.status).toBe('reserved')
    await env.DB
      .prepare(
        `INSERT INTO company_anchors (
           company_id, kind, confidence_level, label, address, borough, latitude,
           longitude, evidence_json, source, reviewed_at
         ) VALUES (
           'late', 'exact', 3, 'Late office', '1 Broadway, New York, NY',
           'manhattan', 40.7, -74.0, '[]', 'manual', '2026-08-13'
         )`,
      )
      .run()

    await expect(storeOfficeAnchorResearchCandidate(env.DB, 'run-late', {
      status: 'candidate',
      address: '120 Broadway, New York, NY 10271',
      evidenceIds: ['ev_one'],
      claimedConfidence: 'likely',
    }, [{ evidenceId: 'ev_one', sourceDomain: 'example.com', url: 'https://example.com/office' }], T3)).resolves.toBe('stale-company')

    await expect(readOfficeAnchorResearchRun(env.DB, 'run-late')).resolves.toMatchObject({
      state: 'cleanup-pending',
      terminalCode: 'stale-company',
      cleanupVerifiedAt: null,
    })
    await expect(
      env.DB.prepare('SELECT COUNT(*) AS count FROM office_anchor_research_proposals').first(),
    ).resolves.toEqual({ count: 0 })
    await expect(
      env.DB.prepare('SELECT COUNT(*) AS count FROM company_anchors WHERE source != "manual"').first(),
    ).resolves.toEqual({ count: 0 })
  })

  it('rejects a late proposal after the D1 research input generation changes', async () => {
    await seedEligibleCompany('input-drift')
    await reserveOfficeAnchorResearchRun(env.DB, {
      companyId: 'input-drift',
      now: T1,
      createRunId: () => 'run-input-drift',
    })
    const before = await env.DB
      .prepare(
        `SELECT run.company_revision, run.input_generation, input_state.generation
         FROM office_anchor_research_runs AS run
         JOIN office_anchor_research_input_state AS input_state
           ON input_state.company_id = run.company_id
         WHERE run.id = 'run-input-drift'`,
      )
      .first<{ company_revision: number; input_generation: number; generation: number }>()
    await env.DB
      .prepare("UPDATE jobs SET location_label = 'Brooklyn, NY' WHERE company_id = 'input-drift'")
      .run()
    const after = await env.DB
      .prepare(
        `SELECT company.revision AS company_revision, input_state.generation
         FROM companies AS company
         JOIN office_anchor_research_input_state AS input_state
           ON input_state.company_id = company.id
         WHERE company.id = 'input-drift'`,
      )
      .first<{ company_revision: number; generation: number }>()

    expect(after?.company_revision).toBe(before?.company_revision)
    expect(after?.generation).toBe((before?.input_generation ?? 0) + 1)
    await expect(storeOfficeAnchorResearchCandidate(env.DB, 'run-input-drift', {
      status: 'candidate',
      address: '120 Broadway, New York, NY 10271',
      evidenceIds: ['ev_one'],
      claimedConfidence: 'likely',
    }, [{
      evidenceId: 'ev_one',
      sourceDomain: 'example.com',
      url: 'https://example.com/office',
    }], T3)).resolves.toBe('stale-company')
    await expect(
      env.DB.prepare('SELECT COUNT(*) AS count FROM office_anchor_research_proposals').first(),
    ).resolves.toEqual({ count: 0 })
  })

  it('rejects a late proposal after another run takes the company lease', async () => {
    await seedEligibleCompany('lease-takeover')
    await reserveOfficeAnchorResearchRun(env.DB, {
      companyId: 'lease-takeover',
      now: T1,
      leaseMilliseconds: 1,
      createRunId: () => 'run-old-owner',
    })
    await reserveOfficeAnchorResearchRun(env.DB, {
      companyId: 'lease-takeover',
      now: T2,
      createRunId: () => 'run-new-owner',
    })

    await expect(storeOfficeAnchorResearchCandidate(env.DB, 'run-old-owner', {
      status: 'candidate',
      address: '120 Broadway, New York, NY 10271',
      evidenceIds: ['ev_one'],
      claimedConfidence: 'likely',
    }, [{
      evidenceId: 'ev_one',
      sourceDomain: 'example.com',
      url: 'https://example.com/office',
    }], T3)).resolves.toBe('stale-company')

    await expect(
      env.DB.prepare('SELECT COUNT(*) AS count FROM office_anchor_research_proposals').first(),
    ).resolves.toEqual({ count: 0 })
    await expect(
      env.DB.prepare('SELECT run_id FROM office_anchor_research_leases WHERE company_id = ?')
        .bind('lease-takeover')
        .first(),
    ).resolves.toEqual({ run_id: 'run-new-owner' })
  })

  it('keeps cleanup debt retryable until cleanup is verified', async () => {
    await seedEligibleCompany('cleanup')
    const reservation = await reserveOfficeAnchorResearchRun(env.DB, {
      companyId: 'cleanup',
      now: T1,
      createRunId: () => 'run-cleanup',
    })
    expect(reservation.status).toBe('reserved')
    await expect(closeOfficeAnchorResearchRun(env.DB, 'run-cleanup', 'no-result', false, T2)).resolves.toBe(true)
    await expect(readOfficeAnchorResearchRun(env.DB, 'run-cleanup')).resolves.toMatchObject({
      state: 'cleanup-pending',
      terminalCode: 'no-result',
      completedAt: null,
      cleanupVerifiedAt: null,
    })
    await expect(finalizeOfficeAnchorResearchCleanup(env.DB, 'run-cleanup', T3)).resolves.toBe(true)
    await expect(readOfficeAnchorResearchRun(env.DB, 'run-cleanup')).resolves.toMatchObject({
      state: 'closed',
      terminalCode: 'no-result',
      completedAt: T3,
      cleanupVerifiedAt: T3,
    })
  })

  it('stages proposal and all evidence atomically before cleanup and address activation', async () => {
    await seedEligibleCompany('proposal')
    await reserveOfficeAnchorResearchRun(env.DB, {
      companyId: 'proposal',
      now: T1,
      createRunId: () => 'run-proposal',
    })
    await expect(storeOfficeAnchorResearchCandidate(env.DB, 'run-proposal', {
      status: 'candidate',
      address: '120 Broadway, New York, NY 10271',
      evidenceIds: ['ev_one', 'ev_two'],
      claimedConfidence: 'corroborated',
    }, [
      { evidenceId: 'ev_one', sourceDomain: 'example.com', url: 'https://example.com/office' },
      { evidenceId: 'ev_two', sourceDomain: 'example.org', url: 'https://example.org/office' },
    ], T2)).resolves.toBe('stored')
    await expect(readOfficeAnchorResearchRun(env.DB, 'run-proposal')).resolves.toMatchObject({
      state: 'cleanup-pending',
      cleanupVerifiedAt: null,
    })
    await expect(
      env.DB.prepare('SELECT COUNT(*) AS count FROM office_anchor_research_proposal_evidence WHERE proposal_run_id = ?').bind('run-proposal').first(),
    ).resolves.toEqual({ count: 2 })
    await expect(finalizeOfficeAnchorResearchCleanup(env.DB, 'run-proposal', T3)).resolves.toBe(true)
    await expect(readOfficeAnchorResearchRun(env.DB, 'run-proposal')).resolves.toMatchObject({
      state: 'activation-pending',
      completedAt: null,
      cleanupVerifiedAt: T3,
    })
    const activationResults = await Promise.all([
      activateOfficeAnchorResearchRun(env.DB, 'run-proposal', T3),
      activateOfficeAnchorResearchRun(env.DB, 'run-proposal', T3),
    ])
    expect(activationResults.map(({ status }) => status).sort()).toEqual([
      'activated',
      'already-activated',
    ])
    await expect(readOfficeAnchorResearchRun(env.DB, 'run-proposal')).resolves.toMatchObject({
      state: 'publication-pending',
      terminalCode: null,
    })
    await expect(
      env.DB
        .prepare(
          `SELECT address, confidence_level, borough, latitude, longitude, source
           FROM company_anchors WHERE company_id = ?`,
        )
        .bind('proposal')
        .first(),
    ).resolves.toEqual({
      address: '120 Broadway, New York, NY 10271',
      confidence_level: 2,
      borough: null,
      latitude: null,
      longitude: null,
      source: 'research',
    })
    await expect(
      env.DB
        .prepare('SELECT retry_count, last_error_code FROM office_anchor_geocode_debt WHERE run_id = ?')
        .bind('run-proposal')
        .first(),
    ).resolves.toEqual({ retry_count: 0, last_error_code: null })
    await expect(enrichOfficeAnchorResearchPlacement(env.DB, 'run-proposal', {
      borough: 'manhattan',
      latitude: 40.7,
      longitude: -74,
      matchedAddress: 'x'.repeat(501),
      audit: {
        provider: 'us-census-geocoder',
        benchmark: 'Public_AR_Current',
        vintage: 'Current_Current',
        matchedAddress: 'x'.repeat(501),
        countyFips: '061',
      },
    }, T3)).rejects.toThrow('between 1 and 500')
    await expect(
      env.DB
        .prepare(
          `SELECT anchor.borough, anchor.latitude, anchor.longitude,
                  activation.census_audit_json
           FROM company_anchors AS anchor
           JOIN office_anchor_research_activations AS activation
             ON activation.company_id = anchor.company_id
           WHERE activation.run_id = ?`,
        )
        .bind('run-proposal')
        .first(),
    ).resolves.toEqual({
      borough: null,
      latitude: null,
      longitude: null,
      census_audit_json: null,
    })

    let failureAt = T3
    for (const [retryCount, elapsedMinutes] of [[0, 15], [1, 45], [2, 105], [3, 225], [4, 465]] as const) {
      await recordOfficeAnchorGeocodeRetryDebt(
        env.DB,
        'run-proposal',
        'network-error',
        failureAt,
      )
      const debt = await env.DB
        .prepare(
          `SELECT retry_count, next_retry_at
           FROM office_anchor_geocode_debt WHERE run_id = ?`,
        )
        .bind('run-proposal')
        .first<{ retry_count: number; next_retry_at: string }>()
      expect(debt).toEqual({
        retry_count: retryCount,
        next_retry_at: new Date(Date.parse(T3) + elapsedMinutes * 60_000).toISOString(),
      })
      failureAt = debt!.next_retry_at
    }
    await recordOfficeAnchorGeocodeRetryDebt(
      env.DB,
      'run-proposal',
      'network-error',
      failureAt,
    )
    await expect(
      env.DB
        .prepare('SELECT retry_count, next_retry_at FROM office_anchor_geocode_debt WHERE run_id = ?')
        .bind('run-proposal')
        .first(),
    ).resolves.toEqual({ retry_count: 5, next_retry_at: failureAt })
  })

  it('does not replace a manual anchor inserted after cleanup', async () => {
    await seedEligibleCompany('activation-race')
    await reserveOfficeAnchorResearchRun(env.DB, {
      companyId: 'activation-race',
      now: T1,
      createRunId: () => 'run-activation-race',
    })
    await storeOfficeAnchorResearchCandidate(env.DB, 'run-activation-race', {
      status: 'candidate',
      address: '120 Broadway, New York, NY 10271',
      evidenceIds: ['ev_one'],
      claimedConfidence: 'verified',
    }, [{
      evidenceId: 'ev_one',
      sourceDomain: 'activation-race.example',
      url: 'https://activation-race.example/office',
    }], T2)
    await finalizeOfficeAnchorResearchCleanup(env.DB, 'run-activation-race', T3)
    await env.DB
      .prepare(
        `INSERT INTO company_anchors (
           company_id, kind, confidence_level, label, address, borough, latitude,
           longitude, evidence_json, source, reviewed_at
         ) VALUES (?, 'exact', 3, 'Manual office', '1 Broadway, New York, NY 10004',
           'manhattan', 40.704, -74.012, '[]', 'manual', '2026-08-13')`,
      )
      .bind('activation-race')
      .run()

    await expect(
      activateOfficeAnchorResearchRun(env.DB, 'run-activation-race', T3),
    ).resolves.toEqual({ status: 'stale-company' })
    await expect(
      env.DB
        .prepare('SELECT source, address FROM company_anchors WHERE company_id = ?')
        .bind('activation-race')
        .first(),
    ).resolves.toEqual({ source: 'manual', address: '1 Broadway, New York, NY 10004' })
    await expect(readOfficeAnchorResearchRun(env.DB, 'run-activation-race')).resolves.toMatchObject({
      state: 'closed',
      terminalCode: 'stale-company',
    })
  })

  it('rejects partial proposal evidence before any proposal row is written', async () => {
    await seedEligibleCompany('partial')
    await reserveOfficeAnchorResearchRun(env.DB, {
      companyId: 'partial',
      now: T1,
      createRunId: () => 'run-partial',
    })
    await expect(storeOfficeAnchorResearchCandidate(env.DB, 'run-partial', {
      status: 'candidate',
      address: '120 Broadway, New York, NY 10271',
      evidenceIds: ['ev_one', 'ev_two'],
      claimedConfidence: 'corroborated',
    }, [{ evidenceId: 'ev_one', sourceDomain: 'example.com', url: 'https://example.com/office' }], T2)).rejects.toThrow('proposal evidence')
    await expect(
      env.DB.prepare('SELECT COUNT(*) AS count FROM office_anchor_research_proposals').first(),
    ).resolves.toEqual({ count: 0 })
    await expect(readOfficeAnchorResearchRun(env.DB, 'run-partial')).resolves.toMatchObject({ state: 'admitted' })
  })

  it('retains strict closed reason codes without free-form provider errors', async () => {
    await seedEligibleCompany('reason')
    await reserveOfficeAnchorResearchRun(env.DB, {
      companyId: 'reason',
      now: T1,
      createRunId: () => 'run-reason',
    })
    await expect(stageOfficeAnchorResearchTerminal(env.DB, 'run-reason', 'no-result', 'no-supported-source', T2)).resolves.toBe(true)
    await expect(finalizeOfficeAnchorResearchCleanup(env.DB, 'run-reason', T3)).resolves.toBe(true)
    await expect(
      env.DB.prepare('SELECT terminal_code, terminal_reason_code FROM office_anchor_research_runs WHERE id = ?').bind('run-reason').first(),
    ).resolves.toEqual({ terminal_code: 'no-result', terminal_reason_code: 'no-supported-source' })
  })

  it('proves forbidden research canaries are absent from every application D1 schema and text cell', async () => {
    await seedEligibleCompany('privacy')
    const reservation = await reserveOfficeAnchorResearchRun(env.DB, {
      companyId: 'privacy',
      now: T1,
      createRunId: () => 'run-privacy',
    })
    expect(reservation.status).toBe('reserved')
    const forbidden = [
      'RAW_PAGE_CANARY_9a965738',
      'MODEL_REASONING_CANARY_91f50f78',
      'PROMPT_TEXT_CANARY_07d54f14',
      'PROVIDER_RESPONSE_CANARY_07fc18ac',
      'CREDENTIAL_CANARY_5dce6890',
      'COORDINATE_CANARY_40_7128_-74_0060',
      'PLACE_ID_CANARY_ChIJN1t_tDeuEmsRUsoyG83frY4',
    ]
    const allowedEvidenceId = 'ev_privacy_canary_003'
    const allowedEvidenceUrl = 'https://privacy-canary.example/office'
    const validProposal = {
      status: 'candidate' as const,
      address: '120 Broadway, New York, NY 10271',
      evidenceIds: [allowedEvidenceId],
      claimedConfidence: 'likely' as const,
    }
    const validEvidence = {
      evidenceId: allowedEvidenceId,
      sourceDomain: 'privacy-canary.example',
      url: allowedEvidenceUrl,
    }
    const proposalWithForbiddenProviderResponse = {
      ...validProposal,
      rawProviderResponse: forbidden[3],
    }
    const evidenceWithForbiddenPageText = {
      ...validEvidence,
      rawPageText: forbidden[0],
    }
    await expect(storeOfficeAnchorResearchCandidate(env.DB, 'run-privacy', proposalWithForbiddenProviderResponse, [validEvidence], T2)).rejects.toThrow()
    await expect(storeOfficeAnchorResearchCandidate(env.DB, 'run-privacy', validProposal, [evidenceWithForbiddenPageText], T2)).rejects.toThrow()
    await storeOfficeAnchorResearchCandidate(
      env.DB,
      'run-privacy',
      validProposal,
      [validEvidence],
      T2,
    )

    const tables = await env.DB
      .prepare(
        `SELECT name, sql
         FROM sqlite_master
         WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'
         ORDER BY name`,
      )
      .all<{ name: string; sql: string }>()
    expect(tables.results.length).toBeGreaterThan(5)
    for (const table of tables.results) {
      expect(table.sql).not.toMatch(/raw|prompt|reasoning|credential|coordinate|place_id|provider_response/i)
      const rows = await env.DB.prepare(`SELECT * FROM ${table.name}`).all<D1AuditRow>()
      for (const row of rows.results) {
        for (const [column, cell] of Object.entries(row)) {
          const text = sqliteTextCell(cell)
          if (text === null) continue
          for (const canary of forbidden) expect(text).not.toContain(canary)
          if (text.includes(allowedEvidenceId) || text.includes(allowedEvidenceUrl)) {
            expect(table.name).toBe('office_anchor_research_proposal_evidence')
            expect(['evidence_id', 'url']).toContain(column)
          }
        }
      }
    }
    await expect(
      env.DB.prepare('SELECT evidence_id, url FROM office_anchor_research_proposal_evidence WHERE proposal_run_id = ?').bind('run-privacy').first(),
    ).resolves.toEqual({
      evidence_id: allowedEvidenceId,
      url: allowedEvidenceUrl,
    })
  })
})
