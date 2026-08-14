// @vitest-environment node

import { describe, expect, it, vi } from 'vitest'
import { FEED_SCHEMA_VERSION } from '../src/data/feed/protocol'
import { runJobsRefreshLocal } from './jobs-refresh-local'

function response(body: string, headers: Record<string, string> = {}, status = 200): Response {
  return new Response(body, { status, headers })
}

function feed(runId: string, companies = 1): string {
  return [
    { type: 'feed', schemaVersion: FEED_SCHEMA_VERSION, runId, generatedAt: '2026-08-14T10:00:00.000Z', status: 'complete' },
    ...Array.from({ length: companies }, (_, index) => ({
      type: 'company',
      schemaVersion: FEED_SCHEMA_VERSION,
      sequence: index + 1,
      company: { id: `c${index}`, name: `Company ${index}`, location: { state: 'unanchored' } },
      jobs: [],
      markerJobCount: 0,
      source: { provider: 'greenhouse', boardId: `board-${index}`, lastGoodAt: '2026-08-14T09:59:00.000Z', state: 'fresh' },
    })),
    { type: 'completion', schemaVersion: FEED_SCHEMA_VERSION, runId, companyCount: companies, errorCount: 0 },
  ].map((record) => JSON.stringify(record)).join('\n') + '\n'
}

function continuationFeed(runId: string): string {
  return [
    { type: 'feed', schemaVersion: FEED_SCHEMA_VERSION, runId, generatedAt: '2026-08-14T10:00:00.000Z', status: 'building' },
    {
      type: 'company',
      schemaVersion: FEED_SCHEMA_VERSION,
      sequence: 1,
      company: { id: 'c0', name: 'Company 0', location: { state: 'unanchored' } },
      jobs: [],
      markerJobCount: 0,
      source: { provider: 'greenhouse', boardId: 'board-0', lastGoodAt: '2026-08-14T09:59:00.000Z', state: 'fresh' },
    },
    { type: 'continuation', schemaVersion: FEED_SCHEMA_VERSION, runId, afterSequence: 1 },
  ].map((record) => JSON.stringify(record)).join('\n') + '\n'
}

describe('jobs refresh local', () => {
  it('waits for the exact published warm feed run', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(response(JSON.stringify({ runId: 'target-run' })))
      .mockResolvedValueOnce(response(feed('old-run'), { 'X-Job-Feed-Run': 'old-run' }))
      .mockResolvedValueOnce(
        response(continuationFeed('target-run'), { 'X-Job-Feed-Run': 'target-run' }, 202),
      )
      .mockResolvedValueOnce(response(feed('target-run'), { 'X-Job-Feed-Run': 'target-run' }))
    const wait = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)

    await expect(runJobsRefreshLocal({ fetch: fetchMock, wait, timeoutMs: 5_000, intervalMs: 1 })).resolves.toBe('target-run')
    expect(wait).toHaveBeenCalledTimes(2)
  })

  it('fails clearly when the exact run publishes empty data', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(response(JSON.stringify({ runId: 'target-run' })))
      .mockImplementation(async () => response(feed('target-run', 0), { 'X-Job-Feed-Run': 'target-run' }))

    await expect(runJobsRefreshLocal({
      fetch: fetchMock,
      wait: () => Promise.resolve(),
      timeoutMs: 1,
      intervalMs: 1,
    })).rejects.toThrow(/companies=0|Timed out/)
  })
})
