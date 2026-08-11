import { env } from 'cloudflare:workers'
import { describe, expect, it, vi } from 'vitest'

import type { BoardSnapshot } from '../../src/data/job-boards/types'
import type { ApprovedEmployer, LocationOverride } from '../../src/data/registry/types'
import { classifyRole } from '../../src/data/roles/classifier'
import type { Job } from '../../src/data/types'
import {
  applyFailedBoard,
  applySuccessfulBoard,
  claimBoardRun,
  claimBoardRunForConsumer,
  claimRunFinalization,
  commitPublication,
  createOrReuseRefreshRun,
  reserveRefreshRun,
} from '../db/repository'
import { readRegistrySnapshot, replaceEmployerRegistry } from '../db/registry-repository'
import type { ClassifiedJob } from '../db/types'
import {
  publishFinalizedRunAndSchedulePlaceRefresh,
  schedulePendingPlaceRefresh,
} from '../feed/finalize'
import { publishFinalizedRun, type PublishedFeed } from '../feed/publish'
import { readPlacePublicationGeneration } from '../places/repository'
import { type OperationScheduler, providerJobIdFromNormalizedJobId } from './fetch-board'
import {
  consumeRefreshMessage,
  type RefreshConsumerDependencies,
  type RefreshMessageHandle,
} from './consumer'
import { parseRefreshQueueMessage, type RefreshQueueMessage } from './message'
import { MAX_APPROVED_EMPLOYER_COUNT, startRefreshRun } from './run'

const T0 = '2026-08-06T10:00:00.000Z'
const T1 = '2026-08-06T10:01:00.000Z'
const T2 = '2026-08-06T10:02:00.000Z'
const T3 = '2026-08-06T10:03:00.000Z'
const T4 = '2026-08-06T10:04:00.000Z'
const T6 = '2026-08-06T10:06:00.000Z'

type QueryCounter = { count: number }

class CountingStatement implements D1PreparedStatement {
  readonly statement: D1PreparedStatement
  private readonly counter: QueryCounter

  constructor(statement: D1PreparedStatement, counter: QueryCounter) {
    this.statement = statement
    this.counter = counter
  }

  bind(...values: unknown[]): D1PreparedStatement {
    return new CountingStatement(this.statement.bind(...values), this.counter)
  }

  first<T = unknown>(colName: string): Promise<T | null>
  first<T = Record<string, unknown>>(): Promise<T | null>
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
    this.counter.count += 1
    return colName === undefined ? this.statement.first<T>() : this.statement.first<T>(colName)
  }

  run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    this.counter.count += 1
    return this.statement.run<T>()
  }

  all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    this.counter.count += 1
    return this.statement.all<T>()
  }

  raw<T = unknown[]>(options: { columnNames: true }): Promise<[string[], ...T[]]>
  raw<T = unknown[]>(options?: { columnNames?: false }): Promise<T[]>
  raw<T = unknown[]>(options?: { columnNames?: boolean }): Promise<T[] | [string[], ...T[]]> {
    this.counter.count += 1
    return options?.columnNames === true
      ? this.statement.raw<T>({ columnNames: true })
      : this.statement.raw<T>({ columnNames: false })
  }
}

function countingDatabase(db: D1Database): { db: D1Database; counter: QueryCounter } {
  const counter = { count: 0 }
  const counted = {
    prepare(query: string): D1PreparedStatement {
      return new CountingStatement(db.prepare(query), counter)
    },
    batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
      counter.count += statements.length
      return db.batch<T>(
        statements.map((statement) =>
          statement instanceof CountingStatement ? statement.statement : statement,
        ),
      )
    },
    exec(query: string): Promise<D1ExecResult> {
      counter.count += 1
      return db.exec(query)
    },
  } as unknown as D1Database
  return { db: counted, counter }
}

function employer(
  id: string,
  sequence: number,
  provider: 'greenhouse' | 'ashby' | 'lever' = 'greenhouse',
): ApprovedEmployer {
  const boardReview = {
    sourceUrl: `https://${id}.example/careers`,
    verifiedAt: '2026-08-06',
  }
  const board =
    provider === 'greenhouse'
      ? { provider, boardToken: `${id}-board`, ...boardReview }
      : provider === 'ashby'
        ? { provider, boardName: `${id}-board`, ...boardReview }
        : { provider, site: `${id}-board`, ...boardReview }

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
      address: `${sequence + 1} Broadway, New York, NY 10001`,
      borough: 'manhattan',
      latitude: 40.71 + sequence / 10_000,
      longitude: -74.01 - sequence / 10_000,
      evidence: [
        {
          url: `https://${id}.example/office`,
          kind: 'office',
          verifiedAt: '2026-08-06',
        },
      ],
      reviewedAt: '2026-08-06',
    },
    board,
    representativeRole: {
      providerJobId: 'job-1',
      title: 'Software Engineer',
      location: 'New York, NY',
      url: `https://jobs.example/${id}/job-1`,
      roleFamily: 'engineering',
      ruleId: 'include.engineering',
      ruleVersion: '2026-08-07.1',
    },
  }
}

function boardId(value: ApprovedEmployer): string {
  switch (value.board.provider) {
    case 'greenhouse':
      return value.board.boardToken
    case 'ashby':
      return value.board.boardName
    case 'lever':
      return value.board.site
  }
}

function normalizedJob(
  company: ApprovedEmployer,
  providerJobId: string,
  overrides: Partial<Job> = {},
): Job {
  const cacheKey = `${company.board.provider}:${boardId(company)}`
  return {
    id: `${cacheKey}:${providerJobId}`,
    companyId: company.id,
    title: 'Software Engineer',
    locationLabel: 'New York, NY',
    workplaceType: 'hybrid',
    source: company.board.provider,
    sourceUrl: `https://jobs.example/${company.id}/${providerJobId}`,
    capturedAt: '2026-08-06',
    borough: 'manhattan',
    locationRuleId: 'alias.manhattan',
    locationRuleVersion: '2026-08-06.1',
    ...overrides,
  }
}

function snapshot(
  company: ApprovedEmployer,
  jobs: Job[] = [],
  fetchedAt = T1,
): BoardSnapshot {
  return {
    cacheKey: `${company.board.provider}:${boardId(company)}`,
    companyId: company.id,
    provider: company.board.provider,
    fetchedAt,
    jobs,
  }
}

function message(body: unknown, id = 'message-1'): RefreshMessageHandle {
  return {
    id,
    body,
    ack: vi.fn(),
    retry: vi.fn(),
  }
}

function immediateScheduler(): OperationScheduler {
  return {
    wait: vi.fn(async () => undefined),
    setDeadline: vi.fn(() => 1),
    clearDeadline: vi.fn(),
  }
}

function recordingQueue() {
  const sent: RefreshQueueMessage[] = []
  return {
    binding: {
      sendBatch: vi.fn(async (messages: Iterable<MessageSendRequest<RefreshQueueMessage>>) => {
        for (const request of messages) sent.push(request.body)
      }),
    },
    sent,
  }
}

function dependencies(
  registry: readonly ApprovedEmployer[],
  fetchResult: (
    company: ApprovedEmployer,
    signal: AbortSignal,
    locationOverrides?: readonly LocationOverride[],
  ) => Promise<BoardSnapshot>,
  overrides: Partial<RefreshConsumerDependencies> = {},
): RefreshConsumerDependencies {
  return {
    getEmployer: async (_db, companyId) =>
      registry.find((candidate) => candidate.id === companyId) ?? null,
    fetchBoard: async (_config, company, signal, locationOverrides) => {
      const approved = registry.find((candidate) => candidate.id === company.id)
      if (approved === undefined) throw new Error('missing test employer')
      return fetchResult(approved, signal, locationOverrides)
    },
    scheduler: immediateScheduler(),
    now: () => T1,
    logger: { info: vi.fn(), error: vi.fn() },
    ...overrides,
  }
}

async function createRun(registry: readonly ApprovedEmployer[], runId: string): Promise<void> {
  await replaceEmployerRegistry(env.DB, registry, `test-${runId}`, '2026-08-07')
  await createOrReuseRefreshRun(env.DB, 'test', registry, T0, () => runId)
}

