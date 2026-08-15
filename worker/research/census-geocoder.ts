import type { NycBorough } from '../../src/data/types'

const CENSUS_GEOCODER_URL = 'https://geocoding.geo.census.gov/geocoder/geographies/onelineaddress'
const MAX_CENSUS_RESPONSE_BYTES = 64 * 1024
const DEFAULT_CENSUS_TIMEOUT_MS = 3_000

const COUNTY_BOROUGHS: Readonly<Record<string, NycBorough>> = {
  '061': 'manhattan',
  '047': 'brooklyn',
  '081': 'queens',
  '005': 'bronx',
  '085': 'staten-island',
}

const STREET_TOKENS: Readonly<Record<string, string>> = {
  avenue: 'ave',
  boulevard: 'blvd',
  broadway: 'broadway',
  court: 'ct',
  drive: 'dr',
  east: 'e',
  lane: 'ln',
  north: 'n',
  parkway: 'pkwy',
  place: 'pl',
  plaza: 'plz',
  road: 'rd',
  south: 's',
  street: 'st',
  west: 'w',
}

const ORDINAL_TOKENS: Readonly<Record<string, string>> = {
  first: '1',
  second: '2',
  third: '3',
  fourth: '4',
  fifth: '5',
  sixth: '6',
  seventh: '7',
  eighth: '8',
  ninth: '9',
  tenth: '10',
  eleventh: '11',
  twelfth: '12',
  thirteenth: '13',
  fourteenth: '14',
  fifteenth: '15',
  sixteenth: '16',
  seventeenth: '17',
  eighteenth: '18',
  nineteenth: '19',
  twentieth: '20',
}

export type CensusPlacement = {
  borough: NycBorough
  latitude: number
  longitude: number
  matchedAddress: string
  countyFips: string
}

export type CensusGeocodeResult =
  | { status: 'matched'; placement: CensusPlacement; audit: Record<string, unknown> }
  | { status: 'rejected'; code: 'no-match' | 'multiple-matches' | 'address-mismatch' | 'non-nyc' | 'bad-coordinates' }
  | { status: 'retryable'; code: 'http-error' | 'aborted' | 'malformed-response' | 'oversized-response' | 'network-error' }

type CensusGeocodeOptions = {
  fetcher?: typeof fetch
  timeoutMilliseconds?: number
  setTimeout?: typeof setTimeout
  clearTimeout?: typeof clearTimeout
}

type AddressComponents = {
  houseNumber: string
  street: string
  state: string
  postalCode: string
}

