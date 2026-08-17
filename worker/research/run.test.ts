import { env } from 'cloudflare:workers'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ROLE_RULE_VERSION } from '../../src/data/roles/classifier'
import { boardId, seedCompany, T0, T1, T2, T3 } from '../test/normalized-seed'
import type { OfficeAnchorResearchService } from './contracts'
import {
  drainReservedOfficeAnchorResearchDispatch,
  reconcileOfficeAnchorResearchRun,
  reconcileOfficeAnchorResearchRuns,
  startOfficeAnchorResearchRun,
} from './run'
import { readOfficeAnchorResearchRun, reserveOfficeAnchorResearchRun } from './repository'

afterEach(() => {
  vi.unstubAllGlobals()
})

async function seedEligibleCompany(id: string) {
  const company = await seedCompany(env.DB, { id, sequence: null, anchor: false })
  await env.DB
    .prepare(
      `INSERT INTO jobs (
         id, company_id, provider, board_id, title, location_label, team, department,
         workplace_type, source, source_url, published_at, captured_at, borough,
         location_rule_id, location_rule_version, role_eligible, role_family,
         role_rule_id, role_rule_version, first_seen_at, last_seen_at, active
       ) VALUES (?, ?, ?, ?, 'Senior Software Engineer', 'New York, NY', NULL, NULL,
         'hybrid', ?, ?, '2026-08-13T10:00:00.000Z', '2026-08-13', 'manhattan',
         'alias.manhattan', 'test-location-v1', 1, 'engineering',
         'include.engineering', ?, ?, ?, 1)`,
    )
    .bind(
      `${id}:job-1`,
      company.id,
      company.board.provider,
      boardId(company),
      company.board.provider,
      `https://jobs.example.com/${id}/job-1`,
      ROLE_RULE_VERSION,
      T0,
      T0,
    )
    .run()
}

function service(overrides: Partial<OfficeAnchorResearchService> = {}): OfficeAnchorResearchService {
  return {
    startResearch: vi.fn(async (runId) => ({ runId, workflowId: runId, state: 'started' as const })),
    getResearchStatus: vi.fn(async (runId) => ({ runId, state: 'running' as const })),
    cleanupResearch: vi.fn(async (runId) => ({ runId, state: 'cleaned' as const, verified: true })),
    ...overrides,
  }
}

function candidateService(runId: string): OfficeAnchorResearchService {
  return service({
    getResearchStatus: vi.fn(async () => ({
      runId,
      state: 'candidate' as const,
      proposal: {
        status: 'candidate' as const,
        address: '120 Broadway, New York, NY 10271',
        evidenceIds: ['ev_one'],
        claimedConfidence: 'verified' as const,
      },
      evidence: [{ evidenceId: 'ev_one', sourceDomain: 'example.com', url: 'https://example.com/office' }],
    })),
  })
}

function censusMatchResponse(): Response {
  return Response.json({
    result: {
      addressMatches: [{
        matchedAddress: '120 BROADWAY, NEW YORK, NY, 10271',
        coordinates: { x: -74.0, y: 40.7 },
        geographies: { Counties: [{ STATE: '36', COUNTY: '061' }] },
      }],
    },
  })
}

