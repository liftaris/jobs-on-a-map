
import {
  applyFailedBoard,
  applySuccessfulBoard,
  cancelRefreshRunForSourceDrift,
  claimBoardRunForConsumer,
  claimRunFinalization,
  readRefreshRunSourceStatus,
  readRefreshRunState,
  refreshRunHasBoard,
  releaseBoardRunClaim,
} from '../db/repository'
import type { RefreshRunState } from '../db/types'
import { getSourceSnapshotCompany } from '../db/source-snapshot-repository'
import {
  BoardOperationFailure,
  fetchCompanySourceBoard,
  type FetchBoard,
  type OperationScheduler,
} from './fetch-board'
import {
  parseRefreshQueueMessage,
  type RefreshQueueMessage,
} from './message'
import type { JsonField } from '../../src/data/types'

export type RefreshMessageHandle = {
  readonly id: string
  readonly body: JsonField
  ack(): void
  retry(options?: QueueRetryOptions): void
}

export type PublishFinalizedRun = (runId: string) => Promise<void>
export type ResumeTerminalRun = (runId: string) => Promise<void>

type StructuredLogger = {
  info(record: string): void
  error(record: string): void
}

type InternalErrorLogFields = {
  errorName: string
  errorMessage: string
}

type RefreshRepository = {
  claimBoardRunForConsumer: typeof claimBoardRunForConsumer
  cancelRefreshRunForSourceDrift: typeof cancelRefreshRunForSourceDrift
  applySuccessfulBoard: typeof applySuccessfulBoard
  applyFailedBoard: typeof applyFailedBoard
  releaseBoardRunClaim: typeof releaseBoardRunClaim
  claimRunFinalization: typeof claimRunFinalization
  readRefreshRunSourceStatus: typeof readRefreshRunSourceStatus
  readRefreshRunState: typeof readRefreshRunState
  refreshRunHasBoard: typeof refreshRunHasBoard
}

export type RefreshConsumerDependencies = {
  getEmployer?: typeof getSourceSnapshotCompany
  fetchBoard?: FetchBoard
  scheduler?: OperationScheduler
  now?: () => string
  signal?: AbortSignal
  publishFinalizedRun?: PublishFinalizedRun
  resumeTerminalRun?: ResumeTerminalRun
  logger?: StructuredLogger
  repository?: Partial<RefreshRepository>
}

type RefreshConsumerEnvironment = {
  DB: D1Database
}

const defaultRepository: RefreshRepository = {
  claimBoardRunForConsumer,
  cancelRefreshRunForSourceDrift,
  applySuccessfulBoard,
  applyFailedBoard,
  releaseBoardRunClaim,
  claimRunFinalization,
  readRefreshRunSourceStatus,
  readRefreshRunState,
  refreshRunHasBoard,
}

const defaultLogger: StructuredLogger = {
  info(record) {
    console.info(record)
  },
  error(record) {
    console.error(record)
  },
}

function log(
  logger: StructuredLogger,
  level: 'info' | 'error',
  record: Record<string, string | number | boolean>,
): void {
  logger[level](JSON.stringify(record))
}

function internalErrorFields(error: Error): InternalErrorLogFields {
  const normalized = error instanceof Error ? error : new Error('Unknown internal error')
  return {
    errorName: normalized.name.slice(0, 80),
    errorMessage: normalized.message
      .replace(/https?:\/\/\S+/gi, '[redacted-url]')
      .replace(/(token|key|secret|password)=[^\s&]+/gi, '$1=[redacted]')
      .slice(0, 300),
  }
}


type FinalizationResult = {
  wonFinalization: boolean
  runState: RefreshRunState | null
}

async function finalizeIfReady(
  db: D1Database,
  runId: string,
  now: string,
  publishFinalizedRun: PublishFinalizedRun | undefined,
  repository: RefreshRepository,
): Promise<FinalizationResult> {
  if (publishFinalizedRun === undefined) {
    return {
      wonFinalization: false,
      runState: await repository.readRefreshRunState(db, runId),
    }
  }

  const wonFinalization = await repository.claimRunFinalization(db, runId, now)
  if (wonFinalization) {
    await publishFinalizedRun(runId)
    return { wonFinalization, runState: null }
  }

  const state = await repository.readRefreshRunState(db, runId)
  if (state === 'running') {
    const source = await repository.readRefreshRunSourceStatus(db, runId)
    if (source !== null && !source.current) {
      const cancelled = await repository.cancelRefreshRunForSourceDrift(db, runId, now)
      if (cancelled.status === 'missing') {
        throw new Error(`Stale refresh run disappeared during cancellation: ${runId}`)
      }
      return { wonFinalization, runState: 'failed' }
    }
  }
  if (state === 'finalizing') {
    // Re-entering a finalizing run lets Queue retry resume an interrupted
    // idempotent publisher instead of stranding the run after the claim.
    await publishFinalizedRun(runId)
    return { wonFinalization, runState: null }
  }
  return { wonFinalization, runState: state }
}

