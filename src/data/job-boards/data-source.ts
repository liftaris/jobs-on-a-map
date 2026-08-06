import type { BoardConfig, Company, CompanyRegistryEntry, Dataset, Job } from '../types'
import { fetchBoard as defaultFetchBoard, getBoardIdentity } from './adapters'
import type { BoardCache, BoardProvider, BoardSnapshot } from './types'
import { assertBoardSnapshot } from './validation'

export const SIX_HOURS_MS = 6 * 60 * 60 * 1_000
export const BOARD_REQUEST_TIMEOUT_MS = 15_000

const LEVER_REQUEST_INTERVAL_MS = 1_000

export type BoardError = {
  companyId: string
  provider: BoardProvider
  boardId: string
  phase: 'cache-read' | 'fetch' | 'cache-write'
  error: Error
}

export type JobDataState =
  | { status: 'loading' }
  | { status: 'ready'; dataset: Dataset; staleBoardIds: string[]; errors: BoardError[] }
  | { status: 'error'; errors: BoardError[] }

export type JobDataSource = {
  load(signal: AbortSignal, emit: (state: JobDataState) => void): Promise<void>
}

type FetchBoard = typeof defaultFetchBoard
type Delay = (milliseconds: number, signal: AbortSignal) => Promise<void>

type BrowserJobDataSourceOptions = {
  registry: readonly CompanyRegistryEntry[]
  cache: BoardCache
  fetchBoard?: FetchBoard
  now?: () => Date
  delay?: Delay
}

type ConfiguredBoard = {
  index: number
  config: BoardConfig
  company: Company
  provider: BoardProvider
  boardId: string
  cacheKey: string
}

type CacheReadResult = {
  board: ConfiguredBoard
  kind: 'fresh' | 'stale' | 'missing' | 'aborted'
  snapshot?: BoardSnapshot
  error?: BoardError
}

type IndexedBoardError = {
  index: number
  error: BoardError
}

const PHASE_ORDER: Record<BoardError['phase'], number> = {
  'cache-read': 0,
  fetch: 1,
  'cache-write': 2,
}

function toCompany(entry: CompanyRegistryEntry): Company {
  return {
    id: entry.id,
    name: entry.name,
    domain: entry.domain,
    logoPath: entry.logoPath,
    office: { ...entry.office },
  }
}

function cloneBoardConfig(config: BoardConfig): BoardConfig {
  switch (config.provider) {
    case 'greenhouse':
      return { provider: config.provider, boardToken: config.boardToken }
    case 'ashby':
      return { provider: config.provider, boardName: config.boardName }
    case 'lever':
      return { provider: config.provider, site: config.site }
  }
}

function toConfiguredBoard(entry: CompanyRegistryEntry, index: number): ConfiguredBoard {
  const config = cloneBoardConfig(entry.board)
  const identity = getBoardIdentity(config)
  return {
    index,
    config,
    company: toCompany(entry),
    provider: config.provider,
    ...identity,
  }
}

function isFresh(snapshot: BoardSnapshot, loadTime: number): boolean {
  const age = loadTime - Date.parse(snapshot.fetchedAt)
  return age >= 0 && age < SIX_HOURS_MS
}

function normalizeError(error: unknown): Error {
  return error instanceof Error ? error : new Error('Unknown job-board error')
}

function createAbortError(): Error {
  const error = new Error('Aborted')
  error.name = 'AbortError'
  return error
}

function createBoardRequestTimeoutError(): Error {
  return new Error(`Job-board request timed out after ${BOARD_REQUEST_TIMEOUT_MS} ms`)
}

function delayWithAbort(milliseconds: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(createAbortError())

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      signal.removeEventListener('abort', handleAbort)
      resolve()
    }, milliseconds)

    function handleAbort() {
      clearTimeout(timeout)
      reject(createAbortError())
    }

    signal.addEventListener('abort', handleAbort, { once: true })
  })
}

