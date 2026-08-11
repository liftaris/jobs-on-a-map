import {
  FEED_SCHEMA_VERSION,
  type BoardProvider,
  type CompanyEnvelope,
  type FeedCompletion,
  type FeedErrorRecord,
  type FeedHeader,
  type FeedRecord,
} from '../../src/data/feed/protocol'
import { assertFeedStream } from '../../src/data/feed/validation'
import type { PublishedJob } from '../../src/data/types'
import {
  commitPublication,
  listPublishedCompanies,
  readPublicationState,
} from '../db/repository'
import type {
  PublicationMetadata,
  PublishedCompanyData,
  PublishableJobRow,
} from '../db/types'
import { readPlaceStateGeneration } from '../places/repository'

export const PUBLISHED_FEED_KEY_PREFIX = 'feeds/v2'
export const MAX_PUBLISHED_FEED_BYTES = 24_000_000

type FeedKv = {
  put(
    key: string,
    value: string | ArrayBuffer | ArrayBufferView | ReadableStream,
    options?: KVNamespacePutOptions,
  ): Promise<void>
}

export type FeedPublicationEnvironment = {
  DB: D1Database
  JOB_FEED: FeedKv
}

export type FeedBoardFailure = {
  sequence: number
  companyId: string
  provider: BoardProvider
  boardId: string
  code: string
  message: string
}

export type FeedRunState = {
  runId: string
  generatedAt: string
  expectedCount: number
  failedCount: number
}

export type PublishedFeed = {
  runId: string
  key: string
  generatedAt: string
  companyCount: number
  jobCount: number
  errorCount: number
  bytes: number
  placeStateChangedDuringPublication: boolean
}

type PublishDependencies = {
  listCompanies?: typeof listPublishedCompanies
  readRunState?: typeof readFeedRunState
  readFailures?: typeof readFeedBoardFailures
  putFeed?: (environment: FeedPublicationEnvironment, key: string, body: string) => Promise<void>
  commit?: (db: D1Database, metadata: PublicationMetadata) => Promise<boolean>
  readPlaceGeneration?: typeof readPlaceStateGeneration
}

function provider(value: string): BoardProvider {
  if (value === 'greenhouse' || value === 'ashby' || value === 'lever') return value
  throw new Error(`Unsupported board provider: ${value}`)
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function publishedJob(row: PublishableJobRow): PublishedJob {
  return {
    id: row.id,
    companyId: row.companyId,
    title: row.title,
    locationLabel: row.locationLabel,
    ...(row.team === null ? {} : { team: row.team }),
    ...(row.department === null ? {} : { department: row.department }),
    workplaceType: row.workplaceType,
    source: row.source,
    sourceUrl: row.sourceUrl,
    ...(row.publishedAt === null ? {} : { publishedAt: row.publishedAt }),
    capturedAt: row.capturedAt,
    borough: row.borough,
    locationRuleId: row.locationRuleId,
    locationRuleVersion: row.locationRuleVersion,
    roleFamily: row.roleFamily,
    roleRuleId: row.roleRuleId,
    roleRuleVersion: row.roleRuleVersion,
  }
}

export function companyRecord(value: PublishedCompanyData): CompanyEnvelope {
  const jobs = value.jobs
    .map(publishedJob)
    .toSorted((left, right) => compareText(left.title, right.title) || compareText(left.id, right.id))
  return {
    type: 'company',
    schemaVersion: FEED_SCHEMA_VERSION,
    sequence: value.sequence,
    company: value.company,
    jobs,
    markerJobCount: jobs.length,
    source: value.source,
  }
}

export function errorRecord(value: FeedBoardFailure): FeedErrorRecord {
  return {
    type: 'error',
    schemaVersion: FEED_SCHEMA_VERSION,
    sequence: value.sequence,
    companyId: value.companyId,
    source: { provider: value.provider, boardId: value.boardId },
    error: { code: value.code, message: value.message },
  }
}

export function buildFeedRecords(
  run: FeedRunState,
  companies: readonly PublishedCompanyData[],
  failures: readonly FeedBoardFailure[],
): FeedRecord[] {
  const companyRecords = companies.map(companyRecord)
  const representedCompanies = new Set(companyRecords.map((record) => record.company.id))
  const errorRecords = failures
    .filter((failure) => !representedCompanies.has(failure.companyId))
    .map(errorRecord)
  const bodyRecords = [...companyRecords, ...errorRecords].toSorted(
    (left, right) => left.sequence - right.sequence,
  )
  if (bodyRecords.length !== run.expectedCount) {
    throw new Error(
      `Feed publication has ${bodyRecords.length} board records; expected ${run.expectedCount}`,
    )
  }
  const header: FeedHeader = {
    type: 'feed',
    schemaVersion: FEED_SCHEMA_VERSION,
    runId: run.runId,
    generatedAt: run.generatedAt,
    status: run.failedCount > 0 ? 'partial' : 'complete',
  }
  const completion: FeedCompletion = {
    type: 'completion',
    schemaVersion: FEED_SCHEMA_VERSION,
    runId: run.runId,
    companyCount: companyRecords.length,
    errorCount: errorRecords.length,
  }
  const records: FeedRecord[] = [header, ...bodyRecords, completion]
  assertFeedStream(records)
  return records
}

export function encodeFeedRecords(records: readonly FeedRecord[]): string {
  return `${records.map((record) => JSON.stringify(record)).join('\n')}\n`
}

export async function publishedFeedKey(
  runId: string,
  encodedBody: ArrayBufferView,
): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encodedBody)
  const hash = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
  return `${PUBLISHED_FEED_KEY_PREFIX}/${runId}/${hash}.ndjson`
}

