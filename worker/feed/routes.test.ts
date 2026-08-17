import { env } from 'cloudflare:workers'
import { describe, expect, it, vi } from 'vitest'

import { FEED_SCHEMA_VERSION } from '../../src/data/feed/protocol'
import type { PublicationState } from '../db/types'
import type { StartRefreshRunResult } from '../refresh/run'
import type { ColdFeedResponseStream } from './cold-stream'
import { handleFeedRequest, handleHealthRequest, handleRefreshRequest } from './routes'

type StreamColdRun = (
  db: D1Database,
  runId: string,
  afterSequence: number,
  signal: AbortSignal,
) => Promise<ColdFeedResponseStream>

function stream(text: string): ReadableStream {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(text))
      controller.close()
    },
  })
}

function responseText(response: Response): Promise<string> {
  return new Response(response.body).text()
}

describe('feed routes', () => {
  it('serves a warm published feed with cache validators', async () => {
    const publication: PublicationState = {
      key: 'feeds/v2/current.ndjson',
      schemaVersion: FEED_SCHEMA_VERSION,
      runId: 'run-current',
      generatedAt: '2026-08-13T12:00:00.000Z',
      totalCompanies: 1,
      totalJobs: 1,
      contentGeneration: 1,
      publishedGeneration: 1,
    }
    const get = vi.fn(async () => stream('feed\n'))

    const response = await handleFeedRequest(
      new Request('https://example.com/feed'),
      { ...env, JOB_FEED: { get } },
      { readPublication: vi.fn(async () => publication) },
    )

    expect(response.status).toBe(200)
    expect(response.headers.get('ETag')).toBe(`"feed-${FEED_SCHEMA_VERSION}-run-current"`)
    expect(response.headers.get('X-Job-Feed-Run')).toBe('run-current')
    await expect(responseText(response)).resolves.toBe('feed\n')
    expect(get).toHaveBeenCalledWith('feeds/v2/current.ndjson', { type: 'stream' })

    const notModified = await handleFeedRequest(
      new Request('https://example.com/feed', {
        headers: { 'If-None-Match': `"feed-${FEED_SCHEMA_VERSION}-run-current"` },
      }),
      { ...env, JOB_FEED: { get } },
      { readPublication: vi.fn(async () => publication) },
    )
    expect(notModified.status).toBe(304)
  })

  it('starts a cold refresh and streams the first segment when no warm feed exists', async () => {
    const startRun = vi.fn(async (): Promise<StartRefreshRunResult> => ({
      status: 'queued' as const,
      runId: 'run-cold',
      queuedCount: 2,
    }))
    const streamCold = vi.fn<StreamColdRun>(async () => ({
      runId: 'run-cold',
      generatedAt: '2026-08-13T12:01:00.000Z',
      stream: stream('cold\n'),
      initiallyComplete: false,
      retryAfterSeconds: 3,
    }))

    const response = await handleFeedRequest(
      new Request('https://example.com/feed'),
      { ...env, JOB_FEED: { get: vi.fn() } },
      {
        readPublication: vi.fn(async () => ({
          key: null,
          schemaVersion: null,
          runId: null,
          generatedAt: null,
          totalCompanies: 0,
          totalJobs: 0,
          contentGeneration: 0,
          publishedGeneration: 0,
        })),
        startRun,
        streamCold,
      },
    )

    expect(response.status).toBe(202)
    expect(response.headers.get('Retry-After')).toBe('3')
    await expect(responseText(response)).resolves.toBe('cold\n')
    expect(startRun).toHaveBeenCalledWith(expect.anything(), 'request')
    expect(streamCold).toHaveBeenCalledOnce()
    const [streamCall] = streamCold.mock.calls
    if (streamCall === undefined) throw new Error('Expected the cold stream call')
    const [, streamedRunId, afterSequence, signal] = streamCall
    expect(streamedRunId).toBe('run-cold')
    expect(afterSequence).toBe(0)
    expect(signal).toBeInstanceOf(AbortSignal)
  })

  it('returns a complete empty feed for an empty source snapshot', async () => {
    const response = await handleFeedRequest(
      new Request('https://example.com/feed'),
      { ...env, JOB_FEED: { get: vi.fn() } },
      {
        now: () => '2026-08-13T12:02:00.000Z',
        readPublication: vi.fn(async () => ({
          key: null,
          schemaVersion: null,
          runId: null,
          generatedAt: null,
          totalCompanies: 0,
          totalJobs: 0,
          contentGeneration: 0,
          publishedGeneration: 0,
        })),
        startRun: vi.fn(async () => ({
          status: 'empty-source-snapshot' as const,
          queuedCount: 0 as const,
        })),
      },
    )

    expect(response.status).toBe(200)
    await expect(responseText(response)).resolves.toContain('"runId":"empty-source-snapshot"')
  })

  it('starts refreshes explicitly and reports health', async () => {
    const refresh = await handleRefreshRequest(
      new Request('https://example.com/refresh', { method: 'POST' }),
      env,
      {
        startRun: vi.fn(async () => ({
          status: 'queued' as const,
          runId: 'run-refresh',
          queuedCount: 1,
        })),
      },
    )
    expect(refresh.status).toBe(202)
    await expect(refresh.json()).resolves.toEqual({
      status: 'queued',
      runId: 'run-refresh',
      queuedCount: 1,
    })

    const health = handleHealthRequest(new Request('https://example.com/health'))
    expect(health.status).toBe(200)
    await expect(health.json()).resolves.toEqual({
      status: 'ok',
      schemaVersion: FEED_SCHEMA_VERSION,
    })
  })
})