function normalizeStreet(value: string): string {
  return value
    .toLowerCase()
    .replace(/\b(?:suite|ste|floor|fl|unit|apt)\b.*$/i, '')
    .replace(/[^a-z0-9-]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
    .split(' ')
    .filter(Boolean)
    .map((token) => (
      ORDINAL_TOKENS[token]
      ?? token.replace(/^(\d+)(?:st|nd|rd|th)$/, '$1')
    ))
    .map((token) => STREET_TOKENS[token] ?? token)
    .join(' ')
}

function parseAddress(value: string): AddressComponents | null {
  const segments = value.split(',').map((segment) => segment.trim()).filter(Boolean)
  const streetMatch = segments[0]?.match(/^(\d+(?:-\d+)?[a-z]?)\s+(.+)$/i)
  if (streetMatch?.[1] === undefined || streetMatch[2] === undefined) return null
  let state = ''
  let postalCode = ''
  for (let index = 1; index < segments.length; index += 1) {
    const segment = segments[index] ?? ''
    const direct = segment.match(/\b(NY|New York)\b[^0-9]*(\d{5})(?:-\d{4})?\b/i)
    if (direct !== null) {
      state = 'ny'
      postalCode = direct[2] ?? ''
      break
    }
    if (/^(?:NY|New York)$/i.test(segment) && segments[index + 1] !== undefined) {
      const zip = segments[index + 1]?.match(/\b(\d{5})(?:-\d{4})?\b/)
      if (zip?.[1] !== undefined) {
        state = 'ny'
        postalCode = zip[1]
        break
      }
    }
  }
  if (state !== 'ny' || postalCode.length !== 5) return null
  const street = normalizeStreet(streetMatch[2])
  if (street.length === 0) return null
  return {
    houseNumber: streetMatch[1].toLowerCase(),
    street,
    state,
    postalCode,
  }
}

export function censusAddressesAgree(proposal: string, matched: string): boolean {
  const left = parseAddress(proposal)
  const right = parseAddress(matched)
  return left !== null && right !== null &&
    left.houseNumber === right.houseNumber &&
    left.street === right.street &&
    left.state === right.state &&
    left.postalCode === right.postalCode
}

function object(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function finiteCoordinate(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function inNycRange(latitude: number, longitude: number): boolean {
  return latitude >= 40.49 && latitude <= 40.93 && longitude >= -74.27 && longitude <= -73.68
}

async function readBoundedBody(response: Response): Promise<string | 'oversized'> {
  if (response.body === null) {
    const text = await response.text()
    return text.length > MAX_CENSUS_RESPONSE_BYTES ? 'oversized' : text
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  while (true) {
    const read = await reader.read()
    if (read.done) break
    total += read.value.byteLength
    if (total > MAX_CENSUS_RESPONSE_BYTES) {
      await reader.cancel().catch(() => undefined)
      return 'oversized'
    }
    chunks.push(read.value)
  }
  const body = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.byteLength
  }
  return new TextDecoder().decode(body)
}

function parseCensusPlacement(payload: unknown, proposalAddress: string): CensusGeocodeResult {
  const root = object(payload)
  const result = object(root?.result)
  const matches = result?.addressMatches
  if (!Array.isArray(matches)) return { status: 'retryable', code: 'malformed-response' }
  if (matches.length === 0) return { status: 'rejected', code: 'no-match' }
  if (matches.length !== 1) return { status: 'rejected', code: 'multiple-matches' }

  const match = object(matches[0])
  const matchedAddress = match?.matchedAddress
  const coordinates = object(match?.coordinates)
  const longitude = finiteCoordinate(coordinates?.x)
  const latitude = finiteCoordinate(coordinates?.y)
  if (typeof matchedAddress !== 'string' || longitude === null || latitude === null) {
    return { status: 'retryable', code: 'malformed-response' }
  }
  if (!censusAddressesAgree(proposalAddress, matchedAddress)) {
    return { status: 'rejected', code: 'address-mismatch' }
  }
  if (!inNycRange(latitude, longitude)) return { status: 'rejected', code: 'bad-coordinates' }

  const geographies = object(match?.geographies)
  const counties = geographies?.Counties
  if (!Array.isArray(counties)) return { status: 'retryable', code: 'malformed-response' }
  const county = counties.map(object).find((candidate) => (
    candidate !== null &&
    typeof candidate.STATE === 'string' &&
    candidate.STATE === '36' &&
    typeof candidate.COUNTY === 'string' &&
    COUNTY_BOROUGHS[candidate.COUNTY] !== undefined
  ))
  if (county === undefined || county === null) return { status: 'rejected', code: 'non-nyc' }
  const countyFips = county.COUNTY as keyof typeof COUNTY_BOROUGHS
  return {
    status: 'matched',
    placement: {
      borough: COUNTY_BOROUGHS[countyFips],
      latitude,
      longitude,
      matchedAddress,
      countyFips,
    },
    audit: {
      provider: 'us-census-geocoder',
      benchmark: 'Public_AR_Current',
      vintage: 'Current_Current',
      matchedAddress,
      countyFips,
    },
  }
}

export async function geocodeOfficeAddressWithCensus(
  address: string,
  options: CensusGeocodeOptions = {},
): Promise<CensusGeocodeResult> {
  const fetcher = options.fetcher ?? fetch
  const timeoutMilliseconds = options.timeoutMilliseconds ?? DEFAULT_CENSUS_TIMEOUT_MS
  const controller = new AbortController()
  const setTimer = options.setTimeout ?? setTimeout
  const clearTimer = options.clearTimeout ?? clearTimeout
  const timer = setTimer(() => controller.abort(), timeoutMilliseconds)
  const url = new URL(CENSUS_GEOCODER_URL)
  url.searchParams.set('address', address)
  url.searchParams.set('benchmark', 'Public_AR_Current')
  url.searchParams.set('vintage', 'Current_Current')
  url.searchParams.set('format', 'json')

  try {
    const response = await fetcher(url, { signal: controller.signal })
    if (!response.ok) return { status: 'retryable', code: 'http-error' }
    const body = await readBoundedBody(response)
    if (body === 'oversized') return { status: 'retryable', code: 'oversized-response' }
    try {
      return parseCensusPlacement(JSON.parse(body), address)
    } catch {
      return { status: 'retryable', code: 'malformed-response' }
    }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      return { status: 'retryable', code: 'aborted' }
    }
    return { status: 'retryable', code: 'network-error' }
  } finally {
    clearTimer(timer)
  }
}
