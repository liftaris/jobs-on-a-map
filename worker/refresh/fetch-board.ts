import {
  fetchBoard as fetchNormalizedBoard,
  getBoardIdentity,
} from '../../src/data/job-boards/adapters'
import { classifyNycLocation } from '../../src/data/job-boards/location'
import type { BoardSnapshot } from '../../src/data/job-boards/types'
import { assertBoardSnapshot } from '../../src/data/job-boards/validation'
import { classifyRole } from '../../src/data/roles/classifier'
import type { BoardConfig, Company, CompanyOffice, CompanyOfficeAddress } from '../../src/data/types'
import type { LocationOverride } from '../../src/data/company-seed/types'
import type { ClassifiedJob, CompanySourceSnapshot, SanitizedBoardError } from '../db/types'

export const BOARD_OPERATION_DEADLINE_MS = 15_000
export const LEVER_PACING_MS = 1_000

type DeadlineHandle = ReturnType<typeof setTimeout>

export type OperationScheduler = {
  wait(milliseconds: number, signal: AbortSignal): Promise<void>
  setDeadline(callback: () => void, milliseconds: number): DeadlineHandle
  clearDeadline(handle: DeadlineHandle): void
}

export type FetchBoard = (
  config: BoardConfig,
  company: Company,
  signal: AbortSignal,
  locationOverrides?: readonly LocationOverride[],
) => Promise<BoardSnapshot>

export type FetchedCompanySourceBoard = {
  snapshot: BoardSnapshot
  classifiedJobs: ClassifiedJob[]
}

export class BoardOperationFailure extends Error {
  readonly boardError: SanitizedBoardError

  constructor(boardError: SanitizedBoardError) {
    super(boardError.message)
    this.name = 'BoardOperationFailure'
    this.boardError = boardError
  }
}

export class RefreshOperationInterrupted extends Error {
  constructor() {
    super('Refresh operation interrupted')
    this.name = 'RefreshOperationInterrupted'
  }
}

const defaultScheduler: OperationScheduler = {
  wait(milliseconds, signal) {
    return scheduler.wait(milliseconds, { signal })
  },
  setDeadline(callback, milliseconds) {
    return setTimeout(callback, milliseconds)
  },
  clearDeadline(handle) {
    clearTimeout(handle)
  },
}

export function companyFromCompanySourceSnapshot(employer: CompanySourceSnapshot): Company {
  const anchor = employer.anchor
  return {
    id: employer.id,
    name: employer.name,
    domain: employer.domain,
    logoPath: employer.logo?.path,
    location: anchor === undefined
      ? { state: 'unanchored' }
      : hasPlacement(anchor)
        ? { state: 'anchored', office: anchor }
        : { state: 'unanchored', office: anchor },
  }
}

function hasPlacement(anchor: CompanyOfficeAddress): anchor is CompanyOffice {
  return 'borough' in anchor && 'latitude' in anchor && 'longitude' in anchor
}

export function boardConfigFromCompanySourceSnapshot(employer: CompanySourceSnapshot): BoardConfig {
  switch (employer.board.provider) {
    case 'greenhouse':
      return { provider: 'greenhouse', boardToken: employer.board.boardToken }
    case 'ashby':
      return { provider: 'ashby', boardName: employer.board.boardName }
    case 'lever':
      return { provider: 'lever', site: employer.board.site }
  }
}

export function providerJobIdFromNormalizedJobId(jobId: string, cacheKey: string): string {
  const prefix = `${cacheKey}:`
  if (!jobId.startsWith(prefix) || jobId.length === prefix.length) {
    throw new Error('Normalized job id does not match its board cache key')
  }
  return jobId.slice(prefix.length)
}

