import {
  FEED_SCHEMA_VERSION,
  type FeedCompletion,
  type FeedContinuation,
  type FeedHeader,
  type FeedRecord,
} from '../../src/data/feed/protocol'
import { assertFeedStream, createFeedStreamAccumulator } from '../../src/data/feed/validation'
import { listPublishedCompanies, readColdProgress } from '../db/repository'
import type { ColdBoardProgress, ColdProgress, PublishedCompanyData } from '../db/types'
import { companyRecord, errorRecord } from './publish'

export const COLD_POLL_DELAY_MS = 100
export const COLD_MAX_POLLS = 6
export const COLD_BOARD_PAGE_SIZE = 25
export const COLD_RETRY_AFTER_SECONDS = 1

export class ColdFeedInterrupted extends Error {
  constructor() {
    super('Cold feed request interrupted')
    this.name = 'ColdFeedInterrupted'
  }
}

export type ColdFeedSegment = {
  records: FeedRecord[]
  runId: string
  afterSequence: number
  complete: boolean
  retryAfterSeconds: number | null
}

export type ColdFeedResponseStream = {
  stream: ReadableStream<Uint8Array>
  runId: string
  generatedAt: string
  initiallyComplete: boolean
  retryAfterSeconds: number | null
}

type ColdStreamDependencies = {
  readProgress?: typeof readColdProgress
  listCompanies?: typeof listPublishedCompanies
  wait?: (milliseconds: number, signal: AbortSignal) => Promise<void>
  maxPolls?: number
  pageSize?: number
}

function defaultWait(milliseconds: number, signal: AbortSignal): Promise<void> {
  return scheduler.wait(milliseconds, { signal })
}

function failureFromProgress(board: ColdBoardProgress) {
  return errorRecord({
    sequence: board.sequence,
    companyId: board.companyId,
    provider: board.provider,
    boardId: board.boardId,
    code: board.errorCode ?? 'board-refresh-failed',
    message: board.errorMessage ?? 'Board refresh failed',
  })
}

function recordsForBoards(
  boards: readonly ColdBoardProgress[],
  companies: readonly PublishedCompanyData[],
): FeedRecord[] {
  const companiesById = new Map(companies.map((company) => [company.company.id, company]))
  return boards.map((board) => {
    const company = companiesById.get(board.companyId)
    if (company !== undefined) return companyRecord(company)
    if (board.state === 'failed') return failureFromProgress(board)
    throw new Error(`Successful board has no publishable company state: ${board.companyId}`)
  })
}

function finishSegment(
  progress: ColdProgress,
  bodyRecords: FeedRecord[],
  afterSequence: number,
  complete: boolean,
): ColdFeedSegment {
  const header: FeedHeader = {
    type: 'feed',
    schemaVersion: FEED_SCHEMA_VERSION,
    runId: progress.run.id,
    generatedAt: progress.run.createdAt,
    status: complete && progress.run.failedCount === 0 ? 'complete' : 'partial',
  }
  const terminal: FeedContinuation | FeedCompletion = complete
    ? {
        type: 'completion',
        schemaVersion: FEED_SCHEMA_VERSION,
        runId: progress.run.id,
        companyCount: bodyRecords.filter((record) => record.type === 'company').length,
        errorCount: bodyRecords.filter((record) => record.type === 'error').length,
      }
    : {
        type: 'continuation',
        schemaVersion: FEED_SCHEMA_VERSION,
        runId: progress.run.id,
        afterSequence,
      }
  const records: FeedRecord[] = [header, ...bodyRecords, terminal]
  assertFeedStream(records)
  return {
    records,
    runId: progress.run.id,
    afterSequence,
    complete,
    retryAfterSeconds: complete ? null : COLD_RETRY_AFTER_SECONDS,
  }
}

export async function buildColdFeedSegment(
  db: D1Database,
  runId: string,
  afterSequence: number,
  signal: AbortSignal,
  dependencies: ColdStreamDependencies = {},
): Promise<ColdFeedSegment> {
  if (!Number.isInteger(afterSequence) || afterSequence < 0) {
    throw new Error('afterSequence must be a non-negative integer')
  }
  const readProgress = dependencies.readProgress ?? readColdProgress
  const listCompanies = dependencies.listCompanies ?? listPublishedCompanies
  const wait = dependencies.wait ?? defaultWait
  const maxPolls = dependencies.maxPolls ?? COLD_MAX_POLLS
  const pageSize = dependencies.pageSize ?? COLD_BOARD_PAGE_SIZE
  if (!Number.isInteger(maxPolls) || maxPolls < 1) throw new Error('maxPolls must be positive')

  const bodyRecords: FeedRecord[] = []
  let cursor = afterSequence
  let latestProgress: ColdProgress | null = null

  for (let poll = 0; poll < maxPolls; poll += 1) {
    if (signal.aborted) throw new ColdFeedInterrupted()
    const progress = await readProgress(db, runId, cursor, pageSize)
    if (progress === null) throw new Error(`Refresh run not found: ${runId}`)
    latestProgress = progress

    if (progress.boards.length > 0) {
      const companies = await listCompanies(db, runId)
      const nextRecords = recordsForBoards(progress.boards, companies)
      bodyRecords.push(...nextRecords)
      cursor = progress.boards.at(-1)?.sequence ?? cursor
    }

    const settled = progress.run.settledCount === progress.run.expectedCount
    if (settled && !progress.hasMore) {
      return finishSegment(progress, bodyRecords, cursor, true)
    }
    if (bodyRecords.length > 0 && progress.hasMore) {
      return finishSegment(progress, bodyRecords, cursor, false)
    }
    if (poll + 1 < maxPolls) {
      try {
        await wait(COLD_POLL_DELAY_MS, signal)
      } catch {
        if (signal.aborted) throw new ColdFeedInterrupted()
        throw new Error('Cold feed polling failed')
      }
    }
  }

  if (latestProgress === null) throw new Error(`Refresh run not found: ${runId}`)
  return finishSegment(latestProgress, bodyRecords, cursor, false)
}

