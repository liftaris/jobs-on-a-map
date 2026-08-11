
import {
  applyFailedBoard,
  applySuccessfulBoard,
  BOARD_RUN_LEASE_MS,
  claimBoardRun,
  claimRunFinalization,
  readRefreshRunState,
  releaseBoardRunClaim,
} from '../db/repository'
import type { RefreshRunState } from '../db/types'
import { getRegistryEmployer } from '../db/registry-repository'
import {
  BoardOperationFailure,
  fetchApprovedBoard,
  type FetchBoard,
  type OperationScheduler,
} from './fetch-board'
import { parseRefreshQueueMessage, type RefreshQueueMessage } from './message'

export type RefreshMessageHandle = {
  readonly id: string
  readonly body: unknown
  ack(): void
  retry(options?: QueueRetryOptions): void
}

export type PublishFinalizedRun = (runId: string) => Promise<void>
export type ResumeTerminalRun = (runId: string) => Promise<void>

type StructuredLogger = {
  info(record: string): void
  error(record: string): void
}

type RefreshRepository = {
  claimBoardRun: typeof claimBoardRun
  applySuccessfulBoard: typeof applySuccessfulBoard
  applyFailedBoard: typeof applyFailedBoard
  releaseBoardRunClaim: typeof releaseBoardRunClaim
  claimRunFinalization: typeof claimRunFinalization
  readRefreshRunState: typeof readRefreshRunState
}

export type RefreshConsumerDependencies = {
  getEmployer?: typeof getRegistryEmployer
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
  claimBoardRun,
  applySuccessfulBoard,
  applyFailedBoard,
  releaseBoardRunClaim,
  claimRunFinalization,
  readRefreshRunState,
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

function internalErrorFields(error: unknown): { errorName: string; errorMessage: string } {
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

export async function consumeRefreshMessage(
  message: RefreshMessageHandle,
  environment: RefreshConsumerEnvironment,
  dependencies: RefreshConsumerDependencies,
): Promise<void> {
  const logger = dependencies.logger ?? defaultLogger
  const repository = { ...defaultRepository, ...dependencies.repository }
  let claim: Awaited<ReturnType<typeof claimBoardRun>> = null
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
    const employer = await (dependencies.getEmployer ?? getRegistryEmployer)(
      environment.DB,
      queueMessage.companyId,
    )
    if (employer === null) {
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

    claim = await repository.claimBoardRun(
      environment.DB,
      queueMessage.runId,
      queueMessage.companyId,
      now(dependencies.now),
    )
    if (claim === null) {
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

    try {
      const result = await fetchApprovedBoard(employer, runtimeSignal(dependencies.signal), {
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
  } catch (error) {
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
    if (delayedRetry) {
      message.retry({ delaySeconds: Math.ceil(BOARD_RUN_LEASE_MS / 1_000) })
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
