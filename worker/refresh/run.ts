import { getBoardIdentity } from '../../src/data/job-boards/adapters'
import {
  claimRefreshRunDispatch,
  completeRefreshRunDispatch,
  listUnsentRefreshQueueOutbox,
  markRefreshQueueOutboxSent,
  REFRESH_DISPATCH_LEASE_MS,
  releaseRefreshRunDispatch,
  reserveRefreshRun,
} from '../db/repository'
import { listRegistryEmployers } from '../db/registry-repository'
import type { RefreshQueueOutboxRow, RefreshSource } from '../db/types'
import { boardConfigFromApprovedEmployer } from './fetch-board'
import type { RefreshQueueMessage } from './message'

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
  createDispatchToken?: () => string
  dispatchLeaseMilliseconds?: number
}

function assertCurrentApprovedBoard(
  row: RefreshQueueOutboxRow,
  employer: Awaited<ReturnType<typeof listRegistryEmployers>>[number],
): void {
  const config = boardConfigFromApprovedEmployer(employer)
  const identity = getBoardIdentity(config)
  if (row.provider !== config.provider || row.boardId !== identity.boardId) {
    throw new Error(`Active refresh board identity no longer matches approved employer ${row.companyId}`)
  }
}

async function dispatchRefreshRun(
  environment: RefreshRunEnvironment,
  runId: string,
  approvedRegistry: Awaited<ReturnType<typeof listRegistryEmployers>>,
  options: StartRefreshRunOptions,
): Promise<number | null> {
  const dispatchNow = options.now ?? new Date().toISOString()
  const leaseMilliseconds = options.dispatchLeaseMilliseconds ?? REFRESH_DISPATCH_LEASE_MS
  const claim = await claimRefreshRunDispatch(
    environment.DB,
    runId,
    dispatchNow,
    leaseMilliseconds,
    options.createDispatchToken,
  )
  if (claim === null) return null

  const employers = new Map(approvedRegistry.map((employer) => [employer.id, employer]))
  let queuedCount = 0
  try {
    while (true) {
      const rows = await listUnsentRefreshQueueOutbox(
        environment.DB,
        runId,
        claim.token,
        REFRESH_QUEUE_BATCH_SIZE,
      )
      if (rows.length === 0) {
        const completed = await completeRefreshRunDispatch(
          environment.DB,
          runId,
          claim.token,
          options.now ?? new Date().toISOString(),
        )
        if (!completed) throw new Error(`Lost refresh dispatch claim for run ${runId}`)
        return queuedCount
      }

      const messages: MessageSendRequest<RefreshQueueMessage>[] = rows.map((row) => {
        const employer = employers.get(row.companyId)
        if (employer === undefined) {
          throw new Error(`Active refresh run references unapproved employer ${row.companyId}`)
        }
        assertCurrentApprovedBoard(row, employer)
        return {
          body: { runId, companyId: employer.id },
          contentType: 'json',
        }
      })

      await environment.JOB_REFRESH_QUEUE.sendBatch(messages)
      const marked = await markRefreshQueueOutboxSent(
        environment.DB,
        runId,
        rows.map(({ companyId }) => companyId),
        claim.token,
        options.now ?? new Date().toISOString(),
        leaseMilliseconds,
      )
      if (!marked) throw new Error(`Lost refresh dispatch claim while recording run ${runId}`)
      queuedCount += rows.length
    }
  } catch (error) {
    try {
      await releaseRefreshRunDispatch(environment.DB, runId, claim.token)
    } catch {
      // Lease expiry remains the recovery path when best-effort release cannot reach D1.
    }
    throw error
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
  const queuedCount = await dispatchRefreshRun(environment, run.id, approvedRegistry, options)
  if (queuedCount === null || queuedCount === 0) {
    return { status: 'reused', runId: run.id, queuedCount: 0 }
  }
  return { status: 'queued', runId: run.id, queuedCount }
}
