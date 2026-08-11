import { env } from 'cloudflare:workers'
import { describe, expect, it, vi, type Mock } from 'vitest'

import { startRefreshRun } from '../refresh/run'
import type { PlacesLookupResult } from './contracts'
import type {
  CompletePlaceRunResult,
  PlaceRun,
  ReservePlaceRunResult,
} from './repository'
import {
  runNextPlaceLookup,
  scheduleRefreshAndPlaces,
  type PlaceRunOperations,
  type RunNextPlaceLookupEnvironment,
} from './run'

const NOW = '2026-08-11T10:00:00.000Z'
const MAX_LENGTH_COMPANY_DOMAIN = `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(61)}`
const OVERLONG_COMPANY_DOMAIN = `${MAX_LENGTH_COMPANY_DOMAIN}d`
const INVALID_COMPANY_DOMAINS = [
  ['empty', ''],
  ['blank', '   '],
  ['scheme', 'https://synthetic.example'],
  ['path', 'synthetic.example/careers'],
  ['port', 'synthetic.example:443'],
  ['leading whitespace', ' synthetic.example'],
  ['trailing whitespace', 'synthetic.example '],
  ['embedded whitespace', 'synthetic .example'],
  ['trailing dot', 'synthetic.example.'],
  ['uppercase', 'Synthetic.example'],
  ['non-ASCII', 'synthétic.example'],
  ['missing dot', 'example'],
  ['localhost', 'localhost'],
  ['IPv4 literal', '127.0.0.1'],
  ['short IPv4 literal', '127.1'],
  ['short three-part IPv4 literal', '127.0.1'],
  ['hexadecimal IPv4 literal', '0x7f.0.0.1'],
  ['octal IPv4 literal', '0177.0.0.1'],
  ['IPv6 literal', '[2001:db8::1]'],
  ['empty label', 'synthetic..example'],
  ['leading label hyphen', '-synthetic.example'],
  ['trailing label hyphen', 'synthetic-.example'],
  ['overlong label', `${'a'.repeat(64)}.example`],
  ['overlong hostname', OVERLONG_COMPANY_DOMAIN],
] as const
const RUN: PlaceRun = {
  id: 'place-run-1',
  companyId: 'synthetic-labs',
  trigger: 'scheduled',
  registryVersion: 'registry-v1',
  baselineAnchorFingerprint: 'a'.repeat(64),
  queryVariant: null,
  state: 'running',
  outcome: null,
  selectedPlaceId: null,
  attemptCount: 0,
  startedAt: NOW,
  completedAt: null,
  nextEligibleAt: null,
  errorCode: null,
}

function terminalRun(
  state: PlaceRun['state'],
  overrides: Partial<PlaceRun> = {},
): PlaceRun {
  return {
    ...RUN,
    state,
    completedAt: NOW,
    ...overrides,
  }
}

const COMPLETED: CompletePlaceRunResult = {
  status: 'completed',
  run: terminalRun('completed', { outcome: 'no-selection', queryVariant: 'office', attemptCount: 1 }),
}
const SELECTED: CompletePlaceRunResult = {
  status: 'selected',
  run: terminalRun('selected', {
    outcome: 'selected',
    selectedPlaceId: 'place-id-only',
    queryVariant: 'office',
    attemptCount: 1,
  }),
}
const STALE: CompletePlaceRunResult = {
  status: 'stale',
  run: terminalRun('stale', {
    outcome: 'stale-registry',
    queryVariant: 'office',
    attemptCount: 1,
  }),
}
const FAILED: CompletePlaceRunResult = {
  status: 'failed',
  run: terminalRun('failed', {
    outcome: 'provider-unavailable',
    queryVariant: 'office',
    attemptCount: 1,
    errorCode: 'network-error',
  }),
}

function environment(apiKey: string | null = 'synthetic-key'): RunNextPlaceLookupEnvironment {
  return {
    DB: env.DB,
    JOB_REFRESH_QUEUE: { sendBatch: vi.fn(async () => undefined) },
    ...(apiKey === null ? {} : { GOOGLE_PLACES_API_KEY: apiKey }),
  }
}

type MockPlaceRunOperations = {
  [Key in keyof PlaceRunOperations]: Mock<PlaceRunOperations[Key]>
}

