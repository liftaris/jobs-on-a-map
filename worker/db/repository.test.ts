import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'

import { FEED_SCHEMA_VERSION } from '../../src/data/feed/protocol'
import type { BoardSnapshot } from '../../src/data/job-boards/types'
import type { ApprovedEmployer } from '../../src/data/registry/types'
import { ROLE_RULE_VERSION } from '../../src/data/roles/classifier'
import type { Job } from '../../src/data/types'
import {
  applyFailedBoard,
  applySuccessfulBoard,
  cancelRefreshRunForRegistryDrift,
  claimBoardRun,
  claimBoardRunForConsumer,
  claimRunFinalization,
  commitPublication,
  createOrReuseRefreshRun,
  reserveRefreshRun,
  listPublishedCompanies,
  listPublishableJobs,
  readColdProgress,
  readPublicationState,
  releaseBoardRunClaim,
} from './repository'
import type { ClassifiedJob, PublicationMetadata, RefreshRun } from './types'
import { replaceEmployerRegistry } from './registry-repository'
import {
  completePlaceRunWithSelection,
  readPlacePublicationGeneration,
  reserveNextPlaceRun,
} from '../places/repository'

const T0 = '2026-08-06T10:00:00.000Z'
const T1 = '2026-08-06T10:01:00.000Z'
const T2 = '2026-08-06T10:02:00.000Z'
const T3 = '2026-08-06T10:03:00.000Z'
const T4 = '2026-08-06T10:04:00.000Z'
const T5 = '2026-08-06T10:05:00.000Z'
const T6 = '2026-08-06T10:07:00.000Z'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise
  })
  return { promise, resolve }
}

function employer(id: string, sequence: number): ApprovedEmployer {
  return {
    sequence,
    id,
    name: `${id} Incorporated`,
    domain: `${id}.example`,
    logo: {
      path: `/logos/${id}.svg`,
      sourceUrl: `https://${id}.example/logo.svg`,
      sha256: 'a'.repeat(64),
      mediaType: 'image/png',
      width: 32,
      height: 32,
      verifiedAt: '2026-08-06',
    },
    anchor: {
      kind: 'exact',
      confidence: 'verified',
      label: `${id} NYC`,
      address: `${sequence + 1} Broadway, New York, NY`,
      borough: 'manhattan',
      latitude: 40.71 + sequence / 1000,
      longitude: -74.01 - sequence / 1000,
      evidence: [
        {
          url: `https://${id}.example/office`,
          kind: 'office',
          verifiedAt: '2026-08-06',
        },
      ],
      reviewedAt: '2026-08-06',
    },
    board: {
      provider: 'greenhouse',
      boardToken: `${id}-board`,
      sourceUrl: `https://boards.greenhouse.io/${id}-board`,
      verifiedAt: '2026-08-06',
    },
    representativeRole: {
      providerJobId: 'job-1',
      title: 'Software Engineer',
      location: 'New York, NY',
      url: `https://boards.greenhouse.io/${id}-board/jobs/job-1`,
      roleFamily: 'engineering',
      ruleId: 'include.engineering',
      ruleVersion: '2026-08-07.1',
    },
  }
}

function centroidEmployer(id: string, sequence: number): ApprovedEmployer {
  const company = employer(id, sequence)
  return {
    ...company,
    anchor: {
      kind: 'borough-centroid',
      confidence: 'borough',
      label: `${id} reviewed Manhattan centroid`,
      address: null,
      borough: 'manhattan',
      latitude: 40.7831 + sequence / 100_000,
      longitude: -73.9712 - sequence / 100_000,
      evidence: company.anchor.evidence,
      reviewedAt: company.anchor.reviewedAt,
    },
  }
}

function reviewedBoardId(company: ApprovedEmployer): string {
  switch (company.board.provider) {
    case 'greenhouse':
      return company.board.boardToken
    case 'ashby':
      return company.board.boardName
    case 'lever':
      return company.board.site
  }
}

function job(company: ApprovedEmployer, suffix: string, overrides: Partial<Job> = {}): Job {
  const boardId = reviewedBoardId(company)
  return {
    id: `${company.board.provider}:${boardId}:${suffix}`,
    companyId: company.id,
    title: `Software Engineer ${suffix}`,
    locationLabel: 'New York, NY',
    workplaceType: 'hybrid',
    source: 'greenhouse',
    sourceUrl: `https://boards.greenhouse.io/${boardId}/jobs/${suffix}`,
    publishedAt: '2026-08-05T12:00:00.000Z',
    capturedAt: '2026-08-06',
    borough: 'manhattan',
    locationRuleId: 'alias.manhattan',
    locationRuleVersion: 'test-location-v1',
    ...overrides,
  }
}

function classified(value: Job, eligible = true): ClassifiedJob {
  return {
    job: value,
    decision: eligible
      ? {
          eligible: true,
          roleFamily: 'engineering',
          ruleId: 'include.engineering',
          ruleVersion: ROLE_RULE_VERSION,
        }
      : {
          eligible: false,
          ruleId: 'exclude.ambiguous',
          ruleVersion: ROLE_RULE_VERSION,
        },
  }
}

