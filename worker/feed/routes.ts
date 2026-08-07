import {
  FEED_MEDIA_TYPE,
  FEED_SCHEMA_VERSION,
  type FeedCompletion,
  type FeedHeader,
  type FeedRecord,
} from '../../src/data/feed/protocol'
import { assertFeedStream } from '../../src/data/feed/validation'
import type { ApprovedEmployer } from '../../src/data/registry/types'
import { readPublicationState } from '../db/repository'
import { startRefreshRun, type RefreshRunEnvironment } from '../refresh/run'
import { buildColdFeedSegment, ColdFeedInterrupted } from './cold-stream'
import { encodeFeedRecords } from './publish'

export type FeedRouteEnvironment = RefreshRunEnvironment & {
  JOB_FEED: {
    get(key: string, options: { type: 'stream' }): Promise<ReadableStream | null>
  }
}

type FeedRouteDependencies = {
  registry: readonly ApprovedEmployer[]
  now?: () => string
  startRun?: typeof startRefreshRun
  buildCold?: typeof buildColdFeedSegment
  readPublication?: typeof readPublicationState
}

function methodNotAllowed(method: 'GET' | 'POST'): Response {
  return Response.json(
    { error: 'Method not allowed' },
    { status: 405, headers: { Allow: method } },
  )
}

function feedHeaders(runId: string, generatedAt: string): Headers {
  return new Headers({
    'Content-Type': FEED_MEDIA_TYPE,
    'Cache-Control': 'no-store',
    'X-Job-Feed-Schema': String(FEED_SCHEMA_VERSION),
    'X-Job-Feed-Run': runId,
    'X-Job-Feed-Generated-At': generatedAt,
  })
}

function emptyFeed(now: string): Response {
  const runId = 'empty-registry'
  const header: FeedHeader = {
    type: 'feed',
    schemaVersion: FEED_SCHEMA_VERSION,
    runId,
    generatedAt: now,
    status: 'complete',
  }
  const completion: FeedCompletion = {
    type: 'completion',
    schemaVersion: FEED_SCHEMA_VERSION,
    runId,
    companyCount: 0,
    errorCount: 0,
  }
  const records: FeedRecord[] = [header, completion]
  assertFeedStream(records)
  return new Response(encodeFeedRecords(records), {
    status: 200,
    headers: feedHeaders(runId, now),
  })
}

function parseContinuation(url: URL): { runId: string; afterSequence: number } | null {
  const runId = url.searchParams.get('runId')
  const after = url.searchParams.get('afterSequence')
  if (runId === null && after === null) return null
  if (
    runId === null ||
    runId.trim() !== runId ||
    runId.length < 1 ||
    runId.length > 128 ||
    after === null ||
    !/^\d+$/.test(after)
  ) {
    throw new Error('Invalid cold feed continuation')
  }
  const afterSequence = Number(after)
  if (!Number.isSafeInteger(afterSequence)) throw new Error('Invalid cold feed continuation')
  return { runId, afterSequence }
}

async function warmFeed(
  request: Request,
  environment: FeedRouteEnvironment,
  dependencies: FeedRouteDependencies,
): Promise<Response | null> {
  const readPublication = dependencies.readPublication ?? readPublicationState
  const publication = await readPublication(environment.DB)
  if (
    publication.key === null ||
    publication.runId === null ||
    publication.generatedAt === null ||
    publication.schemaVersion === null
  ) {
    return null
  }
  if (publication.schemaVersion !== FEED_SCHEMA_VERSION) {
    throw new Error(`Unsupported published feed schema: ${publication.schemaVersion}`)
  }
  const etag = `"feed-${publication.schemaVersion}-${publication.runId}"`
  if (request.headers.get('If-None-Match') === etag) {
    return new Response(null, { status: 304, headers: { ETag: etag, 'Cache-Control': 'no-store' } })
  }
  const stream = await environment.JOB_FEED.get(publication.key, { type: 'stream' })
  if (stream === null) throw new Error('Published feed object is missing')
  const headers = feedHeaders(publication.runId, publication.generatedAt)
  headers.set('ETag', etag)
  return new Response(stream, { status: 200, headers })
}

export async function handleFeedRequest(
  request: Request,
  environment: FeedRouteEnvironment,
  dependencies: FeedRouteDependencies,
): Promise<Response> {
  if (request.method !== 'GET') return methodNotAllowed('GET')
  const url = new URL(request.url)
  let continuation: { runId: string; afterSequence: number } | null
  try {
    continuation = parseContinuation(url)
  } catch {
    return Response.json({ error: 'Invalid continuation cursor' }, { status: 400 })
  }

  if (continuation === null) {
    const warm = await warmFeed(request, environment, dependencies)
    if (warm !== null) return warm
  }

  const startRun = dependencies.startRun ?? startRefreshRun
  const buildCold = dependencies.buildCold ?? buildColdFeedSegment
  let runId: string
  let afterSequence: number
  if (continuation === null) {
    const started = await startRun(environment, 'request', dependencies.registry)
    if (started.status === 'empty-registry') {
      return emptyFeed((dependencies.now ?? (() => new Date().toISOString()))())
    }
    runId = started.runId
    afterSequence = 0
  } else {
    runId = continuation.runId
    afterSequence = continuation.afterSequence
  }

  try {
    const segment = await buildCold(environment.DB, runId, afterSequence, request.signal)
    const headers = feedHeaders(
      segment.runId,
      segment.records[0]?.type === 'feed'
        ? segment.records[0].generatedAt
        : (dependencies.now ?? (() => new Date().toISOString()))(),
    )
    if (segment.retryAfterSeconds !== null) {
      headers.set('Retry-After', String(segment.retryAfterSeconds))
    }
    return new Response(encodeFeedRecords(segment.records), {
      status: segment.complete ? 200 : 202,
      headers,
    })
  } catch (error) {
    if (error instanceof ColdFeedInterrupted) return new Response(null, { status: 499 })
    throw error
  }
}

export async function handleRefreshRequest(
  request: Request,
  environment: RefreshRunEnvironment,
  dependencies: Pick<FeedRouteDependencies, 'registry' | 'startRun'>,
): Promise<Response> {
  if (request.method !== 'POST') return methodNotAllowed('POST')
  const startRun = dependencies.startRun ?? startRefreshRun
  const result = await startRun(environment, 'request', dependencies.registry)
  return Response.json(result, {
    status: result.status === 'queued' ? 202 : 200,
    headers: { 'Cache-Control': 'no-store' },
  })
}

export function handleHealthRequest(request: Request): Response {
  if (request.method !== 'GET') return methodNotAllowed('GET')
  return Response.json(
    { status: 'ok', schemaVersion: FEED_SCHEMA_VERSION },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
