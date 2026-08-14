import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'

import type { ApprovedEmployer } from '../../src/data/registry/types'
import { replaceEmployerRegistry } from '../db/registry-repository'
import {
  completePlaceRunForBudgetExhaustion,
  completePlaceRunWithSelection,
  completePlaceRunWithoutSelection,
  failPlaceRun,
  readActivePlaceIds,
  readPlacePublicationGeneration,
  readPlaceStateGeneration,
  reserveNextPlaceRun,
  type PlaceRun,
  type ReservePlaceRunResult,
} from './repository'

const T0 = '2026-08-11T10:00:00.000Z'
const T_HALF = '2026-08-11T10:00:30.000Z'
const T1 = '2026-08-11T10:01:00.000Z'
const NO_SELECTION_DUE = '2026-09-10T10:01:00.000Z'
const PROVIDER_DUE = '2026-08-12T10:01:00.000Z'
const RECHECK_DUE = '2027-07-11T10:01:00.000Z'
const RECHECKED_AT = '2027-07-11T10:02:00.000Z'
const SECOND_RECHECK_DUE = '2028-06-11T10:02:00.000Z'

type DatabaseInstrumentation = {
  onPrepare?: (query: string) => void
  afterCandidatePage?: (pageNumber: number) => void | Promise<void>
}

class AfterAllStatement implements D1PreparedStatement {
  private readonly statement: D1PreparedStatement
  private readonly afterAll: () => void | Promise<void>

  constructor(statement: D1PreparedStatement, afterAll: () => void | Promise<void>) {
    this.statement = statement
    this.afterAll = afterAll
  }

  bind(...values: unknown[]): D1PreparedStatement {
    return new AfterAllStatement(this.statement.bind(...values), this.afterAll)
  }

  first<T = unknown>(colName: string): Promise<T | null>
  first<T = Record<string, unknown>>(): Promise<T | null>
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
    return colName === undefined ? this.statement.first<T>() : this.statement.first<T>(colName)
  }

  run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    return this.statement.run<T>()
  }

  async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
    const result = await this.statement.all<T>()
    await this.afterAll()
    return result
  }

  raw<T = unknown[]>(options: { columnNames: true }): Promise<[string[], ...T[]]>
  raw<T = unknown[]>(options?: { columnNames?: false }): Promise<T[]>
  raw<T = unknown[]>(options?: { columnNames?: boolean }): Promise<T[] | [string[], ...T[]]> {
    return options?.columnNames === true
      ? this.statement.raw<T>({ columnNames: true })
      : this.statement.raw<T>({ columnNames: false })
  }
}

function instrumentDatabase(db: D1Database, instrumentation: DatabaseInstrumentation): D1Database {
  let candidatePage = 0
  return {
    prepare(query: string): D1PreparedStatement {
      instrumentation.onPrepare?.(query)
      const statement = db.prepare(query)
      if (
        instrumentation.afterCandidatePage === undefined ||
        !query.includes('FROM registry_employers AS candidate')
      ) {
        return statement
      }
      return new AfterAllStatement(statement, async () => {
        candidatePage += 1
        await instrumentation.afterCandidatePage?.(candidatePage)
      })
    },
    batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
      return db.batch<T>(statements)
    },
    exec(query: string): Promise<D1ExecResult> {
      return db.exec(query)
    },
    withSession(constraintOrBookmark?: D1SessionBookmark | D1SessionConstraint): D1DatabaseSession {
      return db.withSession(constraintOrBookmark)
    },
    dump(): Promise<ArrayBuffer> {
      return db.dump()
    },
  }
}

function employer(
  id: string,
  sequence: number,
  anchorKind: 'exact' | 'borough-centroid' | 'city-centroid' = 'borough-centroid',
): ApprovedEmployer {
  const anchor: ApprovedEmployer['anchor'] =
    anchorKind === 'exact'
      ? {
          kind: 'exact',
          confidence: 'verified',
          label: `${id} office`,
          address: `${sequence} Broadway, New York, NY`,
          borough: 'manhattan',
          latitude: 40.71 + sequence / 1000,
          longitude: -74.01 - sequence / 1000,
          evidence: [
            {
              url: `https://${id}.example/office`,
              kind: 'office',
              verifiedAt: '2026-08-11',
            },
          ],
          reviewedAt: '2026-08-11',
        }
      : anchorKind === 'borough-centroid'
        ? {
            kind: 'borough-centroid',
            confidence: 'borough',
            label: `${id} Manhattan fallback`,
            address: null,
            borough: 'manhattan',
            latitude: 40.7831,
            longitude: -73.9712,
            evidence: [
              {
                url: `https://${id}.example/careers`,
                kind: 'careers',
                verifiedAt: '2026-08-11',
              },
            ],
            reviewedAt: '2026-08-11',
          }
        : {
            kind: 'city-centroid',
            confidence: 'city',
            label: `${id} NYC fallback`,
            address: null,
            borough: null,
            latitude: 40.7128,
            longitude: -74.006,
            evidence: [
              {
                url: `https://${id}.example/careers`,
                kind: 'careers',
                verifiedAt: '2026-08-11',
              },
            ],
            reviewedAt: '2026-08-11',
          }

  return {
    sequence,
    id,
    name: `${id} Incorporated`,
    domain: `${id}.example`,
    anchor,
    board: {
      provider: 'greenhouse',
      boardToken: `${id}-board`,
      sourceUrl: `https://boards.greenhouse.io/${id}-board`,
      verifiedAt: '2026-08-11',
    },
    representativeRole: {
      providerJobId: 'job-1',
      title: 'Software Engineer',
      location: 'New York, NY',
      url: `https://boards.greenhouse.io/${id}-board/jobs/job-1`,
      roleFamily: 'engineering',
      ruleId: 'include.engineering',
      ruleVersion: 'test-role-v1',
    },
  }
}

async function installRegistry(
  registry: readonly ApprovedEmployer[],
  version = 'registry-v1',
): Promise<void> {
  await replaceEmployerRegistry(env.DB, registry, version, '2026-08-11')
}

