import { describe, expect, it, vi } from 'vitest'

import {
  lookupCompanyPlace,
  MAX_PLACES_RESPONSE_BYTES,
  PLACES_FIELD_MASK,
  PLACES_TEXT_SEARCH_ENDPOINT,
  type PlacesFetch,
  type PlacesRequestScheduler,
} from './client'

const lookupInput = {
  apiKey: 'synthetic-api-key',
  companyName: 'Acme Technologies, Inc.',
  companyDomain: 'acme.example',
}

function addressComponents(): Record<string, unknown>[] {
  return [
    { longText: '123', shortText: '123', types: ['street_number'] },
    { longText: 'Broadway', shortText: 'Broadway', types: ['route'] },
    { longText: 'New York', shortText: 'New York', types: ['locality'] },
    { longText: 'New York', shortText: 'NY', types: ['administrative_area_level_1'] },
  ]
}

function acceptedPlace(id = 'place-acme'): Record<string, unknown> {
  return {
    id,
    displayName: { text: 'Acme Technologies', languageCode: 'en' },
    formattedAddress: '123 Broadway, New York, NY 10001, USA',
    addressComponents: addressComponents(),
    location: { latitude: 40.7484, longitude: -73.9857 },
    businessStatus: 'OPERATIONAL',
    websiteUri: 'https://acme.example/nyc',
    primaryType: 'corporate_office',
    types: ['corporate_office', 'establishment'],
  }
}

function jsonResponse(value: unknown, init?: ResponseInit): Response {
  return new Response(JSON.stringify(value), {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  })
}

function sequenceFetch(...responses: Response[]) {
  let index = 0
  return vi.fn(async (_url: string, _init: RequestInit): Promise<Response> => {
    const response = responses[index]
    index += 1
    if (response === undefined) throw new Error('Unexpected extra request')
    return response
  })
}

function controlledScheduler(): {
  scheduler: PlacesRequestScheduler
  fire(): void
} {
  let deadline: (() => void) | undefined
  return {
    scheduler: {
      setTimeout: vi.fn((callback, milliseconds) => {
        expect(milliseconds).toBe(10_000)
        deadline = callback
        return 7
      }),
      clearTimeout: vi.fn(),
    },
    fire() {
      if (deadline === undefined) throw new Error('Deadline was not scheduled')
      deadline()
    },
  }
}

