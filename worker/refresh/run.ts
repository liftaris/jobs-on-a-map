import { getBoardIdentity } from '../../src/data/job-boards/adapters'
import {
  cancelRefreshRunForRegistryDrift,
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
export const MAX_APPROVED_EMPLOYER_COUNT = 1_000
const MAX_REGISTRY_DRIFT_REPLACEMENTS = 1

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

function isCurrentApprovedBoard(
  row: RefreshQueueOutboxRow,
  employer: Awaited<ReturnType<typeof listRegistryEmployers>>[number],
): boolean {
  const config = boardConfigFromApprovedEmployer(employer)
  const identity = getBoardIdentity(config)
  return row.provider === config.provider && row.boardId === identity.boardId
}

function assertApprovedEmployerCount(count: number): void {
  if (count > MAX_APPROVED_EMPLOYER_COUNT) {
    throw new Error(
      `Approved employer registry exceeds maximum count of ${MAX_APPROVED_EMPLOYER_COUNT}`,
    )
  }
}

async function dispatchRefreshRun(
  environment: RefreshRunEnvironment,
  runId: string,
  approvedRegistry: Awaited<ReturnType<typeof listRegistryEmployers>>,
  options: StartRefreshRunOptions,
): Promise<number | null | 'registry-drift'> {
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

      const hasRegistryDrift = rows.some((row) => {
        const employer = employers.get(row.companyId)
        return employer === undefined || !isCurrentApprovedBoard(row, employer)
      })
      if (hasRegistryDrift) {
        await cancelRefreshRunForRegistryDrift(environment.DB, runId, dispatchNow)
        return 'registry-drift'
      }

      const messages: MessageSendRequest<RefreshQueueMessage>[] = rows.map((row) => {
        const employer = employers.get(row.companyId)
        if (employer === undefined) throw new Error('Approved employer disappeared during dispatch')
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
  const durableSource: RefreshSource = source === 'places-selection' ? 'scheduled' : source
  let approvedRegistry = await listRegistryEmployers(environment.DB)
  for (let replacements = 0; ; replacements += 1) {
    assertApprovedEmployerCount(approvedRegistry.length)
    if (approvedRegistry.length === 0) {
      return { status: 'empty-registry', queuedCount: 0 }
    }

    const reservation = await reserveRefreshRun(
      environment.DB,
      durableSource,
      approvedRegistry,
      options.now,
      options.createId,
    )
    const run = reservation.run
    const queuedCount = await dispatchRefreshRun(environment, run.id, approvedRegistry, options)
    if (queuedCount === 'registry-drift') {
      if (replacements >= MAX_REGISTRY_DRIFT_REPLACEMENTS) {
        throw new Error('Approved employer registry changed repeatedly during refresh dispatch')
      }
      approvedRegistry = await listRegistryEmployers(environment.DB)
      continue
    }
    if (queuedCount === null || queuedCount === 0) {
      return { status: 'reused', runId: run.id, queuedCount: 0 }
    }
    return { status: 'queued', runId: run.id, queuedCount }
  }
}
