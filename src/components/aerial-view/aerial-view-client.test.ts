import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { lookupAerialView } from './aerial-view-client'

const address = '1600 Amphitheatre Pkwy, Mountain View, CA 94043'
const apiKey = 'test-key'
const highVideoUri =
  'https://aerialview.googleapis.com/media/high.mp4?Expires=123&Signature=fake-high'
const mediumVideoUri =
  'https://aerialview.googleapis.com/media/medium.mp4?Expires=123&Signature=fake-medium'
const lowVideoUri =
  'https://aerialview.googleapis.com/media/low.mp4?Expires=123&Signature=fake-low'
const posterUri =
  'https://aerialview.googleapis.com/media/poster.jpg?Expires=123&Signature=fake-poster'

type JsonValue =
  | boolean
  | number
  | string
  | null
  | JsonValue[]
  | { [key: string]: JsonValue }

function jsonResponse(body: JsonValue, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

async function captureError(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise
  } catch (cause) {
    if (cause instanceof Error) return cause
    throw new Error('Expected the lookup to reject with an Error instance.')
  }

  throw new Error('Expected the lookup to reject.')
}

describe('lookupAerialView', () => {
  let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>
  let signal: AbortSignal

  beforeEach(() => {
    fetchMock = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetchMock)
    signal = new AbortController().signal
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('sends one abortable GET lookup with only the encoded address in the URL and the key in a header', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ state: 'PROCESSING' }))

    await lookupAerialView({ address, apiKey, signal })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [input, init] = fetchMock.mock.calls[0]!
    const requestUrl = new URL(input instanceof Request ? input.url : input.toString())
    const requestHeaders = new Headers(init?.headers)

    expect(requestUrl.origin).toBe('https://aerialview.googleapis.com')
    expect(requestUrl.pathname).toBe('/v1/videos:lookupVideo')
    expect([...requestUrl.searchParams.entries()]).toEqual([['address', address]])
    expect(requestUrl.href).not.toContain(apiKey)
    expect(init?.method).toBe('GET')
    expect(init?.cache).toBe('no-store')
    expect(requestHeaders.get('X-Goog-Api-Key')).toBe(apiKey)
    expect(init?.signal).toBe(signal)
  })

  it('prefers MP4_HIGH landscape media and uses IMAGE landscape media as the poster', async () => {
    fetchMock.mockResolvedValue(jsonResponse({
      state: 'ACTIVE',
      uris: {
        MP4_LOW: { landscapeUri: lowVideoUri },
        MP4_MEDIUM: { landscapeUri: mediumVideoUri },
        MP4_HIGH: {
          landscapeUri: highVideoUri,
          portraitUri: 'https://aerialview.googleapis.com/media/high-portrait.mp4',
        },
        IMAGE: {
          landscapeUri: posterUri,
          portraitUri: 'https://aerialview.googleapis.com/media/poster-portrait.jpg',
        },
      },
    }))

    await expect(lookupAerialView({ address, apiKey, signal })).resolves.toEqual({
      status: 'active',
      videoUri: highVideoUri,
      posterUri,
    })
  })

  it('falls back to MP4_MEDIUM landscape media when MP4_HIGH is absent', async () => {
    fetchMock.mockResolvedValue(jsonResponse({
      state: 'ACTIVE',
      uris: {
        MP4_MEDIUM: { landscapeUri: mediumVideoUri },
        MP4_LOW: { landscapeUri: lowVideoUri },
      },
    }))

    await expect(lookupAerialView({ address, apiKey, signal })).resolves.toEqual({
      status: 'active',
      videoUri: mediumVideoUri,
    })
  })

  it('falls back to MP4_MEDIUM when the optional MP4_HIGH entry is malformed', async () => {
    fetchMock.mockResolvedValue(jsonResponse({
      state: 'ACTIVE',
      uris: {
        MP4_HIGH: null,
        MP4_MEDIUM: { landscapeUri: mediumVideoUri },
        MP4_LOW: { landscapeUri: lowVideoUri },
      },
    }))

    await expect(lookupAerialView({ address, apiKey, signal })).resolves.toEqual({
      status: 'active',
      videoUri: mediumVideoUri,
    })
  })

  it('falls back to MP4_LOW landscape media when higher MP4 variants are absent', async () => {
    fetchMock.mockResolvedValue(jsonResponse({
      state: 'ACTIVE',
      uris: {
        MP4_LOW: { landscapeUri: lowVideoUri },
      },
    }))

    await expect(lookupAerialView({ address, apiKey, signal })).resolves.toEqual({
      status: 'active',
      videoUri: lowVideoUri,
    })
  })

  it.each([
    ['blank', ''],
    ['whitespace-only', '   '],
    ['non-URL', 'not a URL'],
    ['non-HTTPS', 'http://aerialview.googleapis.com/media/video.mp4'],
  ])('rejects an ACTIVE response with a %s landscape MP4 URI', async (_label, videoUri) => {
    fetchMock.mockResolvedValue(jsonResponse({
      state: 'ACTIVE',
      uris: {
        MP4_HIGH: { landscapeUri: videoUri },
      },
    }))

    await expect(lookupAerialView({ address, apiKey, signal })).rejects.toThrow(
      'Google Aerial View returned an ACTIVE response without a supported landscape MP4 URI.',
    )
  })

  it.each([
    ['whitespace-only', '   '],
    ['non-URL', 'not a URL'],
    ['non-HTTPS', 'http://aerialview.googleapis.com/media/poster.jpg'],
  ])('omits a %s poster URI from an otherwise valid ACTIVE response', async (_label, invalidPosterUri) => {
    fetchMock.mockResolvedValue(jsonResponse({
      state: 'ACTIVE',
      uris: {
        MP4_HIGH: { landscapeUri: highVideoUri },
        IMAGE: { landscapeUri: invalidPosterUri },
      },
    }))

    await expect(lookupAerialView({ address, apiKey, signal })).resolves.toEqual({
      status: 'active',
      videoUri: highVideoUri,
    })
  })

  it.each([
    ['PROCESSING', { status: 'processing' }],
    ['FAILED', { status: 'failed' }],
  ] as const)('maps %s to an explicit result without another request', async (state, expected) => {
    fetchMock.mockResolvedValue(jsonResponse({ state }))

    await expect(lookupAerialView({ address, apiKey, signal })).resolves.toEqual(expected)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('maps a 404 lookup response to unavailable', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 404 }))

    await expect(lookupAerialView({ address, apiKey, signal })).resolves.toEqual({
      status: 'unavailable',
    })
  })

  it('preserves AbortError when response body consumption is aborted', async () => {
    const abortError = new DOMException('The operation was aborted.', 'AbortError')
    const response = jsonResponse({ state: 'PROCESSING' })
    vi.spyOn(response, 'json').mockRejectedValue(abortError)
    fetchMock.mockResolvedValue(response)

    await expect(lookupAerialView({ address, apiKey, signal })).rejects.toBe(abortError)
  })

  it('retains an actionable provider JSON error message for non-404 failures', async () => {
    const providerMessage = 'Aerial View API is not enabled for this project.'
    fetchMock.mockResolvedValue(jsonResponse({
      error: {
        code: 403,
        message: providerMessage,
        status: 'PERMISSION_DENIED',
      },
    }, 403))

    const error = await captureError(lookupAerialView({ address, apiKey, signal }))
    expect(error.message).toBe(providerMessage)
    expect(error.message).not.toContain(apiKey)
  })

  it('redacts sensitive values from provider errors while preserving safe context', async () => {
    const signedMediaUri =
      'https://aerialview.googleapis.com/media/error.mp4?Expires=123&Signature=fake-error'
    fetchMock.mockResolvedValue(jsonResponse({
      error: {
        code: 403,
        message:
          `Lookup denied for this address. Credential ${apiKey}. ` +
          `Media URL: ${signedMediaUri}. Retry after enabling the API.`,
        status: 'PERMISSION_DENIED',
      },
    }, 403))

    const error = await captureError(lookupAerialView({ address, apiKey, signal }))
    const { message } = error
    expect({
      hasApiKey: message.includes(apiKey),
      hasSignedMediaUri: message.includes(signedMediaUri),
    }).toEqual({ hasApiKey: false, hasSignedMediaUri: false })
    expect(message).toContain('Lookup denied for this address.')
    expect(message).toContain('Retry after enabling the API.')
    expect(message.match(/\[REDACTED\]/g)).toHaveLength(2)
  })

  it('rejects malformed ACTIVE responses without leaking the key or signed media URLs', async () => {
    const hlsUri =
      'https://aerialview.googleapis.com/media/video.m3u8?Expires=123&Signature=fake-hls'
    const dashUri =
      'https://aerialview.googleapis.com/media/video.mpd?Expires=123&Signature=fake-dash'
    fetchMock.mockResolvedValue(jsonResponse({
      state: 'ACTIVE',
      uris: {
        MP4_HIGH: {
          portraitUri: 'https://aerialview.googleapis.com/media/high-portrait.mp4',
        },
        HLS: { landscapeUri: hlsUri },
        DASH: { landscapeUri: dashUri },
        IMAGE: { landscapeUri: posterUri },
      },
    }))

    const error = await captureError(lookupAerialView({ address, apiKey, signal }))

    expect(error.message).toBe(
      'Google Aerial View returned an ACTIVE response without a supported landscape MP4 URI.',
    )
    expect(error.message).not.toContain(apiKey)
    expect(error.message).not.toContain(hlsUri)
    expect(error.message).not.toContain(dashUri)
    expect(error.message).not.toContain(posterUri)
  })

  it('does not cache repeated lookups for the same address', async () => {
    fetchMock.mockImplementation(async () => jsonResponse({ state: 'PROCESSING' }))

    await lookupAerialView({ address, apiKey, signal })
    await lookupAerialView({ address, apiKey, signal })

    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
