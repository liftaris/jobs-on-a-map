import { env } from 'cloudflare:workers'
import { describe, expect, it, vi } from 'vitest'

import { FEED_SCHEMA_VERSION } from '../../src/data/feed/protocol'
import type { BoardSnapshot } from '../../src/data/job-boards/types'
import type { ApprovedEmployer } from '../../src/data/registry/types'
import type { Job } from '../../src/data/types'
import { buildColdFeedSegment } from '../feed/cold-stream'
import { replaceEmployerRegistry } from '../db/registry-repository'
import { publishFinalizedRun } from '../feed/publish'
import { handleFeedRequest } from '../feed/routes'
import { lookupCompanyPlace } from '../places/client'
import { runNextPlaceLookup } from '../places/run'
import { consumeRefreshMessage, type RefreshMessageHandle } from '../refresh/consumer'
import type { RefreshQueueMessage } from '../refresh/message'
import { startRefreshRun } from '../refresh/run'

const T0 = '2026-08-07T02:00:00.000Z'
const T1 = '2026-08-07T02:01:00.000Z'
const SELECTED_PLACE_ID = 'opaque-place-alpha-task6'
const SHADOWED_PLACE_ID = 'opaque-place-beta-shadowed-task6'
const SYNTHETIC_WORKER_KEY = 'synthetic-worker-key-task6'
const PROVIDER_CANARIES = {
  displayName: 'Alpha CANARY_DISPLAY_TASK6 Incorporated',
  formattedAddress: '9187 Canary Address Avenue, New York, NY 10001',
  latitude: 40.7123456789,
  longitude: -74.0123456789,
  websiteUri: 'https://alpha.example/CANARY_WEBSITE_TASK6',
  typesText: 'CANARY_TYPES_TASK6',
  rawBodyText: 'CANARY_RAW_BODY_TASK6',
} as const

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
      verifiedAt: '2026-08-07',
    },
    anchor: {
      kind: 'exact',
      confidence: 'verified',
      label: `${id} NYC`,
      address: `${sequence} Broadway, New York, NY 10001`,
      borough: 'manhattan',
      latitude: 40.71 + sequence / 10_000,
      longitude: -74.01 - sequence / 10_000,
      evidence: [
        { url: `https://${id}.example/contact`, kind: 'office', verifiedAt: '2026-08-07' },
      ],
      reviewedAt: '2026-08-07',
    },
    board: {
      provider: 'greenhouse',
      boardToken: `${id}-board`,
      sourceUrl: `https://${id}.example/careers`,
      verifiedAt: '2026-08-07',
    },
    representativeRole: {
      providerJobId: 'job-1',
      title: `Software Engineer ${id}`,
      location: 'New York, NY',
      url: `https://boards.example/${id}/job-1`,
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
      label: `${id} checked-in Manhattan centroid`,
      address: null,
      borough: 'manhattan',
      latitude: 40.7831,
      longitude: -73.9712,
      evidence: company.anchor.evidence,
      reviewedAt: company.anchor.reviewedAt,
    },
  }
}

function snapshot(company: ApprovedEmployer): BoardSnapshot {
  const job: Job = {
    id: `greenhouse:${company.id}-board:job-1`,
    companyId: company.id,
    title: `Software Engineer ${company.id}`,
    locationLabel: 'New York, NY',
    workplaceType: 'hybrid',
    source: 'greenhouse',
    sourceUrl: `https://boards.example/${company.id}/job-1`,
    capturedAt: '2026-08-07',
    borough: 'manhattan',
    locationRuleId: 'alias.manhattan',
    locationRuleVersion: '2026-08-06.1',
  }
  return {
    cacheKey: `greenhouse:${company.id}-board`,
    companyId: company.id,
    provider: 'greenhouse',
    fetchedAt: T1,
    jobs: [job],
  }
}

function message(body: RefreshQueueMessage): RefreshMessageHandle {
  return { id: `message-${body.companyId}`, body, ack: vi.fn(), retry: vi.fn() }
}

type FeedCompanyRecord = {
  type: 'company'
  company: Record<string, unknown>
}