async function seedMatchingFutureStates(registry: readonly ApprovedEmployer[]): Promise<void> {
  const seeded = await Promise.all(
    registry.map(async ({ id, anchor }) => {
      const canonicalAnchor = JSON.stringify([
        anchor.kind,
        anchor.confidence,
        anchor.label,
        anchor.address,
        anchor.borough,
        anchor.latitude,
        anchor.longitude,
        anchor.evidence,
        anchor.reviewedAt,
      ])
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonicalAnchor))
      const fingerprint = Array.from(new Uint8Array(digest), (byte) =>
        byte.toString(16).padStart(2, '0'),
      ).join('')
      return {
        companyId: id,
        runId: `seed-run-${id}`,
        placeId: `seed-place-${id}`,
        fingerprint,
      }
    }),
  )
  const statements: D1PreparedStatement[] = []
  for (let offset = 0; offset < seeded.length; offset += 1_000) {
    const payload = JSON.stringify(seeded.slice(offset, offset + 1_000))
    statements.push(
      env.DB.prepare(
        `INSERT INTO office_place_runs (
           id, company_id, run_trigger, registry_version, baseline_anchor_fingerprint,
           query_variant, state, outcome, selected_place_id, attempt_count, started_at,
           completed_at, next_eligible_at, error_code
         )
         SELECT
           json_extract(value, '$.runId'), json_extract(value, '$.companyId'), 'test',
           'registry-v1', json_extract(value, '$.fingerprint'), 'office', 'selected',
           'selected', json_extract(value, '$.placeId'), 1, ?, ?, NULL, NULL
         FROM json_each(?)`,
      ).bind(T0, T1, payload),
      env.DB.prepare(
        `INSERT INTO registry_place_state (
           company_id, place_id, selected_run_id, selected_at, registry_version,
           baseline_anchor_fingerprint, next_recheck_at, suppressed, updated_at
         )
         SELECT
           json_extract(value, '$.companyId'), json_extract(value, '$.placeId'),
           json_extract(value, '$.runId'), ?, 'registry-v1',
           json_extract(value, '$.fingerprint'), ?, 0, ?
         FROM json_each(?)`,
      ).bind(T1, RECHECK_DUE, T1, payload),
    )
  }
  statements.push(env.DB.prepare('DELETE FROM office_place_admissions'))
  await env.DB.batch(statements)
}

function reservedRun(result: ReservePlaceRunResult): PlaceRun {
  if (result.status !== 'reserved') {
    throw new Error(`Expected a reservation, received ${result.reason}`)
  }
  return result.run
}

