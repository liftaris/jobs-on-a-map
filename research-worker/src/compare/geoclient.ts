import type {
  GeoclientComparison,
  NycBorough,
  ProviderFailureCode,
} from './contracts'
import { z } from 'zod'
import { readBoundedJson } from './provider-response'
import { jsonValueSchema, type JsonValue } from '../contracts'

const ENDPOINT = 'https://api.nyc.gov/geoclient/v2/address'
const MAX_RESPONSE_BYTES = 256 * 1024
const TIMEOUT_MS = 10_000

const boroughs = new Map<string, NycBorough>([
  ['MANHATTAN', 'manhattan'],
  ['BROOKLYN', 'brooklyn'],
  ['QUEENS', 'queens'],
  ['BRONX', 'bronx'],
  ['STATEN ISLAND', 'staten-island'],
])

type GeoclientInput = {
  subscriptionKey: string
  researchedAddress: string
}

type GeoclientOptions = {
  fetch?: typeof fetch
  timeoutMilliseconds?: number
}

type AddressParameters = {
  houseNumber: string
  street: string
  borough: string
  zip?: string
}

const geoclientAddressSchema = z.object({
  houseNumber: z.string(),
  firstStreetNameNormalized: z.string(),
  firstBoroughName: z.string(),
  zipCode: z.string(),
  latitude: z.number().finite(),
  longitude: z.number().finite(),
}).passthrough()

const geoclientCandidateEnvelopeSchema = z
  .object({ response: geoclientAddressSchema })
  .passthrough()

const geoclientResponseSchema = z.object({
  address: jsonValueSchema.optional(),
  results: z.array(jsonValueSchema).optional(),
}).passthrough()

function httpCode(status: number): ProviderFailureCode {
  if (status === 401 || status === 403) return 'authentication'
  if (status === 429) return 'rate-limited'
  return 'provider-error'
}

function addressParameters(value: string): AddressParameters | null {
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
  const parameters: AddressParameters = {
    houseNumber: streetMatch[1],
    street: streetMatch[2],
    borough,
  }
  if (zip !== undefined) parameters.zip = zip
  return parameters
}


function mappedResult(value: JsonValue): Extract<GeoclientComparison, { status: 'matched' }> | null {
  const envelope = geoclientCandidateEnvelopeSchema.safeParse(value)
  const direct = geoclientAddressSchema.safeParse(value)
  const response = envelope.success
    ? envelope.data.response
    : direct.success
      ? direct.data
      : null
  if (response === null) return null
  const {
    houseNumber,
    firstStreetNameNormalized: street,
    firstBoroughName: boroughName,
    zipCode: zip,
    latitude,
    longitude,
  } = response
  const borough = boroughs.get(boroughName.trim().toUpperCase())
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

    let value: z.infer<typeof geoclientResponseSchema>
    try {
      value = await readBoundedJson(response, MAX_RESPONSE_BYTES, controller, geoclientResponseSchema)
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
    const candidates = value.address === undefined || value.address === null
      ? (value.results ?? [])
      : [value.address]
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
