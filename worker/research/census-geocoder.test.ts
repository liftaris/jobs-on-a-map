import { describe, expect, it, vi } from 'vitest'

import {
  censusAddressesAgree,
  geocodeOfficeAddressWithCensus,
} from './census-geocoder'

type CensusMatchOverrides = {
  matchedAddress?: string
  coordinates?: { x: number; y: number }
  geographies?: { Counties: readonly { STATE: string; COUNTY: string }[] }
}

function censusResponse(overrides: CensusMatchOverrides = {}): Response {
  return Response.json({
    result: {
      addressMatches: [{
        matchedAddress: '120 BROADWAY, NEW YORK, NY, 10271',
        coordinates: { x: -74, y: 40.7 },
        geographies: { Counties: [{ STATE: '36', COUNTY: '061' }] },
        ...overrides,
      }],
    },
  })
}

function addressMatchesResponse(addressMatches: unknown[]): Response {
  return Response.json({ result: { addressMatches } })
}

describe('Census geocoder', () => {
  it('matches normalized NYC office addresses and returns placement audit data', async () => {
    const fetcher = vi.fn(async (..._args: Parameters<typeof fetch>) => censusResponse())

    await expect(geocodeOfficeAddressWithCensus(
      '120 Broadway, New York, NY 10271',
      { fetcher },
    )).resolves.toMatchObject({
      status: 'matched',
      placement: {
        borough: 'manhattan',
        latitude: 40.7,
        longitude: -74,
        matchedAddress: '120 BROADWAY, NEW YORK, NY, 10271',
      },
      audit: { provider: 'us-census-geocoder' },
    })
    expect(String(fetcher.mock.calls[0]?.[0])).toContain('benchmark=Public_AR_Current')
  })

  it('accepts Census numeric ordinals for spelled NYC avenue names', async () => {
    const response = censusResponse({
      matchedAddress: '441 9TH AVE, NEW YORK, NY, 10001',
      coordinates: { x: -73.996331655121, y: 40.753464598811 },
    })

    await expect(geocodeOfficeAddressWithCensus(
      '441 Ninth Avenue, 6th Floor, New York, NY 10001',
      { fetcher: async () => response },
    )).resolves.toMatchObject({
      status: 'matched',
      placement: {
        borough: 'manhattan',
        matchedAddress: '441 9TH AVE, NEW YORK, NY, 10001',
        latitude: 40.753464598811,
        longitude: -73.996331655121,
      },
    })
    expect(censusAddressesAgree(
      '441 Ninth Avenue, 6th Floor, New York, NY 10001',
      '441 9TH AVE, NEW YORK, NY, 10001',
    )).toBe(true)
  })

  it('rejects mismatched addresses without treating Census as blocking debt', async () => {
    const result = await geocodeOfficeAddressWithCensus(
      '44 West 28th Street, New York, NY 10001',
      { fetcher: async () => censusResponse() },
    )

    expect(result).toEqual({ status: 'rejected', code: 'address-mismatch' })
    expect(censusAddressesAgree(
      '44 West 28th Street, New York, NY 10001',
      '120 BROADWAY, NEW YORK, NY, 10271',
    )).toBe(false)
  })

  it.each([
    ['061', 'manhattan'],
    ['047', 'brooklyn'],
    ['081', 'queens'],
    ['005', 'bronx'],
    ['085', 'staten-island'],
  ] as const)('maps county FIPS %s to %s', async (county, borough) => {
    await expect(geocodeOfficeAddressWithCensus(
      '120 Broadway, New York, NY 10271',
      {
        fetcher: async () => censusResponse({
          geographies: { Counties: [{ STATE: '36', COUNTY: county }] },
        }),
      },
    )).resolves.toMatchObject({ status: 'matched', placement: { borough } })
  })

  it.each([
    ['no-match', addressMatchesResponse([]), { status: 'rejected', code: 'no-match' }],
    [
      'multiple-matches',
      addressMatchesResponse([
        { matchedAddress: '120 BROADWAY, NEW YORK, NY, 10271' },
        { matchedAddress: '120 BROADWAY, NEW YORK, NY, 10271' },
      ]),
      { status: 'rejected', code: 'multiple-matches' },
    ],
    [
      'non-nyc',
      censusResponse({ geographies: { Counties: [{ STATE: '36', COUNTY: '059' }] } }),
      { status: 'rejected', code: 'non-nyc' },
    ],
    [
      'bad-coordinates',
      censusResponse({ coordinates: { x: -75, y: 42 } }),
      { status: 'rejected', code: 'bad-coordinates' },
    ],
  ])('rejects %s without blocking address activation', async (_name, response, expected) => {
    await expect(geocodeOfficeAddressWithCensus(
      '120 Broadway, New York, NY 10271',
      { fetcher: async () => response },
    )).resolves.toEqual(expected)
  })

  it('classifies malformed, oversized, and aborted responses as retryable', async () => {
    await expect(geocodeOfficeAddressWithCensus(
      '120 Broadway, New York, NY 10271',
      { fetcher: async () => Response.json({ unexpected: true }) },
    )).resolves.toEqual({ status: 'retryable', code: 'malformed-response' })

    await expect(geocodeOfficeAddressWithCensus(
      '120 Broadway, New York, NY 10271',
      { fetcher: async () => new Response('x'.repeat(65 * 1024)) },
    )).resolves.toEqual({ status: 'retryable', code: 'oversized-response' })

    await expect(geocodeOfficeAddressWithCensus(
      '120 Broadway, New York, NY 10271',
      {
        timeoutMilliseconds: 1,
        fetcher: async (_input, init) => new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), {
            once: true,
          })
        }),
      },
    )).resolves.toEqual({ status: 'retryable', code: 'aborted' })
  })

  it('classifies provider failures as retryable debt', async () => {
    await expect(geocodeOfficeAddressWithCensus(
      '120 Broadway, New York, NY 10271',
      { fetcher: async () => new Response('try later', { status: 503 }) },
    )).resolves.toEqual({ status: 'retryable', code: 'http-error' })
  })
})
