import type {
  GeoclientComparison,
  NycBorough,
  ProviderFailureCode,
} from './contracts'

const ENDPOINT = 'https://api.nyc.gov/geo/geoclient/v2/search.json'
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

async function boundedJson(response: Response): Promise<unknown> {
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (bytes.byteLength > MAX_RESPONSE_BYTES) throw new Error('response-too-large')
  const decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  return JSON.parse(decoded) as unknown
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
    url.searchParams.set('input', input.researchedAddress)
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
    if (root === null || !Array.isArray(root.results)) {
      return { status: 'failed', code: 'malformed-response' }
    }
    const matches = root.results
      .map(mappedResult)
      .filter((result): result is NonNullable<typeof result> => result !== null)
    if (matches.length === 0) return { status: 'no-match' }
    if (matches.length > 1) return { status: 'ambiguous' }
    return matches[0]!
  } finally {
    clearTimeout(timeout)
  }
}