function companyRecord(records: readonly unknown[], companyId: string): FeedCompanyRecord {
  const record = records.find(
    (candidate): candidate is FeedCompanyRecord =>
      typeof candidate === 'object' &&
      candidate !== null &&
      'type' in candidate &&
      candidate.type === 'company' &&
      'company' in candidate &&
      typeof candidate.company === 'object' &&
      candidate.company !== null &&
      'id' in candidate.company &&
      candidate.company.id === companyId,
  )
  if (record === undefined) throw new Error(`Missing company feed record: ${companyId}`)
  return record
}

type D1Cell = {
  table: string
  column: string
  value: unknown
}

async function readD1Snapshot(db: D1Database): Promise<{
  schemas: { name: string; sql: string | null }[]
  cells: D1Cell[]
}> {
  const schemaResult = await db
    .prepare(
      `SELECT name, sql
       FROM sqlite_schema
       WHERE type = 'table'
         AND name NOT LIKE 'sqlite_%'
         AND name <> '_cf_METADATA'
       ORDER BY name`,
    )
    .all<{ name: string; sql: string | null }>()
  const cells: D1Cell[] = []
  for (const table of schemaResult.results) {
    const quotedTableName = table.name.replaceAll('"', '""')
    const rows = await db
      .prepare(`SELECT * FROM "${quotedTableName}"`)
      .all<Record<string, unknown>>()
    for (const row of rows.results) {
      for (const [column, value] of Object.entries(row)) {
        cells.push({ table: table.name, column, value })
      }
    }
  }
  return { schemas: schemaResult.results, cells }
}

type KvSnapshotEntry = {
  name: string
  expiration?: number
  listedMetadata?: unknown
  objectMetadata: unknown
  body: string | null
}

async function readKvSnapshot(kv: KVNamespace): Promise<KvSnapshotEntry[]> {
  const entries: KvSnapshotEntry[] = []
  let cursor: string | undefined
  do {
    const page = await kv.list({ ...(cursor === undefined ? {} : { cursor }) })
    for (const key of page.keys) {
      const object = await kv.getWithMetadata<unknown>(key.name, { type: 'arrayBuffer' })
      entries.push({
        name: key.name,
        ...(key.expiration === undefined ? {} : { expiration: key.expiration }),
        ...(key.metadata === undefined ? {} : { listedMetadata: key.metadata }),
        objectMetadata: object.metadata,
        body: object.value === null ? null : new TextDecoder().decode(object.value),
      })
    }
    cursor = page.list_complete ? undefined : page.cursor
  } while (cursor !== undefined)
  return entries
}