function operations(
  overrides: Partial<MockPlaceRunOperations> = {},
): MockPlaceRunOperations {
  return {
    reserve: vi.fn<PlaceRunOperations['reserve']>(async (): Promise<ReservePlaceRunResult> => ({
      status: 'reserved',
      run: RUN,
    })),
    readTarget: vi.fn<PlaceRunOperations['readTarget']>(async () => ({
      companyName: 'Synthetic Labs',
      companyDomain: 'synthetic.example',
    })),
    completeWithSelection: vi.fn<PlaceRunOperations['completeWithSelection']>(async () => SELECTED),
    completeWithoutSelection: vi.fn<PlaceRunOperations['completeWithoutSelection']>(async () => COMPLETED),
    fail: vi.fn<PlaceRunOperations['fail']>(async () => FAILED),
    ...overrides,
  }
}

function parseLoggedJson(mock: ReturnType<typeof vi.fn>): Record<string, unknown>[] {
  return mock.mock.calls.map(([message]) => JSON.parse(String(message)) as Record<string, unknown>)
}

function expectDatabaseCall(mock: ReturnType<typeof vi.fn>, expectedArguments: unknown[]): void {
  const call = mock.mock.calls[0]
  expect(call?.[0]).toBe(env.DB)
  expect(call?.slice(1)).toEqual(expectedArguments)
}

