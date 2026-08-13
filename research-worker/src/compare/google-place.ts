import type {
  GooglePlaceComparison,
  ProviderFailureCode,
} from './contracts'

const ENDPOINT = 'https://places.googleapis.com/v1/places:searchText'
const FIELD_MASK = 'places.id,places.displayName,places.formattedAddress'
const MAX_RESPONSE_BYTES = 256 * 1024
const TIMEOUT_MS = 10_000

type GoogleInput = {
  apiKey: string
  companyName: string
  researchedAddress: string
}

type GoogleOptions = {
  fetch?: typeof fetch
  timeoutMilliseconds?: number
}

function object(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function normalized(value: string): string {
  return value
    .toLowerCase()
    .replace(/\b(?:usa|united states)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
}

function httpCode(status: number): ProviderFailureCode {
  if (status === 401 || status === 403) return 'authentication'
  if (status === 429) return 'rate-limited'
  return 'provider-error'
}

async function boundedJson(response: Response): Promise<unknown> {
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (bytes.byteLength > MAX_RESPONSE_BYTES) throw new Error('response-too-large')
  const decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  return JSON.parse(decoded) as unknown
}

function placeMatches(
  value: unknown,
  companyName: string,
  researchedAddress: string,
): { placeId: string; nameMatch: boolean } | null {
  const place = object(value)
  if (place === null || typeof place.id !== 'string' || typeof place.formattedAddress !== 'string') {
    return null
  }
  const targetAddress = normalized(researchedAddress)
  const providerAddress = normalized(place.formattedAddress)
  if (!providerAddress.includes(targetAddress)) return null
  const displayName = object(place.displayName)
  const providerName = typeof displayName?.text === 'string' ? normalized(displayName.text) : ''
  return {
    placeId: place.id,
    nameMatch: Boolean(providerName) && (
      providerName.includes(normalized(companyName)) ||
      normalized(companyName).includes(providerName)
    ),
  }
}

export async function compareGooglePlace(
  input: GoogleInput,
  options: GoogleOptions = {},
): Promise<GooglePlaceComparison> {
  const controller = new AbortController()
  let timedOut = false
  const timeout = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, options.timeoutMilliseconds ?? TIMEOUT_MS)

  try {
    let response: Response
    try {
      response = await (options.fetch ?? fetch)(ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': input.apiKey,
          'X-Goog-FieldMask': FIELD_MASK,
        },
        body: JSON.stringify({
          textQuery: `${input.companyName}, ${input.researchedAddress}`,
          pageSize: 5,
          languageCode: 'en',
          regionCode: 'US',
        }),
        signal: controller.signal,
      })
    } catch {
      return { status: 'failed', code: timedOut ? 'timeout' : 'network-error' }
    }
    if (!response.ok) return { status: 'failed', code: httpCode(response.status) }

    let value: unknown
    try {
      value = await boundedJson(response)
    } catch (error) {
      return {
        status: 'failed',
        code: error instanceof Error && error.message === 'response-too-large'
          ? 'response-too-large'
          : 'malformed-response',
      }
    }
    const root = object(value)
    const places = Array.isArray(root?.places) ? root.places : []
    const matches = places
      .map((place) => placeMatches(place, input.companyName, input.researchedAddress))
      .filter((place): place is NonNullable<typeof place> => place !== null)
    if (matches.length === 0) return { status: 'no-match' }
    if (matches.length > 1) return { status: 'ambiguous' }
    const match = matches[0]!
    return {
      status: 'selected',
      placeId: match.placeId,
      matchClass: match.nameMatch ? 'address-and-name' : 'address-only',
    }
  } finally {
    clearTimeout(timeout)
  }
}
