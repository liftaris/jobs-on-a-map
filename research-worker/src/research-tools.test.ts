import { describe, expect, it, vi } from 'vitest'
import {
  createResearchToolHandlers,
  createResearchTools,
  FETCH_LIMIT,
  SEARCH_LIMIT,
} from './research-tools'
import type { EvidenceSource } from './evidence'

const candidate: EvidenceSource & { extract: string } = {
  evidenceId: 'ev_one',
  title: 'Office page',
  url: 'https://example.com/office',
  sourceDomain: 'example.com',
  extract: 'Office at 120 Broadway',
}

function budget() {
  const used = { search: 0, fetch: 0 }
  return (kind: 'search' | 'fetch', limit: number) => {
    if (used[kind] >= limit) return false
    used[kind] += 1
    return true
  }
}

describe('research tool assembly', () => {
  it('assembles only the two approved Think tools', () => {
    const tools = createResearchTools({
      reserveBudget: budget(),
      search: async () => [],
      saveEvidenceSources: () => undefined,
      fetch: async () => ({ status: 'failed', code: 'provider-error' }),
    })
    expect(Object.keys(tools).sort()).toEqual(['fetch_evidence', 'search_web'])
  })

  it('enforces two searches and four evidence fetches before provider calls', async () => {
    const search = vi.fn(async () => [candidate])
    const fetch = vi.fn(async () => ({
      status: 'fetched' as const,
      evidenceId: 'ev_one',
      canonicalUrl: candidate.url,
      sourceDomain: candidate.sourceDomain,
      title: candidate.title,
      text: candidate.extract,
      byteCount: 25,
    }))
    const handlers = createResearchToolHandlers({
      reserveBudget: budget(),
      search,
      saveEvidenceSources: () => undefined,
      fetch,
    })

    await expect(handlers.searchWeb('one')).resolves.toMatchObject({ status: 'ok' })
    await expect(handlers.searchWeb('two')).resolves.toMatchObject({ status: 'ok' })
    await expect(handlers.searchWeb('three')).resolves.toEqual({ status: 'budget-exhausted' })
    expect(search).toHaveBeenCalledTimes(SEARCH_LIMIT)

    for (let index = 0; index < FETCH_LIMIT; index += 1) {
      await expect(handlers.fetchEvidence('ev_one')).resolves.toMatchObject({ status: 'fetched' })
    }
    await expect(handlers.fetchEvidence('ev_one')).resolves.toEqual({ status: 'budget-exhausted' })
    expect(fetch).toHaveBeenCalledTimes(FETCH_LIMIT)
  })
})