describe('local Worker pipeline integration', () => {
  it('persists only a synthetic Place ID through lookup, refresh, publication, and warm streaming', async () => {
    const registry = [centroidEmployer('alpha', 10), centroidEmployer('beta', 20)]
    const publishedRegistry = [centroidEmployer('alpha', 10), employer('beta', 20)]
    const queued: RefreshQueueMessage[] = []
    const publishedKeys: string[] = []
    const queue = {
      sendBatch: vi.fn(async (messages: Iterable<MessageSendRequest<RefreshQueueMessage>>) => {
        for (const request of messages) queued.push(request.body)
      }),
    }
    await replaceEmployerRegistry(env.DB, registry, 'integration-registry', '2026-08-07')
    let providerCallCount = 0
    const syntheticFetch = vi.fn(async () => {
      providerCallCount += 1
      return Response.json({
        places: [
          {
            id: SELECTED_PLACE_ID,
            displayName: { text: PROVIDER_CANARIES.displayName, languageCode: 'en' },
            formattedAddress: PROVIDER_CANARIES.formattedAddress,
            addressComponents: [
              { longText: '9187', shortText: '9187', types: ['street_number'] },
              { longText: 'Canary Address Avenue', types: ['route'] },
              { longText: 'New York', types: ['locality'] },
              {
                longText: 'New York',
                shortText: 'NY',
                types: ['administrative_area_level_1'],
              },
            ],
            location: {
              latitude: PROVIDER_CANARIES.latitude,
              longitude: PROVIDER_CANARIES.longitude,
            },
            businessStatus: 'OPERATIONAL',
            websiteUri: PROVIDER_CANARIES.websiteUri,
            primaryType: 'corporate_office',
            types:
              providerCallCount === 1
                ? ['corporate_office', 'establishment', PROVIDER_CANARIES.typesText]
                : ['corporate_office', 'establishment'],
          },
        ],
        syntheticRawBodyCanary: PROVIDER_CANARIES.rawBodyText,
      })
    })
    const lookup = vi.fn((input: Parameters<typeof lookupCompanyPlace>[0]) =>
      lookupCompanyPlace(input, { fetch: syntheticFetch }),
    )
    const startSelectedRefresh = vi.fn(
      (
        environment: Parameters<typeof startRefreshRun>[0],
        source: Parameters<typeof startRefreshRun>[1],
      ) =>
        startRefreshRun(environment, source, {
          now: T0,
          createId: () => 'run-local-integration',
        }),
    )
    const placeResult = await runNextPlaceLookup(
      {
        DB: env.DB,
        JOB_REFRESH_QUEUE: queue,
        GOOGLE_PLACES_API_KEY: SYNTHETIC_WORKER_KEY,
      },
      {
        lookup,
        now: () => T0,
        createId: () => 'run-local-place-alpha',
        startRefresh: startSelectedRefresh,
      },
    )
    expect(placeResult).toEqual({
      status: 'selected',
      runId: 'run-local-place-alpha',
      companyId: 'alpha',
      attempts: 2,
      refreshStatus: 'queued',
    })
    expect(lookup).toHaveBeenCalledWith({
      apiKey: SYNTHETIC_WORKER_KEY,
      companyName: 'alpha Incorporated',
      companyDomain: 'alpha.example',
    })
    expect(syntheticFetch).toHaveBeenCalledTimes(2)
    expect(startSelectedRefresh).toHaveBeenCalledOnce()

    const shadowedPlaceResult = await runNextPlaceLookup(
      {
        DB: env.DB,
        JOB_REFRESH_QUEUE: queue,
        GOOGLE_PLACES_API_KEY: SYNTHETIC_WORKER_KEY,
      },
      {
        lookup: vi.fn(async () => ({
          status: 'selected' as const,
          placeId: SHADOWED_PLACE_ID,
          queryVariant: 'office' as const,
          attempts: 1 as const,
        })),
        now: () => T1,
        createId: () => 'run-local-place-beta',
        startRefresh: startSelectedRefresh,
      },
    )
    expect(shadowedPlaceResult).toEqual({
      status: 'selected',
      runId: 'run-local-place-beta',
      companyId: 'beta',
      attempts: 1,
      refreshStatus: 'reused',
    })
    expect(startSelectedRefresh).toHaveBeenCalledTimes(2)
    await replaceEmployerRegistry(
      env.DB,
      publishedRegistry,
      'integration-registry',
      '2026-08-07',
    )

    expect(queued.every(({ runId }) => runId === 'run-local-integration')).toBe(true)
    expect(queued.map(({ companyId }) => companyId)).toEqual(['alpha', 'beta'])

    const fetchBoard = vi.fn(async (_config, company) => snapshot(company))
    const consume = async (body: RefreshQueueMessage) => {
      const current = message(body)
      await consumeRefreshMessage(current, { DB: env.DB }, {
        fetchBoard,
        now: () => T1,
        publishFinalizedRun: async (runId) => {
          const published = await publishFinalizedRun(env, runId)
          publishedKeys.push(published.key)
        },
        logger: { info: vi.fn(), error: vi.fn() },
      })
      expect(current.ack).toHaveBeenCalledOnce()
      expect(current.retry).not.toHaveBeenCalled()
    }

    await consume(queued[0]!)
    const first = await buildColdFeedSegment(
      env.DB,
      'run-local-integration',
      0,
      new AbortController().signal,
      { maxPolls: 1, wait: vi.fn(async () => undefined) },
    )
    expect(first.complete).toBe(false)
    expect(first.records.map(({ type }) => type)).toEqual(['feed', 'company', 'continuation'])

    await consume(queued[1]!)
    const second = await buildColdFeedSegment(
      env.DB,
      'run-local-integration',
      first.afterSequence,
      new AbortController().signal,
      { maxPolls: 1, wait: vi.fn(async () => undefined) },
    )
    expect(second.complete).toBe(true)
    expect(second.records.map(({ type }) => type)).toEqual(['feed', 'company', 'completion'])

    const warm = await handleFeedRequest(
      new Request('https://joam.test/api/jobs/feed'),
      { DB: env.DB, JOB_REFRESH_QUEUE: queue, JOB_FEED: env.JOB_FEED },
      { startRun: vi.fn() },
    )
    const warmText = new TextDecoder().decode(await warm.arrayBuffer())
    const warmRecords = warmText
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as unknown)
    const alphaRecord = companyRecord(warmRecords, 'alpha')
    const betaRecord = companyRecord(warmRecords, 'beta')
    expect(warm.status).toBe(200)
    expect(warm.headers.get('X-Job-Feed-Schema')).toBe('4')
    expect(warmRecords.at(0)).toMatchObject({ type: 'feed', schemaVersion: FEED_SCHEMA_VERSION })
    expect(alphaRecord.company).toMatchObject({
      officePlaceId: SELECTED_PLACE_ID,
      location: {
        state: 'anchored',
        office: {
          kind: 'borough-centroid',
          label: 'alpha checked-in Manhattan centroid',
          latitude: 40.7831,
          longitude: -73.9712,
          address: null,
        },
      },
    })
    expect(betaRecord.company).toMatchObject({
      location: {
        state: 'anchored',
        office: {
          kind: 'exact',
          label: 'beta NYC',
          latitude: 40.712,
          longitude: -74.012,
          address: '20 Broadway, New York, NY 10001',
        },
      },
    })
    expect(betaRecord.company).not.toHaveProperty('officePlaceId')
    expect(warmText).toContain('"companyId":"alpha"')
    expect(warmText).toContain('"companyId":"beta"')

    expect(publishedKeys).toHaveLength(1)
    const publishedKey = publishedKeys[0]
    if (publishedKey === undefined) throw new Error('Expected one KV publication')
    const kvSnapshot = await readKvSnapshot(env.JOB_FEED)
    expect(kvSnapshot.map(({ name }) => name)).toEqual([publishedKey])
    expect(kvSnapshot[0]?.body).toBe(warmText)
    const kvText = JSON.stringify(kvSnapshot)
    expect(kvText.split(SELECTED_PLACE_ID)).toHaveLength(2)
    expect(kvText).not.toContain(SHADOWED_PLACE_ID)

    const d1Snapshot = await readD1Snapshot(env.DB)
    for (const placeId of [SELECTED_PLACE_ID, SHADOWED_PLACE_ID]) {
      const matches = d1Snapshot.cells.filter(({ value }) => String(value).includes(placeId))
      expect(matches.map(({ table, column }) => `${table}.${column}`).sort()).toEqual([
        'office_place_runs.selected_place_id',
        'registry_place_state.place_id',
      ])
      expect(matches.every(({ value }) => value === placeId)).toBe(true)
    }
    expect(
      d1Snapshot.cells.find(
        ({ table, column, value }) =>
          table === 'office_place_runs' && column === 'state' && value === 'selected',
      ),
    ).toBeDefined()

    const d1Text = JSON.stringify(d1Snapshot)
    const forbiddenProviderValues = [
      ...Object.values(PROVIDER_CANARIES).map(String),
      SYNTHETIC_WORKER_KEY,
      '9187',
      'Canary Address Avenue',
      'street_number',
      'route',
      'administrative_area_level_1',
      'OPERATIONAL',
      'corporate_office',
      'establishment',
    ]
    for (const forbidden of forbiddenProviderValues) {
      expect(d1Text).not.toContain(forbidden)
      expect(kvText).not.toContain(forbidden)
    }
    expect(fetchBoard).toHaveBeenCalledTimes(2)
  })
})
