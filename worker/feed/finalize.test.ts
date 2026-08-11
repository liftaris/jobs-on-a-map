import { env } from 'cloudflare:workers'
import { describe, expect, it, vi } from 'vitest'

import { startRefreshRun } from '../refresh/run'
import { publishFinalizedRun, type PublishedFeed } from './publish'
import { publishFinalizedRunAndSchedulePlaceRefresh } from './finalize'

function published(placeStateChangedDuringPublication: boolean): PublishedFeed {
  return {
    runId: 'run-finalizing-race',
    key: 'feeds/v2/run-finalizing-race.ndjson',
    generatedAt: '2026-08-11T10:00:00.000Z',
    companyCount: 1,
    jobCount: 1,
    errorCount: 0,
    bytes: 512,
    placeStateChangedDuringPublication,
  }
}

describe('finalized publication Place-state fence', () => {
  it('starts exactly one follow-up only after a racing publication resolves', async () => {
    const events: string[] = []
    let releasePublication!: () => void
    const publicationGate = new Promise<void>((resolve) => {
      releasePublication = resolve
    })
    const publish = vi.fn<typeof publishFinalizedRun>(async () => {
      events.push('publication-started')
      await publicationGate
      events.push('publication-resolved')
      return published(true)
    })
    const startRefresh = vi.fn<typeof startRefreshRun>(async (_environment, source) => {
      events.push(`refresh-${source}`)
      return { status: 'queued', runId: 'run-follow-up', queuedCount: 1 }
    })

    const finalization = publishFinalizedRunAndSchedulePlaceRefresh(env, 'run-finalizing-race', {
      publish,
      startRefresh,
      readPlaceGeneration: vi.fn(async () => ({
        generation: 8,
        publishedGeneration: 7,
        pending: true,
      })),
    })
    await Promise.resolve()
    expect(events).toEqual(['publication-started'])
    expect(startRefresh).not.toHaveBeenCalled()

    releasePublication()
    await expect(finalization).resolves.toBeUndefined()

    expect(events).toEqual([
      'publication-started',
      'publication-resolved',
      'refresh-places-selection',
    ])
    expect(publish).toHaveBeenCalledOnce()
    expect(startRefresh).toHaveBeenCalledOnce()
    expect(startRefresh.mock.calls[0]?.[0]).toBe(env)
    expect(startRefresh.mock.calls[0]?.[1]).toBe('places-selection')
  })

  it('does not reuse or resend board work for an unchanged publication', async () => {
    const publish = vi.fn<typeof publishFinalizedRun>(async () => published(false))
    const startRefresh = vi.fn<typeof startRefreshRun>()

    await expect(
      publishFinalizedRunAndSchedulePlaceRefresh(env, 'run-stable-publication', {
        publish,
        startRefresh,
        readPlaceGeneration: vi.fn(async () => ({
          generation: 7,
          publishedGeneration: 7,
          pending: false,
        })),
      }),
    ).resolves.toBeUndefined()

    expect(publish).toHaveBeenCalledOnce()
    expect(startRefresh).not.toHaveBeenCalled()
  })
})
