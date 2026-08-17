import { getBoardIdentity } from '../../src/data/job-boards/adapters'
import {
  cancelRefreshRunForSourceDrift,
  claimRefreshRunDispatch,
  completeRefreshRunDispatch,
  listUnsentRefreshQueueOutbox,
  markRefreshQueueOutboxSent,
  REFRESH_DISPATCH_LEASE_MS,
  readRefreshRunSourceStatus,
  SourceSnapshotChangedError,
  releaseRefreshRunDispatch,
  reserveRefreshRun,
} from '../db/repository'
import { readSourceSnapshot, type SourceSnapshot } from '../db/source-snapshot-repository'
import type { CompanySourceSnapshot, RefreshQueueOutboxRow, RefreshSource } from '../db/types'
import { boardConfigFromCompanySourceSnapshot } from './fetch-board'
import type { RefreshQueueMessage } from './message'

export const REFRESH_QUEUE_BATCH_SIZE = 100
export const MAX_COMPANY_SOURCE_COUNT = 300
const MAX_SOURCE_DRIFT_REPLACEMENTS = 1

type RefreshQueueBinding = {
  sendBatch(messages: Iterable<MessageSendRequest>): Promise<QueueSendBatchResponse | void>
}

export type RefreshRunEnvironment = {
  DB: D1Database
  JOB_REFRESH_QUEUE: RefreshQueueBinding
}

export type StartRefreshRunResult =
  | { status: 'empty-source-snapshot'; queuedCount: 0 }
  | { status: 'queued'; runId: string; queuedCount: number }
  | { status: 'reused'; runId: string; queuedCount: 0 }

export type StartRefreshSource = RefreshSource

type StartRefreshRunOptions = {
  now?: string
  createId?: () => string
  createDispatchToken?: () => string
  dispatchLeaseMilliseconds?: number
  readSourceSnapshot?: typeof readSourceSnapshot
}

function isCurrentApprovedBoard(
  row: RefreshQueueOutboxRow,
  employer: CompanySourceSnapshot,
): boolean {
  const config = boardConfigFromCompanySourceSnapshot(employer)
  const identity = getBoardIdentity(config)
  return row.provider === config.provider && row.boardId === identity.boardId
}

async function cancelIfSourceDrift(
  db: D1Database,
  runId: string,
  now: string,
): Promise<boolean> {
  const status = await readRefreshRunSourceStatus(db, runId)
  if (status === null || status.current) return false
  if (status.state === 'queued' || status.state === 'running' || status.state === 'finalizing') {
    const cancellation = await cancelRefreshRunForSourceDrift(db, runId, now)
    if (cancellation.status === 'missing') {
      throw new Error(`Stale refresh run disappeared during cancellation: ${runId}`)
    }
  }
  return true
}

function assertCompanySourceSnapshotCount(count: number): void {
  if (count > MAX_COMPANY_SOURCE_COUNT) {
    throw new Error(
      `company source snapshot exceeds maximum count of ${MAX_COMPANY_SOURCE_COUNT}`,
    )
  }
}

async function dispatchRefreshRun(
  environment: RefreshRunEnvironment,
  runId: string,
  sourceSnapshot: SourceSnapshot,
  options: StartRefreshRunOptions,
): Promise<number | null | 'source-drift' | 'snapshot-stale'> {
  const dispatchNow = options.now ?? new Date().toISOString()
  const leaseMilliseconds = options.dispatchLeaseMilliseconds ?? REFRESH_DISPATCH_LEASE_MS
  const runStatus = await readRefreshRunSourceStatus(environment.DB, runId)
  if (runStatus !== null && !runStatus.current) {
    await cancelRefreshRunForSourceDrift(environment.DB, runId, dispatchNow)
    return 'source-drift'
  }
  const claim = await claimRefreshRunDispatch(
    environment.DB,
    runId,
    dispatchNow,
    leaseMilliseconds,
    options.createDispatchToken,
  )
  if (claim === null) {
    return (await cancelIfSourceDrift(environment.DB, runId, dispatchNow))
      ? 'source-drift'
      : null
  }

  const employers = new Map(
    sourceSnapshot.companies.map((employer) => [employer.id, employer]),
  )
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
        if (!completed) {
          if (await cancelIfSourceDrift(environment.DB, runId, dispatchNow)) {
            return 'source-drift'
          }
          throw new Error(`Lost refresh dispatch claim for run ${runId}`)
        }
        return queuedCount
      }

      const hasSourceDrift = rows.some((row) => {
        const employer = employers.get(row.companyId)
        return employer === undefined || !isCurrentApprovedBoard(row, employer)
      })
      if (hasSourceDrift) {
        if (await cancelIfSourceDrift(environment.DB, runId, dispatchNow)) {
          return 'source-drift'
        }
        const released = await releaseRefreshRunDispatch(environment.DB, runId, claim.token)
        if (!released) throw new Error(`Lost refresh dispatch claim for run ${runId}`)
        return 'snapshot-stale'
      }

      const messages: MessageSendRequest<RefreshQueueMessage>[] = rows.map((row) => {
        const employer = employers.get(row.companyId)
        if (employer === undefined) throw new Error('Company source disappeared during dispatch')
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
      if (!marked) {
        if (await cancelIfSourceDrift(environment.DB, runId, dispatchNow)) {
          return 'source-drift'
        }
        throw new Error(`Lost refresh dispatch claim while recording run ${runId}`)
      }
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
  const durableSource: RefreshSource = source
  const loadSourceSnapshot = options.readSourceSnapshot ?? readSourceSnapshot
  let sourceSnapshot = await loadSourceSnapshot(environment.DB)
  for (let replacements = 0; ; replacements += 1) {
    assertCompanySourceSnapshotCount(sourceSnapshot.companies.length)
    if (sourceSnapshot.companies.length === 0) {
      return { status: 'empty-source-snapshot', queuedCount: 0 }
    }

    let reservation
    try {
      reservation = await reserveRefreshRun(
        environment.DB,
        durableSource,
        sourceSnapshot.companies,
        options.now,
        options.createId,
      )
    } catch (error) {
      if (
        error instanceof SourceSnapshotChangedError &&
        replacements < MAX_SOURCE_DRIFT_REPLACEMENTS
      ) {
        sourceSnapshot = await loadSourceSnapshot(environment.DB)
        continue
      }
      throw error
    }
    const run = reservation.run
    const queuedCount = await dispatchRefreshRun(environment, run.id, sourceSnapshot, options)
    if (queuedCount === 'source-drift' || queuedCount === 'snapshot-stale') {
      if (replacements >= MAX_SOURCE_DRIFT_REPLACEMENTS) {
        throw new Error('company source snapshot changed repeatedly during refresh dispatch')
      }
      sourceSnapshot = await loadSourceSnapshot(environment.DB)
      continue
    }
    if (queuedCount === null || queuedCount === 0) {
      return { status: 'reused', runId: run.id, queuedCount: 0 }
    }
    return { status: 'queued', runId: run.id, queuedCount }
  }
}
