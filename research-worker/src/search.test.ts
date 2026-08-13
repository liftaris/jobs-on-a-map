import { describe, expect, it } from 'vitest'
import {
  parseCloudflareWebSearchResults,
  searchWeb,
  type CloudflareWebSearchBinding,
} from './search'

const rawSearchResults = {
  items: [
    {
      title: 'Example Systems offices',
      url: 'https://example.com/offices#new-york',
      description: 'Example Systems lists its New York office at 120 Broadway.',
      lastModifiedDate: '2026-08-01T00:00:00',
    },
    {
      title: 'Duplicate offices',
      url: 'https://example.com/offices',
      description: 'Duplicate result.',
    },
  ],
  metadata: {
    query: 'Example Systems New York office address',
    requestId: 'request-1',
    latencyMs: 25,
  },
}

describe('parseCloudflareWebSearchResults', () => {
  it('bounds, canonicalizes, and deduplicates discovery results', async () => {
    const results = await parseCloudflareWebSearchResults(rawSearchResults)
    expect(results).toHaveLength(1)
    expect(results[0]).toMatchObject({
      title: 'Example Systems offices',
      url: 'https://example.com/offices',
      sourceDomain: 'example.com',
      extract: 'Example Systems lists its New York office at 120 Broadway.',
    })
    expect(results[0]?.evidenceId).toMatch(/^ev_[A-Za-z0-9_-]{16}$/)
  })

  it.each([
    null,
    {},
    { items: [], metadata: {} },
    { items: [{ title: '', url: 'https://example.com/' }], metadata: {} },
    { items: [{ title: 'Unsafe', url: 'http://example.com/' }], metadata: {} },
  ])('rejects malformed or empty search output %#', async (value) => {
    await expect(parseCloudflareWebSearchResults(value)).rejects.toThrow('usable results')
  })
})

describe('searchWeb', () => {
  it('calls the Cloudflare Web Search binding and returns normalized candidates', async () => {
    const calls: unknown[] = []
    const webSearch: CloudflareWebSearchBinding = {
      async search(options) {
        calls.push(options)
        return rawSearchResults
      },
    }

    const results = await searchWeb(webSearch, 'Example Systems New York office address')
    expect(results).toHaveLength(1)
    expect(calls).toEqual([
      {
        query: 'Example Systems New York office address',
        limit: 10,
      },
    ])
  })
})
