import type {
  GeoclientComparison,
  NycBorough,
  ProviderFailureCode,
} from './contracts'
import { readBoundedJson } from './provider-response'

const ENDPOINT = 'https://api.nyc.gov/geo/geoclient/v2/address.json'
const MAX_RESPONSE_BYTES = 256 * 1024
const TIMEOUT_MS = 10_000

const boroughs: Record<string, NycBorough> = {
  MANHATTAN: 'manhattan',
  BROOKLYN: 'brooklyn',
  QUEENS: 'queens',
  BRONX: 'bronx',
  'STATEN ISLAND': 'staten-island',
}

type GeoclientInput = {
  subscriptionKey: string
  researchedAddress: string
}

type GeoclientOptions = {
  fetch?: typeof fetch
  timeoutMilliseconds?: number
}

function object(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function httpCode(status: number): ProviderFailureCode {
  if (status === 401 || status === 403) return 'authentication'
  if (status === 429) return 'rate-limited'
  return 'provider-error'
}

function addressParameters(value: string): {
  houseNumber: string
  street: string
  borough: string
  zip?: string
} | null {
  const segments = value.split(',').map((segment) => segment.trim()).filter(Boolean)
  const streetPattern = /^(\d+[A-Za-z-]*)\s+(.+)$/
  const streetSuffixPattern = /(?:\b(?:street|st|avenue|ave|road|rd|place|pl|plaza|boulevard|blvd|lane|ln|drive|dr|way|parkway|pkwy|court|ct)|^broadway)$/i
  let streetMatch: RegExpMatchArray | null = null
  for (const segment of segments) {
    const match = segment.match(streetPattern)
    if (match?.[2] && streetSuffixPattern.test(match[2])) streetMatch = match
  }
  if (!streetMatch?.[1] || !streetMatch[2]) return null

  const joined = segments.join(' ')
  const borough = /staten island/i.test(joined)
    ? 'staten island'
    : /brooklyn/i.test(joined)
      ? 'brooklyn'
      : /queens/i.test(joined)
        ? 'queens'
        : /bronx/i.test(joined)
          ? 'bronx'
          : /(?:manhattan|new york)/i.test(joined)
            ? 'manhattan'
            : null
  if (borough === null) return null
  const zip = joined.match(/\b(\d{5})(?:-\d{4})?\b/)?.[1]
  return {
    houseNumber: streetMatch[1],
    street: streetMatch[2],
    borough,
    ...(zip === undefined ? {} : { zip }),
  }
}


function mappedResult(value: unknown): Extract<GeoclientComparison, { status: 'matched' }> | null {
  const item = object(value)
  const response = object(item?.response) ?? item
  if (response === null) return null
  const houseNumber = response.houseNumber
  const street = response.firstStreetNameNormalized
  const boroughName = response.firstBoroughName
  const zip = response.zipCode
  const latitude = response.latitude
  const longitude = response.longitude
  if (
    typeof houseNumber !== 'string' ||
    typeof street !== 'string' ||
    typeof boroughName !== 'string' ||
    typeof zip !== 'string' ||
    typeof latitude !== 'number' ||
    typeof longitude !== 'number' ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude)
  ) {
    return null
  }
  const borough = boroughs[boroughName.trim().toUpperCase()]
  if (borough === undefined) return null
  return {
    status: 'matched',
    normalizedAddress: `${houseNumber.trim()} ${street.trim().toUpperCase()}, ${boroughName.trim().toUpperCase()}, NY ${zip.trim()}`,
    borough,
    latitude,
    longitude,
  }
}

export async function compareGeoclientAddress(
  input: GeoclientInput,
  options: GeoclientOptions = {},
): Promise<GeoclientComparison> {
  const controller = new AbortController()
  let timedOut = false
  const timeout = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, options.timeoutMilliseconds ?? TIMEOUT_MS)

  try {
    const url = new URL(ENDPOINT)
    const parameters = addressParameters(input.researchedAddress)
    if (parameters === null) return { status: 'failed', code: 'malformed-response' }
    url.searchParams.set('houseNumber', parameters.houseNumber)
    url.searchParams.set('street', parameters.street)
    url.searchParams.set('borough', parameters.borough)
    if (parameters.zip) url.searchParams.set('zip', parameters.zip)
    let response: Response
    try {
      response = await (options.fetch ?? fetch)(url.toString(), {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'Ocp-Apim-Subscription-Key': input.subscriptionKey,
        },
        signal: controller.signal,
      })
    } catch {
      return { status: 'failed', code: timedOut ? 'timeout' : 'network-error' }
    }
    if (!response.ok) return { status: 'failed', code: httpCode(response.status) }

    let value: unknown
    try {
      value = await readBoundedJson(response, MAX_RESPONSE_BYTES, controller)
    } catch (error) {
      return {
        status: 'failed',
        code: timedOut
          ? 'timeout'
          : error instanceof Error && error.message === 'response-too-large'
          ? 'response-too-large'
          : 'malformed-response',
      }
    }
    const root = object(value)
    if (root === null) return { status: 'failed', code: 'malformed-response' }
    const address = object(root.address)
    const candidates = address === null
      ? (Array.isArray(root.results) ? root.results : [])
      : [address]
    const matches = candidates
      .map(mappedResult)
      .filter((result): result is NonNullable<typeof result> => result !== null)
    if (matches.length === 0) return { status: 'no-match' }
    if (matches.length > 1) return { status: 'ambiguous' }
    return matches[0]!
  } finally {
    clearTimeout(timeout)
  }
}
