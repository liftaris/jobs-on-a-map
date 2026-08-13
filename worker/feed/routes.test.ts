import { SELF } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { describe, expect, it, vi } from 'vitest'

import { FEED_MEDIA_TYPE, FEED_SCHEMA_VERSION } from '../../src/data/feed/protocol'
import type { BoardSnapshot } from '../../src/data/job-boards/types'
import type { ApprovedEmployer } from '../../src/data/registry/types'
import { classifyRole } from '../../src/data/roles/classifier'
import { isAnchoredCompany, type CompanyOffice, type Job } from '../../src/data/types'
import {
  applySuccessfulBoard,
  claimBoardRun,
  claimRunFinalization,
  commitPublication,
  createOrReuseRefreshRun,
  readPublicationState,
} from '../db/repository'
import type { ColdProgress, PublishedCompanyData, RefreshRun } from '../db/types'
import { replaceEmployerRegistry } from '../db/registry-repository'
import {
  completePlaceRunWithSelection,
  readPlacePublicationGeneration,
  readPlaceStateGeneration,
  reserveNextPlaceRun,
} from '../places/repository'
import {
  buildColdFeedSegment,
  ColdFeedInterrupted,
  streamColdFeedSegment,
} from './cold-stream'
import {
  buildFeedRecords,
  encodeFeedRecords,
  publishedFeedKey,
  publishFinalizedRun,
  type FeedRunState,
} from './publish'
import { handleFeedRequest, handleRefreshRequest } from './routes'

const T0 = '2026-08-06T10:00:00.000Z'
const T1 = '2026-08-06T10:01:00.000Z'

function publishedCompany(id: string, sequence: number): PublishedCompanyData {
  return {
    sequence,
    company: {
      id,
      name: `${id} Incorporated`,
      domain: `${id}.example`,
      logoPath: `/logos/${id}.svg`,
      location: {
        state: 'anchored',
        office: {
          kind: 'exact',
          confidence: 'verified',
          label: `${id} NYC`,
          address: `${sequence} Broadway, New York, NY 10001`,
          borough: 'manhattan',
          latitude: 40.71 + sequence / 10_000,
          longitude: -74.01 - sequence / 10_000,
          evidenceDate: '2026-08-07',
        },
      },
    },
    source: {
      provider: 'greenhouse',
      boardId: `${id}-board`,
      lastGoodAt: T1,
      state: 'fresh',
    },
    jobs: [
      {
        sequence,
        companyId: id,
        id: `greenhouse:${id}-board:job-1`,
        title: 'Software Engineer',
        locationLabel: 'New York, NY',
        team: 'Engineering',
        department: null,
        workplaceType: 'hybrid',
        source: 'greenhouse',
        sourceUrl: `https://boards.example/${id}/job-1`,
        publishedAt: null,
        capturedAt: '2026-08-06',
        borough: 'manhattan',
        locationRuleId: 'alias.manhattan',
        locationRuleVersion: '2026-08-06.1',
        roleFamily: 'engineering',
        roleRuleId: 'include.engineering',
        roleRuleVersion: '2026-08-06.1',
      },
    ],
  }
}

function publishedOffice(value: PublishedCompanyData): CompanyOffice {
  if (!isAnchoredCompany(value.company)) throw new Error('Expected anchored test company')
  return value.company.location.office
}

function runState(overrides: Partial<FeedRunState> = {}): FeedRunState {
  return {
    runId: 'run-1',
    generatedAt: T1,
    expectedCount: 2,
    failedCount: 0,
    ...overrides,
  }
}

function refreshRun(overrides: Partial<RefreshRun> = {}): RefreshRun {
  return {
    id: 'run-1',
    registryVersion: 'registry-test',
    source: 'request',
    state: 'running',
    expectedCount: 2,
    settledCount: 2,
    successfulCount: 2,
    failedCount: 0,
    createdAt: T0,
    startedAt: T0,
    completedAt: null,
    publishedAt: null,
    publicationKey: null,
    publicationVersion: null,
    ...overrides,
  }
}

function queueBinding() {
  return { sendBatch: vi.fn(async () => undefined) }
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise
  })
  return { promise, resolve }
}

