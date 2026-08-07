import {
  FEED_SCHEMA_VERSION,
  type FeedCompletion,
  type FeedContinuation,
  type FeedHeader,
  type FeedRecord,
} from '../../src/data/feed/protocol'
import { assertFeedStream } from '../../src/data/feed/validation'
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
