import { describe, expect, it, vi } from 'vitest'

import {
  FEED_SCHEMA_VERSION,
  type CompanyEnvelope,
  type FeedCompletion,
  type FeedContinuation,
  type FeedErrorRecord,
  type FeedHeader,
  type FeedRecord,
} from '../feed/protocol'
import type { JobDataState } from '../job-boards/data-source'
import { createWorkerJobDataSource } from './data-source'
import { iterateNdjson } from './ndjson'

const GENERATED_AT = '2026-08-06T10:00:00.000Z'

function header(status: FeedHeader['status'] = 'partial'): FeedHeader {
  return {
    type: 'feed',
    schemaVersion: FEED_SCHEMA_VERSION,
    runId: 'run-1',
    generatedAt: GENERATED_AT,
    status,
  }
}

function company(id: string, sequence: number): CompanyEnvelope {
  return {
    type: 'company',
    schemaVersion: FEED_SCHEMA_VERSION,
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
    jobs: [
      {
        id: `greenhouse:${id}-board:job-1`,
        companyId: id,
        title: `Software Engineer ${id}`,
        locationLabel: 'New York, NY',
        workplaceType: 'hybrid',
        source: 'greenhouse',
        sourceUrl: `https://boards.example/${id}/job-1`,
        capturedAt: '2026-08-06',
        borough: 'manhattan',
        locationRuleId: 'alias.manhattan',
        locationRuleVersion: '2026-08-06.1',
        roleFamily: 'engineering',
        roleRuleId: 'include.engineering',
        roleRuleVersion: '2026-08-06.1',
      },
    ],
    markerJobCount: 1,
    source: {
      provider: 'greenhouse',
      boardId: `${id}-board`,
      lastGoodAt: GENERATED_AT,
      state: 'fresh',
    },
  }
}

function feedError(id: string, sequence: number): FeedErrorRecord {
  return {
    type: 'error',
    schemaVersion: FEED_SCHEMA_VERSION,
    sequence,
    companyId: id,
    source: { provider: 'lever', boardId: `${id}-board` },
    error: { code: 'provider-request-failed', message: 'lever board request failed' },
  }
}

function continuation(afterSequence: number): FeedContinuation {
  return {
    type: 'continuation',
    schemaVersion: FEED_SCHEMA_VERSION,
    runId: 'run-1',
    afterSequence,
  }
}

function completion(companyCount: number, errorCount = 0): FeedCompletion {
  return {
    type: 'completion',
    schemaVersion: FEED_SCHEMA_VERSION,
    runId: 'run-1',
    companyCount,
    errorCount,
  }
}

function bytes(records: readonly FeedRecord[], newline = '\n'): Uint8Array {
  return new TextEncoder().encode(`${records.map((record) => JSON.stringify(record)).join(newline)}${newline}`)
}

function responseFromChunks(
  chunks: readonly Uint8Array[],
  status = 200,
  extraHeaders: HeadersInit = {},
): Response {
  let index = 0
  return new Response(
    new ReadableStream<Uint8Array>({
      pull(controller) {
        const chunk = chunks[index]
        index += 1
        if (chunk === undefined) {
          controller.close()
          return
        }
        controller.enqueue(chunk)
      },
    }),
    {
      status,
      headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', ...extraHeaders },
    },
  )
}

function readyStates(states: readonly JobDataState[]) {
  return states.filter((state): state is Extract<JobDataState, { status: 'ready' }> => state.status === 'ready')
}

describe('NDJSON iterator', () => {
  it('decodes arbitrary UTF-8 and line boundaries with multiple records per chunk', async () => {
    const encoded = new TextEncoder().encode('{"name":"café 🗺️"}\n{"value":2}\n')
    const chunks = [encoded.slice(0, 10), encoded.slice(10, 16), encoded.slice(16)]
    const values: unknown[] = []

    for await (const value of iterateNdjson(
      responseFromChunks(chunks),
      new AbortController().signal,
    )) {
      values.push(value)
    }

    expect(values).toEqual([{ name: 'café 🗺️' }, { value: 2 }])
  })

  it('normalizes CRLF but rejects malformed and oversized lines', async () => {
    const crlfValues: unknown[] = []
    for await (const value of iterateNdjson(
      responseFromChunks([new TextEncoder().encode('{"ok":true}\r\n')]),
      new AbortController().signal,
    )) {
      crlfValues.push(value)
    }
    expect(crlfValues).toEqual([{ ok: true }])

    const malformed = iterateNdjson(
      responseFromChunks([new TextEncoder().encode('{not-json}\n')]),
      new AbortController().signal,
    )
    await expect(malformed.next()).rejects.toThrow(/not valid JSON/i)

    const oversized = iterateNdjson(
      responseFromChunks([new TextEncoder().encode('{"tooLong":true}\n')]),
      new AbortController().signal,
      { maxLineCharacters: 5 },
    )
    await expect(oversized.next()).rejects.toThrow(/character limit/i)
  })
})