function snapshot(company: ApprovedEmployer, jobs: Job[], fetchedAt = T1): BoardSnapshot {
  return {
    cacheKey: `${company.board.provider}:${reviewedBoardId(company)}`,
    companyId: company.id,
    provider: company.board.provider,
    fetchedAt,
    jobs,
  }
}

async function createRun(
  registry: readonly ApprovedEmployer[],
  id: string,
  now = T0,
): Promise<RefreshRun> {
  await replaceEmployerRegistry(env.DB, registry, `test-${id}`, '2026-08-07')
  return createOrReuseRefreshRun(env.DB, 'test', registry, now, () => id)
}

async function claimToken(
  company: ApprovedEmployer,
  runId: string,
  now = T1,
): Promise<string> {
  const claim = await claimBoardRun(env.DB, runId, company.id, now)
  if (claim === null) throw new Error(`Could not claim ${company.id} in ${runId}`)
  return claim.token
}

function publication(runId: string, key = `jobs/${runId}.ndjson`): PublicationMetadata {
  return {
    runId,
    key,
    schemaVersion: FEED_SCHEMA_VERSION,
    generatedAt: T3,
    totalCompanies: 1,
    totalJobs: 1,
    placeGeneration: 0,
  }
}

async function completeSuccessfulRun(
  company: ApprovedEmployer,
  runId: string,
  jobs: Job[],
): Promise<RefreshRun> {
  const run = await createRun([company], runId)
  const token = await claimToken(company, run.id, T1)
  expect(
    await applySuccessfulBoard(
      env.DB,
      run.id,
      company,
      snapshot(company, jobs, T2),
      jobs.map((value) => classified(value)),
      token,
      T2,
    ),
  ).toBe(true)
  expect(await claimRunFinalization(env.DB, run.id, T3)).toBe(true)
  expect(await commitPublication(env.DB, publication(run.id))).toBe(true)
  return run
}

