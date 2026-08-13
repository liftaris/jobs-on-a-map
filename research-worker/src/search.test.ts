import { describe, expect, it } from 'vitest'
import {
  parseOpenAiWebSearchResponse,
  searchWeb,
  type AiGatewaySearchBinding,
} from './search'

const rawSearchResponse = {
  output: [
    {
      type: 'message',
      content: [
        {
          type: 'output_text',
          text: 'Example Systems lists its New York office at 120 Broadway. Another source agrees.',
          annotations: [
            {
              type: 'url_citation',
              start_index: 0,
              end_index: 65,
              title: 'Example Systems offices',
              url: 'https://example.com/offices#new-york',
            },
            {
              type: 'url_citation',
              start_index: 66,
              end_index: 88,
              title: 'Duplicate offices',
              url: 'https://example.com/offices',
            },
          ],
        },
      ],
    },
  ],
}

describe('parseOpenAiWebSearchResponse', () => {
  it('extracts, bounds, canonicalizes, and deduplicates URL citations', async () => {
    const results = await parseOpenAiWebSearchResponse(rawSearchResponse)
    expect(results).toHaveLength(1)
    expect(results[0]).toMatchObject({
      title: 'Example Systems offices',
      url: 'https://example.com/offices',
      sourceDomain: 'example.com',
    })
    expect(results[0]?.evidenceId).toMatch(/^ev_[A-Za-z0-9_-]{16}$/)
    expect(results[0]?.extract).toContain('120 Broadway')
  })

  it('accepts the Cloudflare wrapper shape', async () => {
    const results = await parseOpenAiWebSearchResponse({ raw_response: rawSearchResponse })
    expect(results).toHaveLength(1)
  })

  it.each([
    null,
    {},
    { output: [] },
    { output: [{ type: 'message', content: [{ type: 'output_text', text: 'none', annotations: [] }] }] },
  ])('rejects malformed or empty search output %#', async (value) => {
    await expect(parseOpenAiWebSearchResponse(value)).rejects.toThrow('usable citations')
  })
})

describe('searchWeb', () => {
  it('calls the Cloudflare catalog model and returns normalized candidates', async () => {
    const calls: unknown[][] = []
    const ai: AiGatewaySearchBinding = {
      async run(...args) {
        calls.push(args)
        return rawSearchResponse
      },
    }

    const results = await searchWeb(ai, 'Example Systems New York office address')
    expect(results).toHaveLength(1)
    expect(calls).toEqual([
      [
        'openai/gpt-4o-mini',
        expect.objectContaining({
          input: 'Example Systems New York office address',
          tools: [{ type: 'web_search_preview' }],
        }),
        expect.objectContaining({
          gateway: { id: 'joam-office-anchor-research' },
          extraHeaders: { 'cf-aig-collect-log-payload': 'false' },
        }),
      ],
    ])
  })
})