function assertConfiguredSnapshot(value: unknown, board: ConfiguredBoard): BoardSnapshot {
  const snapshot = assertBoardSnapshot(value)
  if (
    snapshot.cacheKey !== board.cacheKey ||
    snapshot.companyId !== board.company.id ||
    snapshot.provider !== board.provider
  ) {
    throw new Error('Normalized board snapshot does not match its configured board')
  }
  return snapshot
}

function boardError(
  board: ConfiguredBoard,
  phase: BoardError['phase'],
  error: unknown,
): BoardError {
  return {
    companyId: board.company.id,
    provider: board.provider,
    boardId: board.boardId,
    phase,
    error: normalizeError(error),
  }
}

function compareCodeUnits(left: string, right: string): number {
  if (left < right) return -1
  if (left > right) return 1
  return 0
}

function compareJobs(left: Job, right: Job): number {
  return compareCodeUnits(left.title, right.title) || compareCodeUnits(left.id, right.id)
}

function aggregateDataset(
  boards: readonly ConfiguredBoard[],
  snapshots: ReadonlyMap<number, BoardSnapshot>,
): Dataset | undefined {
  const contributingBoards = boards.flatMap((board) => {
    const snapshot = snapshots.get(board.index)
    return snapshot === undefined ? [] : [{ board, snapshot }]
  })
  if (contributingBoards.length === 0) return undefined

  let oldestFetchedAt = contributingBoards[0].snapshot.fetchedAt
  const companies: Company[] = []
  const jobs: Job[] = []

  for (const { board, snapshot } of contributingBoards) {
    if (snapshot.fetchedAt < oldestFetchedAt) oldestFetchedAt = snapshot.fetchedAt
    companies.push(board.company)
    jobs.push(...snapshot.jobs.toSorted(compareJobs))
  }

  return {
    capturedAt: oldestFetchedAt.slice(0, 10),
    companies,
    jobs,
  }
}

function sortedErrors(errors: readonly IndexedBoardError[]): BoardError[] {
  return errors
    .toSorted(
      (left, right) =>
        left.index - right.index || PHASE_ORDER[left.error.phase] - PHASE_ORDER[right.error.phase],
    )
    .map(({ error }) => error)
}