function approvedEmployer(): ApprovedEmployer {
  return {
    sequence: 1,
    id: 'alpha',
    name: 'Alpha Incorporated',
    domain: 'alpha.example',
    logo: {
      path: '/logos/alpha.svg',
      sourceUrl: 'https://alpha.example/logo.svg',
      sha256: 'a'.repeat(64),
      mediaType: 'image/png',
      width: 32,
      height: 32,
      verifiedAt: '2026-08-06',
    },
    anchor: {
      kind: 'exact',
      confidence: 'verified',
      label: 'Alpha NYC',
      address: '1 Broadway, New York, NY 10001',
      borough: 'manhattan',
      latitude: 40.71,
      longitude: -74.01,
      evidence: [
        { url: 'https://alpha.example/contact', kind: 'office', verifiedAt: '2026-08-06' },
      ],
      reviewedAt: '2026-08-06',
    },
    board: {
      provider: 'greenhouse',
      boardToken: 'alpha-board',
      sourceUrl: 'https://alpha.example/careers',
      verifiedAt: '2026-08-06',
    },
    representativeRole: {
      providerJobId: 'job-1',
      title: 'Software Engineer',
      location: 'New York, NY',
      url: 'https://boards.greenhouse.io/alpha-board/jobs/job-1',
      roleFamily: 'engineering',
      ruleId: 'include.engineering',
      ruleVersion: '2026-08-07.1',
    },
  }
}

async function prepareFinalizingRun(runId: string): Promise<RefreshRun> {
  const employer = approvedEmployer()
  await replaceEmployerRegistry(env.DB, [employer], `publication-${runId}`, '2026-08-07')
  const run = await createOrReuseRefreshRun(env.DB, 'test', [employer], T0, () => runId)
  const claim = await claimBoardRun(
    env.DB,
    run.id,
    employer.id,
    T0,
    60_000,
    () => `${runId}-claim`,
  )
  if (claim === null) throw new Error('Expected publication board claim')
  expect(
    await applySuccessfulBoard(
      env.DB,
      run.id,
      employer,
      {
        cacheKey: 'greenhouse:alpha-board',
        companyId: employer.id,
        provider: 'greenhouse',
        fetchedAt: T1,
        jobs: [],
      },
      [],
      claim.token,
      T1,
    ),
  ).toBe(true)
  expect(await claimRunFinalization(env.DB, run.id, T1)).toBe(true)
  return run
}

