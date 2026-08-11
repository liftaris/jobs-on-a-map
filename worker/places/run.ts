import { lookupCompanyPlace } from './client'
import type {
  PlaceClassificationTarget,
  PlacesLookupResult,
  PlacesProviderErrorCode,
  PlacesQueryVariant,
} from './contracts'
import {
  completePlaceRunWithSelection,
  completePlaceRunWithoutSelection,
  failPlaceRun,
  reserveNextPlaceRun,
  type CompletePlaceRunResult,
  type PlaceRun,
} from './repository'
import {
  startRefreshRun,
  type RefreshRunEnvironment,
  type StartRefreshRunResult,
} from '../refresh/run'

const COMPANY_NAME_MAX_LENGTH = 255
const COMPANY_DOMAIN_MAX_LENGTH = 253
const COMPANY_DOMAIN_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const IPV4_LITERAL = /^(?:[0-9]{1,3}\.){3}[0-9]{1,3}$/
const APP_ERROR_CODE = 'places-run-error' as const
const TARGET_UNAVAILABLE_CODE = 'places-target-unavailable' as const
const PROVIDER_ERROR_CODES = new Set<PlacesProviderErrorCode>([
  'timeout',
  'response-too-large',
  'rate-limited',
  'authentication',
  'server-error',
  'malformed-response',
  'network-error',
])

export type RunNextPlaceLookupEnvironment = RefreshRunEnvironment & {
  GOOGLE_PLACES_API_KEY?: string
}

export type PlaceLookupTargetReader = (
  db: D1Database,
  companyId: string,
) => Promise<PlaceClassificationTarget | null>

export type PlaceRunOperations = {
  reserve: typeof reserveNextPlaceRun
  readTarget: PlaceLookupTargetReader
  completeWithSelection: typeof completePlaceRunWithSelection
  completeWithoutSelection: typeof completePlaceRunWithoutSelection
  fail: typeof failPlaceRun
}

type RunLogEvent = {
  event: 'places-run-error'
  status: 'failed'
  code: typeof APP_ERROR_CODE
  runId?: string
  companyId?: string
}

type RunLogger = {
  info(event: RunLogEvent): void
  error(event: RunLogEvent): void
}

type RunNextPlaceLookupOptions = {
  repository?: PlaceRunOperations
  lookup?: typeof lookupCompanyPlace
  now?: () => string
  createId?: () => string
  logger?: RunLogger
  startRefresh?: typeof startRefreshRun
}

type SettledResult = {
  status: 'stale' | 'not-completed'
  runId: string
  companyId: string
  attempts?: number
}

type SettlementMetadata = {
  queryVariant: PlacesQueryVariant
  attempts: number
}

export type RunNextPlaceLookupResult =
  | { status: 'disabled' }
  | { status: 'idle' }
  | {
      status: 'selected'
      runId: string
      companyId: string
      attempts: number
      refreshStatus: StartRefreshRunResult['status']
    }
  | { status: 'no-selection'; runId: string; companyId: string; attempts: number }
  | SettledResult
  | {
      status: 'failed'
      runId?: string
      companyId?: string
      attempts?: number
      code: PlacesProviderErrorCode | typeof APP_ERROR_CODE | typeof TARGET_UNAVAILABLE_CODE
    }

const defaultLogger: RunLogger = {
  info(event) {
    console.info(JSON.stringify(event))
  },
  error(event) {
    console.error(JSON.stringify(event))
  },
}

function boundedString(value: unknown, maximum: number): string {
  if (typeof value !== 'string') throw new Error('Expected a string')
  const trimmed = value.trim()
  if (trimmed.length === 0 || trimmed.length > maximum) {
    throw new Error('Expected a bounded non-empty string')
  }
  return trimmed
}

function checkedCompanyDomain(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Expected a canonical company domain')
  if (
    value.length === 0 ||
    value.length > COMPANY_DOMAIN_MAX_LENGTH ||
    value !== value.trim() ||
    value !== value.toLowerCase()
  ) {
    throw new Error('Expected a canonical company domain')
  }

  const labels = value.split('.')
  if (labels.length < 2 || labels.some((label) => !COMPANY_DOMAIN_LABEL.test(label))) {
    throw new Error('Expected a canonical company domain')
  }
  let normalizedHostname: string
  try {
    normalizedHostname = new URL(`http://${value}`).hostname
  } catch {
    throw new Error('Expected a canonical company domain')
  }
  if (
    value === 'localhost' ||
    IPV4_LITERAL.test(normalizedHostname) ||
    (IPV4_LITERAL.test(value) &&
      labels.every((label) => Number.parseInt(label, 10) <= 255))
  ) {
    throw new Error('Expected a canonical company domain')
  }
  return value
}

function checkedTarget(target: PlaceClassificationTarget): PlaceClassificationTarget {
  return {
    companyName: boundedString(target.companyName, COMPANY_NAME_MAX_LENGTH),
    companyDomain: checkedCompanyDomain(target.companyDomain),
  }
}