async function seedLastGood(company: ApprovedEmployer, job: Job): Promise<void> {
  const runId = `last-good-${company.id}`
  await createRun([company], runId)
  const claim = await claimBoardRun(env.DB, runId, company.id, T0, 60_000, () => 'seed-token')
  if (claim === null) throw new Error('seed claim failed')
  const decision = classifyRole({
    providerJobId: providerJobIdFromNormalizedJobId(job.id, `${company.board.provider}:${boardId(company)}`),
    title: job.title,
    team: job.team,
    department: job.department,
  })
  const classified: ClassifiedJob[] = [{ job, decision }]
  if (!(await applySuccessfulBoard(env.DB, runId, company, snapshot(company, [job]), classified, claim.token, T1))) {
    throw new Error('seed success failed')
  }
  if (!(await claimRunFinalization(env.DB, runId, T2))) throw new Error('seed finalization failed')
  if (
    !(await commitPublication(env.DB, {
      runId,
      key: `jobs/${runId}.ndjson`,
      schemaVersion: 1,
      generatedAt: T2,
      totalCompanies: 1,
      totalJobs: 1,
      placeGeneration: 0,
    }))
  ) {
    throw new Error('seed publication failed')
  }
}

describe('refresh Queue message validation', () => {
  it('accepts only a plain message with exactly runId and companyId', () => {
    expect(parseRefreshQueueMessage({ runId: 'run-1', companyId: 'alpha' })).toEqual({
      runId: 'run-1',
      companyId: 'alpha',
    })

    for (const invalid of [
      null,
      [],
      { runId: 'run-1' },
      { companyId: 'alpha' },
      { runId: '', companyId: 'alpha' },
      { runId: 'run-1', companyId: 'alpha', payload: {} },
    ]) {
      expect(() => parseRefreshQueueMessage(invalid)).toThrow(/queue message/i)
    }
  })

  it('acks malformed and unknown-employer poison messages without retrying or logging payloads', async () => {
    const alpha = employer('alpha', 1)
    await createRun([alpha], 'run-poison')
    const logger = { info: vi.fn(), error: vi.fn() }
    const malformed = message({ runId: 'run-poison', companyId: 'alpha', raw: 'secret-value' })
    const unknown = message({ runId: 'run-poison', companyId: 'removed-employer' }, 'message-2')
    const deps = dependencies([alpha], async () => snapshot(alpha), { logger })

    await consumeRefreshMessage(malformed, { DB: env.DB }, deps)
    await consumeRefreshMessage(unknown, { DB: env.DB }, deps)

    expect(malformed.ack).toHaveBeenCalledOnce()
    expect(malformed.retry).not.toHaveBeenCalled()
    expect(unknown.ack).toHaveBeenCalledOnce()
    expect(unknown.retry).not.toHaveBeenCalled()
    expect(
      await env.DB.prepare('SELECT state FROM refresh_runs WHERE id = ?')
        .bind('run-poison')
        .first(),
    ).toEqual({ state: 'running' })
    const logs = logger.info.mock.calls.map(([record]) => String(record))
    expect(logs.every((record) => JSON.parse(record))).toBe(true)
    expect(logs.join(' ')).not.toContain('secret-value')
  })
})