describe('published Worker feeds', () => {
  it('publishes schema version 4', () => {
    expect(FEED_SCHEMA_VERSION).toBe(4)
  })

  it('encodes deterministic bytes for shuffled company rows', () => {
    const alpha = publishedCompany('alpha', 1)
    const beta = publishedCompany('beta', 2)

    const first = encodeFeedRecords(buildFeedRecords(runState(), [beta, alpha], []))
    const second = encodeFeedRecords(buildFeedRecords(runState(), [alpha, beta], []))

    expect(first).toBe(second)
    expect(first.indexOf('alpha Incorporated')).toBeLessThan(first.indexOf('beta Incorporated'))
  })

  it('builds a deterministic SHA-256 publication key from encoded feed bytes', async () => {
    await expect(
      publishedFeedKey('run-known-digest', new TextEncoder().encode('abc')),
    ).resolves.toBe(
      'feeds/v2/run-known-digest/ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad.ndjson',
    )
  })

  it('encodes only a Place ID alongside unchanged checked-in centroid fields', () => {
    const centroid = publishedCompany('alpha', 1)
    Object.assign(publishedOffice(centroid), {
      kind: 'borough-centroid',
      confidence: 'borough',
      address: null,
    })
    Object.assign(centroid.company, { officePlaceId: 'opaque-place-alpha' })

    const body = encodeFeedRecords(
      buildFeedRecords(runState({ expectedCount: 1 }), [centroid], []),
    )
    const companyLine = body
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as unknown)
      .find(
        (record): record is { type: 'company'; company: Record<string, unknown> } =>
          typeof record === 'object' && record !== null && 'type' in record && record.type === 'company',
      )

    expect(companyLine?.company).toMatchObject({
      officePlaceId: 'opaque-place-alpha',
      location: {
        state: 'anchored',
        office: {
          latitude: publishedOffice(centroid).latitude,
          longitude: publishedOffice(centroid).longitude,
          address: null,
        },
      },
    })
    for (const forbidden of [
      'googleAddress',
      'googleLatitude',
      'googleLongitude',
      'googleName',
      'googlePrimaryType',
      'googleWebsite',
    ]) {
      expect(body).not.toContain(forbidden)
    }
  })

  it('validates generated envelopes before KV mutation', async () => {
    const invalid = publishedCompany('alpha', 1)
    invalid.company.logoPath = 'https://alpha.example/unapproved.svg'
    const putFeed = vi.fn(async () => undefined)
    const commit = vi.fn(async () => true)

    await expect(
      publishFinalizedRun(
        { DB: env.DB, JOB_FEED: { put: vi.fn(async () => undefined) } },
        'run-1',
        {
          readRunState: vi.fn(async () => runState({ expectedCount: 1 })),
          listCompanies: vi.fn(async () => [invalid]),
          readFailures: vi.fn(async () => []),
          putFeed,
          commit,
        },
      ),
    ).rejects.toThrow(/logoPath/i)
    expect(putFeed).not.toHaveBeenCalled()
    expect(commit).not.toHaveBeenCalled()
  })

  it('writes validated deterministic bytes before committing the D1 publication pointer', async () => {
    const events: string[] = []
    const readPlaceGeneration = vi.fn(async () => {
      events.push('generation')
      return 7
    })
    const putFeed = vi.fn(async () => {
      events.push('put')
    })
    const commit = vi.fn(async () => {
      events.push('commit')
      return true
    })

    const result = await publishFinalizedRun(
      { DB: env.DB, JOB_FEED: { put: vi.fn(async () => undefined) } },
      'run-1',
      {
        readRunState: vi.fn(async () => runState({ expectedCount: 1 })),
        listCompanies: vi.fn(async () => [publishedCompany('alpha', 1)]),
        readFailures: vi.fn(async () => []),
        putFeed,
        commit,
        readPlaceGeneration,
      },
    )

    expect(events).toEqual(['generation', 'put', 'commit', 'generation'])
    expect(readPlaceGeneration).toHaveBeenCalledTimes(2)
    expect(result).toMatchObject({
      companyCount: 1,
      jobCount: 1,
      errorCount: 0,
      placeStateChangedDuringPublication: false,
    })
    expect(result.key).toMatch(/^feeds\/v2\/run-1\/[0-9a-f]{64}\.ndjson$/)
  })

  it('isolates a delayed stale publisher from the newer committed body for the same run', async () => {
    const run = await prepareFinalizingRun('run-different-publication-attempts')
    await env.DB.prepare(
      'UPDATE office_place_state_generation SET generation = 7, published_generation = 6 WHERE singleton_id = 1',
    ).run()
    const staleCompany = publishedCompany('alpha', 1)
    const currentCompany = publishedCompany('alpha', 1)
    Object.assign(publishedOffice(staleCompany), {
      kind: 'borough-centroid',
      confidence: 'borough',
      address: null,
    })
    Object.assign(publishedOffice(currentCompany), {
      kind: 'borough-centroid',
      confidence: 'borough',
      address: null,
    })
    Object.assign(staleCompany.company, { officePlaceId: 'opaque-place-generation-7' })
    Object.assign(currentCompany.company, { officePlaceId: 'opaque-place-generation-8' })
    staleCompany.jobs[0]!.title = 'Generation 7 Software Engineer'
    currentCompany.jobs[0]!.title = 'Generation 8 Software Engineer'

    const objects = new Map<string, string>()
    const stalePut = deferred<{ key: string; body: string }>()
    const releaseStalePut = deferred<void>()
    const staleAttempt = publishFinalizedRun(
      { DB: env.DB, JOB_FEED: { put: vi.fn(async () => undefined) } },
      run.id,
      {
        listCompanies: vi.fn(async () => [staleCompany]),
        putFeed: async (_environment, key, body) => {
          stalePut.resolve({ key, body })
          await releaseStalePut.promise
          objects.set(key, body)
        },
      },
    )
    const staleObject = await stalePut.promise

    await env.DB.prepare(
      'UPDATE office_place_state_generation SET generation = 8 WHERE singleton_id = 1',
    ).run()
    const current = await publishFinalizedRun(
      { DB: env.DB, JOB_FEED: { put: vi.fn(async () => undefined) } },
      run.id,
      {
        listCompanies: vi.fn(async () => [currentCompany]),
        putFeed: async (_environment, key, body) => {
          objects.set(key, body)
        },
      },
    )

    expect(current.key).not.toBe(staleObject.key)
    expect(await readPublicationState(env.DB)).toMatchObject({ runId: run.id, key: current.key })
    expect(objects.get(current.key)).toBeDefined()
    expect(objects.get(current.key)).toContain('opaque-place-generation-8')
    expect(objects.get(current.key)).not.toContain('opaque-place-generation-7')
    expect(await readPlacePublicationGeneration(env.DB)).toEqual({
      generation: 8,
      publishedGeneration: 8,
      pending: false,
    })

    const staleRejection = expect(staleAttempt).rejects.toThrow(
      `Publication commit lost for refresh run: ${run.id}`,
    )
    releaseStalePut.resolve(undefined)
    await staleRejection

    expect(objects.get(staleObject.key)).toBe(staleObject.body)
    expect(await readPublicationState(env.DB)).toMatchObject({ runId: run.id, key: current.key })
    expect(objects.get(current.key)).toContain('opaque-place-generation-8')
    expect(await readPlacePublicationGeneration(env.DB)).toEqual({
      generation: 8,
      publishedGeneration: 8,
      pending: false,
    })
    for (const key of [staleObject.key, current.key]) {
      expect(key).toMatch(new RegExp(`^feeds/v2/${run.id}/[0-9a-f]{64}\\.ndjson$`))
      for (const plaintext of [
        'opaque-place-generation-7',
        'opaque-place-generation-8',
        'Generation 7 Software Engineer',
        'Generation 8 Software Engineer',
        'greenhouse',
      ]) {
        expect(key).not.toContain(plaintext)
      }
    }
  })

  it('reuses one key for concurrent identical bodies and an already committed retry', async () => {
    const run = await prepareFinalizingRun('run-identical-publication-attempts')
    await env.DB.prepare(
      'UPDATE office_place_state_generation SET generation = 4, published_generation = 3 WHERE singleton_id = 1',
    ).run()
    const objects = new Map<string, string>()
    const writes: Array<{ key: string; body: string }> = []
    const bothPutsReached = deferred<void>()
    const putFeed = async (_environment: unknown, key: string, body: string) => {
      writes.push({ key, body })
      if (writes.length === 2) bothPutsReached.resolve(undefined)
      await bothPutsReached.promise
      objects.set(key, body)
    }

    const [left, right] = await Promise.all([
      publishFinalizedRun(
        { DB: env.DB, JOB_FEED: { put: vi.fn(async () => undefined) } },
        run.id,
        { putFeed },
      ),
      publishFinalizedRun(
        { DB: env.DB, JOB_FEED: { put: vi.fn(async () => undefined) } },
        run.id,
        { putFeed },
      ),
    ])

    expect(left.key).toBe(right.key)
    expect(writes).toHaveLength(2)
    expect(writes[0]).toEqual(writes[1])
    expect(objects).toEqual(new Map([[left.key, writes[0]!.body]]))
    expect(await readPublicationState(env.DB)).toMatchObject({ runId: run.id, key: left.key })
    expect(await readPlacePublicationGeneration(env.DB)).toEqual({
      generation: 4,
      publishedGeneration: 4,
      pending: false,
    })

    const retryWrites: Array<{ key: string; body: string }> = []
    const retry = await publishFinalizedRun(
      { DB: env.DB, JOB_FEED: { put: vi.fn(async () => undefined) } },
      run.id,
      {
        putFeed: async (_environment, key, body) => {
          retryWrites.push({ key, body })
          objects.set(key, body)
        },
      },
    )

    expect(retry.key).toBe(left.key)
    expect(retryWrites).toEqual([writes[0]])
    expect(objects).toEqual(new Map([[left.key, writes[0]!.body]]))
  })

  it('reports a Place-state mutation only after KV and D1 publication complete', async () => {
    const baseCompany = approvedEmployer()
    const company: ApprovedEmployer = {
      ...baseCompany,
      anchor: {
        kind: 'borough-centroid',
        confidence: 'borough',
        label: 'Alpha reviewed Manhattan centroid',
        address: null,
        borough: 'manhattan',
        latitude: baseCompany.anchor.latitude,
        longitude: baseCompany.anchor.longitude,
        evidence: baseCompany.anchor.evidence,
        reviewedAt: baseCompany.anchor.reviewedAt,
      },
    }
    await replaceEmployerRegistry(env.DB, [company], 'place-publication-race', '2026-08-07')
    const reservation = await reserveNextPlaceRun(
      env.DB,
      'test',
      T0,
      () => 'place-run-publication-race',
    )
    if (reservation.status !== 'reserved') throw new Error('Expected a Place reservation')
    await expect(
      completePlaceRunWithSelection(
        env.DB,
        reservation.run.id,
        'opaque-place-publication-race',
        T1,
      ),
    ).resolves.toMatchObject({ status: 'selected' })
    const sourceRun = await createOrReuseRefreshRun(
      env.DB,
      'test',
      [company],
      T0,
      () => 'run-place-state-race',
    )
    const sourceClaim = await claimBoardRun(
      env.DB,
      sourceRun.id,
      company.id,
      T0,
      60_000,
      () => 'place-state-race-board-claim',
    )
    if (sourceClaim === null) throw new Error('Expected source board claim')
    expect(
      await applySuccessfulBoard(
        env.DB,
        sourceRun.id,
        company,
        {
          cacheKey: 'greenhouse:alpha-board',
          companyId: company.id,
          provider: 'greenhouse',
          fetchedAt: T1,
          jobs: [],
        },
        [],
        sourceClaim.token,
        T1,
      ),
    ).toBe(true)
    expect(await claimRunFinalization(env.DB, sourceRun.id, T1)).toBe(true)
    const initialGeneration = await readPlaceStateGeneration(env.DB)
    const events: string[] = []
    const readPlaceGeneration = vi.fn(async (db: D1Database) => {
      const generation = await readPlaceStateGeneration(db)
      events.push(`generation-${generation}`)
      return generation
    })
    const putFeed = vi.fn(async () => {
      events.push('put')
      await env.DB.prepare('UPDATE registry_place_state SET suppressed = 1 WHERE company_id = ?')
        .bind(company.id)
        .run()
    })
    const commit = vi.fn(async (db: D1Database, metadata) => {
      events.push('commit')
      return commitPublication(db, metadata)
    })

    const result = await publishFinalizedRun(
      { DB: env.DB, JOB_FEED: { put: vi.fn(async () => undefined) } },
      sourceRun.id,
      {
        putFeed,
        commit,
        readPlaceGeneration,
      },
    )

    expect(events).toEqual([
      `generation-${initialGeneration}`,
      'put',
      'commit',
      `generation-${initialGeneration + 1}`,
    ])
    expect(result.placeStateChangedDuringPublication).toBe(true)
    expect(await readPlacePublicationGeneration(env.DB)).toEqual({
      generation: initialGeneration + 1,
      publishedGeneration: initialGeneration,
      pending: true,
    })
    expect(JSON.stringify(result)).not.toContain('opaque-place')
    expect(JSON.stringify(result)).not.toContain('google')
  })

  it('publishes retained last-good data instead of a duplicate error identity', () => {
    const retained = publishedCompany('alpha', 1)
    retained.source.state = 'retained'
    const records = buildFeedRecords(runState({ failedCount: 2 }), [retained], [
      {
        sequence: 1,
        companyId: 'alpha',
        provider: 'greenhouse',
        boardId: 'alpha-board',
        code: 'timeout',
        message: 'Board operation timed out',
      },
      {
        sequence: 2,
        companyId: 'beta',
        provider: 'lever',
        boardId: 'beta-board',
        code: 'timeout',
        message: 'Board operation timed out',
      },
    ])

    expect(records.map((record) => record.type)).toEqual([
      'feed',
      'company',
      'error',
      'completion',
    ])
  })

  it('publishes through real local D1 and KV bindings', async () => {
    const employer = approvedEmployer()
    await replaceEmployerRegistry(env.DB, [employer], 'routes-real', '2026-08-07')
    const run = await createOrReuseRefreshRun(env.DB, 'test', [employer], T0, () => 'run-real')
    const claim = await claimBoardRun(env.DB, run.id, employer.id, T0, 60_000, () => 'real-token')
    if (claim === null) throw new Error('Expected board claim')
    const job: Job = {
      id: 'greenhouse:alpha-board:job-1',
      companyId: employer.id,
      title: 'Software Engineer',
      locationLabel: 'New York, NY',
      workplaceType: 'hybrid',
      source: 'greenhouse',
      sourceUrl: 'https://boards.example/alpha/job-1',
      capturedAt: '2026-08-06',
      borough: 'manhattan',
      locationRuleId: 'alias.manhattan',
      locationRuleVersion: '2026-08-06.1',
    }
    const snapshot: BoardSnapshot = {
      cacheKey: 'greenhouse:alpha-board',
      companyId: employer.id,
      provider: 'greenhouse',
      fetchedAt: T1,
      jobs: [job],
    }
    const decision = classifyRole({ providerJobId: 'job-1', title: job.title })
    expect(
      await applySuccessfulBoard(
        env.DB,
        run.id,
        employer,
        snapshot,
        [{ job, decision }],
        claim.token,
        T1,
      ),
    ).toBe(true)
    expect(await claimRunFinalization(env.DB, run.id, T1)).toBe(true)
    await env.DB.prepare(
      'UPDATE office_place_state_generation SET generation = generation + 1 WHERE singleton_id = 1',
    ).run()
    const stableGeneration = await readPlaceStateGeneration(env.DB)

    const published = await publishFinalizedRun(env, run.id)
    const stored = await env.JOB_FEED.get(published.key, { type: 'arrayBuffer' })

    expect(stored).not.toBeNull()
    expect(new TextDecoder().decode(stored ?? new ArrayBuffer(0))).toContain('"type":"company"')
    expect(await readPublicationState(env.DB)).toMatchObject({
      runId: run.id,
      key: published.key,
      totalCompanies: 1,
      totalJobs: 1,
    })
    expect(await readPlacePublicationGeneration(env.DB)).toEqual({
      generation: stableGeneration,
      publishedGeneration: stableGeneration,
      pending: false,
    })
  })
})

