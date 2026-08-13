import { describe, expect, it, vi } from 'vitest'
import { compareGeoclientAddress } from './geoclient'

const input = {
  subscriptionKey: 'test-key',
  researchedAddress: '120 Broadway, New York, NY 10271',
}

const match = {
  response: {
    houseNumber: '120',
    firstStreetNameNormalized: 'BROADWAY',
    firstBoroughName: 'MANHATTAN',
    zipCode: '10271',
    latitude: 40.7082,
    longitude: -74.0105,
  },
}

describe('compareGeoclientAddress', () => {
  it('returns a bounded exact-address comparison', async () => {
    const fetch = vi.fn(async () => Response.json({ results: [match] }))
    const result = await compareGeoclientAddress(input, { fetch })
    expect(result).toEqual({
      status: 'matched',
      normalizedAddress: '120 BROADWAY, MANHATTAN, NY 10271',
      borough: 'manhattan',
      latitude: 40.7082,
      longitude: -74.0105,
    })
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining('https://api.nyc.gov/geo/geoclient/v2/search.json?'),
      expect.objectContaining({
        headers: expect.objectContaining({ 'Ocp-Apim-Subscription-Key': 'test-key' }),
      }),
    )
  })

  it('returns no-match for an empty response', async () => {
    await expect(compareGeoclientAddress(input, {
      fetch: async () => Response.json({ results: [] }),
    })).resolves.toEqual({ status: 'no-match' })
  })

  it('returns ambiguous for multiple usable addresses', async () => {
    await expect(compareGeoclientAddress(input, {
      fetch: async () => Response.json({ results: [match, match] }),
    })).resolves.toEqual({ status: 'ambiguous' })
  })

  it.each([
    [new Response('forbidden', { status: 403 }), 'authentication'],
    [new Response('busy', { status: 429 }), 'rate-limited'],
    [new Response('not-json', { headers: { 'content-type': 'application/json' } }), 'malformed-response'],
  ] as const)('maps provider failure to %s', async (response, code) => {
    const result = await compareGeoclientAddress(input, { fetch: async () => response })
    expect(result).toEqual({ status: 'failed', code })
  })
})
