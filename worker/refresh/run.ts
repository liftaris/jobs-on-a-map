import { getBoardIdentity } from '../../src/data/job-boards/adapters'
import { reserveRefreshRun } from '../db/repository'
import { listRegistryEmployers } from '../db/registry-repository'
import type { RefreshSource } from '../db/types'
import type { RefreshQueueMessage } from './message'
import { boardConfigFromApprovedEmployer } from './fetch-board'

export const REFRESH_QUEUE_BATCH_SIZE = 100

type RefreshQueueBinding = {
  sendBatch(messages: Iterable<MessageSendRequest>): Promise<unknown>
}

export type RefreshRunEnvironment = {
  DB: D1Database
  JOB_REFRESH_QUEUE: RefreshQueueBinding
}

export type StartRefreshRunResult =
  | { status: 'empty-registry'; queuedCount: 0 }
  | { status: 'queued'; runId: string; queuedCount: number }
  | { status: 'reused'; runId: string; queuedCount: 0 }

export type StartRefreshSource = RefreshSource | 'places-selection'

type StartRefreshRunOptions = {
  now?: string
  createId?: () => string
}

type QueuedBoardRow = {
  company_id: string
  provider: string
  board_id: string
}

function assertCurrentApprovedBoard(row: QueuedBoardRow, employer: Awaited<ReturnType<typeof listRegistryEmployers>>[number]): void {
  const config = boardConfigFromApprovedEmployer(employer)
  const identity = getBoardIdentity(config)
  if (row.provider !== config.provider || row.board_id !== identity.boardId) {
    throw new Error(`Active refresh board identity no longer matches approved employer ${row.company_id}`)
  }
}

export async function startRefreshRun(
  environment: RefreshRunEnvironment,
  source: StartRefreshSource,
  options: StartRefreshRunOptions = {},
): Promise<StartRefreshRunResult> {
  const approvedRegistry = await listRegistryEmployers(environment.DB)
  if (approvedRegistry.length === 0) {
    return { status: 'empty-registry', queuedCount: 0 }
  }

  const durableSource: RefreshSource = source === 'places-selection' ? 'scheduled' : source
  const reservation = await reserveRefreshRun(
    environment.DB,
    durableSource,
    approvedRegistry,
    options.now,
    options.createId,
  )
  const run = reservation.run
  if (!reservation.created) {
    return { status: 'reused', runId: run.id, queuedCount: 0 }
  }
  const queued = await environment.DB.prepare(
    `SELECT company_id, provider, board_id
     FROM board_runs
     WHERE run_id = ? AND state = 'queued'
     ORDER BY sequence, company_id`,
  )
    .bind(run.id)
    .all<QueuedBoardRow>()
  const employers = new Map(approvedRegistry.map((employer) => [employer.id, employer]))
  const messages: RefreshQueueMessage[] = queued.results.map((row) => {
    const employer = employers.get(row.company_id)
    if (employer === undefined) {
      throw new Error(`Active refresh run references unapproved employer ${row.company_id}`)
    }
    assertCurrentApprovedBoard(row, employer)
    return { runId: run.id, companyId: employer.id }
  })

  for (let offset = 0; offset < messages.length; offset += REFRESH_QUEUE_BATCH_SIZE) {
    const batch: MessageSendRequest<RefreshQueueMessage>[] = messages
      .slice(offset, offset + REFRESH_QUEUE_BATCH_SIZE)
      .map((body) => ({ body, contentType: 'json' }))
    await environment.JOB_REFRESH_QUEUE.sendBatch(batch)
  }

  return { status: 'queued', runId: run.id, queuedCount: messages.length }
}