function normalizeAndClassify(
  employer: CompanySourceSnapshot,
  config: BoardConfig,
  value: BoardSnapshot,
): FetchedCompanySourceBoard {
  const snapshot = assertBoardSnapshot(value)
  const identity = getBoardIdentity(config)
  if (
    snapshot.companyId !== employer.id ||
    snapshot.provider !== config.provider ||
    snapshot.cacheKey !== identity.cacheKey
  ) {
    throw new Error('Normalized board snapshot identity does not match the company source')
  }

  const jobs = snapshot.jobs.flatMap((job) => {
    const location = classifyNycLocation([job.locationLabel], employer.locationOverrides)
    if (!location.eligible) return []
    return [
      {
        ...job,
        locationLabel: location.label,
        borough: location.borough,
        locationRuleId: location.ruleId,
        locationRuleVersion: location.ruleVersion,
      },
    ]
  })
  const normalizedSnapshot = assertBoardSnapshot({ ...snapshot, jobs })
  const classifiedJobs = normalizedSnapshot.jobs.map((job): ClassifiedJob => ({
    job,
    decision: classifyRole(
      {
        providerJobId: providerJobIdFromNormalizedJobId(job.id, normalizedSnapshot.cacheKey),
        title: job.title,
        team: job.team,
        department: job.department,
      },
      employer.roleOverrides,
    ),
  }))

  return { snapshot: normalizedSnapshot, classifiedJobs }
}

function deadlineFailure(): BoardOperationFailure {
  return new BoardOperationFailure({
    code: 'operation-timeout',
    message: 'Board operation exceeded its 15 second deadline',
  })
}

function providerFailure(provider: BoardConfig['provider']): BoardOperationFailure {
  return new BoardOperationFailure({
    code: 'provider-request-failed',
    message: `${provider} board request or response failed`,
  })
}

function validationFailure(): BoardOperationFailure {
  return new BoardOperationFailure({
    code: 'invalid-board-snapshot',
    message: 'Normalized board response failed validation',
  })
}

export async function fetchCompanySourceBoard(
  employer: CompanySourceSnapshot,
  outerSignal: AbortSignal,
  options: {
    fetchBoard?: FetchBoard
    scheduler?: OperationScheduler
  } = {},
): Promise<FetchedCompanySourceBoard> {
  if (outerSignal.aborted) throw new RefreshOperationInterrupted()

  const scheduler = options.scheduler ?? defaultScheduler
  const fetchBoard = options.fetchBoard ?? fetchNormalizedBoard
  const config = boardConfigFromCompanySourceSnapshot(employer)
  const company = companyFromCompanySourceSnapshot(employer)
  const controller = new AbortController()
  let timedOut = false
  const onOuterAbort = (): void => controller.abort()
  outerSignal.addEventListener('abort', onOuterAbort, { once: true })

  let rejectDeadline: (reason: BoardOperationFailure) => void = () => undefined
  const deadline = new Promise<never>((_resolve, reject) => {
    rejectDeadline = reject
  })
  const deadlineHandle = scheduler.setDeadline(() => {
    timedOut = true
    controller.abort()
    rejectDeadline(deadlineFailure())
  }, BOARD_OPERATION_DEADLINE_MS)

  const operation = (async (): Promise<FetchedCompanySourceBoard> => {
    if (config.provider === 'lever') {
      await scheduler.wait(LEVER_PACING_MS, controller.signal)
    }

    let snapshot: BoardSnapshot
    try {
      snapshot = await fetchBoard(
        config,
        company,
        controller.signal,
        employer.locationOverrides,
      )
    } catch (error) {
      if (timedOut) throw deadlineFailure()
      if (outerSignal.aborted) throw new RefreshOperationInterrupted()
      if (controller.signal.aborted && error instanceof RefreshOperationInterrupted) throw error
      throw providerFailure(config.provider)
    }

    try {
      return normalizeAndClassify(employer, config, snapshot)
    } catch {
      throw validationFailure()
    }
  })()

  try {
    return await Promise.race([operation, deadline])
  } catch (error) {
    if (timedOut) throw deadlineFailure()
    if (outerSignal.aborted) throw new RefreshOperationInterrupted()
    throw error
  } finally {
    scheduler.clearDeadline(deadlineHandle)
    outerSignal.removeEventListener('abort', onOuterAbort)
  }
}