function runtimeSignal(injected: AbortSignal | undefined): AbortSignal {
  return injected ?? new AbortController().signal
}

function now(injected: (() => string) | undefined): string {
  return injected?.() ?? new Date().toISOString()
}

function retryDelaySeconds(leaseExpiresAt: string, currentTime: string): number {
  return Math.max(1, Math.ceil((Date.parse(leaseExpiresAt) - Date.parse(currentTime)) / 1_000))
}

async function finishTerminalMessage(
  message: RefreshMessageHandle,
  environment: RefreshConsumerEnvironment,
  queueMessage: RefreshQueueMessage,
  dependencies: RefreshConsumerDependencies,
  repository: RefreshRepository,
  logger: StructuredLogger,
  status: 'succeeded' | 'failed' | 'duplicate',
): Promise<void> {
  const finalization = await finalizeIfReady(
    environment.DB,
    queueMessage.runId,
    now(dependencies.now),
    dependencies.publishFinalizedRun,
    repository,
  )
  if (
    dependencies.resumeTerminalRun !== undefined &&
    (finalization.runState === 'completed' || finalization.runState === 'partial')
  ) {
    await dependencies.resumeTerminalRun(queueMessage.runId)
  }
  message.ack()
  log(logger, 'info', {
    event: 'refresh-message-terminal',
    messageId: message.id,
    runId: queueMessage.runId,
    companyId: queueMessage.companyId,
    status,
    wonFinalization: finalization.wonFinalization,
  })
}

async function finishSourceDriftMessage(
  message: RefreshMessageHandle,
  environment: RefreshConsumerEnvironment,
  queueMessage: RefreshQueueMessage,
  dependencies: RefreshConsumerDependencies,
  repository: RefreshRepository,
  logger: StructuredLogger,
): Promise<void> {
  const cancellation = await repository.cancelRefreshRunForSourceDrift(
    environment.DB,
    queueMessage.runId,
    now(dependencies.now),
  )
  if (cancellation.status === 'terminal') {
    await finishTerminalMessage(
      message,
      environment,
      queueMessage,
      dependencies,
      repository,
      logger,
      'duplicate',
    )
    return
  }

  message.ack()
  log(logger, 'info', {
    event: 'refresh-message-source-drift',
    messageId: message.id,
    runId: queueMessage.runId,
    companyId: queueMessage.companyId,
    status: cancellation.status,
  })
}

async function finishIfSourceStale(
  message: RefreshMessageHandle,
  environment: RefreshConsumerEnvironment,
  queueMessage: RefreshQueueMessage,
  dependencies: RefreshConsumerDependencies,
  repository: RefreshRepository,
  logger: StructuredLogger,
): Promise<boolean> {
  const status = await repository.readRefreshRunSourceStatus(
    environment.DB,
    queueMessage.runId,
  )
  if (status === null || status.current) return false
  await finishSourceDriftMessage(
    message,
    environment,
    queueMessage,
    dependencies,
    repository,
    logger,
  )
  return true
}