describe('Worker job data source', () => {
  it('accumulates unanchored companies normally', async () => {
    const unanchored = company('unanchored', 1)
    unanchored.company = {
      id: 'unanchored',
      name: 'Unanchored Incorporated',
      location: { state: 'unanchored' },
    } as typeof unanchored.company
    unanchored.jobs = [
      {
        ...unanchored.jobs[0]!,
        companyId: 'unanchored',
      },
    ]
    const states: JobDataState[] = []
    const fetchFeed = vi.fn(async () =>
      responseFromChunks([bytes([header(), unanchored, completion(1)])]),
    )

    await createWorkerJobDataSource({ fetchFeed }).load(
      new AbortController().signal,
      (state) => states.push(state),
    )

    expect(readyStates(states).at(-1)).toMatchObject({
      dataset: {
        companies: [{ id: 'unanchored', location: { state: 'unanchored' } }],
        jobs: [{ companyId: 'unanchored' }],
      },
      progress: { complete: true, companyCount: 1, jobCount: 1 },
    })
  })

  it('emits immutable append-only datasets and resumes without duplicates', async () => {
    const first = responseFromChunks(
      [bytes([header(), company('alpha', 1), continuation(1)])],
      202,
      { 'Retry-After': '0' },
    )
    const secondBytes = bytes([header(), company('beta', 2), completion(1)])
    const second = responseFromChunks(
      [secondBytes.slice(0, 23), secondBytes.slice(23)],
      200,
    )
    const fetchFeed = vi
      .fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(second)
    const delay = vi.fn(async () => undefined)
    const states: JobDataState[] = []

    await createWorkerJobDataSource({ fetchFeed, delay }).load(
      new AbortController().signal,
      (state) => states.push(state),
    )

    const ready = readyStates(states)
    expect(ready.map((state) => state.dataset.companies.map(({ id }) => id))).toEqual([
      ['alpha'],
      ['alpha', 'beta'],
      ['alpha', 'beta'],
    ])
    expect(ready[0]?.dataset.companies).not.toBe(ready.at(-1)?.dataset.companies)
    expect(ready.at(-1)?.progress).toMatchObject({ complete: true, companyCount: 2, jobCount: 2 })
    expect(fetchFeed.mock.calls[0]?.[0]).toBe('/api/jobs/feed')
    expect(fetchFeed.mock.calls[1]?.[0]).toBe(
      '/api/jobs/feed?runId=run-1&afterSequence=1',
    )
    expect(delay).toHaveBeenCalledWith(0, expect.any(AbortSignal))
  })

  it('orders mixed cumulative records from one snapshot across continuation and completion', async () => {
    const retained = company('beta', 3)
    retained.source.state = 'retained'
    const first = responseFromChunks(
      [
        bytes([
          header(),
          retained,
          feedError('gamma', 4),
          company('alpha', 1),
          feedError('epsilon', 2),
          continuation(4),
        ]),
      ],
      202,
      { 'Retry-After': '0' },
    )
    const second = responseFromChunks([
      bytes([header(), company('delta', 5), completion(1)]),
    ])
    const fetchFeed = vi
      .fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(second)
    const states: JobDataState[] = []
    const toSorted = vi.spyOn(Array.prototype, 'toSorted')

    try {
      await createWorkerJobDataSource({
        fetchFeed,
        delay: vi.fn(async () => undefined),
      }).load(new AbortController().signal, (state) => states.push(state))

      const ready = readyStates(states)
      expect(ready.map((state) => state.dataset.companies.map(({ id }) => id))).toEqual([
        ['beta'],
        ['beta'],
        ['alpha', 'beta'],
        ['alpha', 'beta'],
        ['alpha', 'beta', 'delta'],
        ['alpha', 'beta', 'delta'],
      ])
      expect(ready.at(-1)).toMatchObject({
        dataset: {
          companies: [{ id: 'alpha' }, { id: 'beta' }, { id: 'delta' }],
          jobs: [
            { companyId: 'alpha' },
            { companyId: 'beta' },
            { companyId: 'delta' },
          ],
        },
        progress: {
          complete: true,
          companyCount: 3,
          jobCount: 3,
          errorCount: 2,
          retainedCompanyIds: ['beta'],
        },
        errors: [{ companyId: 'epsilon' }, { companyId: 'gamma' }],
      })
      expect(toSorted).toHaveBeenCalledTimes(ready.length * 2)
      expect(fetchFeed.mock.calls[1]?.[0]).toBe(
        '/api/jobs/feed?runId=run-1&afterSequence=4',
      )
    } finally {
      toSorted.mockRestore()
    }
  })

  it('rejects duplicate identities across continuation segments', async () => {
    const fetchFeed = vi
      .fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(
        responseFromChunks([bytes([header(), company('alpha', 1), continuation(1)])], 202),
      )
      .mockResolvedValueOnce(
        responseFromChunks([bytes([header(), company('alpha', 1), completion(1)])]),
      )

    await expect(
      createWorkerJobDataSource({ fetchFeed, delay: vi.fn(async () => undefined) }).load(
        new AbortController().signal,
        () => undefined,
      ),
    ).rejects.toThrow(/repeated sequence/i)
  })

  it('rejects records after a terminal record', async () => {
    const fetchFeed = vi.fn(async () =>
      responseFromChunks([bytes([header('complete'), completion(0), company('alpha', 1)])]),
    )

    await expect(
      createWorkerJobDataSource({ fetchFeed }).load(
        new AbortController().signal,
        () => undefined,
      ),
    ).rejects.toThrow(/after its terminal/i)
  })

  it('emits terminal sanitized errors when no company data is available', async () => {
    const states: JobDataState[] = []
    const fetchFeed = vi.fn(async () =>
      responseFromChunks([bytes([header(), feedError('alpha', 1), completion(0, 1)])]),
    )

    await createWorkerJobDataSource({ fetchFeed }).load(
      new AbortController().signal,
      (state) => states.push(state),
    )

    expect(states).toEqual([
      {
        status: 'error',
        errors: [
          {
            companyId: 'alpha',
            provider: 'lever',
            boardId: 'alpha-board',
            code: 'provider-request-failed',
            message: 'lever board request failed',
          },
        ],
      },
    ])
  })

  it('emits a final empty ready dataset and retains source-state provenance', async () => {
    const retained = company('alpha', 1)
    retained.source.state = 'retained'
    const states: JobDataState[] = []
    const responses = [
      responseFromChunks([bytes([header(), retained, completion(1)])]),
      responseFromChunks([bytes([header('complete'), completion(0)])]),
    ]

    await createWorkerJobDataSource({ fetchFeed: vi.fn(async () => responses[0]) }).load(
      new AbortController().signal,
      (state) => states.push(state),
    )
    const retainedReady = readyStates(states).at(-1)
    expect(retainedReady?.progress.retainedCompanyIds).toEqual(['alpha'])

    const emptyStates: JobDataState[] = []
    await createWorkerJobDataSource({ fetchFeed: vi.fn(async () => responses[1]) }).load(
      new AbortController().signal,
      (state) => emptyStates.push(state),
    )
    expect(emptyStates).toMatchObject([
      {
        status: 'ready',
        dataset: { companies: [], jobs: [] },
        progress: { complete: true, companyCount: 0 },
      },
    ])
  })

  it('stops quietly on abort and never contacts provider hosts', async () => {
    const controller = new AbortController()
    const fetchFeed = vi.fn((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          'abort',
          () => reject(new DOMException('aborted', 'AbortError')),
          { once: true },
        )
      }),
    )
    const states: JobDataState[] = []
    const load = createWorkerJobDataSource({ fetchFeed }).load(controller.signal, (state) =>
      states.push(state),
    )

    controller.abort()
    await load

    expect(states).toEqual([])
    expect(fetchFeed).toHaveBeenCalledOnce()
    expect(String(fetchFeed.mock.calls[0]?.[0])).toBe('/api/jobs/feed')
  })
})