async function readCurrentPlaceTarget(
  db: D1Database,
  companyId: string,
): Promise<PlaceClassificationTarget | null> {
  const row = await db
    .prepare(
      `SELECT company_name, company_domain
       FROM registry_employers
       WHERE company_id = ?`,
    )
    .bind(companyId)
    .first<Record<string, unknown>>()
  if (row === null) return null
  return {
    companyName: boundedString(row.company_name, COMPANY_NAME_MAX_LENGTH),
    companyDomain: checkedCompanyDomain(row.company_domain),
  }
}

const defaultRepository: PlaceRunOperations = {
  reserve: reserveNextPlaceRun,
  readTarget: readCurrentPlaceTarget,
  completeWithSelection: completePlaceRunWithSelection,
  completeWithoutSelection: completePlaceRunWithoutSelection,
  fail: failPlaceRun,
}

function isProviderErrorCode(value: unknown): value is PlacesProviderErrorCode {
  return typeof value === 'string' && PROVIDER_ERROR_CODES.has(value as PlacesProviderErrorCode)
}

function queryVariantForFailedAttempt(attempts: number): PlacesQueryVariant {
  if (attempts === 1) return 'office'
  if (attempts === 2) return 'corporate-office'
  throw new Error('Unexpected Places attempt count')
}

function settlementMetadata(result: PlacesLookupResult): SettlementMetadata {
  return result.status === 'failed'
    ? { queryVariant: queryVariantForFailedAttempt(result.attempts), attempts: result.attempts }
    : { queryVariant: result.queryVariant, attempts: result.attempts }
}

function settledResult(
  completion: CompletePlaceRunResult,
  run: PlaceRun,
  attempts?: number,
): SettledResult {
  return {
    status: completion.status === 'stale' ? 'stale' : 'not-completed',
    runId: run.id,
    companyId: run.companyId,
    ...(attempts === undefined ? {} : { attempts }),
  }
}

function safeLog(logger: RunLogger, event: RunLogEvent): void {
  try {
    logger.error(event)
  } catch {
    // Logging is best-effort and must not change lease settlement behavior.
  }
}

async function bestEffortFail(
  repository: PlaceRunOperations,
  environment: RunNextPlaceLookupEnvironment,
  runId: string,
  now: string,
  metadata: SettlementMetadata,
): Promise<void> {
  try {
    await repository.fail(
      environment.DB,
      runId,
      APP_ERROR_CODE,
      now,
      metadata.queryVariant,
      metadata.attempts,
    )
  } catch {
    // Preserve the sanitized result even when D1 itself is unavailable.
  }
}

async function settleUnavailableTarget(
  repository: PlaceRunOperations,
  environment: RunNextPlaceLookupEnvironment,
  run: PlaceRun,
  now: string,
): Promise<RunNextPlaceLookupResult> {
  const completion = await repository.fail(
    environment.DB,
    run.id,
    TARGET_UNAVAILABLE_CODE,
    now,
    'office',
    1,
  )
  if (completion.status !== 'failed') return settledResult(completion, run)
  return {
    status: 'failed',
    runId: run.id,
    companyId: run.companyId,
    code: TARGET_UNAVAILABLE_CODE,
  }
}

async function settleLookupResult(
  result: PlacesLookupResult,
  repository: PlaceRunOperations,
  environment: RunNextPlaceLookupEnvironment,
  run: PlaceRun,
  now: string,
  startRefresh: typeof startRefreshRun,
): Promise<RunNextPlaceLookupResult> {
  if (result.status === 'selected') {
    const completion = await repository.completeWithSelection(
      environment.DB,
      run.id,
      result.placeId,
      now,
      result.queryVariant,
      result.attempts,
    )
    if (completion.status !== 'selected') {
      return settledResult(completion, run, result.attempts)
    }
    const refresh = await startRefresh(environment, 'places-selection')
    return {
      status: 'selected',
      runId: run.id,
      companyId: run.companyId,
      attempts: result.attempts,
      refreshStatus: refresh.status,
    }
  }

  if (result.status === 'no-change') {
    const completion = await repository.completeWithoutSelection(
      environment.DB,
      run.id,
      now,
      result.queryVariant,
      result.attempts,
    )
    if (completion.status !== 'completed') {
      return settledResult(completion, run, result.attempts)
    }
    return {
      status: 'no-selection',
      runId: run.id,
      companyId: run.companyId,
      attempts: result.attempts,
    }
  }

  if (!isProviderErrorCode(result.code)) throw new Error('Unexpected Places provider code')
  const queryVariant = queryVariantForFailedAttempt(result.attempts)
  const completion = await repository.fail(
    environment.DB,
    run.id,
    result.code,
    now,
    queryVariant,
    result.attempts,
  )
  if (completion.status !== 'failed') return settledResult(completion, run, result.attempts)
  return {
    status: 'failed',
    runId: run.id,
    companyId: run.companyId,
    attempts: result.attempts,
    code: result.code,
  }
}