describe('runNextPlaceLookup', () => {
  it.each([
    ['missing', null],
    ['blank', '  \t  '],
  ])('returns disabled for a %s key without reserving or using the network', async (_label, apiKey) => {
    const repository = operations()
    const lookup = vi.fn()
    const createId = vi.fn(() => 'place-run-1')

    await expect(
      runNextPlaceLookup(environment(apiKey), {
        repository,
        lookup,
        now: () => NOW,
        createId,
      }),
    ).resolves.toEqual({ status: 'disabled' })

    expect(createId).not.toHaveBeenCalled()
    expect(repository.reserve).not.toHaveBeenCalled()
    expect(repository.readTarget).not.toHaveBeenCalled()
    expect(lookup).not.toHaveBeenCalled()
  })

  it('trims a present key before the bounded lookup', async () => {
    const repository = operations()
    const lookup = vi.fn(async (): Promise<PlacesLookupResult> => ({
      status: 'no-change',
      outcome: 'no-match',
      queryVariant: 'office',
      attempts: 1,
    }))

    await runNextPlaceLookup(environment('  synthetic-key  '), {
      repository,
      lookup,
      now: () => NOW,
      createId: () => 'place-run-1',
    })

    expect(lookup).toHaveBeenCalledWith({
      apiKey: 'synthetic-key',
      companyName: 'Synthetic Labs',
      companyDomain: 'synthetic.example',
    })
  })

  it('does not read a target or call the network when no employer is eligible', async () => {
    const repository = operations({
      reserve: vi.fn(async () => ({ status: 'not-reserved', reason: 'no-eligible-employer' } as const)),
    })
    const lookup = vi.fn()

    await expect(
      runNextPlaceLookup(environment(), {
        repository,
        lookup,
        now: () => NOW,
        createId: () => 'place-run-1',
      }),
    ).resolves.toEqual({ status: 'idle' })

    expect(repository.reserve).toHaveBeenCalledOnce()
    expect(repository.readTarget).not.toHaveBeenCalled()
    expect(lookup).not.toHaveBeenCalled()
  })

  it('settles the pre-generated run ID when reserve acquires it then throws before readback', async () => {
    const acquiredRunId = 'place-run-acquired-before-readback'
    const rawError = 'readback failed with private D1 detail'
    const createId = vi.fn(() => acquiredRunId)
    const repository = operations({
      reserve: vi.fn<PlaceRunOperations['reserve']>(
        async (...args: Parameters<PlaceRunOperations['reserve']>) => {
          const reservedId = args[3] as () => string
          expect(reservedId()).toBe(acquiredRunId)
          expect(reservedId()).toBe(acquiredRunId)
          throw new Error(rawError)
        },
      ),
    })
    const lookup = vi.fn()
    const logger = { info: vi.fn(), error: vi.fn() }

    const result = await runNextPlaceLookup(environment(), {
      repository,
      lookup,
      logger,
      now: () => NOW,
      createId,
    })

    expect(createId).toHaveBeenCalledOnce()
    expect(lookup).not.toHaveBeenCalled()
    expect(result).toEqual({
      status: 'failed',
      runId: acquiredRunId,
      code: 'places-run-error',
    })
    expect(result).not.toHaveProperty('companyId')
    expectDatabaseCall(repository.fail, [
      acquiredRunId,
      'places-run-error',
      NOW,
      'office',
      1,
    ])
    expect(logger.error).toHaveBeenCalledWith({
      event: 'places-run-error',
      status: 'failed',
      code: 'places-run-error',
      runId: acquiredRunId,
    })
    expect(JSON.stringify([result, logger.error.mock.calls])).not.toContain(rawError)
  })

  it('commits only the selected Place ID and starts refresh after selected completion', async () => {
    const order: string[] = []
    const repository = operations({
      completeWithSelection: vi.fn(async () => {
        order.push('selection-completed')
        return SELECTED
      }),
    })
    const lookup = vi.fn(async (): Promise<PlacesLookupResult> => ({
      status: 'selected',
      placeId: 'place-id-only',
      queryVariant: 'office',
      attempts: 1,
    }))
    const startRefresh = vi.fn<typeof startRefreshRun>(async () => {
      order.push('refresh-started')
      return { status: 'queued' as const, runId: 'refresh-run-1', queuedCount: 2 }
    })
    const runEnvironment = environment()

    await expect(
      runNextPlaceLookup(runEnvironment, {
        repository,
        lookup,
        startRefresh,
        now: () => NOW,
        createId: () => 'place-run-1',
      }),
    ).resolves.toEqual({
      status: 'selected',
      runId: 'place-run-1',
      companyId: 'synthetic-labs',
      attempts: 1,
      refreshStatus: 'queued',
    })

    expectDatabaseCall(repository.completeWithSelection, [
      'place-run-1',
      'place-id-only',
      NOW,
      'office',
      1,
    ])
    expect(order).toEqual(['selection-completed', 'refresh-started'])
    expect(startRefresh.mock.calls[0]?.[0]).toBe(runEnvironment)
    expect(startRefresh.mock.calls[0]?.[1]).toBe('places-selection')
  })

  it('does not refresh when a selected completion is stale', async () => {
    const repository = operations({ completeWithSelection: vi.fn(async () => STALE) })
    const startRefresh = vi.fn()

    await expect(
      runNextPlaceLookup(environment(), {
        repository,
        lookup: vi.fn(async () => ({
          status: 'selected',
          placeId: 'stale-place-id',
          queryVariant: 'office',
          attempts: 1,
        } as const)),
        startRefresh,
        now: () => NOW,
        createId: () => 'place-run-1',
      }),
    ).resolves.toEqual({
      status: 'stale',
      runId: 'place-run-1',
      companyId: 'synthetic-labs',
      attempts: 1,
    })

    expect(startRefresh).not.toHaveBeenCalled()
  })

  it('does not refresh when a selected completion is not completed', async () => {
    const repository = operations({
      completeWithSelection: vi.fn(async () => ({ status: 'not-completed', reason: 'not-running' } as const)),
    })
    const startRefresh = vi.fn()

    await expect(
      runNextPlaceLookup(environment(), {
        repository,
        lookup: vi.fn(async () => ({
          status: 'selected',
          placeId: 'losing-place-id',
          queryVariant: 'office',
          attempts: 1,
        } as const)),
        startRefresh,
        now: () => NOW,
        createId: () => 'place-run-1',
      }),
    ).resolves.toEqual({
      status: 'not-completed',
      runId: 'place-run-1',
      companyId: 'synthetic-labs',
      attempts: 1,
    })

    expect(startRefresh).not.toHaveBeenCalled()
  })

  it.each(['no-match', 'rejected', 'ambiguous'] as const)(
    'maps transient %s to the same generic no-selection transition and result',
    async (outcome) => {
      const repository = operations()

      const result = await runNextPlaceLookup(environment(), {
        repository,
        lookup: vi.fn(async () => ({
          status: 'no-change',
          outcome,
          queryVariant: 'corporate-office',
          attempts: 2,
        } as const)),
        now: () => NOW,
        createId: () => 'place-run-1',
      })

      expectDatabaseCall(repository.completeWithoutSelection, [
        'place-run-1',
        NOW,
        'corporate-office',
        2,
      ])
      expect(result).toEqual({
        status: 'no-selection',
        runId: 'place-run-1',
        companyId: 'synthetic-labs',
        attempts: 2,
      })
      expect(JSON.stringify(result)).not.toContain(outcome)
    },
  )

  it.each([
    ['timeout', 1, 'office'],
    ['rate-limited', 2, 'corporate-office'],
  ] as const)(
    'fails a %s provider result using deterministic attempt metadata',
    async (code, attempts, expectedVariant) => {
      const repository = operations()

      await expect(
        runNextPlaceLookup(environment(), {
          repository,
          lookup: vi.fn(async () => ({ status: 'failed', code, attempts } as const)),
          now: () => NOW,
          createId: () => 'place-run-1',
        }),
      ).resolves.toEqual({
        status: 'failed',
        runId: 'place-run-1',
        companyId: 'synthetic-labs',
        attempts,
        code,
      })

      expectDatabaseCall(repository.fail, [
        'place-run-1',
        code,
        NOW,
        expectedVariant,
        attempts,
      ])
    },
  )

  it.each([
    [
      'no-change',
      {
        status: 'no-change',
        outcome: 'no-match',
        queryVariant: 'corporate-office',
        attempts: 2,
      },
      'completeWithoutSelection',
    ],
    [
      'selection',
      {
        status: 'selected',
        placeId: 'place-id-after-second-attempt',
        queryVariant: 'corporate-office',
        attempts: 2,
      },
      'completeWithSelection',
    ],
  ] as const)(
    'best-effort fails a second-attempt %s completion throw with corporate-office metadata',
    async (_label, lookupResult, throwingOperation) => {
      const rawError = 'private completion failure after provider response'
      const completeWithSelection = vi.fn<PlaceRunOperations['completeWithSelection']>(async () => {
        if (throwingOperation === 'completeWithSelection') throw new Error(rawError)
        return SELECTED
      })
      const completeWithoutSelection = vi.fn<PlaceRunOperations['completeWithoutSelection']>(async () => {
        if (throwingOperation === 'completeWithoutSelection') throw new Error(rawError)
        return COMPLETED
      })
      const repository = operations({ completeWithSelection, completeWithoutSelection })
      const logger = { info: vi.fn(), error: vi.fn() }

      await expect(
        runNextPlaceLookup(environment(), {
          repository,
          lookup: vi.fn(async (): Promise<PlacesLookupResult> => lookupResult),
          logger,
          now: () => NOW,
          createId: () => 'place-run-1',
        }),
      ).resolves.toEqual({
        status: 'failed',
        runId: 'place-run-1',
        companyId: 'synthetic-labs',
        code: 'places-run-error',
      })

      expect(completeWithSelection).toHaveBeenCalledTimes(
        throwingOperation === 'completeWithSelection' ? 1 : 0,
      )
      expect(completeWithoutSelection).toHaveBeenCalledTimes(
        throwingOperation === 'completeWithoutSelection' ? 1 : 0,
      )
      expectDatabaseCall(repository.fail, [
        'place-run-1',
        'places-run-error',
        NOW,
        'corporate-office',
        2,
      ])
      expect(JSON.stringify([logger.error.mock.calls])).not.toContain(rawError)
    },
  )

  it('settles a run whose registry target disappeared without using the network', async () => {
    const repository = operations({ readTarget: vi.fn(async () => null) })
    const lookup = vi.fn()

    await expect(
      runNextPlaceLookup(environment(), {
        repository,
        lookup,
        now: () => NOW,
        createId: () => 'place-run-1',
      }),
    ).resolves.toEqual({
      status: 'failed',
      runId: 'place-run-1',
      companyId: 'synthetic-labs',
      code: 'places-target-unavailable',
    })

    expect(lookup).not.toHaveBeenCalled()
    expectDatabaseCall(repository.fail, [
      'place-run-1',
      'places-target-unavailable',
      NOW,
      'office',
      1,
    ])
  })

  it('catches a rejected unavailable-target settlement and performs a second sanitized fail', async () => {
    const rawError = 'private first D1 settlement rejection'
    let failCalls = 0
    const repository = operations({
      readTarget: vi.fn(async () => null),
      fail: vi.fn<PlaceRunOperations['fail']>(async () => {
        failCalls += 1
        if (failCalls === 1) throw new Error(rawError)
        return FAILED
      }),
    })
    const logger = { info: vi.fn(), error: vi.fn() }

    await expect(
      runNextPlaceLookup(environment(), {
        repository,
        lookup: vi.fn(),
        logger,
        now: () => NOW,
        createId: () => 'place-run-1',
      }),
    ).resolves.toEqual({
      status: 'failed',
      runId: 'place-run-1',
      companyId: 'synthetic-labs',
      code: 'places-run-error',
    })

    expect(repository.fail).toHaveBeenCalledTimes(2)
    expect(repository.fail.mock.calls.map((call) => call.slice(1))).toEqual([
      ['place-run-1', 'places-target-unavailable', NOW, 'office', 1],
      ['place-run-1', 'places-run-error', NOW, 'office', 1],
    ])
    expect(JSON.stringify([logger.error.mock.calls])).not.toContain(rawError)
  })

  it('runtime-checks target strings and settles invalid registry data before lookup', async () => {
    const repository = operations({
      readTarget: vi.fn(async () => ({ companyName: '   ', companyDomain: 'synthetic.example' })),
    })
    const lookup = vi.fn()
    const logger = { info: vi.fn(), error: vi.fn() }

    const result = await runNextPlaceLookup(environment(), {
      repository,
      lookup,
      logger,
      now: () => NOW,
      createId: () => 'place-run-1',
    })

    expect(result).toEqual({
      status: 'failed',
      runId: 'place-run-1',
      companyId: 'synthetic-labs',
      code: 'places-run-error',
    })
    expect(lookup).not.toHaveBeenCalled()
    expectDatabaseCall(repository.fail, [
      'place-run-1',
      'places-run-error',
      NOW,
      'office',
      1,
    ])
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain('companyName')
  })

  it.each(INVALID_COMPANY_DOMAINS)(
    'rejects a %s company domain, settles the run, and never calls lookup',
    async (_label, companyDomain) => {
      const repository = operations({
        readTarget: vi.fn(async () => ({ companyName: 'Synthetic Labs', companyDomain })),
      })
      const lookup = vi.fn()
      const logger = { info: vi.fn(), error: vi.fn() }

      const result = await runNextPlaceLookup(environment(), {
        repository,
        lookup,
        logger,
        now: () => NOW,
        createId: () => 'place-run-1',
      })

      expect(result).toEqual({
        status: 'failed',
        runId: 'place-run-1',
        companyId: 'synthetic-labs',
        code: 'places-run-error',
      })
      expect(lookup).not.toHaveBeenCalled()
      expectDatabaseCall(repository.fail, [
        'place-run-1',
        'places-run-error',
        NOW,
        'office',
        1,
      ])
      expect(logger.error).toHaveBeenCalledWith({
        event: 'places-run-error',
        status: 'failed',
        code: 'places-run-error',
        runId: 'place-run-1',
        companyId: 'synthetic-labs',
      })
    },
  )

  it('accepts a canonical company domain at the 253-character hostname boundary', async () => {
    const repository = operations({
      readTarget: vi.fn(async () => ({
        companyName: '  Synthetic Labs  ',
        companyDomain: MAX_LENGTH_COMPANY_DOMAIN,
      })),
    })
    const lookup = vi.fn(async (): Promise<PlacesLookupResult> => ({
      status: 'no-change',
      outcome: 'no-match',
      queryVariant: 'office',
      attempts: 1,
    }))

    await runNextPlaceLookup(environment(), {
      repository,
      lookup,
      now: () => NOW,
      createId: () => 'place-run-1',
    })

    expect(lookup).toHaveBeenCalledWith({
      apiKey: 'synthetic-key',
      companyName: 'Synthetic Labs',
      companyDomain: MAX_LENGTH_COMPANY_DOMAIN,
    })
  })

  it('sanitizes an unexpected lookup throw, best-effort fails the run, and never rejects', async () => {
    const repository = operations()
    const logger = { info: vi.fn(), error: vi.fn() }
    const rawError = 'raw provider body with synthetic-key and 123 Secret Street'

    await expect(
      runNextPlaceLookup(environment(), {
        repository,
        lookup: vi.fn(async () => {
          throw new Error(rawError)
        }),
        logger,
        now: () => NOW,
        createId: () => 'place-run-1',
      }),
    ).resolves.toEqual({
      status: 'failed',
      runId: 'place-run-1',
      companyId: 'synthetic-labs',
      code: 'places-run-error',
    })

    expectDatabaseCall(repository.fail, [
      'place-run-1',
      'places-run-error',
      NOW,
      'office',
      1,
    ])
    const logs = JSON.stringify(logger.error.mock.calls)
    expect(logs).toContain('places-run-error')
    expect(logs).not.toContain(rawError)
    expect(logs).not.toContain('synthetic-key')
  })

  it('reserves and looks up at most one employer per call', async () => {
    const repository = operations()
    const lookup = vi.fn(async () => ({
      status: 'no-change',
      outcome: 'no-match',
      queryVariant: 'office',
      attempts: 1,
    } as const))

    await runNextPlaceLookup(environment(), {
      repository,
      lookup,
      now: () => NOW,
      createId: () => 'place-run-1',
    })

    expect(repository.reserve).toHaveBeenCalledOnce()
    expect(repository.readTarget).toHaveBeenCalledOnce()
    expect(lookup).toHaveBeenCalledOnce()
  })
})