describe('office anchor research run orchestration', () => {
  it('starts the specifically reserved run with run ID as model caseId', async () => {
    await seedEligibleCompany('case-id')
    const port = service()

    const result = await startOfficeAnchorResearchRun({
      DB: env.DB,
      OFFICE_ANCHOR_RESEARCH: port,
    }, {
      companyId: 'case-id',
      now: T1,
      createRunId: () => 'run-case-id',
      createDispatchToken: () => 'dispatch-token',
    })

    expect(result.status).toBe('dispatched')
    expect(port.startResearch).toHaveBeenCalledWith('run-case-id', expect.objectContaining({
      caseId: 'run-case-id',
    }))
  })

  it('drains only the requested reserved run instead of another pending dispatch', async () => {
    await seedEligibleCompany('first')
    await seedEligibleCompany('second')
    await reserveOfficeAnchorResearchRun(env.DB, { companyId: 'first', now: T1, createRunId: () => 'run-first' })
    await reserveOfficeAnchorResearchRun(env.DB, { companyId: 'second', now: T1, createRunId: () => 'run-second' })
    const port = service()

    await drainReservedOfficeAnchorResearchDispatch({
      DB: env.DB,
      OFFICE_ANCHOR_RESEARCH: port,
    }, 'run-second', { now: T2, createDispatchToken: () => 'dispatch-token' })

    expect(port.startResearch).toHaveBeenCalledWith('run-second', expect.anything())
    await expect(readOfficeAnchorResearchRun(env.DB, 'run-first')).resolves.toMatchObject({ state: 'admitted' })
    await expect(readOfficeAnchorResearchRun(env.DB, 'run-second')).resolves.toMatchObject({ state: 'running' })
  })

  it('stages stale-before-start as cleanup debt and cancels dispatch without marking cleanup complete', async () => {
    await seedEligibleCompany('stale-start')
    await reserveOfficeAnchorResearchRun(env.DB, { companyId: 'stale-start', now: T1, createRunId: () => 'run-stale-start' })
    await env.DB
      .prepare("UPDATE companies SET status = 'suppressed', revision = revision + 1 WHERE id = 'stale-start'")
      .run()
    const port = service({
      cleanupResearch: vi.fn(async (runId) => ({ runId, state: 'cleaned' as const, verified: false })),
    })

    await drainReservedOfficeAnchorResearchDispatch({
      DB: env.DB,
      OFFICE_ANCHOR_RESEARCH: port,
    }, 'run-stale-start', { now: T2, createDispatchToken: () => 'dispatch-token' })

    await expect(readOfficeAnchorResearchRun(env.DB, 'run-stale-start')).resolves.toMatchObject({
      state: 'cleanup-pending',
      terminalCode: 'stale-company',
      cleanupVerifiedAt: null,
    })
    await expect(
      env.DB.prepare('SELECT state FROM office_anchor_research_dispatch WHERE run_id = ?').bind('run-stale-start').first(),
    ).resolves.toEqual({ state: 'canceled' })
  })

  it('retries cleanup from durable staged proposal without service evidence', async () => {
    await seedEligibleCompany('cleanup-retry')
    const cleanupResearch = vi.fn()
      .mockResolvedValueOnce({ runId: 'run-cleanup-retry', state: 'cleaned', verified: false })
      .mockResolvedValueOnce({ runId: 'run-cleanup-retry', state: 'cleaned', verified: true })
    const port = service({
      getResearchStatus: vi.fn(async (runId) => ({
        runId,
        state: 'candidate' as const,
        proposal: {
          status: 'candidate' as const,
          address: '120 Broadway, New York, NY 10271',
          evidenceIds: ['ev_one'],
          claimedConfidence: 'likely' as const,
        },
        evidence: [{ evidenceId: 'ev_one', sourceDomain: 'example.com', url: 'https://example.com/office' }],
      })),
      cleanupResearch,
    })
    await reserveOfficeAnchorResearchRun(env.DB, { companyId: 'cleanup-retry', now: T1, createRunId: () => 'run-cleanup-retry' })
    await drainReservedOfficeAnchorResearchDispatch({
      DB: env.DB,
      OFFICE_ANCHOR_RESEARCH: port,
    }, 'run-cleanup-retry', { now: T2, createDispatchToken: () => 'dispatch-token' })

    await reconcileOfficeAnchorResearchRun({ DB: env.DB, OFFICE_ANCHOR_RESEARCH: port }, 'run-cleanup-retry', T2)
    await expect(readOfficeAnchorResearchRun(env.DB, 'run-cleanup-retry')).resolves.toMatchObject({ state: 'cleanup-pending' })
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ result: { addressMatches: [] } })))
    await reconcileOfficeAnchorResearchRun({ DB: env.DB, OFFICE_ANCHOR_RESEARCH: port }, 'run-cleanup-retry', T3)
    await expect(readOfficeAnchorResearchRun(env.DB, 'run-cleanup-retry')).resolves.toMatchObject({
      state: 'publication-pending',
      cleanupVerifiedAt: T3,
    })
    await expect(
      env.DB
        .prepare('SELECT address, borough, latitude, longitude FROM company_anchors WHERE company_id = ?')
        .bind('cleanup-retry')
        .first(),
    ).resolves.toEqual({
      address: '120 Broadway, New York, NY 10271',
      borough: null,
      latitude: null,
      longitude: null,
    })
  })

  it('publishes address and records geocode debt when Census has a retryable failure', async () => {
    await seedEligibleCompany('retryable-geocode')
    await reserveOfficeAnchorResearchRun(env.DB, {
      companyId: 'retryable-geocode',
      now: T1,
      createRunId: () => 'run-retryable-geocode',
    })
    const port = candidateService('run-retryable-geocode')
    vi.stubGlobal('fetch', vi.fn(async () => new Response('try later', { status: 503 })))
    await drainReservedOfficeAnchorResearchDispatch({
      DB: env.DB,
      OFFICE_ANCHOR_RESEARCH: port,
    }, 'run-retryable-geocode', { now: T2, createDispatchToken: () => 'dispatch-token' })

    await expect(reconcileOfficeAnchorResearchRun({
      DB: env.DB,
      OFFICE_ANCHOR_RESEARCH: port,
    }, 'run-retryable-geocode', T3)).resolves.toBe(true)

    await expect(
      env.DB
        .prepare('SELECT address, borough, latitude, longitude FROM company_anchors WHERE company_id = ?')
        .bind('retryable-geocode')
        .first(),
    ).resolves.toEqual({
      address: '120 Broadway, New York, NY 10271',
      borough: null,
      latitude: null,
      longitude: null,
    })
    await expect(
      env.DB
        .prepare('SELECT last_error_code, retry_count FROM office_anchor_geocode_debt WHERE run_id = ?')
        .bind('run-retryable-geocode')
        .first(),
    ).resolves.toEqual({ last_error_code: 'http-error', retry_count: 0 })
  })

  it('later successful geocode fills coordinates after input drift and creates another publication generation', async () => {
    await seedEligibleCompany('geocode-later')
    await reserveOfficeAnchorResearchRun(env.DB, {
      companyId: 'geocode-later',
      now: T1,
      createRunId: () => 'run-geocode-later',
    })
    const port = candidateService('run-geocode-later')
    vi.stubGlobal('fetch', vi.fn(async () => new Response('try later', { status: 503 })))
    await drainReservedOfficeAnchorResearchDispatch({
      DB: env.DB,
      OFFICE_ANCHOR_RESEARCH: port,
    }, 'run-geocode-later', { now: T2, createDispatchToken: () => 'dispatch-token' })
    await reconcileOfficeAnchorResearchRun({
      DB: env.DB,
      OFFICE_ANCHOR_RESEARCH: port,
    }, 'run-geocode-later', T3)
    const before = await env.DB
      .prepare('SELECT content_generation FROM publication_state WHERE singleton_id = 1')
      .first<{ content_generation: number }>()
    await env.DB
      .prepare('UPDATE office_anchor_geocode_debt SET next_retry_at = ? WHERE run_id = ?')
      .bind(T3, 'run-geocode-later')
      .run()
    await env.DB
      .prepare("UPDATE jobs SET source_url = source_url || '?revision=2' WHERE company_id = 'geocode-later'")
      .run()

    vi.stubGlobal('fetch', vi.fn(async () => censusMatchResponse()))

    await expect(reconcileOfficeAnchorResearchRuns({
      DB: env.DB,
      OFFICE_ANCHOR_RESEARCH: service(),
    }, T3)).resolves.toBeGreaterThan(0)
    await expect(
      env.DB
        .prepare('SELECT borough, latitude, longitude FROM company_anchors WHERE company_id = ?')
        .bind('geocode-later')
        .first(),
    ).resolves.toEqual({ borough: 'manhattan', latitude: 40.7, longitude: -74.0 })
    const after = await env.DB
      .prepare('SELECT content_generation FROM publication_state WHERE singleton_id = 1')
      .first<{ content_generation: number }>()
    expect(after?.content_generation).toBe((before?.content_generation ?? 0) + 1)
  })

  it('reconciles uncertain start errors by run status and clears sending dispatch debt', async () => {
    await seedEligibleCompany('uncertain')
    await reserveOfficeAnchorResearchRun(env.DB, { companyId: 'uncertain', now: T1, createRunId: () => 'run-uncertain' })
    const port = service({
      startResearch: vi.fn(async () => {
        throw new Error('network-after-start')
      }),
      getResearchStatus: vi.fn(async (runId) => ({ runId, state: 'running' as const })),
    })

    await drainReservedOfficeAnchorResearchDispatch({
      DB: env.DB,
      OFFICE_ANCHOR_RESEARCH: port,
    }, 'run-uncertain', { now: T2, createDispatchToken: () => 'dispatch-token' })

    await expect(readOfficeAnchorResearchRun(env.DB, 'run-uncertain')).resolves.toMatchObject({ state: 'running' })
    await expect(
      env.DB.prepare('SELECT state FROM office_anchor_research_dispatch WHERE run_id = ?').bind('run-uncertain').first(),
    ).resolves.toEqual({ state: 'sent' })
  })

  it('retries an admitted dispatch debt during targeted reconciliation', async () => {
    await seedEligibleCompany('dispatch-retry')
    await reserveOfficeAnchorResearchRun(env.DB, {
      companyId: 'dispatch-retry',
      now: T1,
      createRunId: () => 'run-dispatch-retry',
    })
    const port = service()

    await expect(reconcileOfficeAnchorResearchRun({
      DB: env.DB,
      OFFICE_ANCHOR_RESEARCH: port,
    }, 'run-dispatch-retry', T2)).resolves.toBe(true)

    expect(port.startResearch).toHaveBeenCalledWith(
      'run-dispatch-retry',
      expect.objectContaining({ caseId: 'run-dispatch-retry' }),
    )
    await expect(readOfficeAnchorResearchRun(env.DB, 'run-dispatch-retry')).resolves.toMatchObject({
      state: 'running',
    })
  })

  it('rejects malformed service results before they can enter D1', async () => {
    await seedEligibleCompany('malformed-service')
    await reserveOfficeAnchorResearchRun(env.DB, {
      companyId: 'malformed-service',
      now: T1,
      createRunId: () => 'run-malformed-service',
    })
    const malformedStatus = {
      runId: 'run-malformed-service',
      state: 'candidate' as const,
      proposal: {
        status: 'candidate' as const,
        address: '120 Broadway, New York, NY 10271',
        evidenceIds: ['ev_one'],
        claimedConfidence: 'likely' as const,
      },
      evidence: [{
        evidenceId: 'ev_one',
        sourceDomain: 'example.com',
        url: 'https://example.com/office',
      }],
      rawProviderResponse: 'PROVIDER_RESPONSE_CANARY_07fc18ac',
    }
    const port = service({
      getResearchStatus: vi.fn(async () => malformedStatus),
    })
    await drainReservedOfficeAnchorResearchDispatch({
      DB: env.DB,
      OFFICE_ANCHOR_RESEARCH: port,
    }, 'run-malformed-service', { now: T2, createDispatchToken: () => 'dispatch-token' })

    await expect(reconcileOfficeAnchorResearchRun({
      DB: env.DB,
      OFFICE_ANCHOR_RESEARCH: port,
    }, 'run-malformed-service', T3)).rejects.toThrow()
    await expect(readOfficeAnchorResearchRun(env.DB, 'run-malformed-service')).resolves.toMatchObject({
      state: 'running',
    })
    await expect(
      env.DB.prepare('SELECT COUNT(*) AS count FROM office_anchor_research_proposals').first(),
    ).resolves.toEqual({ count: 0 })
  })
})