export async function readFeedRunState(db: D1Database, runId: string): Promise<FeedRunState> {
  const row = await db
    .prepare(
      `SELECT
         refresh.id AS run_id,
         refresh.expected_count,
         refresh.failed_count,
         refresh.state,
         refresh.settled_count,
         COALESCE(MAX(board.finished_at), refresh.started_at, refresh.created_at) AS generated_at
       FROM refresh_runs AS refresh
       LEFT JOIN board_runs AS board ON board.run_id = refresh.id
       WHERE refresh.id = ?
       GROUP BY refresh.id`,
    )
    .bind(runId)
    .first<{
      run_id: string
      expected_count: number
      failed_count: number
      state: string
      settled_count: number
      generated_at: string
    }>()
  if (row === null) throw new Error(`Refresh run not found: ${runId}`)
  if (
    (row.state !== 'finalizing' && row.state !== 'completed' && row.state !== 'partial') ||
    row.settled_count !== row.expected_count
  ) {
    throw new Error(`Refresh run is not ready for publication: ${runId}`)
  }
  return {
    runId: row.run_id,
    generatedAt: row.generated_at,
    expectedCount: row.expected_count,
    failedCount: row.failed_count,
  }
}

export async function readFeedBoardFailures(
  db: D1Database,
  runId: string,
): Promise<FeedBoardFailure[]> {
  const result = await db
    .prepare(
      `SELECT sequence, company_id, provider, board_id, error_code, error_message
       FROM board_runs
       WHERE run_id = ? AND state = 'failed'
       ORDER BY sequence, company_id`,
    )
    .bind(runId)
    .all<{
      sequence: number
      company_id: string
      provider: string
      board_id: string
      error_code: string
      error_message: string | null
    }>()
  return result.results.map((row) => ({
    sequence: row.sequence,
    companyId: row.company_id,
    provider: provider(row.provider),
    boardId: row.board_id,
    code: row.error_code,
    message: row.error_message ?? 'Board refresh failed',
  }))
}

async function defaultPut(
  environment: FeedPublicationEnvironment,
  key: string,
  body: string,
): Promise<void> {
  await environment.JOB_FEED.put(key, body, {
    metadata: { schemaVersion: FEED_SCHEMA_VERSION },
  })
}

export async function publishFinalizedRun(
  environment: FeedPublicationEnvironment,
  runId: string,
  dependencies: PublishDependencies = {},
): Promise<PublishedFeed> {
  const readRun = dependencies.readRunState ?? readFeedRunState
  const listCompanies = dependencies.listCompanies ?? listPublishedCompanies
  const readFailures = dependencies.readFailures ?? readFeedBoardFailures
  const putFeed = dependencies.putFeed ?? defaultPut
  const commit = dependencies.commit ?? commitPublication
  const readPlaceGeneration = dependencies.readPlaceGeneration ?? readPlaceStateGeneration

  const placeGenerationBefore = await readPlaceGeneration(environment.DB)
  const [run, companies, failures] = await Promise.all([
    readRun(environment.DB, runId),
    listCompanies(environment.DB, runId),
    readFailures(environment.DB, runId),
  ])
  const records = buildFeedRecords(run, companies, failures)
  const body = encodeFeedRecords(records)
  const encodedBody = new TextEncoder().encode(body)
  const bytes = encodedBody.byteLength
  if (bytes > MAX_PUBLISHED_FEED_BYTES) {
    throw new Error(`Published feed exceeds ${MAX_PUBLISHED_FEED_BYTES} bytes`)
  }
  const key = await publishedFeedKey(runId, encodedBody)
  const companyCount = companies.length
  const jobCount = companies.reduce((count, company) => count + company.jobs.length, 0)
  const errorCount = records.filter((record) => record.type === 'error').length

  await putFeed(environment, key, body)
  const committed = await commit(environment.DB, {
    runId,
    key,
    schemaVersion: FEED_SCHEMA_VERSION,
    generatedAt: run.generatedAt,
    totalCompanies: companyCount,
    totalJobs: jobCount,
    placeGeneration: placeGenerationBefore,
  })
  if (!committed) {
    const current = await readPublicationState(environment.DB)
    if (current.runId !== runId || current.key !== key) {
      throw new Error(`Publication commit lost for refresh run: ${runId}`)
    }
  }
  const placeGenerationAfter = await readPlaceGeneration(environment.DB)

  return {
    runId,
    key,
    generatedAt: run.generatedAt,
    companyCount,
    jobCount,
    errorCount,
    bytes,
    placeStateChangedDuringPublication: placeGenerationAfter !== placeGenerationBefore,
  }
}