describe('scheduled Worker orchestration', () => {
  function contextCapture(): {
    context: ExecutionContext
    pending: () => Promise<unknown>
  } {
    let scheduledPromise: Promise<unknown> | undefined
    const rawContext = {
      waitUntil(promise: Promise<unknown>) {
        expect(this).toBe(rawContext)
        scheduledPromise = promise
      },
    }
    return {
      context: rawContext as unknown as ExecutionContext,
      pending() {
        if (scheduledPromise === undefined) throw new Error('waitUntil was not called')
        return scheduledPromise
      },
    }
  }

  it('lets refresh finish when Places rejects and emits separate sanitized events', async () => {
    const capture = contextCapture()
    const refreshFinished = vi.fn()
    const startRefresh = vi.fn<typeof startRefreshRun>(async () => {
      await Promise.resolve()
      refreshFinished()
      return { status: 'empty-registry' as const, queuedCount: 0 as const }
    })
    const rawError = 'Google body: 123 Secret Street; key=synthetic-key'
    const runPlaces = vi.fn<typeof runNextPlaceLookup>(async () => {
      throw new Error(rawError)
    })
    const logger = { info: vi.fn(), error: vi.fn() }

    scheduleRefreshAndPlaces(env as Env, capture.context, { startRefresh, runPlaces, logger })
    await expect(capture.pending()).resolves.toBeUndefined()

    expect(refreshFinished).toHaveBeenCalledOnce()
    expect(startRefresh.mock.calls[0]?.[0]).toBe(env)
    expect(startRefresh.mock.calls[0]?.[1]).toBe('scheduled')
    expect(runPlaces.mock.calls[0]?.[0]).toBe(env)
    expect(parseLoggedJson(logger.info)).toEqual([
      { event: 'refresh-run-scheduled', status: 'empty-registry', queuedCount: 0 },
    ])
    expect(parseLoggedJson(logger.error)).toEqual([
      { event: 'places-lookup-scheduled', status: 'failed', code: 'places-schedule-error' },
    ])
    expect(JSON.stringify([logger.info.mock.calls, logger.error.mock.calls])).not.toContain(rawError)
    expect(JSON.stringify([logger.info.mock.calls, logger.error.mock.calls])).not.toContain('synthetic-key')
  })

  it('logs a Places result when refresh rejects instead of hiding the independent outcome', async () => {
    const capture = contextCapture()
    const logger = { info: vi.fn(), error: vi.fn() }
    const runPlaces = vi.fn<typeof runNextPlaceLookup>(async () => ({ status: 'disabled' as const }))

    scheduleRefreshAndPlaces(env as Env, capture.context, {
      startRefresh: vi.fn<typeof startRefreshRun>(async () => {
        throw new Error('private refresh failure detail')
      }),
      runPlaces,
      logger,
    })
    await expect(capture.pending()).resolves.toBeUndefined()

    expect(parseLoggedJson(logger.error)).toEqual([
      { event: 'refresh-run-scheduled', status: 'failed', code: 'refresh-run-error' },
    ])
    expect(parseLoggedJson(logger.info)).toEqual([
      { event: 'places-lookup-scheduled', status: 'disabled' },
    ])
    expect(JSON.stringify([logger.info.mock.calls, logger.error.mock.calls])).not.toContain(
      'private refresh failure detail',
    )
  })

  it('logs a reused refresh run with its truthful zero dispatch count', async () => {
    const capture = contextCapture()
    const logger = { info: vi.fn(), error: vi.fn() }

    scheduleRefreshAndPlaces(env as Env, capture.context, {
      startRefresh: vi.fn<typeof startRefreshRun>(async () => ({
        status: 'reused' as const,
        runId: 'refresh-run-active',
        queuedCount: 0 as const,
      })),
      runPlaces: vi.fn<typeof runNextPlaceLookup>(async () => ({ status: 'disabled' as const })),
      logger,
    })
    await expect(capture.pending()).resolves.toBeUndefined()

    expect(parseLoggedJson(logger.info)).toEqual([
      {
        event: 'refresh-run-scheduled',
        status: 'reused',
        queuedCount: 0,
        runId: 'refresh-run-active',
      },
      { event: 'places-lookup-scheduled', status: 'disabled' },
    ])
    expect(logger.error).not.toHaveBeenCalled()
  })
})
