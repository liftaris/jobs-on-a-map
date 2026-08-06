import { describe, expect, it, vi } from 'vitest'
import type { BoardConfig, Company, CompanyRegistryEntry, Job } from '../types'
import type { BoardCache, BoardSnapshot } from './types'
import {
  BOARD_REQUEST_TIMEOUT_MS,
  createBrowserJobDataSource,
  type JobDataState,
} from './data-source'

type FetchBoard = (
  config: BoardConfig,
  company: Company,
  signal: AbortSignal,
) => Promise<BoardSnapshot>

type Deferred<T> = {
  promise: Promise<T>
  resolve(value: T): void
  reject(error: unknown): void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

function createRegistryEntry(id: string, board: BoardConfig): CompanyRegistryEntry {
  return {
    id,
    name: `${id} company`,
    domain: `${id}.test`,
    logoPath: `/logos/${id}.png`,
    office: {
      label: `${id} office`,
      address: `${id} address`,
      latitude: 40.75,
      longitude: -73.99,
    },
    board,
  }
}

function getBoardId(config: BoardConfig): string {
  switch (config.provider) {
    case 'greenhouse':
      return config.boardToken
    case 'ashby':
      return config.boardName
    case 'lever':
      return config.site
  }
}

function createSnapshot(
  entry: CompanyRegistryEntry,
  fetchedAt: string,
  jobs: Array<{ suffix: string; title: string }>,
): BoardSnapshot {
  const boardId = getBoardId(entry.board)
  const cacheKey = `${entry.board.provider}:${boardId}`
  const capturedAt = fetchedAt.slice(0, 10)

  return {
    cacheKey,
    companyId: entry.id,
    provider: entry.board.provider,
    fetchedAt,
    jobs: jobs.map<Job>(({ suffix, title }) => ({
      id: `${cacheKey}:${suffix}`,
      companyId: entry.id,
      title,
      locationLabel: 'New York, NY',
      workplaceType: 'unknown',
      source: entry.board.provider,
      sourceUrl: `https://example.test/${entry.id}/${suffix}`,
      capturedAt,
    })),
  }
}

function createMemoryCache(initial: readonly BoardSnapshot[] = []): BoardCache & {
  snapshots: Map<string, BoardSnapshot>
  writes: BoardSnapshot[]
} {
  const snapshots = new Map(initial.map((snapshot) => [snapshot.cacheKey, snapshot]))
  const writes: BoardSnapshot[] = []

  return {
    snapshots,
    writes,
    async read(cacheKey) {
      return snapshots.get(cacheKey)
    },
    async write(snapshot) {
      writes.push(snapshot)
      snapshots.set(snapshot.cacheKey, snapshot)
    },
    async delete(cacheKey) {
      snapshots.delete(cacheKey)
    },
  }
}

function readyState(state: JobDataState | undefined) {
  expect(state?.status).toBe('ready')
  if (state?.status !== 'ready') throw new Error('Expected ready state')
  return state
}

describe('browser job data source', () => {
  it('emits ordered ready data from fresh cache without fetching', async () => {
    const registry = [
      createRegistryEntry('first', { provider: 'greenhouse', boardToken: 'first-board' }),
      createRegistryEntry('second', { provider: 'ashby', boardName: 'second-board' }),
    ] as const
    const firstSnapshot = createSnapshot(registry[0], '2026-08-06T03:00:00.000Z', [
      { suffix: 'z-2', title: 'Zulu Engineer' },
      { suffix: 'a', title: 'Alpha Engineer' },
      { suffix: 'z-1', title: 'Zulu Engineer' },
    ])
    const secondSnapshot = createSnapshot(registry[1], '2026-08-05T23:30:00.000Z', [
      { suffix: 'only', title: 'Beta Designer' },
    ])
    const cache = createMemoryCache([firstSnapshot, secondSnapshot])
    const fetchBoard = vi.fn<FetchBoard>()
    const states: JobDataState[] = []
    const source = createBrowserJobDataSource({
      registry,
      cache,
      fetchBoard,
      now: () => new Date('2026-08-06T04:00:00.000Z'),
    })

    await source.load(new AbortController().signal, (state) => states.push(state))

    expect(fetchBoard).not.toHaveBeenCalled()
    expect(states).toHaveLength(1)
    const ready = readyState(states[0])
    expect(ready.staleBoardIds).toEqual([])
    expect(ready.errors).toEqual([])
    expect(ready.dataset.capturedAt).toBe('2026-08-05')
    expect(ready.dataset.companies.map((company) => company.id)).toEqual(['first', 'second'])
    expect(ready.dataset.companies.every((company) => !('board' in company))).toBe(true)
    expect(ready.dataset.jobs.map((job) => job.id)).toEqual([
      'greenhouse:first-board:a',
      'greenhouse:first-board:z-1',
      'greenhouse:first-board:z-2',
      'ashby:second-board:only',
    ])
  })

  it('emits stale cache before a deferred refresh, then writes and emits its fresh replacement', async () => {
    const registry = [
      createRegistryEntry('stale', { provider: 'greenhouse', boardToken: 'stale-board' }),
    ] as const
    const staleSnapshot = createSnapshot(registry[0], '2026-08-06T06:00:00.000Z', [
      { suffix: 'old', title: 'Old Engineer' },
    ])
    const refreshedSnapshot = createSnapshot(registry[0], '2026-08-06T12:00:00.001Z', [
      { suffix: 'new', title: 'New Engineer' },
    ])
    const cache = createMemoryCache([staleSnapshot])
    const refresh = deferred<BoardSnapshot>()
    const fetchStarted = deferred<void>()
    const fetchBoard = vi.fn<FetchBoard>(() => {
      fetchStarted.resolve()
      return refresh.promise
    })
    const states: JobDataState[] = []
    const source = createBrowserJobDataSource({
      registry,
      cache,
      fetchBoard,
      now: () => new Date('2026-08-06T12:00:00.000Z'),
    })

    const load = source.load(new AbortController().signal, (state) => states.push(state))
    await fetchStarted.promise

    expect(states).toHaveLength(1)
    const stale = readyState(states[0])
    expect(stale.staleBoardIds).toEqual(['greenhouse:stale-board'])
    expect(stale.dataset.jobs.map((job) => job.id)).toEqual(['greenhouse:stale-board:old'])

    refresh.resolve(refreshedSnapshot)
    await load

    expect(cache.writes).toEqual([refreshedSnapshot])
    expect(states).toHaveLength(2)
    const fresh = readyState(states[1])
    expect(fresh.staleBoardIds).toEqual([])
    expect(fresh.errors).toEqual([])
    expect(fresh.dataset.jobs.map((job) => job.id)).toEqual(['greenhouse:stale-board:new'])
  })

  it('isolates stale and missing failures, and emits total error when every missing board fails', async () => {
    vi.useFakeTimers()
    try {
      const registry = [
        createRegistryEntry('stale', { provider: 'greenhouse', boardToken: 'stale-board' }),
        createRegistryEntry('current', { provider: 'greenhouse', boardToken: 'current-board' }),
        createRegistryEntry('missing', { provider: 'lever', site: 'missing-board' }),
      ] as const
      const staleSnapshot = createSnapshot(registry[0], '2026-08-06T05:00:00.000Z', [
        { suffix: 'cached', title: 'Cached Engineer' },
      ])
      const currentSnapshot = createSnapshot(registry[1], '2026-08-06T12:00:00.000Z', [
        { suffix: 'live', title: 'Live Designer' },
      ])
      const staleFetchStarted = deferred<void>()
      const missingError = new Error('missing fetch failed')
      missingError.name = 'AbortError'
      const fetchBoard = vi.fn<FetchBoard>((_config, company) => {
        if (company.id === 'stale') {
          staleFetchStarted.resolve(undefined)
          return new Promise<BoardSnapshot>(() => undefined)
        }
        if (company.id === 'current') return Promise.resolve(currentSnapshot)
        return Promise.reject(missingError)
      })
      const states: JobDataState[] = []
      const source = createBrowserJobDataSource({
        registry,
        cache: createMemoryCache([staleSnapshot]),
        fetchBoard,
        now: () => new Date('2026-08-06T12:00:00.000Z'),
      })

      const load = source.load(new AbortController().signal, (state) => states.push(state))
      await staleFetchStarted.promise
      await vi.advanceTimersByTimeAsync(BOARD_REQUEST_TIMEOUT_MS)
      await load

      expect(states).toHaveLength(1)
      const ready = readyState(states[0])
      expect(ready.dataset.companies.map((company) => company.id)).toEqual(['stale', 'current'])
      expect(ready.dataset.jobs.map((job) => job.id)).toEqual([
        'greenhouse:stale-board:cached',
        'greenhouse:current-board:live',
      ])
      expect(ready.staleBoardIds).toEqual(['greenhouse:stale-board'])
      expect(
        ready.errors.map(({ error, ...boardFailure }) => ({
          ...boardFailure,
          error: { name: error.name, message: error.message },
        })),
      ).toEqual([
        {
          companyId: 'stale',
          provider: 'greenhouse',
          boardId: 'stale-board',
          phase: 'fetch',
          error: {
            name: 'Error',
            message: `Job-board request timed out after ${BOARD_REQUEST_TIMEOUT_MS} ms`,
          },
        },
        {
          companyId: 'missing',
          provider: 'lever',
          boardId: 'missing-board',
          phase: 'fetch',
          error: { name: 'AbortError', message: missingError.message },
        },
      ])

      const allMissingError = new Error('only missing board failed')
      const allMissingStates: JobDataState[] = []
      const allMissingSource = createBrowserJobDataSource({
        registry: [
          createRegistryEntry('only-missing', {
            provider: 'greenhouse',
            boardToken: 'only-missing-board',
          }),
        ],
        cache: createMemoryCache(),
        fetchBoard: vi.fn<FetchBoard>(() => Promise.reject(allMissingError)),
        now: () => new Date('2026-08-06T12:00:00.000Z'),
      })

      await allMissingSource.load(new AbortController().signal, (state) =>
        allMissingStates.push(state),
      )

      expect(allMissingStates).toEqual([
        {
          status: 'error',
          errors: [
            {
              companyId: 'only-missing',
              provider: 'greenhouse',
              boardId: 'only-missing-board',
              phase: 'fetch',
              error: allMissingError,
            },
          ],
        },
      ])
    } finally {
      vi.useRealTimers()
    }
  })
})