describe('refresh Queue producer', () => {
  it('retains a reusable pending outbox when the first Queue send fails', async () => {
    const registry = [employer('alpha', 1), employer('beta', 2)]
    await replaceEmployerRegistry(env.DB, registry, 'test-first-send-failure', '2026-08-07')
    const firstQueue = {
      sendBatch: vi.fn(async () => {
        throw new Error('temporary Queue failure')
      }),
    }

    await expect(
      startRefreshRun(
        { DB: env.DB, JOB_REFRESH_QUEUE: firstQueue },
        'request',
        {
          now: T0,
          createId: () => 'run-first-send-failure',
          createDispatchToken: () => 'dispatch-first',
        },
      ),
    ).rejects.toThrow(/temporary Queue failure/)

    expect(
      await env.DB.prepare(
        'SELECT state, claim_token, lease_expires_at, dispatched_at FROM refresh_run_dispatch WHERE run_id = ?',
      )
        .bind('run-first-send-failure')
        .first(),
    ).toEqual({ state: 'pending', claim_token: null, lease_expires_at: null, dispatched_at: null })
    expect(
      await env.DB.prepare(
        'SELECT COUNT(*) AS count FROM refresh_queue_outbox WHERE run_id = ? AND sent_at IS NULL',
      )
        .bind('run-first-send-failure')
        .first<number>('count'),
    ).toBe(registry.length)

    const retryQueue = recordingQueue()
    await expect(
      startRefreshRun(
        { DB: env.DB, JOB_REFRESH_QUEUE: retryQueue.binding },
        'scheduled',
        { now: T1, createDispatchToken: () => 'dispatch-retry' },
      ),
    ).resolves.toEqual({
      status: 'queued',
      runId: 'run-first-send-failure',
      queuedCount: registry.length,
    })
    expect(retryQueue.sent).toEqual(
      registry.map((company) => ({ runId: 'run-first-send-failure', companyId: company.id })),
    )
    expect(
      await env.DB.prepare(
        'SELECT state, claim_token, lease_expires_at, dispatched_at FROM refresh_run_dispatch WHERE run_id = ?',
      )
        .bind('run-first-send-failure')
        .first(),
    ).toEqual({ state: 'sent', claim_token: null, lease_expires_at: null, dispatched_at: T1 })
  })

  it('does not resend a recorded first batch when a later Queue batch fails', async () => {
    const registry = Array.from({ length: 155 }, (_, index) =>
      employer(`company-${String(index + 1).padStart(3, '0')}`, index + 1),
    )
    await replaceEmployerRegistry(env.DB, registry, 'test-partial-send-failure', '2026-08-07')
    const firstAttemptBodies: RefreshQueueMessage[][] = []
    let attempt = 0
    const failingQueue = {
      sendBatch: vi.fn(async (messages: Iterable<MessageSendRequest<RefreshQueueMessage>>) => {
        attempt += 1
        const bodies = Array.from(messages, ({ body }) => body)
        firstAttemptBodies.push(bodies)
        if (attempt === 2) throw new Error('second Queue batch failed')
      }),
    }

    await expect(
      startRefreshRun(
        { DB: env.DB, JOB_REFRESH_QUEUE: failingQueue },
        'request',
        {
          now: T0,
          createId: () => 'run-partial-send-failure',
          createDispatchToken: () => 'dispatch-partial-first',
        },
      ),
    ).rejects.toThrow(/second Queue batch failed/)
    expect(firstAttemptBodies.map((batch) => batch.length)).toEqual([100, 55])
    expect(
      await env.DB.prepare(
        'SELECT COUNT(*) AS count FROM refresh_queue_outbox WHERE run_id = ? AND sent_at IS NOT NULL',
      )
        .bind('run-partial-send-failure')
        .first<number>('count'),
    ).toBe(100)

    const retryQueue = recordingQueue()
    await expect(
      startRefreshRun(
        { DB: env.DB, JOB_REFRESH_QUEUE: retryQueue.binding },
        'scheduled',
        { now: T1, createDispatchToken: () => 'dispatch-partial-retry' },
      ),
    ).resolves.toEqual({
      status: 'queued',
      runId: 'run-partial-send-failure',
      queuedCount: 55,
    })
    expect(retryQueue.sent.map(({ companyId }) => companyId)).toEqual(
      registry.slice(100).map(({ id }) => id),
    )
  })

  it('does not reclaim an active dispatch lease and reclaims it after expiry', async () => {
    const registry = [employer('alpha', 1), employer('beta', 2)]
    await replaceEmployerRegistry(env.DB, registry, 'test-dispatch-lease', '2026-08-07')
    const reservation = await reserveRefreshRun(
      env.DB,
      'test',
      registry,
      T0,
      () => 'run-dispatch-lease',
    )
    expect(reservation.created).toBe(true)
    await env.DB.prepare(
      `UPDATE refresh_run_dispatch
       SET state = 'sending', claim_token = 'active-dispatch',
           lease_expires_at = ?, dispatched_at = NULL
       WHERE run_id = ?`,
    )
      .bind(T4, reservation.run.id)
      .run()
    const queue = recordingQueue()

    await expect(
      startRefreshRun(
        { DB: env.DB, JOB_REFRESH_QUEUE: queue.binding },
        'scheduled',
        { now: T1, createDispatchToken: () => 'blocked-dispatch' },
      ),
    ).resolves.toEqual({ status: 'reused', runId: reservation.run.id, queuedCount: 0 })
    expect(queue.binding.sendBatch).not.toHaveBeenCalled()

    await expect(
      startRefreshRun(
        { DB: env.DB, JOB_REFRESH_QUEUE: queue.binding },
        'scheduled',
        { now: T4, createDispatchToken: () => 'reclaimed-dispatch' },
      ),
    ).resolves.toEqual({ status: 'queued', runId: reservation.run.id, queuedCount: 2 })
    expect(queue.binding.sendBatch).toHaveBeenCalledOnce()
  })

  it('uses fixed Queue batches for more than 100 approved employers', async () => {
    const registry = Array.from({ length: 205 }, (_, index) =>
      employer(`company-${String(index + 1).padStart(3, '0')}`, index + 1),
    )
    const batches: MessageSendRequest[][] = []
    const queue = {
      sendBatch: vi.fn(async (messages: Iterable<MessageSendRequest>) => {
        batches.push(Array.from(messages))
        return {
          metadata: {
            metrics: { backlogCount: 0, backlogBytes: 0 },
          },
        }
      }),
    }
    await replaceEmployerRegistry(env.DB, registry, 'test-registry', '2026-08-07')

    const result = await startRefreshRun(
      { DB: env.DB, JOB_REFRESH_QUEUE: queue },
      'test',
      { now: T0, createId: () => 'run-batched' },
    )

    expect(result).toMatchObject({ status: 'queued', runId: 'run-batched', queuedCount: 205 })
    expect(batches.map((batch) => batch.length)).toEqual([100, 100, 5])
    expect(batches.flat().map(({ body }) => body)).toEqual(
      registry.map((company) => ({ runId: 'run-batched', companyId: company.id })),
    )
    expect(batches.flat().every(({ contentType }) => contentType === 'json')).toBe(true)
  })

  it('dispatches the recovery-safe employer maximum within the 50-query D1 budget', async () => {
    expect(MAX_APPROVED_EMPLOYER_COUNT).toBe(300)
    const registry = Array.from({ length: MAX_APPROVED_EMPLOYER_COUNT }, (_, index) =>
      employer(`budget-${String(index + 1).padStart(4, '0')}`, index + 1),
    )
    await replaceEmployerRegistry(env.DB, registry, 'test-budget-maximum', '2026-08-07')
    const counted = countingDatabase(env.DB)
    const batchSizes: number[] = []
    const queue = {
      sendBatch: vi.fn(async (messages: Iterable<MessageSendRequest>) => {
        batchSizes.push(Array.from(messages).length)
      }),
    }

    await expect(
      startRefreshRun(
        { DB: counted.db, JOB_REFRESH_QUEUE: queue },
        'test',
        { now: T0, createId: () => 'run-budget-maximum' },
      ),
    ).resolves.toEqual({
      status: 'queued',
      runId: 'run-budget-maximum',
      queuedCount: MAX_APPROVED_EMPLOYER_COUNT,
    })
    expect(batchSizes).toEqual(Array.from({ length: 3 }, () => 100))
    expect(counted.counter.count).toBeLessThanOrEqual(50)
  })

  it('keeps last-batch registry-drift replacement within the 50-query D1 budget', async () => {
    const registry = Array.from({ length: MAX_APPROVED_EMPLOYER_COUNT }, (_, index) =>
      employer(`recovery-${String(index + 1).padStart(4, '0')}`, index + 1),
    )
    await replaceEmployerRegistry(env.DB, registry, 'test-budget-recovery-old', '2026-08-07')
    const counted = countingDatabase(env.DB)
    let batchCount = 0
    const queue = {
      sendBatch: vi.fn(async (messages: Iterable<MessageSendRequest>) => {
        Array.from(messages)
        batchCount += 1
        if (batchCount === 3) {
          await replaceEmployerRegistry(
            env.DB,
            registry,
            'test-budget-recovery-current',
            '2026-08-08',
          )
        }
      }),
    }
    let idCount = 0
    let tokenCount = 0

    await expect(
      startRefreshRun(
        { DB: counted.db, JOB_REFRESH_QUEUE: queue },
        'test',
        {
          now: T0,
          createId: () => `run-budget-recovery-${++idCount}`,
          createDispatchToken: () => `dispatch-budget-recovery-${++tokenCount}`,
        },
      ),
    ).resolves.toEqual({
      status: 'queued',
      runId: 'run-budget-recovery-2',
      queuedCount: MAX_APPROVED_EMPLOYER_COUNT,
    })
    expect(batchCount).toBe(6)
    expect(counted.counter.count).toBeLessThanOrEqual(50)
  })

  it('rejects one employer above the recovery-safe maximum before mutation or Queue send', async () => {
    const registry = Array.from({ length: MAX_APPROVED_EMPLOYER_COUNT + 1 }, (_, index) =>
      employer(`overflow-${String(index + 1).padStart(4, '0')}`, index + 1),
    )
    await replaceEmployerRegistry(env.DB, registry, 'test-budget-overflow', '2026-08-07')
    const queue = { sendBatch: vi.fn() }

    await expect(
      startRefreshRun({ DB: env.DB, JOB_REFRESH_QUEUE: queue }, 'test', {
        now: T0,
        createId: () => 'run-budget-overflow',
      }),
    ).rejects.toThrow('Approved employer registry exceeds maximum count of 300')
    expect(queue.sendBatch).not.toHaveBeenCalled()
    expect(await env.DB.prepare('SELECT COUNT(*) AS count FROM refresh_runs').first<number>('count')).toBe(0)
  })

  it('cancels a removed-employer run and dispatches one replacement from the current registry', async () => {
    const removed = employer('removed', 1)
    const current = employer('current', 2)
    await replaceEmployerRegistry(env.DB, [removed], 'test-producer-removal-old', '2026-08-07')
    await reserveRefreshRun(env.DB, 'test', [removed], T0, () => 'run-producer-removal-old')
    await replaceEmployerRegistry(env.DB, [current], 'test-producer-removal-current', '2026-08-08')
    const queue = recordingQueue()

    await expect(
      startRefreshRun(
        { DB: env.DB, JOB_REFRESH_QUEUE: queue.binding },
        'scheduled',
        {
          now: T1,
          createId: () => 'run-producer-removal-replacement',
          createDispatchToken: () => 'producer-removal-dispatch',
        },
      ),
    ).resolves.toEqual({
      status: 'queued',
      runId: 'run-producer-removal-replacement',
      queuedCount: 1,
    })
    expect(queue.sent).toEqual([
      { runId: 'run-producer-removal-replacement', companyId: current.id },
    ])
    expect(
      await env.DB.prepare('SELECT state, settled_count, failed_count FROM refresh_runs WHERE id = ?')
        .bind('run-producer-removal-old')
        .first(),
    ).toEqual({ state: 'failed', settled_count: 1, failed_count: 1 })
  })

  it('cancels a board-identity drift run and dispatches the current board exactly once', async () => {
    const original = employer('alpha', 1)
    if (original.board.provider !== 'greenhouse') throw new Error('Expected Greenhouse fixture')
    const changed: ApprovedEmployer = {
      ...original,
      board: { ...original.board, boardToken: 'alpha-current-board' },
    }
    await replaceEmployerRegistry(env.DB, [original], 'test-producer-drift-old', '2026-08-07')
    await reserveRefreshRun(env.DB, 'test', [original], T0, () => 'run-producer-drift-old')
    await replaceEmployerRegistry(env.DB, [changed], 'test-producer-drift-current', '2026-08-08')
    const queue = recordingQueue()

    await expect(
      startRefreshRun(
        { DB: env.DB, JOB_REFRESH_QUEUE: queue.binding },
        'scheduled',
        {
          now: T1,
          createId: () => 'run-producer-drift-replacement',
          createDispatchToken: () => 'producer-drift-dispatch',
        },
      ),
    ).resolves.toEqual({
      status: 'queued',
      runId: 'run-producer-drift-replacement',
      queuedCount: 1,
    })
    expect(queue.binding.sendBatch).toHaveBeenCalledOnce()
    expect(queue.sent).toEqual([
      { runId: 'run-producer-drift-replacement', companyId: changed.id },
    ])
    expect(
      await env.DB.prepare('SELECT state, error_code FROM board_runs WHERE run_id = ?')
        .bind('run-producer-drift-old')
        .first(),
    ).toEqual({ state: 'failed', error_code: 'registry-drift' })
  })

  it('settles an empty approved registry explicitly without creating an active run', async () => {
    const queue = { sendBatch: vi.fn() }

    await expect(
      startRefreshRun({ DB: env.DB, JOB_REFRESH_QUEUE: queue }, 'scheduled'),
    ).resolves.toEqual({ status: 'empty-registry', queuedCount: 0 })
    expect(queue.sendBatch).not.toHaveBeenCalled()
    expect(await env.DB.prepare('SELECT COUNT(*) AS count FROM refresh_runs').first<number>('count')).toBe(0)
  })

  it('reloads a stale caller snapshot instead of cancelling a newer active run', async () => {
    const old = employer('alpha', 1)
    if (old.board.provider !== 'greenhouse') throw new Error('Expected Greenhouse fixture')
    const current: ApprovedEmployer = {
      ...old,
      board: { ...old.board, boardToken: 'alpha-current-board' },
    }
    await replaceEmployerRegistry(env.DB, [old], 'test-stale-caller-version', '2026-08-07')
    const staleSnapshot = await readRegistrySnapshot(env.DB)
    await replaceEmployerRegistry(env.DB, [current], 'test-stale-caller-version', '2026-08-08')
    const currentSnapshot = await readRegistrySnapshot(env.DB)
    await reserveRefreshRun(
      env.DB,
      'test',
      currentSnapshot.employers,
      T0,
      () => 'run-stale-caller-current',
      currentSnapshot.version,
    )
    const queue = recordingQueue()
    const loadRegistry = vi
      .fn<typeof readRegistrySnapshot>()
      .mockResolvedValueOnce(staleSnapshot)
      .mockResolvedValueOnce(currentSnapshot)

    await expect(
      startRefreshRun(
        { DB: env.DB, JOB_REFRESH_QUEUE: queue.binding },
        'scheduled',
        { now: T1, readRegistrySnapshot: loadRegistry },
      ),
    ).resolves.toEqual({
      status: 'queued',
      runId: 'run-stale-caller-current',
      queuedCount: 1,
    })
    expect(loadRegistry).toHaveBeenCalledTimes(2)
    expect(queue.sent).toEqual([{ runId: 'run-stale-caller-current', companyId: current.id }])
    expect(
      await env.DB.prepare('SELECT state, registry_version FROM refresh_runs WHERE id = ?')
        .bind('run-stale-caller-current')
        .first(),
    ).toEqual({ state: 'running', registry_version: currentSnapshot.version })
  })

  it('reuses a sequential start without sending the active run board messages again', async () => {
    const registry = [employer('alpha', 1), employer('beta', 2)]
    const queue = recordingQueue()
    await replaceEmployerRegistry(env.DB, registry, 'test-sequential-reuse', '2026-08-07')

    const first = await startRefreshRun(
      { DB: env.DB, JOB_REFRESH_QUEUE: queue.binding },
      'scheduled',
      { now: T0, createId: () => 'run-sequential' },
    )
    const second = await startRefreshRun(
      { DB: env.DB, JOB_REFRESH_QUEUE: queue.binding },
      'places-selection',
      { now: T1, createId: () => 'run-unused' },
    )

    expect(first).toEqual({ status: 'queued', runId: 'run-sequential', queuedCount: 2 })
    expect(second).toEqual({ status: 'reused', runId: 'run-sequential', queuedCount: 0 })
    expect(queue.binding.sendBatch).toHaveBeenCalledOnce()
    expect(queue.sent).toEqual(
      registry.map((company) => ({ runId: 'run-sequential', companyId: company.id })),
    )
  })

  it('dispatches one registry copy when concurrent starts race without an active run', async () => {
    const registry = [employer('alpha', 1), employer('beta', 2)]
    const queue = recordingQueue()
    await replaceEmployerRegistry(env.DB, registry, 'test-concurrent-start', '2026-08-07')

    const results = await Promise.all([
      startRefreshRun(
        { DB: env.DB, JOB_REFRESH_QUEUE: queue.binding },
        'request',
        { now: T0, createId: () => 'run-left' },
      ),
      startRefreshRun(
        { DB: env.DB, JOB_REFRESH_QUEUE: queue.binding },
        'scheduled',
        { now: T0, createId: () => 'run-right' },
      ),
    ])

    expect(results.map(({ status }) => status).sort()).toEqual(['queued', 'reused'])
    const runIds = results.flatMap((result) => ('runId' in result ? [result.runId] : []))
    expect(new Set(runIds).size).toBe(1)
    expect(results.find(({ status }) => status === 'reused')?.queuedCount).toBe(0)
    expect(queue.binding.sendBatch).toHaveBeenCalledOnce()
    expect(queue.sent).toHaveLength(registry.length)
    expect(queue.sent.map(({ companyId }) => companyId).sort()).toEqual(
      registry.map(({ id }) => id).sort(),
    )
  })

  it('does not duplicate selecting or finalizer retry dispatch for the same follow-up run', async () => {
    const registry = [employer('alpha', 1), employer('beta', 2)]
    const queue = recordingQueue()
    const environment = {
      DB: env.DB,
      JOB_FEED: env.JOB_FEED,
      JOB_REFRESH_QUEUE: queue.binding,
    }
    await replaceEmployerRegistry(env.DB, registry, 'test-finalizer-retry', '2026-08-07')
    await expect(
      startRefreshRun(environment, 'places-selection', {
        now: T0,
        createId: () => 'run-selecting-follow-up',
      }),
    ).resolves.toEqual({
      status: 'queued',
      runId: 'run-selecting-follow-up',
      queuedCount: registry.length,
    })
    const published: PublishedFeed = {
      runId: 'run-finalizing-generation-race',
      key: 'feeds/v2/run-finalizing-generation-race.ndjson',
      generatedAt: T1,
      companyCount: 2,
      jobCount: 0,
      errorCount: 0,
      bytes: 256,
      placeStateChangedDuringPublication: true,
    }
    const publish = vi.fn<typeof publishFinalizedRun>(async () => published)

    await Promise.all([
      publishFinalizedRunAndSchedulePlaceRefresh(environment, published.runId, { publish }),
      publishFinalizedRunAndSchedulePlaceRefresh(environment, published.runId, { publish }),
    ])

    expect(publish).toHaveBeenCalledTimes(2)
    expect(queue.binding.sendBatch).toHaveBeenCalledOnce()
    expect(queue.sent).toHaveLength(registry.length)
  })

  it('reuses a finalizing run without sends, then dispatches one new run after it becomes terminal', async () => {
    const alpha = employer('alpha', 1)
    await replaceEmployerRegistry(env.DB, [alpha], 'test-finalizing-reuse', '2026-08-07')
    const oldRun = await createOrReuseRefreshRun(env.DB, 'test', [alpha], T0, () => 'run-finalizing')
    const claim = await claimBoardRun(env.DB, oldRun.id, alpha.id, T1, 60_000, () => 'claim-finalizing')
    if (claim === null) throw new Error('Expected old run board claim')
    expect(
      await applyFailedBoard(
        env.DB,
        oldRun.id,
        alpha,
        { code: 'provider-error', message: 'Sanitized provider failure' },
        claim.token,
        T2,
      ),
    ).toBe(true)
    expect(await claimRunFinalization(env.DB, oldRun.id, T3)).toBe(true)
    const queue = recordingQueue()

    await expect(
      startRefreshRun(
        { DB: env.DB, JOB_REFRESH_QUEUE: queue.binding },
        'places-selection',
        { now: T3, createId: () => 'run-unused' },
      ),
    ).resolves.toEqual({ status: 'reused', runId: oldRun.id, queuedCount: 0 })
    expect(queue.binding.sendBatch).not.toHaveBeenCalled()
    expect(
      await commitPublication(env.DB, {
        runId: oldRun.id,
        key: `feeds/v2/${oldRun.id}.ndjson`,
        schemaVersion: 1,
        generatedAt: T3,
        totalCompanies: 0,
        totalJobs: 0,
        placeGeneration: 0,
      }),
    ).toBe(true)

    await expect(
      startRefreshRun(
        { DB: env.DB, JOB_REFRESH_QUEUE: queue.binding },
        'scheduled',
        { now: T4, createId: () => 'run-after-terminal' },
      ),
    ).resolves.toEqual({ status: 'queued', runId: 'run-after-terminal', queuedCount: 1 })
    expect(queue.binding.sendBatch).toHaveBeenCalledOnce()
    expect(queue.sent).toEqual([{ runId: 'run-after-terminal', companyId: alpha.id }])
  })
})

