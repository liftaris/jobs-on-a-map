import { describe, expect, it, vi } from 'vitest'

import type { RefreshRunEnvironment } from '../refresh/run'
import { startRefreshForPublicationDebt } from './publication-debt'

describe('publication debt refresh helper', () => {
  const unusedDatabase = {
    prepare(): never {
      throw new Error('The injected publication-debt dependencies must own database access')
    },
    batch(): never {
      throw new Error('The injected publication-debt dependencies must own database access')
    },
    exec(): never {
      throw new Error('The injected publication-debt dependencies must own database access')
    },
    withSession(): never {
      throw new Error('The injected publication-debt dependencies must own database access')
    },
    dump(): never {
      throw new Error('The injected publication-debt dependencies must own database access')
    },
  } satisfies D1Database

  const environment: RefreshRunEnvironment = {
    DB: unusedDatabase,
    JOB_REFRESH_QUEUE: { sendBatch: async () => undefined },
  }

  it('does not start a refresh when published content is current', async () => {
    const startRefresh = vi.fn()

    await expect(startRefreshForPublicationDebt(environment, 'request', {
      readGenerations: async () => ({ contentGeneration: 3, publishedGeneration: 3 }),
      startRefresh,
    })).resolves.toEqual({
      status: 'caught-up',
      contentGeneration: 3,
      publishedGeneration: 3,
    })
    expect(startRefresh).not.toHaveBeenCalled()
  })

  it('starts a refresh when content generation is ahead of publication', async () => {
    const startRefresh = vi.fn(async () => ({ status: 'queued' as const, runId: 'run-debt', queuedCount: 1 }))

    await expect(startRefreshForPublicationDebt(environment, 'scheduled', {
      readGenerations: async () => ({ contentGeneration: 4, publishedGeneration: 2 }),
      startRefresh,
    })).resolves.toEqual({
      status: 'refresh-started',
      contentGeneration: 4,
      publishedGeneration: 2,
      runId: 'run-debt',
    })
    expect(startRefresh).toHaveBeenCalledWith(environment, 'scheduled')
  })

  it('reports reused refreshes and empty source snapshots without losing generation context', async () => {
    await expect(startRefreshForPublicationDebt(environment, 'request', {
      readGenerations: async () => ({ contentGeneration: 5, publishedGeneration: 4 }),
      startRefresh: async () => ({ status: 'reused' as const, runId: 'run-active', queuedCount: 0 }),
    })).resolves.toEqual({
      status: 'refresh-reused',
      contentGeneration: 5,
      publishedGeneration: 4,
      runId: 'run-active',
    })

    await expect(startRefreshForPublicationDebt(environment, 'request', {
      readGenerations: async () => ({ contentGeneration: 5, publishedGeneration: 4 }),
      startRefresh: async () => ({ status: 'empty-source-snapshot' as const, queuedCount: 0 }),
    })).resolves.toEqual({
      status: 'no-source',
      contentGeneration: 5,
      publishedGeneration: 4,
    })
  })
})