async function insertRawRunningRun(
  id: string,
  companyId: string,
  attemptCount: number,
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO office_place_runs (
       id, company_id, run_trigger, registry_version, baseline_anchor_fingerprint,
       query_variant, state, outcome, selected_place_id, attempt_count, started_at,
       completed_at, next_eligible_at, error_code
     ) VALUES (?, ?, 'test', 'registry-v1', ?, NULL, 'running', NULL, NULL, ?, ?, NULL, NULL, NULL)`,
  )
    .bind(id, companyId, '0'.repeat(64), attemptCount, T0)
    .run()
}

const terminalCallers = [
  [
    'selection',
    (runId: string, now = T_HALF) => completePlaceRunWithSelection(env.DB, runId, 'place-terminal', now),
    'selected',
  ],
  [
    'no-selection',
    (runId: string, now = T_HALF) => completePlaceRunWithoutSelection(env.DB, runId, now),
    'completed',
  ],
  [
    'budget exhaustion',
    (runId: string, now = T_HALF) => completePlaceRunForBudgetExhaustion(env.DB, runId, now),
    'completed',
  ],
  [
    'failure',
    (runId: string, now = T_HALF) => failPlaceRun(env.DB, runId, 'terminal-failure', now),
    'failed',
  ],
] as const

describe('D1 Google Places office anchor repository', () => {
  beforeEach(async () => {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM office_place_active_lease'),
      env.DB.prepare("DELETE FROM office_place_runs WHERE state = 'running'"),
      env.DB.prepare('DELETE FROM office_place_admissions'),
    ])
  })

  it('selects the oldest eligible centroid in stable registry order', async () => {
    await installRegistry([
      employer('later', 20, 'city-centroid'),
      employer('earlier', 10, 'borough-centroid'),
    ])

    const run = reservedRun(await reserveNextPlaceRun(env.DB, 'test', T0, () => 'run-oldest'))

    expect(run).toMatchObject({
      id: 'run-oldest',
      companyId: 'earlier',
      trigger: 'test',
      registryVersion: 'registry-v1',
      state: 'running',
      outcome: null,
      selectedPlaceId: null,
      attemptCount: 0,
      startedAt: T0,
    })
    expect(run.baselineAnchorFingerprint).not.toBe('')
  })

  it('never reserves a checked-in exact anchor', async () => {
    await installRegistry([employer('exact-first', 1, 'exact'), employer('centroid', 2)])

    const run = reservedRun(await reserveNextPlaceRun(env.DB, 'scheduled', T0, () => 'run-centroid'))

    expect(run.companyId).toBe('centroid')
  })

  it('stores only generic no-selection and applies its 30-day cooldown', async () => {
    await installRegistry([employer('company-no-selection', 1)])
    const run = reservedRun(await reserveNextPlaceRun(env.DB, 'test', T0, () => 'run-no-selection'))

    const completion = await completePlaceRunWithoutSelection(env.DB, run.id, T1)
    expect(completion).toMatchObject({
      status: 'completed',
      run: {
        state: 'completed',
        outcome: 'no-selection',
        selectedPlaceId: null,
        nextEligibleAt: NO_SELECTION_DUE,
      },
    })
    expect(
      await reserveNextPlaceRun(env.DB, 'test', '2026-09-10T10:00:59.999Z', () => 'run-too-soon'),
    ).toEqual({ status: 'not-reserved', reason: 'no-eligible-employer' })

    const next = reservedRun(
      await reserveNextPlaceRun(env.DB, 'test', NO_SELECTION_DUE, () => 'run-after-cooldown'),
    )
    expect(next.companyId).toBe('company-no-selection')
  })

  it('records budget exhaustion only through its explicit generic outcome', async () => {
    await installRegistry([employer('company-budget', 1)])
    const run = reservedRun(await reserveNextPlaceRun(env.DB, 'test', T0, () => 'run-budget'))

    expect(await completePlaceRunForBudgetExhaustion(env.DB, run.id, T1)).toMatchObject({
      status: 'completed',
      run: {
        state: 'completed',
        outcome: 'budget-exhausted',
        selectedPlaceId: null,
        nextEligibleAt: NO_SELECTION_DUE,
      },
    })
  })

  it('applies a 24-hour cooldown to provider failures', async () => {
    await installRegistry([employer('provider-failure', 1)])
    const run = reservedRun(await reserveNextPlaceRun(env.DB, 'test', T0, () => 'run-failure'))

    const completion = await failPlaceRun(env.DB, run.id, 'network-failure', T1)
    expect(completion).toMatchObject({
      status: 'failed',
      run: {
        outcome: 'provider-unavailable',
        errorCode: 'network-failure',
        nextEligibleAt: PROVIDER_DUE,
      },
    })
    expect(
      await reserveNextPlaceRun(env.DB, 'test', '2026-08-12T10:00:59.999Z', () => 'run-too-soon'),
    ).toEqual({ status: 'not-reserved', reason: 'no-eligible-employer' })
    expect(
      reservedRun(await reserveNextPlaceRun(env.DB, 'test', PROVIDER_DUE, () => 'run-retry')).companyId,
    ).toBe('provider-failure')
  })

  it('admits at most four runs in one UTC day', async () => {
    const registry = Array.from({ length: 5 }, (_, index) => employer(`company-${index + 1}`, index + 1))
    await installRegistry(registry)

    for (let index = 0; index < 4; index += 1) {
      const run = reservedRun(
        await reserveNextPlaceRun(env.DB, 'test', T0, () => `run-daily-${index + 1}`),
      )
      await completePlaceRunWithoutSelection(env.DB, run.id, T1)
    }

    expect(await reserveNextPlaceRun(env.DB, 'test', T1, () => 'run-daily-5')).toEqual({
      status: 'not-reserved',
      reason: 'daily-cap',
    })
    expect(
      reservedRun(
        await reserveNextPlaceRun(
          env.DB,
          'test',
          '2026-08-12T00:00:00.000Z',
          () => 'run-next-day',
        ),
      ).companyId,
    ).toBe('company-5')
  })

  it('preserves daily admissions and run history after seed removal and still denies the fifth run', async () => {
    const registry = Array.from({ length: 5 }, (_, index) => employer(`durable-${index + 1}`, index + 1))
    await installRegistry(registry)

    for (let index = 0; index < 4; index += 1) {
      const run = reservedRun(
        await reserveNextPlaceRun(env.DB, 'test', T0, () => `run-durable-${index + 1}`),
      )
      await completePlaceRunWithoutSelection(env.DB, run.id, T1)
    }

    await installRegistry([registry[4]!], 'registry-v2')

    expect(await env.DB.prepare('SELECT COUNT(*) AS count FROM office_place_runs').first('count')).toBe(4)
    expect(
      await env.DB.prepare('SELECT run_id, admitted_day, admitted_at FROM office_place_admissions ORDER BY run_id').all(),
    ).toMatchObject({
      results: Array.from({ length: 4 }, (_, index) => ({
        run_id: `run-durable-${index + 1}`,
        admitted_day: '2026-08-11',
        admitted_at: T0,
      })),
    })
    expect(await reserveNextPlaceRun(env.DB, 'test', T1, () => 'run-durable-5')).toEqual({
      status: 'not-reserved',
      reason: 'daily-cap',
    })
    expect(await env.DB.prepare('SELECT COUNT(*) AS count FROM office_place_admissions').first('count')).toBe(4)
  })

  it('reserves only one global active run under concurrent admission', async () => {
    await installRegistry([employer('concurrent', 1)])

    const results = await Promise.all([
      reserveNextPlaceRun(env.DB, 'test', T0, () => 'run-left'),
      reserveNextPlaceRun(env.DB, 'scheduled', T0, () => 'run-right'),
    ])

    expect(results.filter(({ status }) => status === 'reserved')).toHaveLength(1)
    expect(results.filter(({ status }) => status === 'not-reserved')).toEqual([
      { status: 'not-reserved', reason: 'active-run' },
    ])
    expect(
      await env.DB.prepare("SELECT COUNT(*) AS count FROM office_place_runs WHERE state = 'running'").first(
        'count',
      ),
    ).toBe(1)
    expect(await env.DB.prepare('SELECT COUNT(*) AS count FROM office_place_admissions').first('count')).toBe(1)
  })

  it.each(terminalCallers)(
    'releases the active lease through the %s terminal transition',
    async (_name, settle, expectedStatus) => {
      await installRegistry([employer('terminal-release', 1)])
      const run = reservedRun(await reserveNextPlaceRun(env.DB, 'test', T0, () => 'run-terminal-release'))

      expect((await settle(run.id)).status).toBe(expectedStatus)
      expect(await env.DB.prepare('SELECT run_id FROM office_place_active_lease').first('run_id')).toBeNull()
    },
  )

  it('releases the active lease through a stale transition before expiry', async () => {
    await installRegistry([employer('stale-release', 1), employer('stale-next', 2)])
    const run = reservedRun(await reserveNextPlaceRun(env.DB, 'test', T0, () => 'run-stale-release'))
    await installRegistry(
      [employer('stale-release', 1, 'exact'), employer('stale-next', 2)],
      'registry-v2',
    )

    expect(await completePlaceRunWithSelection(env.DB, run.id, 'place-stale-release', T_HALF)).toMatchObject({
      status: 'stale',
      run: { state: 'stale', outcome: 'stale-registry' },
    })
    expect(await env.DB.prepare('SELECT run_id FROM office_place_active_lease').first('run_id')).toBeNull()
    expect(
      reservedRun(await reserveNextPlaceRun(env.DB, 'test', T_HALF, () => 'run-after-stale')).companyId,
    ).toBe('stale-next')
  })

  it('allows only one concurrent completion to win the active Place ID pointer', async () => {
    await installRegistry([employer('completion-race', 1)])
    const run = reservedRun(await reserveNextPlaceRun(env.DB, 'test', T0, () => 'run-completion-race'))

    const results = await Promise.all([
      completePlaceRunWithSelection(env.DB, run.id, 'place-left', T1),
      completePlaceRunWithSelection(env.DB, run.id, 'place-right', T1),
    ])

    expect(results.filter(({ status }) => status === 'selected')).toHaveLength(1)
    expect(results.filter(({ status }) => status === 'not-completed')).toHaveLength(1)
    const selected = results.find((result) => result.status === 'selected')
    if (selected === undefined || selected.status !== 'selected') {
      throw new Error('Expected one selected completion result')
    }
    const active = await readActivePlaceIds(env.DB)
    expect(active).toHaveLength(1)
    expect(active[0]).toMatchObject({
      placeId: selected.run.selectedPlaceId,
      selectedRunId: selected.run.id,
    })
    expect(
      await env.DB.prepare('SELECT state, selected_place_id FROM office_place_runs WHERE id = ?')
        .bind(run.id)
        .first(),
    ).toEqual({
      state: 'selected',
      selected_place_id: selected.run.selectedPlaceId,
    })
  })

  it('commits one selected Place ID when registry version and anchor fingerprint still match', async () => {
    await installRegistry([employer('matching', 1)])
    const run = reservedRun(await reserveNextPlaceRun(env.DB, 'manual', T0, () => 'run-matching'))

    const completion = await completePlaceRunWithSelection(env.DB, run.id, 'place-matching', T1)

    expect(completion).toMatchObject({
      status: 'selected',
      run: {
        state: 'selected',
        outcome: 'selected',
        selectedPlaceId: 'place-matching',
        completedAt: T1,
        nextEligibleAt: null,
      },
    })
    expect(await readActivePlaceIds(env.DB)).toEqual([
      {
        companyId: 'matching',
        placeId: 'place-matching',
        selectedRunId: run.id,
        selectedAt: T1,
        registryVersion: run.registryVersion,
        baselineAnchorFingerprint: run.baselineAnchorFingerprint,
        nextRecheckAt: RECHECK_DUE,
      },
    ])

    expect(
      await env.DB.prepare('SELECT * FROM registry_place_state WHERE company_id = ?').bind('matching').first(),
    ).toMatchObject({
      registry_version: run.registryVersion,
      baseline_anchor_fingerprint: run.baselineAnchorFingerprint,
      next_recheck_at: RECHECK_DUE,
    })
  })

  it('increments a content-free singleton generation for Place-state insert, update, and delete', async () => {
    const company = employer('generation-fenced', 1)
    await installRegistry([company])
    const baseline = await readPlaceStateGeneration(env.DB)
    const run = reservedRun(
      await reserveNextPlaceRun(env.DB, 'test', T0, () => 'run-generation-fenced'),
    )

    await expect(
      completePlaceRunWithSelection(env.DB, run.id, 'opaque-generation-place-id', T1),
    ).resolves.toMatchObject({ status: 'selected' })
    expect(await readPlaceStateGeneration(env.DB)).toBe(baseline + 1)

    await env.DB.prepare('UPDATE registry_place_state SET suppressed = 1 WHERE company_id = ?')
      .bind(company.id)
      .run()
    expect(await readPlaceStateGeneration(env.DB)).toBe(baseline + 2)

    await env.DB.prepare('DELETE FROM registry_place_state WHERE company_id = ?').bind(company.id).run()
    expect(await readPlaceStateGeneration(env.DB)).toBe(baseline + 3)

    const columns = await env.DB.prepare("PRAGMA table_info('office_place_state_generation')").all<{
      name: string
    }>()
    const generationRow = await env.DB.prepare('SELECT * FROM office_place_state_generation').first()
    expect(columns.results.map(({ name }) => name)).toEqual([
      'singleton_id',
      'generation',
      'published_generation',
    ])
    expect(generationRow).toEqual({
      singleton_id: 1,
      generation: baseline + 3,
      published_generation: 0,
    })
    expect(await readPlacePublicationGeneration(env.DB)).toEqual({
      generation: baseline + 3,
      publishedGeneration: 0,
      pending: true,
    })
    expect(JSON.stringify(generationRow)).not.toContain('opaque-generation-place-id')
    await expect(
      env.DB.prepare(
        'UPDATE office_place_state_generation SET generation = -1 WHERE singleton_id = 1',
      ).run(),
    ).rejects.toThrow(/CHECK constraint failed/i)
    await expect(
      env.DB.prepare(
        'INSERT INTO office_place_state_generation (singleton_id, generation) VALUES (2, 0)',
      ).run(),
    ).rejects.toThrow(/CHECK constraint failed/i)
  })

  it('revalidates only when due, replaces the active pointer, and preserves selected history', async () => {
    await installRegistry([employer('revalidated', 1)])
    const initialRun = reservedRun(
      await reserveNextPlaceRun(env.DB, 'test', T0, () => 'run-selected-initially'),
    )
    await completePlaceRunWithSelection(env.DB, initialRun.id, 'place-initial', T1)

    expect(await readActivePlaceIds(env.DB)).toHaveLength(1)
    expect(
      await reserveNextPlaceRun(env.DB, 'test', '2027-07-11T10:00:59.999Z', () => 'run-too-early'),
    ).toEqual({ status: 'not-reserved', reason: 'no-eligible-employer' })

    const recheckRun = reservedRun(
      await reserveNextPlaceRun(env.DB, 'test', RECHECK_DUE, () => 'run-revalidation'),
    )
    expect(recheckRun.companyId).toBe('revalidated')

    expect(
      await completePlaceRunWithSelection(
        env.DB,
        recheckRun.id,
        'place-revalidated',
        RECHECKED_AT,
        'corporate-office',
        2,
      ),
    ).toMatchObject({
      status: 'selected',
      run: {
        id: recheckRun.id,
        state: 'selected',
        outcome: 'selected',
        selectedPlaceId: 'place-revalidated',
      },
    })

    expect(await readActivePlaceIds(env.DB)).toEqual([
      {
        companyId: 'revalidated',
        placeId: 'place-revalidated',
        selectedRunId: recheckRun.id,
        selectedAt: RECHECKED_AT,
        registryVersion: recheckRun.registryVersion,
        baselineAnchorFingerprint: recheckRun.baselineAnchorFingerprint,
        nextRecheckAt: SECOND_RECHECK_DUE,
      },
    ])
    expect(
      await env.DB.prepare(
        `SELECT id, state, outcome, selected_place_id
         FROM office_place_runs
         WHERE company_id = ?
         ORDER BY started_at, id`,
      )
        .bind('revalidated')
        .all(),
    ).toMatchObject({
      results: [
        {
          id: initialRun.id,
          state: 'selected',
          outcome: 'selected',
          selected_place_id: 'place-initial',
        },
        {
          id: recheckRun.id,
          state: 'selected',
          outcome: 'selected',
          selected_place_id: 'place-revalidated',
        },
      ],
    })
  })

  it('never automatically revalidates a suppressed state when it drifts or becomes due', async () => {
    await installRegistry([employer('suppressed-due', 1)])
    const run = reservedRun(await reserveNextPlaceRun(env.DB, 'test', T0, () => 'run-suppressed'))
    await completePlaceRunWithSelection(env.DB, run.id, 'place-suppressed', T1)
    await env.DB.prepare(
      'UPDATE registry_place_state SET suppressed = 1, updated_at = ? WHERE company_id = ?',
    )
      .bind(RECHECK_DUE, 'suppressed-due')
      .run()

    await installRegistry([employer('suppressed-due', 1)], 'registry-v2')

    expect(await readActivePlaceIds(env.DB)).toEqual([])
    expect(await reserveNextPlaceRun(env.DB, 'test', T1, () => 'run-suppressed-drift')).toEqual({
      status: 'not-reserved',
      reason: 'no-eligible-employer',
    })
    expect(await reserveNextPlaceRun(env.DB, 'test', RECHECK_DUE, () => 'run-suppressed-recheck')).toEqual({
      status: 'not-reserved',
      reason: 'no-eligible-employer',
    })
  })

  it('orders due revalidations by oldest due date before registry sequence', async () => {
    await installRegistry([employer('earlier-sequence', 1), employer('older-due', 2)])
    const first = reservedRun(await reserveNextPlaceRun(env.DB, 'test', T0, () => 'run-order-first'))
    await completePlaceRunWithSelection(env.DB, first.id, 'place-order-first', T1)
    const second = reservedRun(await reserveNextPlaceRun(env.DB, 'test', T1, () => 'run-order-second'))
    await completePlaceRunWithSelection(env.DB, second.id, 'place-order-second', '2026-08-11T10:02:00.000Z')

    await env.DB.prepare(
      `UPDATE registry_place_state
       SET next_recheck_at = CASE company_id
         WHEN 'earlier-sequence' THEN '2027-07-10T10:00:00.000Z'
         ELSE '2027-07-09T10:00:00.000Z'
       END`,
    ).run()

    expect(
      reservedRun(
        await reserveNextPlaceRun(env.DB, 'test', '2027-07-11T10:00:00.000Z', () => 'run-oldest-due'),
      ).companyId,
    ).toBe('older-due')
  })

  it('fences active Place IDs and immediately reserves when the registry version drifts', async () => {
    const company = employer('version-fenced', 1)
    await installRegistry([company], 'registry-v1')
    const run = reservedRun(await reserveNextPlaceRun(env.DB, 'test', T0, () => 'run-version-fenced'))
    await completePlaceRunWithSelection(env.DB, run.id, 'place-version-fenced', T1)

    await installRegistry([company], 'registry-v2')

    expect(await readActivePlaceIds(env.DB)).toEqual([])
    expect(reservedRun(await reserveNextPlaceRun(env.DB, 'test', T1, () => 'run-version-drift'))).toMatchObject({
      id: 'run-version-drift',
      companyId: company.id,
      registryVersion: 'registry-v2',
    })
  })

  it('fences active Place IDs and immediately reserves when the same-version fingerprint drifts', async () => {
    const company = employer('fingerprint-fenced', 1)
    await installRegistry([company], 'registry-v1')
    const run = reservedRun(
      await reserveNextPlaceRun(env.DB, 'test', T0, () => 'run-fingerprint-fenced'),
    )
    await completePlaceRunWithSelection(env.DB, run.id, 'place-fingerprint-fenced', T1)

    await installRegistry(
      [{ ...company, anchor: { ...company.anchor, label: 'Changed after selection' } }],
      'registry-v1',
    )

    expect(await readActivePlaceIds(env.DB)).toEqual([])
    expect(
      reservedRun(await reserveNextPlaceRun(env.DB, 'test', T1, () => 'run-fingerprint-drift')),
    ).toMatchObject({
      id: 'run-fingerprint-drift',
      companyId: company.id,
      registryVersion: 'registry-v1',
    })
  })

  it('reserves same-version fingerprint drift after 250 matching future states', async () => {
    const registry = Array.from({ length: 251 }, (_, index) =>
      employer(`page-candidate-${String(index + 1).padStart(3, '0')}`, index + 1),
    )
    await installRegistry(registry)
    await seedMatchingFutureStates(registry)
    const drifted = registry[250]!
    await installRegistry([
      ...registry.slice(0, 250),
      { ...drifted, anchor: { ...drifted.anchor, label: 'Drifted candidate on row 251' } },
    ])

    expect(
      reservedRun(await reserveNextPlaceRun(env.DB, 'test', T1, () => 'run-row-251-drift')),
    ).toMatchObject({
      id: 'run-row-251-drift',
      companyId: drifted.id,
      registryVersion: 'registry-v1',
    })
  })

  it('does not skip a drift candidate when an earlier row is deleted between pages', async () => {
    const registry = Array.from({ length: 601 }, (_, index) =>
      employer(`delete-page-${String(index + 1).padStart(3, '0')}`, index + 1),
    )
    await installRegistry(registry)
    await seedMatchingFutureStates(registry)
    const drifted = registry[600]!
    const withDrift = registry.map((item) =>
      item.id === drifted.id
        ? { ...item, anchor: { ...item.anchor, label: 'Final drift candidate' } }
        : item,
    )
    await installRegistry(withDrift)
    let candidatePages = 0
    const db = instrumentDatabase(env.DB, {
      afterCandidatePage: async (pageNumber) => {
        candidatePages += 1
        if (pageNumber === 1) {
          await env.DB.prepare('DELETE FROM registry_employers WHERE company_id = ?')
            .bind(withDrift[0]!.id)
            .run()
        }
      },
    })

    expect(reservedRun(await reserveNextPlaceRun(db, 'test', T1, () => 'run-after-delete'))).toMatchObject({
      id: 'run-after-delete',
      companyId: drifted.id,
    })
    expect(candidatePages).toBeGreaterThanOrEqual(2)
  })

  it('restarts a scan when the registry generation changes and reserves from the current generation', async () => {
    const oldRegistry = Array.from({ length: 501 }, (_, index) =>
      employer(`old-generation-${String(index + 1).padStart(3, '0')}`, index + 1),
    )
    await installRegistry(oldRegistry, 'registry-v1')
    await seedMatchingFutureStates(oldRegistry)
    const current = {
      ...oldRegistry[0]!,
      anchor: { ...oldRegistry[0]!.anchor, label: 'Current generation anchor' },
    }
    const db = instrumentDatabase(env.DB, {
      afterCandidatePage: async (pageNumber) => {
        if (pageNumber === 1) await installRegistry([current], 'registry-v2')
      },
    })

    expect(reservedRun(await reserveNextPlaceRun(db, 'test', T1, () => 'run-current-generation'))).toMatchObject({
      id: 'run-current-generation',
      companyId: current.id,
      registryVersion: 'registry-v2',
    })
  })

  it('stays within the D1 statement budget for 12,000 noneligible employers without an empty page', async () => {
    const registry = Array.from({ length: 12_000 }, (_, index) =>
      employer(`budget-page-${String(index + 1).padStart(5, '0')}`, index + 1),
    )
    await installRegistry(registry)
    await seedMatchingFutureStates(registry)
    let preparedStatements = 0
    let candidatePages = 0
    const db = instrumentDatabase(env.DB, {
      onPrepare: () => {
        preparedStatements += 1
      },
      afterCandidatePage: () => {
        candidatePages += 1
      },
    })

    await expect(reserveNextPlaceRun(db, 'test', T1, () => 'run-query-budget')).resolves.toEqual({
      status: 'not-reserved',
      reason: 'no-eligible-employer',
    })
    expect(candidatePages).toBe(20)
    expect(preparedStatements).toBeLessThanOrEqual(50)
  })

  it('stays within the D1 statement budget when two full 12,000-employer generations are scanned', async () => {
    const registry = Array.from({ length: 12_000 }, (_, index) =>
      employer(`restart-budget-old-${String(index + 1).padStart(5, '0')}`, index + 1),
    )
    const currentRegistry = registry
    await installRegistry(registry, 'registry-v1')
    await seedMatchingFutureStates(registry)
    let preparedStatements = 0
    let candidatePages = 0
    const db = instrumentDatabase(env.DB, {
      onPrepare: () => {
        preparedStatements += 1
      },
      afterCandidatePage: async (pageNumber) => {
        candidatePages += 1
        if (pageNumber === 20) await installRegistry(currentRegistry, 'registry-v2')
      },
    })

    expect(
      reservedRun(await reserveNextPlaceRun(db, 'test', T1, () => 'run-restart-query-budget')),
    ).toMatchObject({
      id: 'run-restart-query-budget',
      companyId: currentRegistry[0]!.id,
      registryVersion: 'registry-v2',
    })
    expect(candidatePages).toBe(40)
    expect(preparedStatements).toBeLessThanOrEqual(50)
  })

  it('selects the globally oldest due candidate when eligible rows span pages', async () => {
    const registry = Array.from({ length: 601 }, (_, index) =>
      employer(`due-page-${String(index + 1).padStart(3, '0')}`, index + 1),
    )
    await installRegistry(registry)
    await seedMatchingFutureStates(registry)
    await env.DB.prepare(
      `UPDATE registry_place_state
       SET next_recheck_at = CASE company_id
         WHEN ? THEN '2027-07-10T10:00:00.000Z'
         WHEN ? THEN '2027-07-09T10:00:00.000Z'
         ELSE next_recheck_at
       END`,
    )
      .bind(registry[0]!.id, registry[600]!.id)
      .run()
    let candidatePages = 0
    const db = instrumentDatabase(env.DB, {
      afterCandidatePage: () => {
        candidatePages += 1
      },
    })

    expect(
      reservedRun(
        await reserveNextPlaceRun(
          db,
          'test',
          '2027-07-11T10:00:00.000Z',
          () => 'run-global-oldest-due',
        ),
      ).companyId,
    ).toBe(registry[600]!.id)
    expect(candidatePages).toBeGreaterThanOrEqual(2)
  })

  it('returns no eligible employer after scanning a full page of matching future states', async () => {
    const registry = Array.from({ length: 250 }, (_, index) =>
      employer(`no-drift-${String(index + 1).padStart(3, '0')}`, index + 1),
    )
    await installRegistry(registry)
    await seedMatchingFutureStates(registry)

    await expect(reserveNextPlaceRun(env.DB, 'test', T1, () => 'run-no-drift')).resolves.toEqual({
      status: 'not-reserved',
      reason: 'no-eligible-employer',
    })
  })

  it('records stale-registry without selecting when the registry version or fingerprint changes', async () => {
    const original = employer('changing', 1)
    await installRegistry([original], 'registry-v1')
    const versionRun = reservedRun(
      await reserveNextPlaceRun(env.DB, 'test', T0, () => 'run-stale-version'),
    )

    await installRegistry([original], 'registry-v2')
    expect(await completePlaceRunWithSelection(env.DB, versionRun.id, 'place-stale-version', T1)).toMatchObject({
      status: 'stale',
      run: { state: 'stale', outcome: 'stale-registry', nextEligibleAt: T1 },
    })

    const fingerprintRun = reservedRun(
      await reserveNextPlaceRun(env.DB, 'test', T1, () => 'run-stale-fingerprint'),
    )
    const changed: ApprovedEmployer = {
      ...original,
      anchor: { ...original.anchor, label: 'Changed baseline label' },
    }
    await installRegistry([changed], 'registry-v2')

    expect(
      await completePlaceRunWithSelection(
        env.DB,
        fingerprintRun.id,
        'place-stale-fingerprint',
        T1,
      ),
    ).toMatchObject({
      status: 'stale',
      run: { state: 'stale', outcome: 'stale-registry', nextEligibleAt: T1 },
    })
    expect(await readActivePlaceIds(env.DB)).toEqual([])
  })

  it('rejects selection when the employer becomes non-centroid', async () => {
    const company = employer('became-exact', 1)
    await installRegistry([company])
    const run = reservedRun(await reserveNextPlaceRun(env.DB, 'test', T0, () => 'run-became-exact'))

    await installRegistry([employer('became-exact', 1, 'exact')])

    expect(await completePlaceRunWithSelection(env.DB, run.id, 'place-not-selected', T1)).toMatchObject({
      status: 'stale',
      run: { state: 'stale', outcome: 'stale-registry', selectedPlaceId: null },
    })
    expect(await readActivePlaceIds(env.DB)).toEqual([])
  })

  it('marks selection stale after seed removal while preserving its active run', async () => {
    await installRegistry([employer('removed-while-running', 1)])
    const run = reservedRun(await reserveNextPlaceRun(env.DB, 'test', T0, () => 'run-removed-while-running'))

    await installRegistry([], 'registry-empty')

    expect(await completePlaceRunWithSelection(env.DB, run.id, 'place-not-selected', T1)).toMatchObject({
      status: 'stale',
      run: {
        id: run.id,
        companyId: 'removed-while-running',
        state: 'stale',
        outcome: 'stale-registry',
        selectedPlaceId: null,
      },
    })
    expect(await readActivePlaceIds(env.DB)).toEqual([])
  })

  it.each(terminalCallers)('releases a retained matching lease through %s settlement', async (name, settle, expectedStatus) => {
    await installRegistry([employer('leased-a', 1)])
    const runA = reservedRun(await reserveNextPlaceRun(env.DB, 'test', T0, () => 'run-leased-a'))
    await env.DB.prepare('DELETE FROM registry_employers WHERE company_id = ?').bind('leased-a').run()
    await installRegistry([employer('leased-b', 1)], 'registry-v2')

    expect(await reserveNextPlaceRun(env.DB, 'test', T_HALF, () => 'run-leased-b-blocked')).toEqual({
      status: 'not-reserved',
      reason: 'active-run',
    })
    expect(await settle(runA.id)).toMatchObject({
      status: name === 'selection' ? 'stale' : expectedStatus,
      run: { id: runA.id, companyId: 'leased-a' },
    })
    expect(await env.DB.prepare('SELECT run_id FROM office_place_active_lease').first('run_id')).toBeNull()
    expect(
      reservedRun(await reserveNextPlaceRun(env.DB, 'test', T_HALF, () => 'run-leased-b')).companyId,
    ).toBe('leased-b')
  })

  it('recovers from an abandoned operation when its active lease expires', async () => {
    await installRegistry([employer('lease-expiry', 1)])
    const abandoned = reservedRun(await reserveNextPlaceRun(env.DB, 'test', T0, () => 'run-abandoned'))

    expect(await reserveNextPlaceRun(env.DB, 'test', T_HALF, () => 'run-before-expiry')).toEqual({
      status: 'not-reserved',
      reason: 'active-run',
    })
    expect(await env.DB.prepare('SELECT run_id FROM office_place_active_lease').first('run_id')).toBe(abandoned.id)

    const recovered = reservedRun(await reserveNextPlaceRun(env.DB, 'test', T1, () => 'run-recovered'))

    expect(recovered.id).toBe('run-recovered')
    expect(await env.DB.prepare('SELECT id FROM office_place_runs WHERE id = ?').bind(abandoned.id).first()).toBeNull()
    expect(await env.DB.prepare('SELECT run_id FROM office_place_active_lease').first('run_id')).toBe(recovered.id)
  })

  it.each(terminalCallers)(
    'does not let an expired %s caller release a newer active lease',
    async (_name, settle) => {
      await installRegistry([employer('lease-owner', 1)])
      const oldRun = reservedRun(await reserveNextPlaceRun(env.DB, 'test', T0, () => 'run-old-owner'))
      const newRun = reservedRun(await reserveNextPlaceRun(env.DB, 'test', T1, () => 'run-new-owner'))

      expect(await settle(oldRun.id, T1)).toEqual({
        status: 'not-completed',
        reason: 'not-found',
      })
      expect(await env.DB.prepare('SELECT run_id FROM office_place_active_lease').first('run_id')).toBe(newRun.id)
      expect(
        await reserveNextPlaceRun(env.DB, 'test', '2026-08-11T10:01:30.000Z', () => 'run-overlap'),
      ).toEqual({ status: 'not-reserved', reason: 'active-run' })
    },
  )

  it('hides removed seed state from the active projection while preserving Place history', async () => {
    await installRegistry([employer('removed', 1)])
    const run = reservedRun(await reserveNextPlaceRun(env.DB, 'test', T0, () => 'run-removed'))
    await completePlaceRunWithSelection(env.DB, run.id, 'place-removed', T1)
    const generationBefore = await readPlaceStateGeneration(env.DB)

    await installRegistry([], 'registry-empty')

    expect(await readActivePlaceIds(env.DB)).toEqual([])
    expect(await env.DB.prepare('SELECT id, company_id, selected_place_id FROM office_place_runs').first()).toEqual({
      id: run.id,
      company_id: 'removed',
      selected_place_id: 'place-removed',
    })
    expect(await env.DB.prepare('SELECT company_id, place_id, selected_run_id FROM registry_place_state').first()).toEqual({
      company_id: 'removed',
      place_id: 'place-removed',
      selected_run_id: run.id,
    })
    expect(await readPlaceStateGeneration(env.DB)).toBe(generationBefore)
  })

  it('skips an oversized oldest company ID and reserves the next valid centroid', async () => {
    const oversizedCompanyId = 'x'.repeat(129)
    await installRegistry([employer(oversizedCompanyId, 1), employer('bounded-company', 2)])

    expect(reservedRun(await reserveNextPlaceRun(env.DB, 'test', T0, () => 'run-bounded-company'))).toMatchObject({
      id: 'run-bounded-company',
      companyId: 'bounded-company',
    })
  })

  it('returns no eligible employer for an oversized registry version instead of throwing', async () => {
    await installRegistry([employer('oversized-version', 1)], 'v'.repeat(129))

    await expect(reserveNextPlaceRun(env.DB, 'test', T0, () => 'run-oversized-version')).resolves.toEqual({
      status: 'not-reserved',
      reason: 'no-eligible-employer',
    })
  })

  it('enforces strict integer attempts and company ID bounds at the database boundary', async () => {
    const oversizedCompanyId = 'x'.repeat(129)
    await installRegistry([employer('bounded-company', 1), employer(oversizedCompanyId, 2)])

    await expect(insertRawRunningRun('run-invalid-attempt', 'bounded-company', 3)).rejects.toThrow()
    await expect(insertRawRunningRun('run-fractional-attempt', 'bounded-company', 1.5)).rejects.toThrow()
    await expect(insertRawRunningRun('run-oversized-company', oversizedCompanyId, 0)).rejects.toThrow()
    await expect(
      env.DB.prepare(
        `INSERT INTO registry_place_state (
           company_id, place_id, selected_run_id, selected_at, registry_version,
           baseline_anchor_fingerprint, next_recheck_at, suppressed, updated_at
         ) VALUES (?, 'place-oversized', 'run-missing', ?, 'registry-v1', ?, ?, 0, ?)`,
      )
        .bind(oversizedCompanyId, T0, '0'.repeat(64), RECHECK_DUE, T0)
        .run(),
    ).rejects.toThrow(/CHECK constraint failed/i)

    const runSchema = await env.DB.prepare(
      "SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = 'office_place_runs'",
    ).first<string>('sql')
    const stateSchema = await env.DB.prepare(
      "SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = 'registry_place_state'",
    ).first<string>('sql')
    expect(runSchema).toContain('attempt_count IN (0, 1, 2)')
    expect(runSchema).toContain('length(company_id) BETWEEN 1 AND 128')
    expect(stateSchema).toContain('length(company_id) BETWEEN 1 AND 128')

    for (const attemptCount of [0, 1, 2]) {
      const runId = `run-valid-attempt-${attemptCount}`
      await expect(insertRawRunningRun(runId, 'bounded-company', attemptCount)).resolves.toBeUndefined()
      expect(
        await env.DB.prepare('SELECT attempt_count FROM office_place_runs WHERE id = ?')
          .bind(runId)
          .first('attempt_count'),
      ).toBe(attemptCount)
      await env.DB.batch([
        env.DB.prepare('DELETE FROM office_place_active_lease WHERE run_id = ?').bind(runId),
        env.DB.prepare('DELETE FROM office_place_runs WHERE id = ?').bind(runId),
      ])
    }
  })

  it('has no schema field capable of retaining Google response content beyond a Place ID', async () => {
    const runColumns = await env.DB.prepare("PRAGMA table_info('office_place_runs')").all<{ name: string }>()
    const stateColumns = await env.DB.prepare("PRAGMA table_info('registry_place_state')").all<{
      name: string
    }>()
    const admissionColumns = await env.DB.prepare("PRAGMA table_info('office_place_admissions')").all<{
      name: string
    }>()
    const leaseColumns = await env.DB.prepare("PRAGMA table_info('office_place_active_lease')").all<{
      name: string
    }>()

    expect(runColumns.results.map(({ name }) => name)).toEqual([
      'id',
      'company_id',
      'run_trigger',
      'registry_version',
      'baseline_anchor_fingerprint',
      'query_variant',
      'state',
      'outcome',
      'selected_place_id',
      'attempt_count',
      'started_at',
      'completed_at',
      'next_eligible_at',
      'error_code',
    ])
    expect(stateColumns.results.map(({ name }) => name)).toEqual([
      'company_id',
      'place_id',
      'selected_run_id',
      'selected_at',
      'registry_version',
      'baseline_anchor_fingerprint',
      'next_recheck_at',
      'suppressed',
      'updated_at',
    ])
    expect(admissionColumns.results.map(({ name }) => name)).toEqual([
      'run_id',
      'admitted_day',
      'admitted_at',
    ])
    expect(leaseColumns.results.map(({ name }) => name)).toEqual([
      'singleton_id',
      'run_id',
      'started_at',
      'expires_at',
    ])
    expect(await env.DB.prepare("PRAGMA foreign_key_list('office_place_active_lease')").all()).toMatchObject({
      results: [],
    })

    const runSchema = await env.DB.prepare(
      "SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = 'office_place_runs'",
    ).first<string>('sql')
    expect(runSchema).toContain("state IN ('running', 'selected', 'completed', 'stale', 'failed')")
    expect(runSchema).toContain(
      "outcome IN ('selected', 'no-selection', 'provider-unavailable', 'budget-exhausted', 'stale-registry')",
    )
    expect(runSchema).not.toMatch(/no-match|ambiguous|rejected/)

    const forbiddenColumns = new Set([
      'address',
      'coordinate',
      'latitude',
      'longitude',
      'name',
      'display_name',
      'website',
      'type',
      'snippet',
      'payload',
      'response',
      'raw',
      'score',
      'candidate_count',
      'candidate_rank',
      'rejection_reason',
    ])
    expect(
      [
        ...runColumns.results,
        ...stateColumns.results,
        ...admissionColumns.results,
        ...leaseColumns.results,
      ].filter(({ name }) => forbiddenColumns.has(name)),
    ).toEqual([])
  })
})