describe('D1 refresh repository', () => {
  it('atomically reports one created reservation under concurrency and preserves registry sequences', async () => {
    const registry = [employer('later', 20), employer('earlier', 10)]
    await replaceEmployerRegistry(env.DB, registry, 'test-concurrent', '2026-08-07')

    const [leftReservation, rightReservation] = await Promise.all([
      reserveRefreshRun(env.DB, 'request', registry, T0, () => 'run-left'),
      reserveRefreshRun(env.DB, 'scheduled', registry, T0, () => 'run-right'),
    ])
    const left = leftReservation.run
    const right = rightReservation.run
    const repeated = await createOrReuseRefreshRun(
      env.DB,
      'bootstrap',
      registry,
      T1,
      () => 'run-unused',
    )

    expect(right.id).toBe(left.id)
    expect(repeated.id).toBe(left.id)
    expect([leftReservation.created, rightReservation.created].sort()).toEqual([false, true])

    const active = await env.DB.prepare(
      "SELECT id FROM refresh_runs WHERE state IN ('queued', 'running', 'finalizing')",
    ).all<{ id: string }>()
    expect(active.results).toEqual([{ id: left.id }])

    const boards = await env.DB.prepare(
      'SELECT company_id, sequence FROM board_runs WHERE run_id = ? ORDER BY sequence',
    )
      .bind(left.id)
      .all<{ company_id: string; sequence: number }>()
    expect(boards.results).toEqual([
      { company_id: 'earlier', sequence: 10 },
      { company_id: 'later', sequence: 20 },
    ])
    expect(
      await env.DB.prepare(
        'SELECT state, claim_token, lease_expires_at, dispatched_at FROM refresh_run_dispatch WHERE run_id = ?',
      )
        .bind(left.id)
        .first(),
    ).toEqual({ state: 'pending', claim_token: null, lease_expires_at: null, dispatched_at: null })
    expect(
      await env.DB.prepare(
        'SELECT company_id, sequence, sent_at FROM refresh_queue_outbox WHERE run_id = ? ORDER BY sequence',
      )
        .bind(left.id)
        .all(),
    ).toMatchObject({
      results: [
        { company_id: 'earlier', sequence: 10, sent_at: null },
        { company_id: 'later', sequence: 20, sent_at: null },
      ],
    })
  })

  it('enforces content-free generation and strict dispatch/outbox shapes', async () => {
    const company = employer('privacy', 1)
    const run = await createRun([company], 'run-dispatch-constraints')
    const generationColumns = await env.DB.prepare(
      "PRAGMA table_info('office_place_state_generation')",
    ).all<{ name: string }>()
    const dispatchColumns = await env.DB.prepare("PRAGMA table_info('refresh_run_dispatch')").all<{
      name: string
    }>()
    const outboxColumns = await env.DB.prepare("PRAGMA table_info('refresh_queue_outbox')").all<{
      name: string
    }>()

    expect(generationColumns.results.map(({ name }) => name)).toEqual([
      'singleton_id',
      'generation',
      'published_generation',
    ])
    expect(dispatchColumns.results.map(({ name }) => name)).toEqual([
      'run_id',
      'state',
      'claim_token',
      'lease_expires_at',
      'dispatched_at',
    ])
    expect(outboxColumns.results.map(({ name }) => name)).toEqual([
      'run_id',
      'company_id',
      'sequence',
      'sent_at',
    ])
    const schema = JSON.stringify({
      generation: generationColumns.results,
      dispatch: dispatchColumns.results,
      outbox: outboxColumns.results,
    })
    for (const forbidden of ['provider', 'place_id', 'address', 'latitude', 'longitude', 'payload']) {
      expect(schema).not.toContain(forbidden)
    }

    await expect(
      env.DB.prepare(
        "UPDATE refresh_run_dispatch SET claim_token = 'invalid' WHERE run_id = ?",
      )
        .bind(run.id)
        .run(),
    ).rejects.toThrow(/CHECK constraint failed/i)
    await expect(
      env.DB.prepare(
        'UPDATE office_place_state_generation SET published_generation = -1 WHERE singleton_id = 1',
      ).run(),
    ).rejects.toThrow(/CHECK constraint failed/i)
    await expect(
      env.DB.prepare(
        'UPDATE refresh_queue_outbox SET sequence = 0 WHERE run_id = ? AND company_id = ?',
      )
        .bind(run.id, company.id)
        .run(),
    ).rejects.toThrow(/CHECK constraint failed/i)
  })

  it('creates a registry larger than the Workers Free D1 query limit in one batch', async () => {
    const registry = Array.from({ length: 160 }, (_, index) =>
      employer(`company-${String(index + 1).padStart(2, '0')}`, index + 1),
    )

    const run = await createRun(registry, 'run-bulk-registry')
    const boardCount = await env.DB.prepare(
      'SELECT COUNT(*) AS count FROM board_runs WHERE run_id = ?',
    )
      .bind(run.id)
      .first<number>('count')

    expect(boardCount).toBe(registry.length)
  })

  it('claims a queued board once and leaves duplicate delivery unchanged', async () => {
    const company = employer('alpha', 1)
    const run = await createRun([company], 'run-claim')

    const firstClaim = await claimBoardRun(env.DB, run.id, company.id, T1)
    expect(firstClaim).not.toBeNull()
    expect(await claimBoardRun(env.DB, run.id, company.id, T2)).toBeNull()
    const reclaimed = await claimBoardRun(env.DB, run.id, company.id, T6)
    expect(reclaimed).not.toBeNull()

    const row = await env.DB.prepare(
      'SELECT state, attempt_count, claim_token, started_at, lease_expires_at FROM board_runs WHERE run_id = ? AND company_id = ?',
    )
      .bind(run.id, company.id)
      .first<{
        state: string
        attempt_count: number
        claim_token: string
        started_at: string
        lease_expires_at: string
      }>()
    expect(row).toEqual({
      state: 'running',
      attempt_count: 2,
      claim_token: reclaimed?.token,
      started_at: T6,
      lease_expires_at: '2026-08-06T10:12:00.000Z',
    })
  })

  it('distinguishes claimed, busy, terminal, registry-drift, and missing consumer outcomes', async () => {
    const alpha = employer('alpha', 1)
    const beta = employer('beta', 2)
    const run = await createRun([alpha, beta], 'run-consumer-claim-outcomes')

    const claimed = await claimBoardRunForConsumer(
      env.DB,
      run.id,
      alpha,
      T1,
      5 * 60_000,
      () => 'consumer-claim-alpha',
    )
    expect(claimed).toEqual({
      status: 'claimed',
      token: 'consumer-claim-alpha',
      leaseExpiresAt: '2026-08-06T10:06:00.000Z',
    })
    await expect(claimBoardRunForConsumer(env.DB, run.id, alpha, T2)).resolves.toEqual({
      status: 'busy',
      leaseExpiresAt: '2026-08-06T10:06:00.000Z',
    })

    if (beta.board.provider !== 'greenhouse') throw new Error('Expected Greenhouse fixture')
    const changedBeta: ApprovedEmployer = {
      ...beta,
      board: {
        ...beta.board,
        boardToken: 'beta-replacement-board',
        sourceUrl: 'https://boards.greenhouse.io/beta-replacement-board',
      },
    }
    await replaceEmployerRegistry(
      env.DB,
      [alpha, changedBeta],
      'test-consumer-claim-current-registry',
      '2026-08-08',
    )
    await expect(claimBoardRunForConsumer(env.DB, run.id, beta, T2)).resolves.toEqual({
      status: 'registry-drift',
    })
    await expect(claimBoardRunForConsumer(env.DB, run.id, changedBeta, T2)).resolves.toEqual({
      status: 'registry-drift',
    })
    await expect(
      claimBoardRunForConsumer(env.DB, run.id, employer('missing', 3), T2),
    ).resolves.toEqual({ status: 'missing' })

    if (claimed.status !== 'claimed') throw new Error('Expected claimed outcome')
    expect(
      await applyFailedBoard(
        env.DB,
        run.id,
        alpha,
        { code: 'provider-timeout', message: 'Board request timed out' },
        claimed.token,
        T2,
      ),
    ).toBe(false)
    await expect(cancelRefreshRunForRegistryDrift(env.DB, run.id, T2)).resolves.toEqual({
      status: 'cancelled',
    })
    await expect(claimBoardRunForConsumer(env.DB, run.id, alpha, T3)).resolves.toEqual({
      status: 'terminal',
    })
  })

  it('cancels registry-drift work transactionally while preserving partial success and last-good state', async () => {
    const alpha = employer('alpha', 1)
    const beta = employer('beta', 2)
    const retained = job(alpha, 'retained')
    const run = await createRun([alpha, beta], 'run-registry-drift-partial')
    const alphaToken = await claimToken(alpha, run.id, T1)
    expect(
      await applySuccessfulBoard(
        env.DB,
        run.id,
        alpha,
        snapshot(alpha, [retained], T2),
        [classified(retained)],
        alphaToken,
        T2,
      ),
    ).toBe(true)

    await expect(cancelRefreshRunForRegistryDrift(env.DB, run.id, T3)).resolves.toEqual({
      status: 'cancelled',
    })
    expect(
      await env.DB.prepare(
        `SELECT state, expected_count, settled_count, successful_count, failed_count,
                completed_at, published_at, publication_key, publication_version
         FROM refresh_runs WHERE id = ?`,
      )
        .bind(run.id)
        .first(),
    ).toEqual({
      state: 'failed',
      expected_count: 2,
      settled_count: 2,
      successful_count: 1,
      failed_count: 1,
      completed_at: T3,
      published_at: null,
      publication_key: null,
      publication_version: null,
    })
    expect(
      await env.DB.prepare(
        `SELECT company_id, state, attempt_count, claim_token, lease_expires_at,
                error_code, error_message
         FROM board_runs WHERE run_id = ? ORDER BY sequence`,
      )
        .bind(run.id)
        .all(),
    ).toMatchObject({
      results: [
        {
          company_id: alpha.id,
          state: 'succeeded',
          attempt_count: 1,
          claim_token: null,
          lease_expires_at: null,
          error_code: null,
          error_message: null,
        },
        {
          company_id: beta.id,
          state: 'failed',
          attempt_count: 1,
          claim_token: null,
          lease_expires_at: null,
          error_code: 'registry-drift',
          error_message: 'Approved employer registry changed during refresh',
        },
      ],
    })
    expect(
      await env.DB.prepare(
        `SELECT last_attempt_run_id, last_outcome, last_good_run_id, last_good_board_id
         FROM board_state WHERE company_id = ?`,
      )
        .bind(alpha.id)
        .first(),
    ).toEqual({
      last_attempt_run_id: run.id,
      last_outcome: 'succeeded',
      last_good_run_id: run.id,
      last_good_board_id: reviewedBoardId(alpha),
    })
    expect(
      await env.DB.prepare(
        'SELECT state, claim_token, lease_expires_at, dispatched_at FROM refresh_run_dispatch WHERE run_id = ?',
      )
        .bind(run.id)
        .first(),
    ).toEqual({ state: 'sent', claim_token: null, lease_expires_at: null, dispatched_at: T3 })
    expect(
      await env.DB.prepare(
        'SELECT COUNT(*) AS count FROM refresh_queue_outbox WHERE run_id = ? AND sent_at IS NULL',
      )
        .bind(run.id)
        .first<number>('count'),
    ).toBe(0)
  })

  it('releases an internal-error claim for a fenced retry without losing attempt history', async () => {
    const company = employer('alpha', 1)
    const run = await createRun([company], 'run-release-claim')
    const first = await claimBoardRun(env.DB, run.id, company.id, T1)
    if (!first) throw new Error('Expected first claim')

    expect(await releaseBoardRunClaim(env.DB, run.id, company.id, first.token)).toBe(true)
    expect(await releaseBoardRunClaim(env.DB, run.id, company.id, first.token)).toBe(false)

    const second = await claimBoardRun(env.DB, run.id, company.id, T2)
    expect(second).not.toBeNull()
    const row = await env.DB.prepare(
      'SELECT state, attempt_count, claim_token, started_at FROM board_runs WHERE run_id = ? AND company_id = ?',
    )
      .bind(run.id, company.id)
      .first<{
        state: string
        attempt_count: number
        claim_token: string
        started_at: string
      }>()
    expect(row).toEqual({
      state: 'running',
      attempt_count: 2,
      claim_token: second?.token,
      started_at: T2,
    })
  })

  it('fences a stale claimant after an expired lease is reclaimed', async () => {
    const company = employer('alpha', 1)
    const currentJob = job(company, 'current')
    const run = await createRun([company], 'run-stale-claim')
    const staleClaim = await claimBoardRun(env.DB, run.id, company.id, T1)
    const currentClaim = await claimBoardRun(env.DB, run.id, company.id, T6)
    if (!staleClaim || !currentClaim) throw new Error('Expected both claims')

    expect(
      await applySuccessfulBoard(
        env.DB,
        run.id,
        company,
        snapshot(company, [currentJob], T6),
        [classified(currentJob)],
        staleClaim.token,
        T6,
      ),
    ).toBe(false)
    expect(
      await applySuccessfulBoard(
        env.DB,
        run.id,
        company,
        snapshot(company, [currentJob], T6),
        [classified(currentJob)],
        currentClaim.token,
        T6,
      ),
    ).toBe(true)
  })

  it('rejects a claimant whose employer board no longer matches the persisted run', async () => {
    const original = employer('alpha', 1)
    if (original.board.provider !== 'greenhouse') throw new Error('Expected Greenhouse fixture')
    const run = await createRun([original], 'run-board-fence')
    const token = await claimToken(original, run.id, T1)
    const changed: ApprovedEmployer = {
      ...original,
      board: { ...original.board, boardToken: 'different-board' },
    }

    expect(
      await applySuccessfulBoard(
        env.DB,
        run.id,
        changed,
        snapshot(changed, [], T2),
        [],
        token,
        T2,
      ),
    ).toBe(false)
  })

  it('persists complete successes, retains ineligible NYC jobs, and deactivates only missing jobs', async () => {
    const company = employer('alpha', 1)
    const stale = job(company, 'stale', {
      title: 'Software Engineer stale  ',
      publishedAt: '2026-08-01T09:30:00-04:00',
    })
    const excluded = job(company, 'excluded', { title: 'Operations Coordinator' })
    const run1 = await createRun([company], 'run-success-1')

    const run1Token = await claimToken(company, run1.id, T1)
    expect(
      await applySuccessfulBoard(
        env.DB,
        run1.id,
        company,
        snapshot(company, [stale, excluded], T2),
        [classified(stale), classified(excluded, false)],
        run1Token,
        T2,
      ),
    ).toBe(true)
    expect(
      await applySuccessfulBoard(
        env.DB,
        run1.id,
        company,
        snapshot(company, [stale, excluded], T2),
        [classified(stale), classified(excluded, false)],
        run1Token,
        T2,
      ),
    ).toBe(false)

    const firstJobs = await env.DB.prepare(
      'SELECT id, title, active, published_at, role_eligible, role_family FROM jobs ORDER BY id',
    ).all<{
      id: string
      title: string
      active: number
      published_at: string | null
      role_eligible: number
      role_family: string | null
    }>()
    expect(firstJobs.results).toEqual([
      {
        id: excluded.id,
        title: excluded.title,
        active: 1,
        published_at: '2026-08-05T12:00:00.000Z',
        role_eligible: 0,
        role_family: null,
      },
      {
        id: stale.id,
        title: 'Software Engineer stale',
        active: 1,
        published_at: '2026-08-01T09:30:00-04:00',
        role_eligible: 1,
        role_family: 'engineering',
      },
    ])
    expect(await listPublishableJobs(env.DB)).toMatchObject([{ id: stale.id }])

    expect(await claimRunFinalization(env.DB, run1.id, T3)).toBe(true)
    expect(await commitPublication(env.DB, publication(run1.id))).toBe(true)

    const fresh = job(company, 'fresh')
    const run2 = await createRun([company], 'run-success-2', T4)
    const run2Token = await claimToken(company, run2.id, T4)
    expect(
      await applySuccessfulBoard(
        env.DB,
        run2.id,
        company,
        snapshot(company, [fresh], T5),
        [classified(fresh)],
        run2Token,
        T5,
      ),
    ).toBe(true)

    const currentJobs = await env.DB.prepare(
      'SELECT id, active FROM jobs ORDER BY id',
    ).all<{ id: string; active: number }>()
    expect(currentJobs.results).toEqual([
      { id: excluded.id, active: 0 },
      { id: fresh.id, active: 1 },
      { id: stale.id, active: 0 },
    ])

    const observations = await env.DB.prepare(
      'SELECT job_id FROM job_observations WHERE run_id = ? ORDER BY job_id',
    )
      .bind(run2.id)
      .all<{ job_id: string }>()
    expect(observations.results).toEqual([{ job_id: fresh.id }])

    const state = await env.DB.prepare(
      'SELECT last_attempt_run_id, last_outcome, last_good_run_id, last_good_fetched_at FROM board_state WHERE company_id = ?',
    )
      .bind(company.id)
      .first<{
        last_attempt_run_id: string
        last_outcome: string
        last_good_run_id: string
        last_good_fetched_at: string
      }>()
    expect(state).toEqual({
      last_attempt_run_id: run2.id,
      last_outcome: 'succeeded',
      last_good_run_id: run2.id,
      last_good_fetched_at: T5,
    })
  })

  it('projects only currently active centroid Place IDs without changing checked-in anchors', async () => {
    const current = centroidEmployer('current-place', 1)
    const suppressed = centroidEmployer('suppressed-place', 2)
    const versionDrift = centroidEmployer('version-drift-place', 3)
    const fingerprintDrift = centroidEmployer('fingerprint-drift-place', 4)
    const becameExact = centroidEmployer('became-exact', 5)
    const removed = centroidEmployer('removed-place', 6)
    const absent = centroidEmployer('absent-place', 7)
    const registry = [
      current,
      suppressed,
      versionDrift,
      fingerprintDrift,
      becameExact,
      removed,
      absent,
    ]
    const run = await createRun(registry, 'run-place-id-projection')

    for (const company of registry) {
      const token = await claimToken(company, run.id, T1)
      expect(
        await applySuccessfulBoard(
          env.DB,
          run.id,
          company,
          snapshot(company, [], T2),
          [],
          token,
          T2,
        ),
      ).toBe(true)
    }

    const selectedCompanies = [
      current,
      suppressed,
      versionDrift,
      fingerprintDrift,
      becameExact,
      removed,
    ]
    for (const [index, company] of selectedCompanies.entries()) {
      const day = index < 4 ? '06' : '07'
      const minute = String(index % 4).padStart(2, '0')
      const startedAt = `2026-08-${day}T11:${minute}:00.000Z`
      const selectedAt = `2026-08-${day}T11:${minute}:30.000Z`
      const reserved = await reserveNextPlaceRun(
        env.DB,
        'test',
        startedAt,
        () => `place-run-${company.id}`,
      )
      expect(reserved).toMatchObject({ status: 'reserved', run: { companyId: company.id } })
      if (reserved.status !== 'reserved') throw new Error(`Could not reserve ${company.id}`)
      await expect(
        completePlaceRunWithSelection(
          env.DB,
          reserved.run.id,
          `opaque-place-${company.id}`,
          selectedAt,
        ),
      ).resolves.toMatchObject({ status: 'selected' })
    }

    await env.DB.prepare('UPDATE registry_place_state SET suppressed = 1 WHERE company_id = ?')
      .bind(suppressed.id)
      .run()
    await env.DB.prepare(
      'UPDATE registry_place_state SET registry_version = ? WHERE company_id = ?',
    )
      .bind('stale-registry-version', versionDrift.id)
      .run()
    await env.DB.prepare(
      'UPDATE registry_place_state SET baseline_anchor_fingerprint = ? WHERE company_id = ?',
    )
      .bind('0'.repeat(64), fingerprintDrift.id)
      .run()

    const exactAfterReview: ApprovedEmployer = {
      ...becameExact,
      anchor: employer(becameExact.id, becameExact.sequence).anchor,
    }
    await replaceEmployerRegistry(
      env.DB,
      [current, suppressed, versionDrift, fingerprintDrift, exactAfterReview, absent],
      `test-${run.id}`,
      '2026-08-07',
    )
    await env.DB.prepare('DELETE FROM registry_employers WHERE company_id = ?')
      .bind(removed.id)
      .run()

    const published = await listPublishedCompanies(env.DB, run.id)
    const companiesById = new Map(published.map((value) => [value.company.id, value.company]))
    expect(companiesById.get(current.id)).toMatchObject({
      officePlaceId: `opaque-place-${current.id}`,
      location: {
        state: 'anchored',
        office: {
          kind: 'borough-centroid',
          latitude: current.anchor.latitude,
          longitude: current.anchor.longitude,
          address: null,
        },
      },
    })
    for (const company of [suppressed, versionDrift, fingerprintDrift, exactAfterReview, absent]) {
      expect(companiesById.get(company.id)).not.toHaveProperty('officePlaceId')
    }
    expect(companiesById.has(removed.id)).toBe(false)

    const encoded = JSON.stringify(published)
    for (const forbidden of [
      'googleAddress',
      'googleLatitude',
      'googleLongitude',
      'googleName',
      'googlePrimaryType',
      'googleWebsite',
    ]) {
      expect(encoded).not.toContain(forbidden)
    }
  })

  it('persists a board larger than one fixed JSON chunk within the D1 query budget', async () => {
    const company = employer('bulk', 1)
    const jobs = Array.from({ length: 160 }, (_, index) =>
      job(company, `job-${String(index + 1).padStart(3, '0')}`),
    )
    const run = await createRun([company], 'run-bulk-jobs')

    const token = await claimToken(company, run.id, T1)
    expect(
      await applySuccessfulBoard(
        env.DB,
        run.id,
        company,
        snapshot(company, jobs, T2),
        jobs.map((value) => classified(value)),
        token,
        T2,
      ),
    ).toBe(true)

    const activeJobs = await env.DB.prepare(
      'SELECT COUNT(*) AS count FROM jobs WHERE company_id = ? AND active = 1',
    )
      .bind(company.id)
      .first<number>('count')
    expect(activeJobs).toBe(jobs.length)
  })

  it('records failures without changing active jobs or last-good state', async () => {
    const company = employer('alpha', 1)
    const retained = job(company, 'retained')
    const goodRun = await completeSuccessfulRun(company, 'run-good', [retained])
    const failedRun = await createRun([company], 'run-failed', T4)

    const token = await claimToken(company, failedRun.id, T4)
    await expect(
      applyFailedBoard(
        env.DB,
        failedRun.id,
        company,
        { code: 'provider_timeout', message: 'Board request timed out' },
        token,
        T5,
      ),
    ).rejects.toThrow(/kebab-case/i)
    expect(
      await applyFailedBoard(
        env.DB,
        failedRun.id,
        company,
        { code: 'provider-timeout', message: 'Board request timed out' },
        token,
        T5,
      ),
    ).toBe(true)
    expect(
      await applyFailedBoard(
        env.DB,
        failedRun.id,
        company,
        { code: 'provider-timeout', message: 'Board request timed out' },
        token,
        T5,
      ),
    ).toBe(false)

    const storedJob = await env.DB.prepare('SELECT active FROM jobs WHERE id = ?')
      .bind(retained.id)
      .first<{ active: number }>()
    expect(storedJob).toEqual({ active: 1 })

    const state = await env.DB.prepare(
      'SELECT last_attempt_run_id, last_outcome, last_error_code, last_good_run_id, last_good_fetched_at FROM board_state WHERE company_id = ?',
    )
      .bind(company.id)
      .first<{
        last_attempt_run_id: string
        last_outcome: string
        last_error_code: string
        last_good_run_id: string
        last_good_fetched_at: string
      }>()
    expect(state).toEqual({
      last_attempt_run_id: failedRun.id,
      last_outcome: 'failed',
      last_error_code: 'provider-timeout',
      last_good_run_id: goodRun.id,
      last_good_fetched_at: T2,
    })
  })

  it('retains the prior board across a failed board change and replaces it only after success', async () => {
    const original = employer('alpha', 1)
    const retained = job(original, 'retained')
    await completeSuccessfulRun(original, 'run-original-board', [retained])
    if (original.board.provider !== 'greenhouse') throw new Error('Expected Greenhouse fixture')

    const changed: ApprovedEmployer = {
      ...original,
      name: 'Alpha Renamed',
      board: {
        ...original.board,
        boardToken: 'alpha-new-board',
        sourceUrl: 'https://boards.greenhouse.io/alpha-new-board',
      },
    }
    const failedRun = await createRun([changed], 'run-changed-board-failed', T4)
    const failedToken = await claimToken(changed, failedRun.id, T4)
    expect(
      await applyFailedBoard(
        env.DB,
        failedRun.id,
        changed,
        { code: 'provider-timeout', message: 'Board request timed out' },
        failedToken,
        T5,
      ),
    ).toBe(true)

    expect(await listPublishedCompanies(env.DB, failedRun.id)).toMatchObject([
      {
        company: { id: changed.id, name: 'Alpha Renamed' },
        source: {
          provider: original.board.provider,
          boardId: reviewedBoardId(original),
          state: 'retained',
        },
        jobs: [{ id: retained.id }],
      },
    ])
    expect(await claimRunFinalization(env.DB, failedRun.id, T5)).toBe(true)
    expect(await commitPublication(env.DB, publication(failedRun.id))).toBe(true)

    const successfulRun = await createRun([changed], 'run-changed-board-success', T6)
    const successfulToken = await claimToken(changed, successfulRun.id, T6)
    expect(
      await applySuccessfulBoard(
        env.DB,
        successfulRun.id,
        changed,
        snapshot(changed, [], T6),
        [],
        successfulToken,
        T6,
      ),
    ).toBe(true)
    expect(await listPublishedCompanies(env.DB, successfulRun.id)).toMatchObject([
      {
        company: { id: changed.id, name: 'Alpha Renamed' },
        source: {
          provider: changed.board.provider,
          boardId: reviewedBoardId(changed),
          state: 'fresh',
        },
        jobs: [],
      },
    ])
    expect(await claimRunFinalization(env.DB, successfulRun.id, T6)).toBe(true)
    expect(await commitPublication(env.DB, publication(successfulRun.id))).toBe(true)

    const replacement = employer('replacement', 2)
    const replacementRun = await createRun([replacement], 'run-with-employer-removed', T6)
    expect(await listPublishedCompanies(env.DB, replacementRun.id)).toEqual([])
  })

  it('counts each terminal board transition exactly once', async () => {
    const alpha = employer('alpha', 1)
    const beta = employer('beta', 2)
    const run = await createRun([alpha, beta], 'run-counts')

    const alphaToken = await claimToken(alpha, run.id, T1)
    expect(
      await applySuccessfulBoard(
        env.DB,
        run.id,
        alpha,
        snapshot(alpha, [], T2),
        [],
        alphaToken,
        T2,
      ),
    ).toBe(true)
    expect(
      await applySuccessfulBoard(
        env.DB,
        run.id,
        alpha,
        snapshot(alpha, [], T2),
        [],
        alphaToken,
        T2,
      ),
    ).toBe(false)
    const betaToken = await claimToken(beta, run.id, T1)
    expect(
      await applyFailedBoard(
        env.DB,
        run.id,
        beta,
        { code: 'invalid-response', message: 'Response validation failed' },
        betaToken,
        T2,
      ),
    ).toBe(true)
    expect(
      await applyFailedBoard(
        env.DB,
        run.id,
        beta,
        { code: 'invalid-response', message: 'Response validation failed' },
        betaToken,
        T2,
      ),
    ).toBe(false)

    const counts = await env.DB.prepare(
      'SELECT settled_count, successful_count, failed_count FROM refresh_runs WHERE id = ?',
    )
      .bind(run.id)
      .first<{
        settled_count: number
        successful_count: number
        failed_count: number
      }>()
    expect(counts).toEqual({ settled_count: 2, successful_count: 1, failed_count: 1 })
  })

  it('starts cold-progress run and board reads before either resolves', async () => {
    const runRead = deferred<Record<string, unknown> | null>()
    const boardsRead = deferred<{ results: Record<string, unknown>[] }>()
    const starts: string[] = []
    const db = {
      prepare(sql: string) {
        if (sql.includes('FROM refresh_runs')) {
          const statement = {
            bind: () => statement,
            first: () => {
              starts.push('run')
              return runRead.promise
            },
          }
          return statement
        }
        if (sql.includes('FROM board_runs')) {
          const statement = {
            bind: () => statement,
            all: () => {
              starts.push('boards')
              return boardsRead.promise
            },
          }
          return statement
        }
        throw new Error(`Unexpected SQL: ${sql}`)
      },
    } as unknown as D1Database

    const progressPromise = readColdProgress(db, 'run-parallel')
    try {
      expect(starts).toEqual(['run', 'boards'])
    } finally {
      runRead.resolve({
        id: 'run-parallel',
        registry_version: 'registry-test',
        source: 'request',
        state: 'running',
        expected_count: 0,
        settled_count: 0,
        successful_count: 0,
        failed_count: 0,
        created_at: T0,
        started_at: T0,
        completed_at: null,
        published_at: null,
        publication_key: null,
        publication_version: null,
      })
      boardsRead.resolve({ results: [] })
    }

    await expect(progressPromise).resolves.toMatchObject({ boards: [], hasMore: false })
  })

  it('allows only a fully settled run to claim finalization and pages terminal progress', async () => {
    expect(await readColdProgress(env.DB, 'missing-run')).toBeNull()

    const alpha = employer('alpha', 10)
    const beta = employer('beta', 20)
    const run = await createRun([alpha, beta], 'run-finalize')

    expect(await claimRunFinalization(env.DB, run.id, T1)).toBe(false)
    const alphaToken = await claimToken(alpha, run.id, T1)
    expect(
      await applyFailedBoard(
        env.DB,
        run.id,
        alpha,
        { code: 'timeout', message: 'Timed out' },
        alphaToken,
        T2,
      ),
    ).toBe(true)
    expect(await claimRunFinalization(env.DB, run.id, T2)).toBe(false)
    const betaToken = await claimToken(beta, run.id, T2)
    expect(
      await applyFailedBoard(
        env.DB,
        run.id,
        beta,
        { code: 'timeout', message: 'Timed out' },
        betaToken,
        T3,
      ),
    ).toBe(true)

    const firstPage = await readColdProgress(env.DB, run.id, -1, 1)
    expect(firstPage).toMatchObject({
      boards: [{ companyId: alpha.id, sequence: 10, state: 'failed' }],
      hasMore: true,
    })
    const secondPage = await readColdProgress(env.DB, run.id, 10, 1)
    expect(secondPage).toMatchObject({
      boards: [{ companyId: beta.id, sequence: 20, state: 'failed' }],
      hasMore: false,
    })

    expect(await claimRunFinalization(env.DB, run.id, T4)).toBe(true)
    expect(await claimRunFinalization(env.DB, run.id, T5)).toBe(false)
  })

  it('does not advance a cold cursor past an earlier unsettled board', async () => {
    const alpha = employer('alpha', 10)
    const beta = employer('beta', 20)
    const run = await createRun([alpha, beta], 'run-out-of-order')
    const betaToken = await claimToken(beta, run.id, T1)
    expect(
      await applyFailedBoard(
        env.DB,
        run.id,
        beta,
        { code: 'timeout', message: 'Timed out' },
        betaToken,
        T2,
      ),
    ).toBe(true)

    expect(await readColdProgress(env.DB, run.id, -1, 10)).toMatchObject({
      boards: [],
      hasMore: true,
    })

    const alphaToken = await claimToken(alpha, run.id, T2)
    expect(
      await applyFailedBoard(
        env.DB,
        run.id,
        alpha,
        { code: 'timeout', message: 'Timed out' },
        alphaToken,
        T3,
      ),
    ).toBe(true)
    expect(await readColdProgress(env.DB, run.id, -1, 10)).toMatchObject({
      boards: [
        { companyId: alpha.id, sequence: 10 },
        { companyId: beta.id, sequence: 20 },
      ],
      hasMore: false,
    })
  })

  it('commits publication and terminal run metadata once', async () => {
    const company = employer('alpha', 1)
    const run = await createRun([company], 'run-publication')

    const token = await claimToken(company, run.id, T1)
    expect(
      await applySuccessfulBoard(
        env.DB,
        run.id,
        company,
        snapshot(company, [], T2),
        [],
        token,
        T2,
      ),
    ).toBe(true)
    expect(await claimRunFinalization(env.DB, run.id, T3)).toBe(true)

    const capturedGeneration = (await readPlacePublicationGeneration(env.DB)).generation
    expect(
      await commitPublication(env.DB, {
        ...publication(run.id, 'jobs/first.ndjson'),
        placeGeneration: capturedGeneration,
      }),
    ).toBe(true)
    await env.DB.prepare(
      'UPDATE office_place_state_generation SET generation = generation + 1 WHERE singleton_id = 1',
    ).run()
    expect(
      await commitPublication(env.DB, {
        ...publication(run.id, 'jobs/second.ndjson'),
        placeGeneration: capturedGeneration + 1,
      }),
    ).toBe(false)
    expect(await readPublicationState(env.DB)).toEqual({
      key: 'jobs/first.ndjson',
      schemaVersion: FEED_SCHEMA_VERSION,
      runId: run.id,
      generatedAt: T3,
      totalCompanies: 1,
      totalJobs: 1,
    })

    const storedRun = await env.DB.prepare(
      'SELECT state, completed_at, published_at, publication_key, publication_version FROM refresh_runs WHERE id = ?',
    )
      .bind(run.id)
      .first<{
        state: string
        completed_at: string
        published_at: string
        publication_key: string
        publication_version: number
      }>()
    expect(storedRun).toEqual({
      state: 'completed',
      completed_at: T3,
      published_at: T3,
      publication_key: 'jobs/first.ndjson',
      publication_version: FEED_SCHEMA_VERSION,
    })
    expect(await readPlacePublicationGeneration(env.DB)).toEqual({
      generation: capturedGeneration + 1,
      publishedGeneration: capturedGeneration,
      pending: true,
    })
  })
})
