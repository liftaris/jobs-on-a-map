import { getBoardIdentity } from '../../src/data/job-boards/adapters'
import {
  cancelRefreshRunForRegistryDrift,
  claimRefreshRunDispatch,
  completeRefreshRunDispatch,
  listUnsentRefreshQueueOutbox,
  markRefreshQueueOutboxSent,
  REFRESH_DISPATCH_LEASE_MS,
  readRefreshRunRegistryStatus,
  RegistrySnapshotChangedError,
  releaseRefreshRunDispatch,
  reserveRefreshRun,
} from '../db/repository'
import { readRegistrySnapshot, type RegistrySnapshot } from '../db/registry-repository'
import type { RefreshQueueOutboxRow, RefreshSource } from '../db/types'
import { boardConfigFromApprovedEmployer } from './fetch-board'
import type { RefreshQueueMessage } from './message'

export const REFRESH_QUEUE_BATCH_SIZE = 100
export const MAX_APPROVED_EMPLOYER_COUNT = 300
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
  readRegistrySnapshot?: typeof readRegistrySnapshot
}

function isCurrentApprovedBoard(
  row: RefreshQueueOutboxRow,
  employer: RegistrySnapshot['employers'][number],
): boolean {
  const config = boardConfigFromApprovedEmployer(employer)
  const identity = getBoardIdentity(config)
  return row.provider === config.provider && row.boardId === identity.boardId
}

async function cancelIfRegistryDrift(
  db: D1Database,
  runId: string,
  now: string,
): Promise<boolean> {
  const status = await readRefreshRunRegistryStatus(db, runId)
  if (status === null || status.current) return false
  if (status.state === 'queued' || status.state === 'running' || status.state === 'finalizing') {
    const cancellation = await cancelRefreshRunForRegistryDrift(db, runId, now)
    if (cancellation.status === 'missing') {
      throw new Error(`Stale refresh run disappeared during cancellation: ${runId}`)
    }
  }
  return true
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
  approvedRegistry: RegistrySnapshot,
  options: StartRefreshRunOptions,
): Promise<number | null | 'registry-drift' | 'snapshot-stale'> {
  const dispatchNow = options.now ?? new Date().toISOString()
  const leaseMilliseconds = options.dispatchLeaseMilliseconds ?? REFRESH_DISPATCH_LEASE_MS
  const runStatus = await readRefreshRunRegistryStatus(environment.DB, runId)
  if (runStatus !== null && !runStatus.current) {
    await cancelRefreshRunForRegistryDrift(environment.DB, runId, dispatchNow)
    return 'registry-drift'
  }
  const claim = await claimRefreshRunDispatch(
    environment.DB,
    runId,
    dispatchNow,
    leaseMilliseconds,
    options.createDispatchToken,
  )
  if (claim === null) {
    return (await cancelIfRegistryDrift(environment.DB, runId, dispatchNow))
      ? 'registry-drift'
      : null
  }

  const employers = new Map(
    approvedRegistry.employers.map((employer) => [employer.id, employer]),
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
          if (await cancelIfRegistryDrift(environment.DB, runId, dispatchNow)) {
            return 'registry-drift'
          }
          throw new Error(`Lost refresh dispatch claim for run ${runId}`)
        }
        return queuedCount
      }

      const hasRegistryDrift = rows.some((row) => {
        const employer = employers.get(row.companyId)
        return employer === undefined || !isCurrentApprovedBoard(row, employer)
      })
      if (hasRegistryDrift) {
        if (await cancelIfRegistryDrift(environment.DB, runId, dispatchNow)) {
          return 'registry-drift'
        }
        const released = await releaseRefreshRunDispatch(environment.DB, runId, claim.token)
        if (!released) throw new Error(`Lost refresh dispatch claim for run ${runId}`)
        return 'snapshot-stale'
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
      if (!marked) {
        if (await cancelIfRegistryDrift(environment.DB, runId, dispatchNow)) {
          return 'registry-drift'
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
  const durableSource: RefreshSource = source === 'places-selection' ? 'scheduled' : source
  const loadRegistry = options.readRegistrySnapshot ?? readRegistrySnapshot
  let approvedRegistry = await loadRegistry(environment.DB)
  for (let replacements = 0; ; replacements += 1) {
    assertApprovedEmployerCount(approvedRegistry.employers.length)
    if (approvedRegistry.employers.length === 0) {
      return { status: 'empty-registry', queuedCount: 0 }
    }

    let reservation
    try {
      reservation = await reserveRefreshRun(
        environment.DB,
        durableSource,
        approvedRegistry.employers,
        options.now,
        options.createId,
        approvedRegistry.version,
      )
    } catch (error) {
      if (
        error instanceof RegistrySnapshotChangedError &&
        replacements < MAX_REGISTRY_DRIFT_REPLACEMENTS
      ) {
        approvedRegistry = await loadRegistry(environment.DB)
        continue
      }
      throw error
    }
    const run = reservation.run
    if (run.registryVersion !== approvedRegistry.version) {
      await cancelIfRegistryDrift(
        environment.DB,
        run.id,
        options.now ?? new Date().toISOString(),
      )
      if (replacements >= MAX_REGISTRY_DRIFT_REPLACEMENTS) {
        throw new Error('Approved employer registry changed repeatedly during refresh dispatch')
      }
      approvedRegistry = await loadRegistry(environment.DB)
      continue
    }
    const queuedCount = await dispatchRefreshRun(environment, run.id, approvedRegistry, options)
    if (queuedCount === 'registry-drift' || queuedCount === 'snapshot-stale') {
      if (replacements >= MAX_REGISTRY_DRIFT_REPLACEMENTS) {
        throw new Error('Approved employer registry changed repeatedly during refresh dispatch')
      }
      approvedRegistry = await loadRegistry(environment.DB)
      continue
    }
    if (queuedCount === null || queuedCount === 0) {
      return { status: 'reused', runId: run.id, queuedCount: 0 }
    }
    return { status: 'queued', runId: run.id, queuedCount }
  }
}
