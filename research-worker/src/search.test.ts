import { describe, expect, it, vi } from 'vitest'
import {
  parseAiGatewayWebSearchResults,
  searchWebWithRunner,
  type SearchRunner,
} from './search'

const rawSearchResults = {
  output: [
    {
      type: 'message',
      content: [
        {
          type: 'output_text',
          text: 'Example Systems has an office page.',
          annotations: [
            {
              type: 'url_citation',
              title: 'Example Systems offices',
              url: 'https://example.com/offices?utm_source=openai#new-york',
            },
            {
              type: 'url_citation',
              title: 'Duplicate offices',
              url: 'https://example.com/offices',
            },
          ],
        },
      ],
    },
  ],
}

describe('parseAiGatewayWebSearchResults', () => {
  it('bounds, canonicalizes, and deduplicates cited results', async () => {
    const results = await parseAiGatewayWebSearchResults(rawSearchResults)
    expect(results).toHaveLength(1)
    expect(results[0]).toMatchObject({
      title: 'Example Systems offices',
      url: 'https://example.com/offices',
      sourceDomain: 'example.com',
      extract: 'Example Systems offices',
    })
    expect(results[0]?.evidenceId).toMatch(/^ev_[A-Za-z0-9_-]{16}$/)
  })

  it.each([
    null,
    {},
    { output: [] },
    { output: [{ type: 'output_text', text: 'No citations', annotations: [] }] },
    {
      output: [{
        type: 'output_text',
        annotations: [{ type: 'url_citation', title: 'Unsafe', url: 'http://example.com/' }],
      }],
    },
  ])('rejects malformed or uncited search output %#', async (value) => {
    await expect(parseAiGatewayWebSearchResults(value)).rejects.toThrow('usable results')
  })
})

describe('searchWeb', () => {
  it('calls OpenAI native web search through AI Gateway and returns cited candidates', async () => {
    const run = vi.fn<SearchRunner>(async () => rawSearchResults)

    const results = await searchWebWithRunner(run, 'Example Systems New York office address')
    expect(results).toHaveLength(1)
    expect(run).toHaveBeenCalledWith(
      'openai/gpt-4o-mini',
      expect.objectContaining({
        input: expect.stringContaining('Example Systems New York office address'),
        max_tool_calls: 1,
        tools: [{ type: 'web_search_preview' }],
      }),
      {
        gateway: {
          id: 'default',
          collectLog: false,
          requestTimeoutMs: 30_000,
        },
      },
    )
  })

  it.each(['', 'x'.repeat(501)])('rejects an invalid query before provider I/O', async (query) => {
    const run = vi.fn<SearchRunner>()
    await expect(searchWebWithRunner(run, query)).rejects.toThrow('between 1 and 500')
    expect(run).not.toHaveBeenCalled()
  })
})