export async function streamColdFeedSegment(
  db: D1Database,
  runId: string,
  afterSequence: number,
  signal: AbortSignal,
  dependencies: ColdStreamDependencies = {},
): Promise<ColdFeedResponseStream> {
  if (!Number.isInteger(afterSequence) || afterSequence < 0) {
    throw new Error('afterSequence must be a non-negative integer')
  }
  if (signal.aborted) throw new ColdFeedInterrupted()
  const readProgress = dependencies.readProgress ?? readColdProgress
  const listCompanies = dependencies.listCompanies ?? listPublishedCompanies
  const wait = dependencies.wait ?? defaultWait
  const maxPolls = dependencies.maxPolls ?? COLD_MAX_POLLS
  const pageSize = dependencies.pageSize ?? COLD_BOARD_PAGE_SIZE
  if (!Number.isInteger(maxPolls) || maxPolls < 1) throw new Error('maxPolls must be positive')

  const initial = await readProgress(db, runId, afterSequence, pageSize)
  if (initial === null) throw new Error(`Refresh run not found: ${runId}`)
  const initiallyComplete =
    initial.run.settledCount === initial.run.expectedCount && !initial.hasMore
  const linked = new AbortController()
  const onAbort = (): void => linked.abort()
  signal.addEventListener('abort', onAbort, { once: true })
  const encoder = new TextEncoder()

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const validator = createFeedStreamAccumulator()
      let progress = initial
      let cursor = afterSequence
      let companyCount = 0
      let errorCount = 0

      const enqueue = (record: FeedRecord): void => {
        validator.accept(record)
        controller.enqueue(encoder.encode(`${JSON.stringify(record)}\n`))
      }

      enqueue({
        type: 'feed',
        schemaVersion: FEED_SCHEMA_VERSION,
        runId: progress.run.id,
        generatedAt: progress.run.createdAt,
        status:
          initiallyComplete && progress.run.failedCount === 0 ? 'complete' : 'partial',
      })

      try {
        for (let poll = 0; poll < maxPolls; poll += 1) {
          if (linked.signal.aborted) throw new ColdFeedInterrupted()
          if (progress.boards.length > 0) {
            const companies = await listCompanies(db, runId)
            for (const record of recordsForBoards(progress.boards, companies)) {
              enqueue(record)
              if (record.type === 'company') companyCount += 1
              if (record.type === 'error') errorCount += 1
            }
            cursor = progress.boards.at(-1)?.sequence ?? cursor
          }

          const settled = progress.run.settledCount === progress.run.expectedCount
          if (settled && !progress.hasMore) {
            enqueue({
              type: 'completion',
              schemaVersion: FEED_SCHEMA_VERSION,
              runId: progress.run.id,
              companyCount,
              errorCount,
            })
            validator.finish()
            controller.close()
            return
          }
          if (progress.hasMore) {
            enqueue({
              type: 'continuation',
              schemaVersion: FEED_SCHEMA_VERSION,
              runId: progress.run.id,
              afterSequence: cursor,
            })
            validator.finish()
            controller.close()
            return
          }
          if (poll + 1 < maxPolls) {
            try {
              await wait(COLD_POLL_DELAY_MS, linked.signal)
            } catch {
              if (linked.signal.aborted) throw new ColdFeedInterrupted()
              throw new Error('Cold feed polling failed')
            }
            const next = await readProgress(db, runId, cursor, pageSize)
            if (next === null) throw new Error(`Refresh run not found: ${runId}`)
            progress = next
          }
        }

        enqueue({
          type: 'continuation',
          schemaVersion: FEED_SCHEMA_VERSION,
          runId: progress.run.id,
          afterSequence: cursor,
        })
        validator.finish()
        controller.close()
      } catch (error) {
        controller.error(error)
      } finally {
        signal.removeEventListener('abort', onAbort)
      }
    },
    cancel() {
      linked.abort()
      signal.removeEventListener('abort', onAbort)
    },
  })

  return {
    stream,
    runId: initial.run.id,
    generatedAt: initial.run.createdAt,
    initiallyComplete,
    retryAfterSeconds: initiallyComplete ? null : COLD_RETRY_AFTER_SECONDS,
  }
}