describe('bounded Places Text Search client', () => {
  it('sends the exact endpoint, method, headers, field mask, and bounded request body', async () => {
    const fetch = sequenceFetch(jsonResponse({ places: [acceptedPlace()] }))

    await expect(lookupCompanyPlace(lookupInput, { fetch })).resolves.toEqual({
      status: 'selected',
      placeId: 'place-acme',
      queryVariant: 'office',
      attempts: 1,
    })

    expect(fetch).toHaveBeenCalledOnce()
    const [url, init] = fetch.mock.calls[0]!
    expect(url).toBe(PLACES_TEXT_SEARCH_ENDPOINT)
    expect(url).toBe('https://places.googleapis.com/v1/places:searchText')
    expect(init.method).toBe('POST')

    const headers = new Headers(init.headers)
    expect(headers.get('Content-Type')).toBe('application/json')
    expect(headers.get('X-Goog-Api-Key')).toBe(lookupInput.apiKey)
    expect(headers.get('X-Goog-FieldMask')).toBe(PLACES_FIELD_MASK)
    expect(headers.get('X-Goog-FieldMask')).toBe(
      'places.id,places.displayName,places.formattedAddress,places.addressComponents,places.location,places.businessStatus,places.websiteUri,places.primaryType,places.types',
    )

    expect(typeof init.body).toBe('string')
    if (typeof init.body !== 'string') throw new Error('Expected a JSON request body')
    expect(JSON.parse(init.body)).toEqual({
      textQuery: 'Acme Technologies, Inc. office New York NY',
      pageSize: 5,
      languageCode: 'en',
      regionCode: 'US',
      locationRestriction: {
        rectangle: {
          low: { latitude: 40.477398, longitude: -74.259087 },
          high: { latitude: 40.91618, longitude: -73.70018 },
        },
      },
    })

    expect(url).not.toContain(lookupInput.apiKey)
    expect(init.body).not.toContain(lookupInput.apiKey)
    expect([...headers.entries()].filter(([name]) => name.toLowerCase().includes('api-key'))).toEqual([
      ['x-goog-api-key', lookupInput.apiKey],
    ])
  })

  it.each([
    ['no-match', { places: [] }],
    [
      'rejected',
      {
        places: [
          {
            ...acceptedPlace(),
            websiteUri: 'https://unrelated.example/acme',
          },
        ],
      },
    ],
  ])('uses the corporate-office fallback only after an initial %s', async (_outcome, firstBody) => {
    const fetch = sequenceFetch(
      jsonResponse(firstBody),
      jsonResponse({ places: [acceptedPlace('place-fallback')] }),
    )

    await expect(lookupCompanyPlace(lookupInput, { fetch })).resolves.toEqual({
      status: 'selected',
      placeId: 'place-fallback',
      queryVariant: 'corporate-office',
      attempts: 2,
    })

    expect(fetch).toHaveBeenCalledTimes(2)
    const queries = fetch.mock.calls.map(([, init]) => {
      if (typeof init.body !== 'string') throw new Error('Expected a JSON request body')
      const value: unknown = JSON.parse(init.body)
      if (typeof value !== 'object' || value === null || !('textQuery' in value)) {
        throw new Error('Expected textQuery')
      }
      return value.textQuery
    })
    expect(queries).toEqual([
      'Acme Technologies, Inc. office New York NY',
      'Acme Technologies, Inc. corporate office New York NY',
    ])
  })

  it('makes at most two calls and returns the second no-change outcome', async () => {
    const fetch = sequenceFetch(jsonResponse({ places: [] }), jsonResponse({ places: [] }))

    await expect(lookupCompanyPlace(lookupInput, { fetch })).resolves.toEqual({
      status: 'no-change',
      outcome: 'no-match',
      queryVariant: 'corporate-office',
      attempts: 2,
    })
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('never falls back after a selected or ambiguous result', async () => {
    const selectedFetch = sequenceFetch(jsonResponse({ places: [acceptedPlace()] }))
    await expect(lookupCompanyPlace(lookupInput, { fetch: selectedFetch })).resolves.toMatchObject({
      status: 'selected',
      attempts: 1,
    })
    expect(selectedFetch).toHaveBeenCalledOnce()

    const ambiguousFetch = sequenceFetch(
      jsonResponse({ places: [acceptedPlace('place-one'), acceptedPlace('place-two')] }),
    )
    await expect(lookupCompanyPlace(lookupInput, { fetch: ambiguousFetch })).resolves.toEqual({
      status: 'no-change',
      outcome: 'ambiguous',
      queryVariant: 'office',
      attempts: 1,
    })
    expect(ambiguousFetch).toHaveBeenCalledOnce()
  })

  it('classifies and aborts a deterministic 10-second timeout without a fallback', async () => {
    const { scheduler, fire } = controlledScheduler()
    let requestSignal: AbortSignal | undefined
    const fetch = vi.fn(
      async (_url: string, init: RequestInit): Promise<Response> => {
        if (!(init.signal instanceof AbortSignal)) throw new Error('Expected request signal')
        requestSignal = init.signal
        return await new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener(
            'abort',
            () => reject(new DOMException('raw abort detail', 'AbortError')),
            { once: true },
          )
        })
      },
    )

    const pending = lookupCompanyPlace(lookupInput, { fetch, scheduler })
    fire()

    await expect(pending).resolves.toEqual({ status: 'failed', code: 'timeout', attempts: 1 })
    expect(requestSignal?.aborted).toBe(true)
    expect(fetch).toHaveBeenCalledOnce()
    expect(scheduler.clearTimeout).toHaveBeenCalledWith(7)
  })

  it.each([
    [429, 'rate-limited'],
    [401, 'authentication'],
    [403, 'authentication'],
    [500, 'server-error'],
    [503, 'server-error'],
  ] as const)('classifies HTTP %i without retaining its raw body', async (status, code) => {
    const fetch = sequenceFetch(new Response('raw provider body server-api-key-secret', { status }))

    const result = await lookupCompanyPlace(lookupInput, { fetch })

    expect(result).toEqual({ status: 'failed', code, attempts: 1 })
    expect(JSON.stringify(result)).not.toContain('raw provider body')
    expect(JSON.stringify(result)).not.toContain(lookupInput.apiKey)
    expect(fetch).toHaveBeenCalledOnce()
  })

  it('classifies network failures without exposing thrown provider details', async () => {
    const fetch: PlacesFetch = vi.fn(async () => {
      throw new Error('raw network detail server-api-key-secret')
    })

    const result = await lookupCompanyPlace(lookupInput, { fetch })

    expect(result).toEqual({ status: 'failed', code: 'network-error', attempts: 1 })
    expect(JSON.stringify(result)).not.toContain('raw network detail')
    expect(JSON.stringify(result)).not.toContain(lookupInput.apiKey)
  })

  it('streams the response, aborts above 256 KiB, and never uses text or json', async () => {
    let requestSignal: AbortSignal | undefined
    const oversized = new Response(new Uint8Array(MAX_PLACES_RESPONSE_BYTES + 1))
    const text = vi.spyOn(oversized, 'text')
    const json = vi.spyOn(oversized, 'json')
    const fetch = vi.fn(async (_url: string, init: RequestInit): Promise<Response> => {
      if (!(init.signal instanceof AbortSignal)) throw new Error('Expected request signal')
      requestSignal = init.signal
      return oversized
    })

    const result = await lookupCompanyPlace(lookupInput, { fetch })

    expect(MAX_PLACES_RESPONSE_BYTES).toBe(256 * 1024)
    expect(result).toEqual({ status: 'failed', code: 'response-too-large', attempts: 1 })
    expect(requestSignal?.aborted).toBe(true)
    expect(text).not.toHaveBeenCalled()
    expect(json).not.toHaveBeenCalled()
    expect(fetch).toHaveBeenCalledOnce()
  })

  it('classifies malformed JSON and malformed response shapes without leaking content', async () => {
    const malformedJson = new Response('{"error":"raw-provider-secret"')
    const text = vi.spyOn(malformedJson, 'text')
    const json = vi.spyOn(malformedJson, 'json')
    const malformedJsonFetch = sequenceFetch(malformedJson)

    const first = await lookupCompanyPlace(lookupInput, { fetch: malformedJsonFetch })
    expect(first).toEqual({ status: 'failed', code: 'malformed-response', attempts: 1 })
    expect(JSON.stringify(first)).not.toContain('raw-provider-secret')
    expect(text).not.toHaveBeenCalled()
    expect(json).not.toHaveBeenCalled()

    const malformedShapeFetch = sequenceFetch(jsonResponse({ places: 'raw-shape-secret' }))
    const second = await lookupCompanyPlace(lookupInput, { fetch: malformedShapeFetch })
    expect(second).toEqual({ status: 'failed', code: 'malformed-response', attempts: 1 })
    expect(JSON.stringify(second)).not.toContain('raw-shape-secret')
  })
})