describe('feed routes', () => {
  it('forwards a warm KV stream without buffering it in the route', async () => {
    const bytes = new TextEncoder().encode('{"type":"feed"}\n')
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes)
        controller.close()
      },
    })
    const get = vi.fn(async () => stream)
    const startRun = vi.fn()
    const response = await handleFeedRequest(
      new Request('https://joam.test/api/jobs/feed'),
      { DB: env.DB, JOB_REFRESH_QUEUE: queueBinding(), JOB_FEED: { get } },
      {
        startRun,
        readPublication: vi.fn(async () => ({
          key: 'feeds/v2/run-warm.ndjson',
          schemaVersion: FEED_SCHEMA_VERSION,
          runId: 'run-warm',
          generatedAt: T1,
          totalCompanies: 1,
          totalJobs: 1,
        })),
      },
    )

    expect(get).toHaveBeenCalledWith('feeds/v2/run-warm.ndjson', { type: 'stream' })
    expect(startRun).not.toHaveBeenCalled()
    expect(response.headers.get('Content-Type')).toBe(FEED_MEDIA_TYPE)
    expect(new TextDecoder().decode(await response.arrayBuffer())).toBe('{"type":"feed"}\n')
  })

  it('treats a v2 publication pointer and body as a cold miss and starts schema v3', async () => {
    const legacyBody = new Response(
      '{"type":"feed","schemaVersion":2,"runId":"run-v2"}\n',
    ).body!
    const get = vi.fn(async () => legacyBody)
    const startRun = vi.fn(async () => ({
      status: 'queued' as const,
      runId: 'run-v3',
      queuedCount: 1,
    }))
    const records = [
      {
        type: 'feed' as const,
        schemaVersion: FEED_SCHEMA_VERSION,
        runId: 'run-v3',
        generatedAt: T0,
        status: 'partial' as const,
      },
      {
        type: 'continuation' as const,
        schemaVersion: FEED_SCHEMA_VERSION,
        runId: 'run-v3',
        afterSequence: 0,
      },
    ]
    const streamCold = vi.fn(async () => ({
      stream: new Response(encodeFeedRecords(records)).body!,
      runId: 'run-v3',
      generatedAt: T0,
      initiallyComplete: false,
      retryAfterSeconds: 1,
    }))

    const response = await handleFeedRequest(
      new Request('https://joam.test/api/jobs/feed', {
        headers: { 'If-None-Match': '"feed-2-run-v2"' },
      }),
      { DB: env.DB, JOB_REFRESH_QUEUE: queueBinding(), JOB_FEED: { get } },
      {
        startRun,
        streamCold,
        readPublication: vi.fn(async () => ({
          key: 'feeds/v1/run-v2.ndjson',
          schemaVersion: 2,
          runId: 'run-v2',
          generatedAt: T0,
          totalCompanies: 1,
          totalJobs: 1,
        })),
      },
    )

    expect(response.status).toBe(202)
    expect(response.headers.get('X-Job-Feed-Schema')).toBe('4')
    expect(get).not.toHaveBeenCalled()
    expect(startRun).toHaveBeenCalledOnce()
    expect(streamCold).toHaveBeenCalledOnce()
    expect(new TextDecoder().decode(await response.arrayBuffer())).toContain(
      '"schemaVersion":4',
    )
  })

  it('preserves 304 for a matching current-schema publication ETag', async () => {
    const startRun = vi.fn()
    const get = vi.fn()
    const response = await handleFeedRequest(
      new Request('https://joam.test/api/jobs/feed', {
        headers: { 'If-None-Match': '"feed-4-run-v3"' },
      }),
      { DB: env.DB, JOB_REFRESH_QUEUE: queueBinding(), JOB_FEED: { get } },
      {
        startRun,
        readPublication: vi.fn(async () => ({
          key: 'feeds/v2/run-v3.ndjson',
          schemaVersion: FEED_SCHEMA_VERSION,
          runId: 'run-v3',
          generatedAt: T0,
          totalCompanies: 1,
          totalJobs: 1,
        })),
      },
    )

    expect(response.status).toBe(304)
    expect(response.headers.get('ETag')).toBe('"feed-4-run-v3"')
    expect(get).not.toHaveBeenCalled()
    expect(startRun).not.toHaveBeenCalled()
  })

  it('preserves the raw missing-object failure for a current-schema publication', async () => {
    const startRun = vi.fn()
    const get = vi.fn(async () => null)

    await expect(
      handleFeedRequest(
        new Request('https://joam.test/api/jobs/feed'),
        { DB: env.DB, JOB_REFRESH_QUEUE: queueBinding(), JOB_FEED: { get } },
        {
          startRun,
          readPublication: vi.fn(async () => ({
            key: 'feeds/v2/missing.ndjson',
            schemaVersion: FEED_SCHEMA_VERSION,
            runId: 'run-missing',
            generatedAt: T0,
            totalCompanies: 1,
            totalJobs: 1,
          })),
        },
      ),
    ).rejects.toThrow(/published feed object is missing/i)
    expect(get).toHaveBeenCalledWith('feeds/v2/missing.ndjson', { type: 'stream' })
    expect(startRun).not.toHaveBeenCalled()
  })

  it('POST refresh delegates to the idempotent run starter', async () => {
    const startRun = vi.fn(async () => ({
      status: 'queued' as const,
      runId: 'run-post',
      queuedCount: 1,
    }))
    const response = await handleRefreshRequest(
      new Request('https://joam.test/api/jobs/refresh', { method: 'POST' }),
      { DB: env.DB, JOB_REFRESH_QUEUE: queueBinding() },
      { startRun },
    )

    expect(response.status).toBe(202)
    expect(startRun).toHaveBeenCalledOnce()
    expect(await response.json()).toEqual({ status: 'queued', runId: 'run-post', queuedCount: 1 })
  })

  it('keeps POST refresh accepted when the active run is reused without another dispatch', async () => {
    const startRun = vi.fn(async () => ({
      status: 'reused' as const,
      runId: 'run-active',
      queuedCount: 0 as const,
    }))
    const response = await handleRefreshRequest(
      new Request('https://joam.test/api/jobs/refresh', { method: 'POST' }),
      { DB: env.DB, JOB_REFRESH_QUEUE: queueBinding() },
      { startRun },
    )

    expect(response.status).toBe(202)
    expect(await response.json()).toEqual({ status: 'reused', runId: 'run-active', queuedCount: 0 })
  })

  it('returns a complete empty feed without creating a run for an empty registry', async () => {
    const startRun = vi.fn(async () => ({ status: 'empty-registry' as const, queuedCount: 0 as const }))
    const response = await handleFeedRequest(
      new Request('https://joam.test/api/jobs/feed'),
      { DB: env.DB, JOB_REFRESH_QUEUE: queueBinding(), JOB_FEED: { get: vi.fn() } },
      {
        now: () => T0,
        startRun,
        readPublication: vi.fn(async () => ({
          key: null,
          schemaVersion: null,
          runId: null,
          generatedAt: null,
          totalCompanies: 0,
          totalJobs: 0,
        })),
      },
    )

    expect(response.status).toBe(200)
    expect(new TextDecoder().decode(await response.arrayBuffer())).toContain('"type":"completion"')
  })

  it('returns 202 and Retry-After for a bounded cold continuation', async () => {
    const records = [
      {
        type: 'feed' as const,
        schemaVersion: FEED_SCHEMA_VERSION,
        runId: 'run-cold',
        generatedAt: T0,
        status: 'partial' as const,
      },
      {
        type: 'continuation' as const,
        schemaVersion: FEED_SCHEMA_VERSION,
        runId: 'run-cold',
        afterSequence: 1,
      },
    ]
    const streamCold = vi.fn(
      async (
        _db: D1Database,
        _runId: string,
        _afterSequence: number,
        _signal: AbortSignal,
      ) => ({
        stream: new Response(encodeFeedRecords(records)).body!,
        runId: 'run-cold',
        generatedAt: T0,
        initiallyComplete: false,
        retryAfterSeconds: 1,
      }),
    )
    const response = await handleFeedRequest(
      new Request('https://joam.test/api/jobs/feed?runId=run-cold&afterSequence=1'),
      { DB: env.DB, JOB_REFRESH_QUEUE: queueBinding(), JOB_FEED: { get: vi.fn() } },
      { streamCold },
    )

    expect(response.status).toBe(202)
    expect(response.headers.get('Retry-After')).toBe('1')
    expect(streamCold).toHaveBeenCalledOnce()
    expect(streamCold.mock.calls[0]?.[1]).toBe('run-cold')
    expect(streamCold.mock.calls[0]?.[2]).toBe(1)
    expect(streamCold.mock.calls[0]?.[3]).toBeInstanceOf(AbortSignal)
  })

  it('does not cancel already queued refresh work when the cold request disconnects', async () => {
    const startRun = vi.fn(async () => ({
      status: 'queued' as const,
      runId: 'run-cold',
      queuedCount: 1,
    }))
    const streamCold = vi.fn(async () => {
      throw new ColdFeedInterrupted()
    })
    const response = await handleFeedRequest(
      new Request('https://joam.test/api/jobs/feed'),
      { DB: env.DB, JOB_REFRESH_QUEUE: queueBinding(), JOB_FEED: { get: vi.fn() } },
      {
        startRun,
        streamCold,
        readPublication: vi.fn(async () => ({
          key: null,
          schemaVersion: null,
          runId: null,
          generatedAt: null,
          totalCompanies: 0,
          totalJobs: 0,
        })),
      },
    )

    expect(response.status).toBe(499)
    expect(startRun).toHaveBeenCalledOnce()
    expect(streamCold).toHaveBeenCalledOnce()
  })
})