export async function consumeRefreshMessage(
  message: RefreshMessageHandle,
  environment: RefreshConsumerEnvironment,
  dependencies: RefreshConsumerDependencies,
): Promise<void> {
  const logger = dependencies.logger ?? defaultLogger
  const repository = { ...defaultRepository, ...dependencies.repository }
  let claim: { token: string; leaseExpiresAt: string } | null = null
  let queueMessage: RefreshQueueMessage
  try {
    queueMessage = parseRefreshQueueMessage(message.body)
  } catch {
    message.ack()
    log(logger, 'info', {
      event: 'refresh-message-poison',
      messageId: message.id,
      status: 'invalid-message',
    })
    return
  }

  try {
    const employer = await (dependencies.getEmployer ?? getSourceSnapshotCompany)(
      environment.DB,
      queueMessage.companyId,
    )
    if (employer === null) {
      const reserved = await repository.refreshRunHasBoard(
        environment.DB,
        queueMessage.runId,
        queueMessage.companyId,
      )
      if (!reserved) {
        message.ack()
        log(logger, 'info', {
          event: 'refresh-message-poison',
          messageId: message.id,
          runId: queueMessage.runId,
          companyId: queueMessage.companyId,
          status: 'unknown-employer',
        })
        return
      }
      await finishSourceDriftMessage(
        message,
        environment,
        queueMessage,
        dependencies,
        repository,
        logger,
      )
      return
    }

    const claimTime = now(dependencies.now)
    const claimOutcome = await repository.claimBoardRunForConsumer(
      environment.DB,
      queueMessage.runId,
      employer,
      claimTime,
    )
    if (claimOutcome.status === 'busy') {
      message.retry({
        delaySeconds: retryDelaySeconds(claimOutcome.leaseExpiresAt, claimTime),
      })
      log(logger, 'info', {
        event: 'refresh-message-busy',
        messageId: message.id,
        runId: queueMessage.runId,
        companyId: queueMessage.companyId,
        status: 'lease-active',
      })
      return
    }
    if (claimOutcome.status === 'source-drift') {
      await finishSourceDriftMessage(
        message,
        environment,
        queueMessage,
        dependencies,
        repository,
        logger,
      )
      return
    }
    if (claimOutcome.status === 'missing') {
      message.ack()
      log(logger, 'info', {
        event: 'refresh-message-poison',
        messageId: message.id,
        runId: queueMessage.runId,
        companyId: queueMessage.companyId,
        status: 'unknown-board-run',
      })
      return
    }
    if (claimOutcome.status === 'terminal') {
      await finishTerminalMessage(
        message,
        environment,
        queueMessage,
        dependencies,
        repository,
        logger,
        'duplicate',
      )
      return
    }
    claim = claimOutcome

    try {
      const result = await fetchCompanySourceBoard(employer, runtimeSignal(dependencies.signal), {
        fetchBoard: dependencies.fetchBoard,
        scheduler: dependencies.scheduler,
      })
      const applied = await repository.applySuccessfulBoard(
        environment.DB,
        queueMessage.runId,
        employer,
        result.snapshot,
        result.classifiedJobs,
        claim.token,
        now(dependencies.now),
      )
      if (!applied) {
        if (
          await finishIfSourceStale(
            message,
            environment,
            queueMessage,
            dependencies,
            repository,
            logger,
          )
        ) {
          return
        }
        await finishTerminalMessage(
          message,
          environment,
          queueMessage,
          dependencies,
          repository,
          logger,
          'duplicate',
        )
        return
      }
      await finishTerminalMessage(
        message,
        environment,
        queueMessage,
        dependencies,
        repository,
        logger,
        'succeeded',
      )
    } catch (error) {
      if (!(error instanceof BoardOperationFailure)) throw error

      const applied = await repository.applyFailedBoard(
        environment.DB,
        queueMessage.runId,
        employer,
        error.boardError,
        claim.token,
        now(dependencies.now),
      )
      if (!applied) {
        if (
          await finishIfSourceStale(
            message,
            environment,
            queueMessage,
            dependencies,
            repository,
            logger,
          )
        ) {
          return
        }
        await finishTerminalMessage(
          message,
          environment,
          queueMessage,
          dependencies,
          repository,
          logger,
          'duplicate',
        )
        return
      }
      await finishTerminalMessage(
        message,
        environment,
        queueMessage,
        dependencies,
        repository,
        logger,
        'failed',
      )
    }
  } catch (cause) {
    const error = cause instanceof Error ? cause : new Error('Unknown internal error', { cause })
    let claimReleased = false
    let delayedRetry = false
    if (claim !== null) {
      try {
        claimReleased = await repository.releaseBoardRunClaim(
          environment.DB,
          queueMessage.runId,
          queueMessage.companyId,
          claim.token,
        )
      } catch {
        delayedRetry = true
      }
    }
    if (delayedRetry && claim !== null) {
      message.retry({
        delaySeconds: retryDelaySeconds(claim.leaseExpiresAt, now(dependencies.now)),
      })
    } else {
      message.retry()
    }
    log(logger, 'error', {
      event: 'refresh-message-retry',
      messageId: message.id,
      runId: queueMessage.runId,
      companyId: queueMessage.companyId,
      status: 'internal-error',
      claimReleased,
      delayedRetry,
      ...internalErrorFields(error),
    })
  }
}

export async function consumeRefreshBatch(
  batch: MessageBatch<RefreshQueueMessage>,
  environment: RefreshConsumerEnvironment,
  dependencies: RefreshConsumerDependencies,
): Promise<void> {
  for (const message of batch.messages) {
    await consumeRefreshMessage(message, environment, dependencies)
  }
}
