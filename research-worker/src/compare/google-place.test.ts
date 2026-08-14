import { describe, expect, it, vi } from 'vitest'
import { compareGooglePlace } from './google-place'

const input = {
  apiKey: 'test-key',
  companyName: 'Example Systems',
  researchedAddress: '120 Broadway, New York, NY 10271',
}

describe('compareGooglePlace', () => {
  it('returns only one selected Place ID and comparison metadata', async () => {
    const fetch = vi.fn(async () => Response.json({
      places: [
        {
          id: 'ChIJ-example',
          formattedAddress: '120 Broadway, New York, NY 10271, USA',
          displayName: { text: 'Example Systems' },
          location: { latitude: 40.708, longitude: -74.011 },
        },
      ],
    }))
    const result = await compareGooglePlace(input, { fetch })
    expect(result).toEqual({
      status: 'selected',
      placeId: 'ChIJ-example',
      matchClass: 'address-and-name',
    })
    expect(JSON.stringify(result)).not.toMatch(/formattedAddress|latitude|longitude|Example Systems/)
    expect(fetch).toHaveBeenCalledWith(
      'https://places.googleapis.com/v1/places:searchText',
      expect.objectContaining({ method: 'POST' }),
    )
  })

  it('returns no-match when the provider address differs', async () => {
    const result = await compareGooglePlace(input, {
      fetch: async () => Response.json({
        places: [{ id: 'ChIJ-other', formattedAddress: '1 Market St, San Francisco, CA 94105' }],
      }),
    })
    expect(result).toEqual({ status: 'no-match' })
  })

  it('does not match a provider address with a different house number', async () => {
    const result = await compareGooglePlace({
      ...input,
      researchedAddress: '20 Broadway, New York, NY 10271',
    }, {
      fetch: async () => Response.json({
        places: [{ id: 'ChIJ-wrong-number', formattedAddress: '120 Broadway, New York, NY 10271' }],
      }),
    })
    expect(result).toEqual({ status: 'no-match' })
  })

  it('returns ambiguous when two places match the address', async () => {
    const result = await compareGooglePlace(input, {
      fetch: async () => Response.json({
        places: [
          { id: 'one', formattedAddress: '120 Broadway, New York, NY 10271' },
          { id: 'two', formattedAddress: '120 Broadway, New York, NY 10271' },
        ],
      }),
    })
    expect(result).toEqual({ status: 'ambiguous' })
  })

  it.each([
    [new Response('forbidden', { status: 403 }), 'authentication'],
    [new Response('busy', { status: 429 }), 'rate-limited'],
    [new Response('x'.repeat(300_000), { headers: { 'content-type': 'application/json' } }), 'response-too-large'],
  ] as const)('maps provider failure to %s', async (response, code) => {
    const result = await compareGooglePlace(input, { fetch: async () => response })
    expect(result).toEqual({ status: 'failed', code })
  })

  it('reports a timeout while reading a stalled response body', async () => {
    const result = await compareGooglePlace(input, {
      timeoutMilliseconds: 1,
      fetch: async (_url, init) => new Response(new ReadableStream({
        start(controller) {
          init?.signal?.addEventListener('abort', () => controller.error(new Error('aborted')))
        },
      })),
    })
    expect(result).toEqual({ status: 'failed', code: 'timeout' })
  })
})