export async function runNextPlaceLookup(
  environment: RunNextPlaceLookupEnvironment,
  options: RunNextPlaceLookupOptions = {},
): Promise<RunNextPlaceLookupResult> {
  const apiKey =
    typeof environment.GOOGLE_PLACES_API_KEY === 'string'
      ? environment.GOOGLE_PLACES_API_KEY.trim()
      : ''
  if (apiKey.length === 0) return { status: 'disabled' }

  const repository = options.repository ?? defaultRepository
  const lookup = options.lookup ?? lookupCompanyPlace
  const nowProvider = options.now ?? (() => new Date().toISOString())
  const createId = options.createId ?? (() => crypto.randomUUID())
  const logger = options.logger ?? defaultLogger
  const startRefresh = options.startRefresh ?? startRefreshRun
  let run: PlaceRun | undefined
  let pendingRunId: string | undefined
  let now: string | undefined
  let latestSettlementMetadata: SettlementMetadata = { queryVariant: 'office', attempts: 1 }

  try {
    now = nowProvider()
    const generatedRunId = createId()
    pendingRunId = generatedRunId
    const reservation = await repository.reserve(
      environment.DB,
      'scheduled',
      now,
      () => generatedRunId,
    )
    if (reservation.status !== 'reserved') return { status: 'idle' }
    run = reservation.run

    const currentTarget = await repository.readTarget(environment.DB, run.companyId)
    if (currentTarget === null) {
      return await settleUnavailableTarget(repository, environment, run, now)
    }
    const target = checkedTarget(currentTarget)
    const result = await lookup({ apiKey, ...target })
    latestSettlementMetadata = settlementMetadata(result)
    return await settleLookupResult(
      result,
      repository,
      environment,
      run,
      now,
      startRefresh,
    )
  } catch {
    const failedRunId = run?.id ?? pendingRunId
    if (failedRunId !== undefined && now !== undefined) {
      await bestEffortFail(repository, environment, failedRunId, now, latestSettlementMetadata)
    }
    const event: RunLogEvent = {
      event: 'places-run-error',
      status: 'failed',
      code: APP_ERROR_CODE,
      ...(failedRunId === undefined ? {} : { runId: failedRunId }),
      ...(run === undefined ? {} : { companyId: run.companyId }),
    }
    safeLog(logger, event)
    return {
      status: 'failed',
      ...(failedRunId === undefined ? {} : { runId: failedRunId }),
      ...(run === undefined ? {} : { companyId: run.companyId }),
      code: APP_ERROR_CODE,
    }
  }
}

type ScheduledLogger = {
  info(message: string): void
  error(message: string): void
}

type ScheduledDependencies = {
  startRefresh?: typeof startRefreshRun
  runPlaces?: typeof runNextPlaceLookup
  logger?: ScheduledLogger
}

const scheduledConsoleLogger: ScheduledLogger = {
  info(message) {
    console.info(message)
  },
  error(message) {
    console.error(message)
  },
}

function writeScheduledLog(
  logger: ScheduledLogger,
  level: 'info' | 'error',
  event: Record<string, unknown>,
): void {
  try {
    logger[level](JSON.stringify(event))
  } catch {
    // Logging must not couple independently scheduled work.
  }
}

function logRefreshResult(logger: ScheduledLogger, result: StartRefreshRunResult): void {
  writeScheduledLog(logger, 'info', {
    event: 'refresh-run-scheduled',
    status: result.status,
    queuedCount: result.queuedCount,
    ...('runId' in result ? { runId: result.runId } : {}),
  })
}

function logPlacesResult(logger: ScheduledLogger, result: RunNextPlaceLookupResult): void {
  writeScheduledLog(logger, 'info', {
    event: 'places-lookup-scheduled',
    status: result.status,
    ...('runId' in result && result.runId !== undefined ? { runId: result.runId } : {}),
    ...('companyId' in result && result.companyId !== undefined
      ? { companyId: result.companyId }
      : {}),
    ...('attempts' in result && result.attempts !== undefined ? { attempts: result.attempts } : {}),
    ...('code' in result ? { code: result.code } : {}),
    ...('refreshStatus' in result ? { refreshStatus: result.refreshStatus } : {}),
  })
}

export function scheduleRefreshAndPlaces(
  environment: Env,
  context: ExecutionContext,
  dependencies: ScheduledDependencies = {},
): void {
  const logger = dependencies.logger ?? scheduledConsoleLogger
  const startRefresh = dependencies.startRefresh ?? startRefreshRun
  const runPlaces = dependencies.runPlaces ?? runNextPlaceLookup

  const refreshPromise = Promise.resolve()
    .then(() => startRefresh(environment, 'scheduled'))
    .then((result) => logRefreshResult(logger, result))
    .catch(() => {
      writeScheduledLog(logger, 'error', {
        event: 'refresh-run-scheduled',
        status: 'failed',
        code: 'refresh-run-error',
      })
    })
  const placesPromise = Promise.resolve()
    .then(() => runPlaces(environment))
    .then((result) => logPlacesResult(logger, result))
    .catch(() => {
      writeScheduledLog(logger, 'error', {
        event: 'places-lookup-scheduled',
        status: 'failed',
        code: 'places-schedule-error',
      })
    })

  context.waitUntil(Promise.all([refreshPromise, placesPromise]).then(() => undefined))
}
