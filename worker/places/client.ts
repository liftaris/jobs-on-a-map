import { classifyPlacesResponse } from './classification'
import type {
  PlaceClassificationTarget,
  PlaceSelection,
  PlacesLookupInput,
  PlacesLookupResult,
  PlacesProviderErrorCode,
  PlacesQueryVariant,
} from './contracts'

export const PLACES_TEXT_SEARCH_ENDPOINT = 'https://places.googleapis.com/v1/places:searchText'
export const PLACES_FIELD_MASK = [
  'places.id',
  'places.displayName',
  'places.formattedAddress',
  'places.addressComponents',
  'places.location',
  'places.businessStatus',
  'places.websiteUri',
  'places.primaryType',
  'places.types',
].join(',')
export const PLACES_REQUEST_TIMEOUT_MS = 10_000
export const MAX_PLACES_RESPONSE_BYTES = 256 * 1024

export type PlacesFetch = (url: string, init: RequestInit) => Promise<Response>

export type PlacesRequestScheduler = {
  setTimeout(callback: () => void, milliseconds: number): number
  clearTimeout(handle: number): void
}

type AttemptResult =
  | { status: 'classified'; selection: PlaceSelection }
  | { status: 'failed'; code: PlacesProviderErrorCode }

class PlacesProviderFailure extends Error {
  readonly code: PlacesProviderErrorCode

  constructor(code: PlacesProviderErrorCode) {
    super('Places provider request failed')
    this.name = 'PlacesProviderFailure'
    this.code = code
  }
}

const defaultScheduler: PlacesRequestScheduler = {
  setTimeout(callback, milliseconds) {
    return setTimeout(callback, milliseconds)
  },
  clearTimeout(handle) {
    clearTimeout(handle)
  },
}

function providerFailure(code: PlacesProviderErrorCode): PlacesProviderFailure {
  return new PlacesProviderFailure(code)
}

function queryText(companyName: string, variant: PlacesQueryVariant): string {
  return variant === 'office'
    ? `${companyName} office New York NY`
    : `${companyName} corporate office New York NY`
}

function requestBody(companyName: string, variant: PlacesQueryVariant): string {
  return JSON.stringify({
    textQuery: queryText(companyName, variant),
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
}

function httpFailureCode(status: number): PlacesProviderErrorCode {
  if (status === 429) return 'rate-limited'
  if (status === 401 || status === 403) return 'authentication'
  return 'server-error'
}

async function cancelResponseBody(response: Response): Promise<void> {
  if (response.body === null) return
  try {
    await response.body.cancel()
  } catch {
    // Cancellation is best-effort and no provider detail crosses this boundary.
  }
}

async function readBoundedResponse(
  response: Response,
  controller: AbortController,
): Promise<Uint8Array> {
  if (response.body === null) throw providerFailure('malformed-response')

  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let totalBytes = 0

  try {
    while (true) {
      let result: ReadableStreamReadResult<Uint8Array>
      try {
        result = await reader.read()
      } catch {
        throw providerFailure('network-error')
      }

      if (result.done) break
      totalBytes += result.value.byteLength
      if (totalBytes > MAX_PLACES_RESPONSE_BYTES) {
        controller.abort()
        try {
          await reader.cancel()
        } catch {
          // The request is already aborted; cancellation remains best-effort.
        }
        throw providerFailure('response-too-large')
      }
      chunks.push(result.value)
    }
  } finally {
    reader.releaseLock()
  }

  const bytes = new Uint8Array(totalBytes)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

function parseAndClassify(
  bytes: Uint8Array,
  target: PlaceClassificationTarget,
): PlaceSelection {
  try {
    const decoded = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes)
    const value: unknown = JSON.parse(decoded)
    return classifyPlacesResponse(value, target)
  } catch {
    throw providerFailure('malformed-response')
  }
}

async function requestSelection(
  input: PlacesLookupInput,
  variant: PlacesQueryVariant,
  fetch: PlacesFetch,
  controller: AbortController,
): Promise<PlaceSelection> {
  let response: Response
  try {
    response = await fetch(PLACES_TEXT_SEARCH_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': input.apiKey,
        'X-Goog-FieldMask': PLACES_FIELD_MASK,
      },
      body: requestBody(input.companyName, variant),
      signal: controller.signal,
    })
  } catch {
    throw providerFailure('network-error')
  }

  if (!response.ok) {
    await cancelResponseBody(response)
    throw providerFailure(httpFailureCode(response.status))
  }

  const bytes = await readBoundedResponse(response, controller)
  return parseAndClassify(bytes, {
    companyName: input.companyName,
    companyDomain: input.companyDomain,
  })
}

async function makeAttempt(
  input: PlacesLookupInput,
  variant: PlacesQueryVariant,
  dependencies: {
    fetch: PlacesFetch
    scheduler: PlacesRequestScheduler
  },
): Promise<AttemptResult> {
  const controller = new AbortController()
  let timedOut = false
  let timeoutHandle: number | undefined
  let rejectTimeout: (reason: PlacesProviderFailure) => void = () => undefined

  try {
    const timeout = new Promise<never>((_resolve, reject) => {
      rejectTimeout = reject
    })
    timeoutHandle = dependencies.scheduler.setTimeout(() => {
      timedOut = true
      controller.abort()
      rejectTimeout(providerFailure('timeout'))
    }, PLACES_REQUEST_TIMEOUT_MS)

    const selection = await Promise.race([
      requestSelection(input, variant, dependencies.fetch, controller),
      timeout,
    ])
    return { status: 'classified', selection }
  } catch (error) {
    if (timedOut) return { status: 'failed', code: 'timeout' }
    if (error instanceof PlacesProviderFailure) {
      return { status: 'failed', code: error.code }
    }
    return { status: 'failed', code: 'network-error' }
  } finally {
    if (timeoutHandle !== undefined) {
      try {
        dependencies.scheduler.clearTimeout(timeoutHandle)
      } catch {
        // Timer cleanup cannot expose dependency or provider details.
      }
    }
  }
}

export async function lookupCompanyPlace(
  input: PlacesLookupInput,
  options: {
    fetch?: PlacesFetch
    scheduler?: PlacesRequestScheduler
  } = {},
): Promise<PlacesLookupResult> {
  const dependencies = {
    fetch: options.fetch ?? fetch,
    scheduler: options.scheduler ?? defaultScheduler,
  }
  const variants: readonly PlacesQueryVariant[] = ['office', 'corporate-office']

  for (let index = 0; index < variants.length; index += 1) {
    const variant = variants[index]
    if (variant === undefined) break
    const attempts = index + 1
    const result = await makeAttempt(input, variant, dependencies)

    if (result.status === 'failed') {
      return { status: 'failed', code: result.code, attempts }
    }
    if (result.selection.outcome === 'selected') {
      return {
        status: 'selected',
        placeId: result.selection.placeId,
        queryVariant: variant,
        attempts,
      }
    }
    if (result.selection.outcome === 'ambiguous' || variant === 'corporate-office') {
      return {
        status: 'no-change',
        outcome: result.selection.outcome,
        queryVariant: variant,
        attempts,
      }
    }
  }

  return {
    status: 'failed',
    code: 'network-error',
    attempts: variants.length,
  }
}
