import { env } from 'cloudflare:workers'
import { describe, expect, it, vi } from 'vitest'

import type { BoardConfig, Company } from '../../src/data/types'
import type { BoardSnapshot } from '../../src/data/job-boards/types'
import {
  readRefreshRunState,
  readRefreshRunSourceStatus,
} from '../db/repository'
import {
  boardId,
  job,
  seedCompany,
  snapshot,
  T0,
  T1,
  T2,
  T3,
} from '../test/normalized-seed'
import { consumeRefreshMessage, type RefreshMessageHandle } from './consumer'
import { BoardOperationFailure } from './fetch-board'
import type { JsonField } from '../../src/data/types'
import { startRefreshRun } from './run'

function message(
  body: JsonField,
): RefreshMessageHandle & { acked: boolean; retried: boolean } {
  return {
    id: 'message-1',
    body,
    acked: false,
    retried: false,
    ack() {
      this.acked = true
    },
    retry() {
      this.retried = true
    },
  }
}

describe('refresh producer and consumer with normalized sources', () => {
  it('starts a refresh from active company sources and sends one Queue message per source', async () => {
    await seedCompany(env.DB, { id: 'alpha', sequence: 1 })
    await seedCompany(env.DB, { id: 'beta', sequence: 2 })
    const sent: unknown[] = []

    const result = await startRefreshRun(
      {
        ...env,
        JOB_REFRESH_QUEUE: {
          async sendBatch(messages) {
            sent.push(...Array.from(messages, (entry) => entry.body))
          },
        },
      },
      'test',
      {
        now: T0,
        createId: () => 'run-start',
        createDispatchToken: () => 'dispatch-token',
      },
    )

    expect(result).toEqual({ status: 'queued', runId: 'run-start', queuedCount: 2 })
    expect(sent).toEqual([
      { runId: 'run-start', companyId: 'alpha' },
      { runId: 'run-start', companyId: 'beta' },
    ])
  })

  it('consumes a board message, stores eligible jobs, and publishes when the run is complete', async () => {
    const company = await seedCompany(env.DB, { id: 'consume-success', sequence: 1 })
    await startRefreshRun(
      {
        ...env,
        JOB_REFRESH_QUEUE: { async sendBatch() {} },
      },
      'test',
      {
        now: T0,
        createId: () => 'run-consume-success',
        createDispatchToken: () => 'dispatch-token',
      },
    )
    const queued = message({ runId: 'run-consume-success', companyId: company.id })
    const publishFinalizedRun = vi.fn(async () => undefined)
    const boardJobs = [job(company)]
    const fetchBoard = vi.fn(
      async (
        _config: BoardConfig,
        _company: Company,
        _signal: AbortSignal,
      ): Promise<BoardSnapshot> => snapshot(company, boardJobs),
    )

    await consumeRefreshMessage(queued, env, {
      now: () => T2,
      fetchBoard,
      publishFinalizedRun,
      logger: { info: vi.fn(), error: vi.fn() },
    })

    expect(queued.acked).toBe(true)
    expect(queued.retried).toBe(false)
    expect(publishFinalizedRun).toHaveBeenCalledWith('run-consume-success')
    await expect(
      env.DB.prepare('SELECT title, role_eligible FROM jobs WHERE company_id = ?').bind(company.id).first(),
    ).resolves.toEqual({ title: 'Software Engineer job-1', role_eligible: 1 })
  })

  it('marks provider failures and finalizes partial runs', async () => {
    const company = await seedCompany(env.DB, { id: 'consume-failure', sequence: 1 })
    await startRefreshRun(
      {
        ...env,
        JOB_REFRESH_QUEUE: { async sendBatch() {} },
      },
      'test',
      {
        now: T0,
        createId: () => 'run-consume-failure',
        createDispatchToken: () => 'dispatch-token',
      },
    )
    const queued = message({ runId: 'run-consume-failure', companyId: company.id })
    const publishFinalizedRun = vi.fn(async () => undefined)

    await consumeRefreshMessage(queued, env, {
      now: () => T2,
      fetchBoard: vi.fn(async () => {
        throw new BoardOperationFailure({
          code: 'provider-request-failed',
          message: 'provider failed',
        })
      }),
      publishFinalizedRun,
      logger: { info: vi.fn(), error: vi.fn() },
    })

    expect(queued.acked).toBe(true)
    expect(publishFinalizedRun).toHaveBeenCalledWith('run-consume-failure')
    await expect(
      env.DB
        .prepare('SELECT state, error_code FROM board_runs WHERE run_id = ?')
        .bind('run-consume-failure')
        .first(),
    ).resolves.toEqual({ state: 'failed', error_code: 'provider-request-failed' })
  })

  it('cancels reserved work when the current source revision changes before consumption', async () => {
    const company = await seedCompany(env.DB, { id: 'consume-drift', sequence: 1 })
    await startRefreshRun(
      {
        ...env,
        JOB_REFRESH_QUEUE: { async sendBatch() {} },
      },
      'test',
      {
        now: T0,
        createId: () => 'run-consume-drift',
        createDispatchToken: () => 'dispatch-token',
      },
    )
    await env.DB
      .prepare(
        `UPDATE company_sources
         SET source_config_json = ?
         WHERE adapter_id = ? AND source_key = ?`,
      )
      .bind(
        JSON.stringify({
          sourceUrl: 'https://boards.greenhouse.io/consume-drift',
          verifiedAt: '2026-08-14',
        }),
        company.board.provider,
        boardId(company),
      )
      .run()

    const queued = message({ runId: 'run-consume-drift', companyId: company.id })
    await consumeRefreshMessage(queued, env, {
      now: () => T3,
      fetchBoard: vi.fn(),
      logger: { info: vi.fn(), error: vi.fn() },
    })

    expect(queued.acked).toBe(true)
    expect(await readRefreshRunSourceStatus(env.DB, 'run-consume-drift')).toEqual({
      state: 'failed',
      current: false,
    })
    expect(await readRefreshRunState(env.DB, 'run-consume-drift')).toBe('failed')
  })

  it('acknowledges unknown messages without retrying', async () => {
    const queued = message({ runId: 'missing-run', companyId: 'missing-company' })

    await consumeRefreshMessage(queued, env, {
      now: () => T1,
      logger: { info: vi.fn(), error: vi.fn() },
    })

    expect(queued.acked).toBe(true)
    expect(queued.retried).toBe(false)
  })
})