describe('resumable cold feeds', () => {
  it('makes the header readable before bounded polling finishes', async () => {
    const progress: ColdProgress = {
      run: refreshRun({ settledCount: 0, successfulCount: 0 }),
      boards: [],
      hasMore: false,
    }
    let releaseWait: (() => void) | undefined
    const wait = vi.fn(
      async () =>
        new Promise<void>((resolve) => {
          releaseWait = resolve
        }),
    )
    const readProgress = vi.fn(async () => progress)
    const segment = await streamColdFeedSegment(
      env.DB,
      'run-1',
      0,
      new AbortController().signal,
      { readProgress, wait, maxPolls: 2 },
    )
    const reader = segment.stream.getReader()

    const header = await reader.read()
    expect(JSON.parse(new TextDecoder().decode(header.value))).toMatchObject({
      type: 'feed',
      runId: 'run-1',
    })
    expect(wait).toHaveBeenCalledOnce()

    releaseWait?.()
    const terminal = await reader.read()
    expect(JSON.parse(new TextDecoder().decode(terminal.value))).toMatchObject({
      type: 'continuation',
      runId: 'run-1',
      afterSequence: 0,
    })
  })

  it('emits append-only company/error records and completion after settlement', async () => {
    const alpha = publishedCompany('alpha', 1)
    const progress: ColdProgress = {
      run: refreshRun({ failedCount: 1, successfulCount: 1 }),
      boards: [
        {
          companyId: 'alpha',
          sequence: 1,
          provider: 'greenhouse',
          boardId: 'alpha-board',
          state: 'succeeded',
          fetchedAt: T1,
          jobCount: 1,
          errorCode: null,
          errorMessage: null,
        },
        {
          companyId: 'beta',
          sequence: 2,
          provider: 'lever',
          boardId: 'beta-board',
          state: 'failed',
          fetchedAt: null,
          jobCount: null,
          errorCode: 'provider-request-failed',
          errorMessage: 'lever board request or response failed',
        },
      ],
      hasMore: false,
    }

    const segment = await buildColdFeedSegment(
      env.DB,
      'run-1',
      0,
      new AbortController().signal,
      {
        readProgress: vi.fn(async () => progress),
        listCompanies: vi.fn(async () => [alpha]),
        wait: vi.fn(async () => undefined),
      },
    )

    expect(segment.complete).toBe(true)
    expect(segment.records.map((record) => record.type)).toEqual([
      'feed',
      'company',
      'error',
      'completion',
    ])
  })

  it('emits a continuation within the configured polling budget', async () => {
    const wait = vi.fn(async () => undefined)
    const progress: ColdProgress = {
      run: refreshRun({ expectedCount: 1, settledCount: 0, successfulCount: 0 }),
      boards: [],
      hasMore: true,
    }
    const segment = await buildColdFeedSegment(
      env.DB,
      'run-1',
      0,
      new AbortController().signal,
      {
        readProgress: vi.fn(async () => progress),
        listCompanies: vi.fn(async () => []),
        wait,
        maxPolls: 2,
      },
    )

    expect(segment.complete).toBe(false)
    expect(segment.records.at(-1)).toMatchObject({ type: 'continuation', afterSequence: 0 })
    expect(wait).toHaveBeenCalledOnce()
  })

  it('resumes strictly after the cursor without duplicating prior companies', async () => {
    const beta = publishedCompany('beta', 2)
    const readProgress = vi.fn(
      async (
        _db: D1Database,
        _runId: string,
        afterSequence = 0,
        _limit = 25,
      ): Promise<ColdProgress> => {
        expect(afterSequence).toBe(1)
        return {
          run: refreshRun(),
          boards: [
            {
              companyId: 'beta',
              sequence: 2,
              provider: 'greenhouse',
              boardId: 'beta-board',
              state: 'succeeded',
              fetchedAt: T1,
              jobCount: 1,
              errorCode: null,
              errorMessage: null,
            },
          ],
          hasMore: false,
        }
      },
    )
    const segment = await buildColdFeedSegment(
      env.DB,
      'run-1',
      1,
      new AbortController().signal,
      {
        readProgress,
        listCompanies: vi.fn(async () => [beta]),
        wait: vi.fn(async () => undefined),
      },
    )

    expect(segment.records.filter((record) => record.type === 'company')).toMatchObject([
      { sequence: 2, company: { id: 'beta' } },
    ])
  })
})

describe('Worker feed integration', () => {
  it('serves health through the Worker entrypoint without starting provider work', async () => {
    const health = await SELF.fetch('https://joam.test/api/health')

    expect(health.status).toBe(200)
    expect(await health.json()).toEqual({ status: 'ok', schemaVersion: FEED_SCHEMA_VERSION })
  })
})