describe('refresh Queue consumer', () => {
  it('counts a crash-window duplicate Queue delivery only once', async () => {
    const alpha = employer('alpha', 1)
    await createRun([alpha], 'run-crash-window-duplicate')
    await env.DB.prepare(
      `UPDATE refresh_run_dispatch
       SET state = 'sending', claim_token = 'crashed-sender',
           lease_expires_at = ?, dispatched_at = NULL
       WHERE run_id = ?`,
    )
      .bind(T0, 'run-crash-window-duplicate')
      .run()
    const body = { runId: 'run-crash-window-duplicate', companyId: alpha.id }
    const deps = dependencies([alpha], async () => snapshot(alpha))
    const first = message(body, 'crash-window-first')
    const redelivery = message(body, 'crash-window-redelivery')

    await consumeRefreshMessage(first, { DB: env.DB }, deps)
    await consumeRefreshMessage(redelivery, { DB: env.DB }, deps)

    expect(first.ack).toHaveBeenCalledOnce()
    expect(redelivery.ack).toHaveBeenCalledOnce()
    expect(
      await env.DB.prepare(
        'SELECT settled_count, successful_count, failed_count FROM refresh_runs WHERE id = ?',
      )
        .bind(body.runId)
        .first(),
    ).toEqual({ settled_count: 1, successful_count: 1, failed_count: 0 })
  })

  it('delays redelivery during a crashed claim lease, then reclaims and completes exactly once', async () => {
    const alpha = employer('alpha', 1)
    await createRun([alpha], 'run-hard-crash-redelivery')
    await expect(
      claimBoardRunForConsumer(
        env.DB,
        'run-hard-crash-redelivery',
        alpha,
        T0,
        5 * 60_000,
        () => 'abandoned-claim',
      ),
    ).resolves.toMatchObject({ status: 'claimed', token: 'abandoned-claim' })
    const body = { runId: 'run-hard-crash-redelivery', companyId: alpha.id }
    const fetchBoard = vi.fn(async () => snapshot(alpha, []))
    const publishFinalizedRun = vi.fn(async (runId: string) => {
      const committed = await commitPublication(env.DB, {
        runId,
        key: `jobs/${runId}.ndjson`,
        schemaVersion: 1,
        generatedAt: T6,
        totalCompanies: 1,
        totalJobs: 0,
        placeGeneration: 0,
      })
      if (!committed) throw new Error('publication commit failed')
    })
    const duringLease = message(body, 'hard-crash-during-lease')

    await consumeRefreshMessage(
      duringLease,
      { DB: env.DB },
      dependencies([alpha], fetchBoard, { now: () => T1, publishFinalizedRun }),
    )

    expect(duringLease.retry).toHaveBeenCalledWith({ delaySeconds: 240 })
    expect(duringLease.ack).not.toHaveBeenCalled()
    expect(fetchBoard).not.toHaveBeenCalled()
    expect(publishFinalizedRun).not.toHaveBeenCalled()

    const afterExpiry = message(body, 'hard-crash-after-expiry')
    await consumeRefreshMessage(
      afterExpiry,
      { DB: env.DB },
      dependencies([alpha], fetchBoard, { now: () => T6, publishFinalizedRun }),
    )
    expect(afterExpiry.ack).toHaveBeenCalledOnce()
    expect(afterExpiry.retry).not.toHaveBeenCalled()

    const terminalDuplicate = message(body, 'hard-crash-terminal-duplicate')
    await consumeRefreshMessage(
      terminalDuplicate,
      { DB: env.DB },
      dependencies([alpha], fetchBoard, { now: () => T6, publishFinalizedRun }),
    )
    expect(terminalDuplicate.ack).toHaveBeenCalledOnce()
    expect(terminalDuplicate.retry).not.toHaveBeenCalled()
    expect(fetchBoard).toHaveBeenCalledOnce()
    expect(publishFinalizedRun).toHaveBeenCalledOnce()
    expect(
      await env.DB.prepare(
        `SELECT state, settled_count, successful_count, failed_count
         FROM refresh_runs WHERE id = ?`,
      )
        .bind(body.runId)
        .first(),
    ).toEqual({ state: 'completed', settled_count: 1, successful_count: 1, failed_count: 0 })
    expect(
      await env.DB.prepare(
        'SELECT state, attempt_count, claim_token, lease_expires_at FROM board_runs WHERE run_id = ?',
      )
        .bind(body.runId)
        .first(),
    ).toEqual({ state: 'succeeded', attempt_count: 2, claim_token: null, lease_expires_at: null })
  })

  it('resolves one exact employer, claims once, and makes duplicate delivery a no-op', async () => {
    const alpha = employer('alpha', 1)
    await createRun([alpha], 'run-one')
    const fetchBoard = vi.fn(async () => snapshot(alpha, [normalizedJob(alpha, 'one')]))
    const deps = dependencies([alpha], fetchBoard)
    const first = message({ runId: 'run-one', companyId: alpha.id })
    const duplicate = message({ runId: 'run-one', companyId: alpha.id }, 'message-duplicate')

    await consumeRefreshMessage(first, { DB: env.DB }, deps)
    await consumeRefreshMessage(duplicate, { DB: env.DB }, deps)

    expect(first.ack).toHaveBeenCalledOnce()
    expect(duplicate.ack).toHaveBeenCalledOnce()
    expect(first.retry).not.toHaveBeenCalled()
    expect(duplicate.retry).not.toHaveBeenCalled()
    expect(fetchBoard).toHaveBeenCalledOnce()
    expect(
      await env.DB.prepare(
        'SELECT state, attempt_count FROM board_runs WHERE run_id = ? AND company_id = ?',
      )
        .bind('run-one', alpha.id)
        .first(),
    ).toEqual({ state: 'succeeded', attempt_count: 1 })
  })

  it('acks a claim that becomes stale before its terminal write without retrying it forever', async () => {
    const alpha = employer('alpha', 1)
    const queued = message({ runId: 'run-stale', companyId: alpha.id })

    await consumeRefreshMessage(
      queued,
      { DB: env.DB },
      dependencies([alpha], async () => snapshot(alpha), {
        repository: {
          claimBoardRunForConsumer: vi.fn(async () => ({
            status: 'claimed' as const,
            token: 'stale-token',
            leaseExpiresAt: T2,
          })),
          applySuccessfulBoard: vi.fn(async () => false),
        },
      }),
    )

    expect(queued.ack).toHaveBeenCalledOnce()
    expect(queued.retry).not.toHaveBeenCalled()
  })

  it('cancels a removed-employer delivery without fetching and releases the active mutex', async () => {
    const removed = employer('removed-consumer', 1)
    const current = employer('current-consumer', 2)
    await createRun([removed], 'run-consumer-removed-old')
    await replaceEmployerRegistry(env.DB, [current], 'test-consumer-removal-current', '2026-08-08')
    const fetchBoard = vi.fn(async () => snapshot(current))
    const logger = { info: vi.fn(), error: vi.fn() }
    const staleMessage = message({
      runId: 'run-consumer-removed-old',
      companyId: removed.id,
    })

    await consumeRefreshMessage(
      staleMessage,
      { DB: env.DB },
      dependencies([current], fetchBoard, { now: () => T1, logger }),
    )

    expect(staleMessage.ack).toHaveBeenCalledOnce()
    expect(staleMessage.retry).not.toHaveBeenCalled()
    expect(fetchBoard).not.toHaveBeenCalled()
    expect(
      await env.DB.prepare('SELECT state, completed_at FROM refresh_runs WHERE id = ?')
        .bind('run-consumer-removed-old')
        .first(),
    ).toEqual({ state: 'failed', completed_at: T1 })

    const queue = recordingQueue()
    await expect(
      startRefreshRun(
        { DB: env.DB, JOB_REFRESH_QUEUE: queue.binding },
        'scheduled',
        { now: T2, createId: () => 'run-consumer-removed-current' },
      ),
    ).resolves.toEqual({
      status: 'queued',
      runId: 'run-consumer-removed-current',
      queuedCount: 1,
    })
    expect(queue.sent).toEqual([
      { runId: 'run-consumer-removed-current', companyId: current.id },
    ])
    const logs = logger.info.mock.calls.map(([record]) => String(record)).join(' ')
    expect(logs).not.toContain(removed.domain)
    expect(logs).not.toContain(current.domain)
    expect(logs).not.toContain(boardId(removed))
  })

  it('cancels consumer board-identity drift without fetching and starts the current board', async () => {
    const original = employer('identity-consumer', 1)
    if (original.board.provider !== 'greenhouse') throw new Error('Expected Greenhouse fixture')
    const current: ApprovedEmployer = {
      ...original,
      board: { ...original.board, boardToken: 'identity-consumer-current' },
    }
    await createRun([original], 'run-consumer-identity-old')
    await replaceEmployerRegistry(env.DB, [current], 'test-consumer-identity-current', '2026-08-08')
    const fetchBoard = vi.fn(async () => snapshot(current))
    const staleMessage = message({
      runId: 'run-consumer-identity-old',
      companyId: current.id,
    })

    await consumeRefreshMessage(
      staleMessage,
      { DB: env.DB },
      dependencies([current], fetchBoard, { now: () => T1 }),
    )

    expect(staleMessage.ack).toHaveBeenCalledOnce()
    expect(staleMessage.retry).not.toHaveBeenCalled()
    expect(fetchBoard).not.toHaveBeenCalled()
    expect(
      await env.DB.prepare('SELECT state, error_code FROM board_runs WHERE run_id = ?')
        .bind('run-consumer-identity-old')
        .first(),
    ).toEqual({ state: 'failed', error_code: 'registry-drift' })

    const queue = recordingQueue()
    await expect(
      startRefreshRun(
        { DB: env.DB, JOB_REFRESH_QUEUE: queue.binding },
        'scheduled',
        { now: T2, createId: () => 'run-consumer-identity-current' },
      ),
    ).resolves.toEqual({
      status: 'queued',
      runId: 'run-consumer-identity-current',
      queuedCount: 1,
    })
    expect(queue.sent).toEqual([
      { runId: 'run-consumer-identity-current', companyId: current.id },
    ])
  })

  it('cancels a registry version that changes after claim but before settlement', async () => {
    const alpha = employer('alpha', 1)
    await createRun([alpha], 'run-registry-drift-during-fetch')
    const queued = message({ runId: 'run-registry-drift-during-fetch', companyId: alpha.id })
    const publish = vi.fn()

    await consumeRefreshMessage(
      queued,
      { DB: env.DB },
      dependencies(
        [alpha],
        async () => {
          await replaceEmployerRegistry(
            env.DB,
            [alpha],
            'test-registry-drift-during-fetch-current',
            '2026-08-08',
          )
          return snapshot(alpha)
        },
        { publishFinalizedRun: publish },
      ),
    )

    expect(queued.ack).toHaveBeenCalledOnce()
    expect(queued.retry).not.toHaveBeenCalled()
    expect(publish).not.toHaveBeenCalled()
    expect(
      await env.DB.prepare('SELECT state, settled_count, failed_count FROM refresh_runs WHERE id = ?')
        .bind('run-registry-drift-during-fetch')
        .first(),
    ).toEqual({ state: 'failed', settled_count: 1, failed_count: 1 })
    expect(
      await env.DB.prepare('SELECT state, error_code FROM board_runs WHERE run_id = ?')
        .bind('run-registry-drift-during-fetch')
        .first(),
    ).toEqual({ state: 'failed', error_code: 'registry-drift' })
    expect(await env.DB.prepare('SELECT COUNT(*) AS count FROM board_state').first<number>('count')).toBe(0)
  })

  it('cancels a finalizing run when the registry changes before publication', async () => {
    const alpha = employer('alpha', 1)
    await createRun([alpha], 'run-registry-drift-before-publication')
    const first = message({ runId: 'run-registry-drift-before-publication', companyId: alpha.id })
    const publish = vi.fn(async (runId: string) => {
      await replaceEmployerRegistry(
        env.DB,
        [alpha],
        'test-registry-drift-before-publication-current',
        '2026-08-08',
      )
      await publishFinalizedRunAndSchedulePlaceRefresh(env, runId, {
        startRefresh: vi.fn(),
      })
    })
    const deps = dependencies([alpha], async () => snapshot(alpha), {
      publishFinalizedRun: publish,
    })

    await consumeRefreshMessage(first, { DB: env.DB }, deps)
    expect(first.retry).toHaveBeenCalledOnce()
    expect(first.ack).not.toHaveBeenCalled()
    expect(
      await env.DB.prepare('SELECT state, publication_key FROM refresh_runs WHERE id = ?')
        .bind('run-registry-drift-before-publication')
        .first(),
    ).toEqual({ state: 'failed', publication_key: null })
    expect(await env.DB.prepare('SELECT COUNT(*) AS count FROM publication_state').first<number>('count')).toBe(0)

    const redelivery = message(
      { runId: 'run-registry-drift-before-publication', companyId: alpha.id },
      'message-registry-drift-redelivery',
    )
    await consumeRefreshMessage(redelivery, { DB: env.DB }, deps)
    expect(redelivery.ack).toHaveBeenCalledOnce()
    expect(redelivery.retry).not.toHaveBeenCalled()
    expect(publish).toHaveBeenCalledOnce()
  })

  it('retries instead of acknowledging when registry-drift cancellation fails', async () => {
    const queued = message({ runId: 'run-cancel-failure', companyId: 'removed-employer' })

    await consumeRefreshMessage(
      queued,
      { DB: env.DB },
      dependencies([], async () => {
        throw new Error('fetch must not run')
      }, {
        repository: {
          refreshRunHasBoard: vi.fn(async () => true),
          cancelRefreshRunForRegistryDrift: vi.fn(async () => {
            throw new Error('temporary cancellation failure')
          }),
        },
      }),
    )

    expect(queued.retry).toHaveBeenCalledOnce()
    expect(queued.ack).not.toHaveBeenCalled()
  })

  it('aborts the complete operation at 15 seconds and durably retains last-good jobs', async () => {
    const alpha = employer('alpha', 1)
    const retained = normalizedJob(alpha, 'retained')
    await seedLastGood(alpha, retained)
    await createRun([alpha], 'run-timeout')
    let deadline: (() => void) | undefined
    let notifyDeadlineScheduled: (() => void) | undefined
    const deadlineScheduled = new Promise<void>((resolve) => {
      notifyDeadlineScheduled = resolve
    })
    const scheduler: OperationScheduler = {
      wait: vi.fn(async () => undefined),
      setDeadline: vi.fn((callback, milliseconds) => {
        expect(milliseconds).toBe(15_000)
        deadline = callback
        notifyDeadlineScheduled?.()
        return 1
      }),
      clearDeadline: vi.fn(),
    }
    const fetchBoard = vi.fn(
      async (_company: ApprovedEmployer, signal: AbortSignal): Promise<BoardSnapshot> =>
        new Promise((_resolve, reject) => {
          signal.addEventListener(
            'abort',
            () => reject(new DOMException('aborted', 'AbortError')),
            { once: true },
          )
        }),
    )
    const queued = message({ runId: 'run-timeout', companyId: alpha.id })
    const consumption = consumeRefreshMessage(
      queued,
      { DB: env.DB },
      dependencies([alpha], fetchBoard, { scheduler }),
    )

    await deadlineScheduled
    expect(deadline).toBeTypeOf('function')
    deadline?.()
    await consumption

    expect(queued.ack).toHaveBeenCalledOnce()
    expect(queued.retry).not.toHaveBeenCalled()
    expect(
      await env.DB.prepare(
        'SELECT state, error_code, error_message FROM board_runs WHERE run_id = ?',
      )
        .bind('run-timeout')
        .first(),
    ).toEqual({
      state: 'failed',
      error_code: 'operation-timeout',
      error_message: 'Board operation exceeded its 15 second deadline',
    })
    expect(await env.DB.prepare('SELECT active FROM jobs WHERE id = ?').bind(retained.id).first()).toEqual({
      active: 1,
    })
  })

  it('requests Queue retry for unexpected D1/runtime failures without acknowledging success', async () => {
    const alpha = employer('alpha', 1)
    const queued = message({ runId: 'run-internal', companyId: alpha.id })
    const claimFailure = new Error('internal d1 failure at https://db.test/?token=secret')
    const logger = { info: vi.fn(), error: vi.fn() }

    await consumeRefreshMessage(
      queued,
      { DB: env.DB },
      dependencies([alpha], async () => snapshot(alpha), {
        logger,
        repository: {
          claimBoardRunForConsumer: vi.fn(async () => {
            throw claimFailure
          }),
        },
      }),
    )

    expect(queued.retry).toHaveBeenCalledOnce()
    expect(queued.ack).not.toHaveBeenCalled()
    const logged = JSON.parse(String(logger.error.mock.calls[0]?.[0]))
    expect(logged).toMatchObject({
      errorName: 'Error',
      errorMessage: 'internal d1 failure at [redacted-url]',
    })
    expect(JSON.stringify(logged)).not.toContain('secret')
  })

  it('releases a claimed board before retrying an unexpected post-claim failure', async () => {
    const alpha = employer('alpha', 1)
    await createRun([alpha], 'run-released-retry')
    const body = { runId: 'run-released-retry', companyId: alpha.id }
    const firstDelivery = message(body)

    await consumeRefreshMessage(
      firstDelivery,
      { DB: env.DB },
      dependencies([alpha], async () => snapshot(alpha), {
        repository: {
          applySuccessfulBoard: vi.fn(async () => {
            throw new Error('transient write failure')
          }),
        },
      }),
    )

    expect(firstDelivery.retry).toHaveBeenCalledOnce()
    expect(firstDelivery.retry).toHaveBeenCalledWith()
    expect(firstDelivery.ack).not.toHaveBeenCalled()
    expect(
      await env.DB.prepare(
        'SELECT state, attempt_count, claim_token, lease_expires_at, started_at FROM board_runs WHERE run_id = ? AND company_id = ?',
      )
        .bind(body.runId, body.companyId)
        .first(),
    ).toEqual({
      state: 'queued',
      attempt_count: 1,
      claim_token: null,
      lease_expires_at: null,
      started_at: null,
    })

    const retriedDelivery = message(body)
    await consumeRefreshMessage(
      retriedDelivery,
      { DB: env.DB },
      dependencies([alpha], async () => snapshot(alpha)),
    )
    expect(retriedDelivery.ack).toHaveBeenCalledOnce()
    expect(retriedDelivery.retry).not.toHaveBeenCalled()
  })

  it('delays retry until lease expiry if an internal failure cannot release its claim', async () => {
    const alpha = employer('alpha', 1)
    const queued = message({ runId: 'run-delayed-retry', companyId: alpha.id })

    await consumeRefreshMessage(
      queued,
      { DB: env.DB },
      dependencies([alpha], async () => snapshot(alpha), {
        repository: {
          claimBoardRunForConsumer: vi.fn(async () => ({
            status: 'claimed' as const,
            token: 'claim-token',
            leaseExpiresAt: '2026-08-06T10:05:00.000Z',
          })),
          applySuccessfulBoard: vi.fn(async () => {
            throw new Error('transient write failure')
          }),
          releaseBoardRunClaim: vi.fn(async () => {
            throw new Error('D1 unavailable')
          }),
        },
      }),
    )

    expect(queued.retry).toHaveBeenCalledWith({ delaySeconds: 240 })
    expect(queued.ack).not.toHaveBeenCalled()
  })

  it('paces Lever through the injected scheduler without a real sleep', async () => {
    const alpha = employer('alpha', 1, 'lever')
    await createRun([alpha], 'run-lever')
    const scheduler = immediateScheduler()
    const queued = message({ runId: 'run-lever', companyId: alpha.id })

    await consumeRefreshMessage(
      queued,
      { DB: env.DB },
      dependencies([alpha], async () => snapshot(alpha), { scheduler }),
    )

    expect(scheduler.wait).toHaveBeenCalledOnce()
    expect(scheduler.wait).toHaveBeenCalledWith(1_000, expect.any(AbortSignal))
    expect(queued.ack).toHaveBeenCalledOnce()
  })

  it('persists eligible and ineligible NYC roles without raw descriptions', async () => {
    const alpha = employer('alpha', 1)
    await createRun([alpha], 'run-roles')
    const eligible = normalizedJob(alpha, 'eligible', { title: 'Software Engineer' })
    const ineligible = normalizedJob(alpha, 'ineligible', { title: 'Operations Coordinator' })
    const queued = message({ runId: 'run-roles', companyId: alpha.id })

    await consumeRefreshMessage(
      queued,
      { DB: env.DB },
      dependencies([alpha], async () => snapshot(alpha, [eligible, ineligible])),
    )

    const rows = await env.DB.prepare(
      'SELECT id, role_eligible, role_family, role_rule_id FROM jobs ORDER BY id',
    ).all<{
      id: string
      role_eligible: number
      role_family: string | null
      role_rule_id: string
    }>()
    expect(rows.results).toEqual([
      {
        id: eligible.id,
        role_eligible: 1,
        role_family: 'engineering',
        role_rule_id: 'include.engineering',
      },
      {
        id: ineligible.id,
        role_eligible: 0,
        role_family: null,
        role_rule_id: 'exclude.ambiguous',
      },
    ])
    const columns = await env.DB.prepare('PRAGMA table_info(jobs)').all<{ name: string }>()
    expect(columns.results.map(({ name }) => name)).not.toContain('description')
    expect(columns.results.map(({ name }) => name)).not.toContain('raw_payload')
  })

  it('re-applies reviewed exact-label location overrides before persistence', async () => {
    const alpha: ApprovedEmployer = {
      ...employer('alpha', 1),
      locationOverrides: [
        {
          label: 'New York, NY',
          borough: 'brooklyn',
          reason: 'Reviewed provider label for the Brooklyn office',
          reviewedAt: '2026-08-06',
        },
      ],
    }
    await createRun([alpha], 'run-location-override')
    const overridden = normalizedJob(alpha, 'override')
    const fetchBoard = vi.fn(
      async (
        _company: ApprovedEmployer,
        _signal: AbortSignal,
        _locationOverrides?: readonly LocationOverride[],
      ) => snapshot(alpha, [overridden]),
    )

    await consumeRefreshMessage(
      message({ runId: 'run-location-override', companyId: alpha.id }),
      { DB: env.DB },
      dependencies([alpha], fetchBoard),
    )

    expect(fetchBoard.mock.calls[0]?.[2]).toEqual(alpha.locationOverrides)

    expect(
      await env.DB.prepare(
        'SELECT borough, location_rule_id, location_rule_version FROM jobs WHERE id = ?',
      )
        .bind(overridden.id)
        .first(),
    ).toEqual({
      borough: 'brooklyn',
      location_rule_id: 'override.reviewed-label',
      location_rule_version: '2026-08-06.1',
    })
  })

  it('normalizes provider failures without persisting URLs or credentials', async () => {
    const alpha = employer('alpha', 1)
    await createRun([alpha], 'run-provider-failure')
    const queued = message({ runId: 'run-provider-failure', companyId: alpha.id })

    await consumeRefreshMessage(
      queued,
      { DB: env.DB },
      dependencies([alpha], async () => {
        throw new Error('fetch https://user:secret@provider.example/private?token=secret failed')
      }),
    )

    const failure = await env.DB.prepare(
      'SELECT error_code, error_message FROM board_runs WHERE run_id = ?',
    )
      .bind('run-provider-failure')
      .first<{ error_code: string; error_message: string }>()
    expect(failure).toEqual({
      error_code: 'provider-request-failed',
      error_message: 'greenhouse board request or response failed',
    })
    expect(JSON.stringify(failure)).not.toContain('https://')
    expect(JSON.stringify(failure)).not.toContain('secret')
  })

  it('resumes an interrupted finalization callback on Queue retry without losing the handoff', async () => {
    const alpha = employer('alpha', 1)
    await createRun([alpha], 'run-finalize-retry')
    let publicationAttempts = 0
    const publishFinalizedRun = vi.fn(async (runId: string) => {
      publicationAttempts += 1
      if (publicationAttempts === 1) throw new Error('temporary publication failure')
      const committed = await commitPublication(env.DB, {
        runId,
        key: `jobs/${runId}.ndjson`,
        schemaVersion: 1,
        generatedAt: T2,
        totalCompanies: 1,
        totalJobs: 0,
        placeGeneration: 0,
      })
      if (!committed) throw new Error('publication commit failed')
    })
    const deps = dependencies([alpha], async () => snapshot(alpha), { publishFinalizedRun })
    const first = message({ runId: 'run-finalize-retry', companyId: alpha.id }, 'message-first')
    const retry = message({ runId: 'run-finalize-retry', companyId: alpha.id }, 'message-retry')

    await consumeRefreshMessage(first, { DB: env.DB }, deps)
    expect(first.retry).toHaveBeenCalledOnce()
    expect(first.ack).not.toHaveBeenCalled()
    expect(
      await env.DB.prepare('SELECT state FROM refresh_runs WHERE id = ?')
        .bind('run-finalize-retry')
        .first(),
    ).toEqual({ state: 'finalizing' })

    await consumeRefreshMessage(retry, { DB: env.DB }, deps)

    expect(retry.ack).toHaveBeenCalledOnce()
    expect(retry.retry).not.toHaveBeenCalled()
    expect(publishFinalizedRun).toHaveBeenCalledTimes(2)
    expect(
      await env.DB.prepare('SELECT state FROM refresh_runs WHERE id = ?')
        .bind('run-finalize-retry')
        .first(),
    ).toEqual({ state: 'completed' })
  })

  it('resumes a failed post-publication follow-up from terminal Queue redelivery without resending it after dispatch', async () => {
    const alpha = employer('alpha', 1)
    await replaceEmployerRegistry(env.DB, [alpha], 'test-terminal-follow-up-resume', '2026-08-07')
    await createRun([alpha], 'run-terminal-follow-up-source')
    const sent: RefreshQueueMessage[] = []
    let queueAttempts = 0
    const environment = {
      DB: env.DB,
      JOB_REFRESH_QUEUE: {
        sendBatch: vi.fn(async (messages: Iterable<MessageSendRequest<RefreshQueueMessage>>) => {
          queueAttempts += 1
          const bodies = Array.from(messages, ({ body }) => body)
          if (queueAttempts === 1) throw new Error('temporary follow-up Queue failure')
          sent.push(...bodies)
        }),
      },
    }
    const startRefresh = vi.fn<typeof startRefreshRun>((currentEnvironment, source) =>
      startRefreshRun(currentEnvironment, source, {
        now: T3,
        createId: () => 'run-terminal-follow-up',
        createDispatchToken: () => `follow-up-dispatch-${queueAttempts + 1}`,
      }),
    )
    const publishFinalizedRun = vi.fn(async (runId: string) => {
      const captured = await readPlacePublicationGeneration(env.DB)
      await env.DB.prepare(
        'UPDATE office_place_state_generation SET generation = generation + 1 WHERE singleton_id = 1',
      ).run()
      const committed = await commitPublication(env.DB, {
        runId,
        key: `jobs/${runId}.ndjson`,
        schemaVersion: 1,
        generatedAt: T2,
        totalCompanies: 1,
        totalJobs: 0,
        placeGeneration: captured.generation,
      })
      if (!committed) throw new Error('publication commit failed')
      await schedulePendingPlaceRefresh(environment, { startRefresh })
    })
    const resumeTerminalRun = vi.fn(async () => {
      await schedulePendingPlaceRefresh(environment, { startRefresh })
    })
    const deps = dependencies([alpha], async () => snapshot(alpha), {
      publishFinalizedRun,
      resumeTerminalRun,
    })
    const body = { runId: 'run-terminal-follow-up-source', companyId: alpha.id }
    const first = message(body, 'terminal-follow-up-first')

    await consumeRefreshMessage(first, { DB: env.DB }, deps)

    expect(first.retry).toHaveBeenCalledOnce()
    expect(first.ack).not.toHaveBeenCalled()
    expect(
      await env.DB.prepare('SELECT state FROM refresh_runs WHERE id = ?')
        .bind(body.runId)
        .first(),
    ).toEqual({ state: 'completed' })
    expect(
      await env.DB.prepare('SELECT state FROM refresh_run_dispatch WHERE run_id = ?')
        .bind('run-terminal-follow-up')
        .first(),
    ).toEqual({ state: 'pending' })

    const retry = message(body, 'terminal-follow-up-retry')
    await consumeRefreshMessage(retry, { DB: env.DB }, deps)
    expect(retry.ack).toHaveBeenCalledOnce()
    expect(retry.retry).not.toHaveBeenCalled()
    expect(sent).toEqual([{ runId: 'run-terminal-follow-up', companyId: alpha.id }])

    const duplicate = message(body, 'terminal-follow-up-duplicate')
    await consumeRefreshMessage(duplicate, { DB: env.DB }, deps)
    expect(duplicate.ack).toHaveBeenCalledOnce()
    expect(environment.JOB_REFRESH_QUEUE.sendBatch).toHaveBeenCalledTimes(2)
    expect(sent).toHaveLength(1)
  })

  it('claims finalization once on the last settled board and invokes the callback once', async () => {
    const alpha = employer('alpha', 1)
    const beta = employer('beta', 2)
    await createRun([alpha, beta], 'run-finalize')
    const publishFinalizedRun = vi.fn(async () => undefined)
    const deps = dependencies(
      [alpha, beta],
      async (company) => snapshot(company),
      { publishFinalizedRun },
    )

    await consumeRefreshMessage(
      message({ runId: 'run-finalize', companyId: alpha.id }, 'message-alpha'),
      { DB: env.DB },
      deps,
    )
    expect(publishFinalizedRun).not.toHaveBeenCalled()

    await consumeRefreshMessage(
      message({ runId: 'run-finalize', companyId: beta.id }, 'message-beta'),
      { DB: env.DB },
      deps,
    )

    expect(publishFinalizedRun).toHaveBeenCalledOnce()
    expect(publishFinalizedRun).toHaveBeenCalledWith('run-finalize')
    expect(await claimRunFinalization(env.DB, 'run-finalize', T3)).toBe(false)
    expect(
      await env.DB.prepare('SELECT state FROM refresh_runs WHERE id = ?')
        .bind('run-finalize')
        .first(),
    ).toEqual({ state: 'finalizing' })
  })
})
