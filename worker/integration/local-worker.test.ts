import { env } from 'cloudflare:workers'
import { describe, expect, it, vi } from 'vitest'

import type { BoardSnapshot } from '../../src/data/job-boards/types'
import type { ApprovedEmployer } from '../../src/data/registry/types'
import type { Job } from '../../src/data/types'
import { buildColdFeedSegment } from '../feed/cold-stream'
import { publishFinalizedRun } from '../feed/publish'
import { handleFeedRequest } from '../feed/routes'
import { consumeRefreshMessage, type RefreshMessageHandle } from '../refresh/consumer'
import type { RefreshQueueMessage } from '../refresh/message'
import { startRefreshRun } from '../refresh/run'

const T0 = '2026-08-07T02:00:00.000Z'
const T1 = '2026-08-07T02:01:00.000Z'

function employer(id: string, sequence: number): ApprovedEmployer {
  return {
    sequence,
    id,
    name: `${id} Incorporated`,
    domain: `${id}.example`,
    logo: {
      path: `/logos/${id}.svg`,
      sourceUrl: `https://${id}.example/logo.svg`,
      sha256: 'a'.repeat(64),
      mediaType: 'image/png',
      width: 32,
      height: 32,
      verifiedAt: '2026-08-07',
    },
    office: {
      label: `${id} NYC`,
      address: `${sequence} Broadway, New York, NY 10001`,
      borough: 'manhattan',
      latitude: 40.71 + sequence / 10_000,
      longitude: -74.01 - sequence / 10_000,
      evidence: [
        { url: `https://${id}.example/contact`, kind: 'office', verifiedAt: '2026-08-07' },
      ],
    },
    board: {
      provider: 'greenhouse',
      boardToken: `${id}-board`,
      sourceUrl: `https://${id}.example/careers`,
      verifiedAt: '2026-08-07',
    },
  }
}

function snapshot(company: ApprovedEmployer): BoardSnapshot {
  const job: Job = {
    id: `greenhouse:${company.id}-board:job-1`,
    companyId: company.id,
    title: `Software Engineer ${company.id}`,
    locationLabel: 'New York, NY',
    workplaceType: 'hybrid',
    source: 'greenhouse',
    sourceUrl: `https://boards.example/${company.id}/job-1`,
    capturedAt: '2026-08-07',
    borough: 'manhattan',
    locationRuleId: 'alias.manhattan',
    locationRuleVersion: '2026-08-06.1',
  }
  return {
    cacheKey: `greenhouse:${company.id}-board`,
    companyId: company.id,
    provider: 'greenhouse',
    fetchedAt: T1,
    jobs: [job],
  }
}

function message(body: RefreshQueueMessage): RefreshMessageHandle {
  return { id: `message-${body.companyId}`, body, ack: vi.fn(), retry: vi.fn() }
}

describe('local Worker pipeline integration', () => {
  it('moves controlled Queue work through D1, cold continuation, KV publication, and warm streaming', async () => {
    const registry = [employer('alpha', 10), employer('beta', 20)]
    const queued: RefreshQueueMessage[] = []
    const queue = {
      sendBatch: vi.fn(async (messages: Iterable<MessageSendRequest<RefreshQueueMessage>>) => {
        for (const request of messages) queued.push(request.body)
      }),
    }
    const started = await startRefreshRun(
      { DB: env.DB, JOB_REFRESH_QUEUE: queue },
      'test',
      registry,
      { now: T0, createId: () => 'run-local-integration' },
    )
    if (started.status !== 'queued') throw new Error('Expected queued run')
    expect(queued.map(({ companyId }) => companyId)).toEqual(['alpha', 'beta'])

    const fetchBoard = vi.fn(async (_config, company) => {
      const approved = registry.find(({ id }) => id === company.id)
      if (!approved) throw new Error('Unknown controlled employer')
      return snapshot(approved)
    })
    const consume = async (body: RefreshQueueMessage) => {
      const current = message(body)
      await consumeRefreshMessage(current, { DB: env.DB }, {
        registry,
        fetchBoard,
        now: () => T1,
        publishFinalizedRun: (runId) => publishFinalizedRun(env, runId).then(() => undefined),
        logger: { info: vi.fn(), error: vi.fn() },
      })
      expect(current.ack).toHaveBeenCalledOnce()
      expect(current.retry).not.toHaveBeenCalled()
    }

    await consume(queued[0]!)
    const first = await buildColdFeedSegment(
      env.DB,
      started.runId,
      0,
      new AbortController().signal,
      { maxPolls: 1, wait: vi.fn(async () => undefined) },
    )
    expect(first.complete).toBe(false)
    expect(first.records.map(({ type }) => type)).toEqual(['feed', 'company', 'continuation'])

    await consume(queued[1]!)
    const second = await buildColdFeedSegment(
      env.DB,
      started.runId,
      first.afterSequence,
      new AbortController().signal,
      { maxPolls: 1, wait: vi.fn(async () => undefined) },
    )
    expect(second.complete).toBe(true)
    expect(second.records.map(({ type }) => type)).toEqual(['feed', 'company', 'completion'])

    const warm = await handleFeedRequest(
      new Request('https://joam.test/api/jobs/feed'),
      { DB: env.DB, JOB_REFRESH_QUEUE: queue, JOB_FEED: env.JOB_FEED },
      { registry, startRun: vi.fn() },
    )
    const warmText = new TextDecoder().decode(await warm.arrayBuffer())
    expect(warm.status).toBe(200)
    expect(warmText).toContain('"companyId":"alpha"')
    expect(warmText).toContain('"companyId":"beta"')
    expect(fetchBoard).toHaveBeenCalledTimes(2)
  })
})