export function createBrowserJobDataSource({
  registry,
  cache,
  fetchBoard = defaultFetchBoard,
  now = () => new Date(),
  delay = delayWithAbort,
}: BrowserJobDataSourceOptions): JobDataSource {
  if (registry.length === 0) throw new Error('Job-board registry must not be empty')

  const boards = registry.map(toConfiguredBoard)

  const fetchBoardWithDeadline = async (
    board: ConfiguredBoard,
    signal: AbortSignal,
  ): Promise<BoardSnapshot> => {
    const childController = new AbortController()
    let timeout: ReturnType<typeof setTimeout> | undefined
    let handleOuterAbort: () => void = () => undefined
    type FetchResult =
      | { status: 'fulfilled'; value: BoardSnapshot }
      | { status: 'rejected'; error: unknown }

    if (signal.aborted) {
      childController.abort()
      throw createAbortError()
    }

    const operation = Promise.resolve()
      .then(() => fetchBoard(board.config, board.company, childController.signal))
      .then<FetchResult, FetchResult>(
        (value) => ({ status: 'fulfilled', value }),
        (error: unknown) => ({ status: 'rejected', error }),
      )
    const timeoutResult = new Promise<FetchResult>((resolve) => {
      timeout = setTimeout(() => {
        resolve({ status: 'rejected', error: createBoardRequestTimeoutError() })
        childController.abort()
      }, BOARD_REQUEST_TIMEOUT_MS)
    })
    const outerAbortResult = new Promise<FetchResult>((resolve) => {
      handleOuterAbort = () => {
        resolve({ status: 'rejected', error: createAbortError() })
        childController.abort()
      }
      signal.addEventListener('abort', handleOuterAbort, { once: true })
    })

    try {
      const result = await Promise.race([operation, timeoutResult, outerAbortResult])
      if (result.status === 'rejected') throw result.error
      return result.value
    } finally {
      if (timeout !== undefined) clearTimeout(timeout)
      signal.removeEventListener('abort', handleOuterAbort)
    }
  }

  return {
    async load(signal, emit) {
      if (signal.aborted) return

      const loadTime = now().getTime()
      const reads = await Promise.all(
        boards.map(async (board): Promise<CacheReadResult> => {
          try {
            const value = await cache.read(board.cacheKey)
            if (signal.aborted) return { board, kind: 'aborted' }
            if (value === undefined) return { board, kind: 'missing' }

            const snapshot = assertConfiguredSnapshot(value, board)
            return {
              board,
              kind: isFresh(snapshot, loadTime) ? 'fresh' : 'stale',
              snapshot,
            }
          } catch (error) {
            if (signal.aborted) return { board, kind: 'aborted' }
            return {
              board,
              kind: 'missing',
              error: boardError(board, 'cache-read', error),
            }
          }
        }),
      )

      if (signal.aborted || reads.some((read) => read.kind === 'aborted')) return

      const snapshots = new Map<number, BoardSnapshot>()
      const errors: IndexedBoardError[] = []
      for (const read of reads) {
        if (read.snapshot !== undefined) snapshots.set(read.board.index, read.snapshot)
        if (read.error !== undefined) errors.push({ index: read.board.index, error: read.error })
      }

      const missingBoards = reads
        .filter((read) => read.kind === 'missing')
        .map((read) => read.board)
      const staleBoards = reads.filter((read) => read.kind === 'stale').map((read) => read.board)
      const staleBoardIds = new Set(staleBoards.map((board) => board.cacheKey))

      const emitSettledState = () => {
        const orderedErrors = sortedErrors(errors)
        const dataset = aggregateDataset(boards, snapshots)
        if (dataset === undefined) {
          emit({ status: 'error', errors: orderedErrors })
          return
        }

        const orderedStaleBoardIds = boards.flatMap((board) =>
          staleBoardIds.has(board.cacheKey) ? [board.cacheKey] : [],
        )
        emit({ status: 'ready', dataset, staleBoardIds: orderedStaleBoardIds, errors: orderedErrors })
      }

      if (missingBoards.length === 0) {
        emitSettledState()
        if (staleBoards.length === 0) return
      }

      const refreshBoards = [...staleBoards, ...missingBoards].toSorted(
        (left, right) => left.index - right.index,
      )
      let aborted = false

      const recordError = (
        board: ConfiguredBoard,
        phase: BoardError['phase'],
        error: unknown,
      ) => {
        errors.push({ index: board.index, error: boardError(board, phase, error) })
      }

      const refresh = async (board: ConfiguredBoard): Promise<void> => {
        let snapshot: BoardSnapshot
        try {
          const value = await fetchBoardWithDeadline(board, signal)
          if (signal.aborted) {
            aborted = true
            return
          }
          snapshot = assertConfiguredSnapshot(value, board)
        } catch (error) {
          if (signal.aborted) {
            aborted = true
            return
          }
          recordError(board, 'fetch', error)
          return
        }

        snapshots.set(board.index, snapshot)
        staleBoardIds.delete(board.cacheKey)
        try {
          await cache.write(snapshot)
        } catch (error) {
          if (signal.aborted) {
            aborted = true
            return
          }
          recordError(board, 'cache-write', error)
        }
      }

      const runQueue = async (provider: BoardProvider): Promise<void> => {
        const queue = refreshBoards.filter((board) => board.provider === provider)
        for (const [queueIndex, board] of queue.entries()) {
          if (aborted || signal.aborted) return

          if (provider === 'lever' && queueIndex > 0) {
            try {
              await delay(LEVER_REQUEST_INTERVAL_MS, signal)
            } catch (error) {
              if (signal.aborted) {
                aborted = true
                return
              }
              recordError(board, 'fetch', error)
              continue
            }
          }

          await refresh(board)
        }
      }

      await Promise.all(
        (['greenhouse', 'ashby', 'lever'] as const).map((provider) => runQueue(provider)),
      )
      if (aborted || signal.aborted) return

      emitSettledState()
    },
  }
}
