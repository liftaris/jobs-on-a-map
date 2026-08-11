import type { PlaceClassificationTarget, PlaceSelection } from './contracts'

type AddressComponent = {
  longText?: string
  shortText?: string
  types: readonly string[]
}

type ParsedPlace = {
  id?: string
  displayName?: string
  formattedAddress?: string
  addressComponents: readonly AddressComponent[]
  latitude?: number
  longitude?: number
  businessStatus?: string
  websiteUri?: string
  primaryType?: string
  types: readonly string[]
}

const GENERIC_COMPANY_NAME_TOKENS = new Set([
  'co',
  'company',
  'corp',
  'corporation',
  'enterprise',
  'enterprises',
  'global',
  'group',
  'holding',
  'holdings',
  'inc',
  'incorporated',
  'international',
  'lab',
  'labs',
  'limited',
  'llc',
  'llp',
  'ltd',
  'office',
  'partners',
  'plc',
  'services',
  'solutions',
  'systems',
  'tech',
  'technologies',
  'technology',
  'the',
])

const ALLOWED_PLACE_TYPES = new Set(['corporate_office', 'establishment', 'point_of_interest'])
const NYC_NAMES = new Set(['bronx', 'brooklyn', 'new york', 'queens', 'staten island'])
const NYC_COMPONENT_TYPES = new Set([
  'locality',
  'sublocality',
  'sublocality_level_1',
  'administrative_area_level_2',
])
const NEW_YORK_MAILING_ADDRESS_PATTERN = /,\s*NY(?:\s+\d{5}(?:-\d{4})?)?(?:,|$)/iu

function malformedResponse(): never {
  throw new Error('Malformed Places response')
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return malformedResponse()
  }
  return value as Record<string, unknown>
}

function optionalString(value: unknown): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string') return malformedResponse()
  return value
}

function optionalFiniteNumber(value: unknown): number | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'number' || !Number.isFinite(value)) return malformedResponse()
  return value
}

function optionalStringArray(value: unknown): readonly string[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) {
    return malformedResponse()
  }
  return value
}

function parseAddressComponents(value: unknown): readonly AddressComponent[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) return malformedResponse()

  return value.map((item) => {
    const component = record(item)
    return {
      longText: optionalString(component.longText),
      shortText: optionalString(component.shortText),
      types: optionalStringArray(component.types),
    }
  })
}

function parseDisplayName(value: unknown): string | undefined {
  if (value === undefined) return undefined
  const displayName = record(value)
  return optionalString(displayName.text)
}

function parseLocation(value: unknown): Pick<ParsedPlace, 'latitude' | 'longitude'> {
  if (value === undefined) return {}
  const location = record(value)
  return {
    latitude: optionalFiniteNumber(location.latitude),
    longitude: optionalFiniteNumber(location.longitude),
  }
}

function parsePlace(value: unknown): ParsedPlace {
  const place = record(value)
  const location = parseLocation(place.location)
  return {
    id: optionalString(place.id),
    displayName: parseDisplayName(place.displayName),
    formattedAddress: optionalString(place.formattedAddress),
    addressComponents: parseAddressComponents(place.addressComponents),
    ...location,
    businessStatus: optionalString(place.businessStatus),
    websiteUri: optionalString(place.websiteUri),
    primaryType: optionalString(place.primaryType),
    types: optionalStringArray(place.types),
  }
}

function parsePlaces(value: unknown): readonly ParsedPlace[] {
  const response = record(value)
  if (response.places === undefined) return []
  if (!Array.isArray(response.places)) return malformedResponse()
  return response.places.map(parsePlace)
}

function normalizedNameTokens(value: string): readonly string[] {
  return value
    .normalize('NFKD')
    .replace(/\p{Mark}/gu, '')
    .toLocaleLowerCase('en-US')
    .match(/[\p{Letter}\p{Number}]+/gu) ?? []
}

function hasMeaningfulNameAgreement(displayName: string, companyName: string): boolean {
  const companyTokens = normalizedNameTokens(companyName).filter(
    (token) => token.length > 1 && !GENERIC_COMPANY_NAME_TOKENS.has(token),
  )
  if (companyTokens.length === 0) return false

  const displayTokens = new Set(normalizedNameTokens(displayName))
  return companyTokens.every((token) => displayTokens.has(token))
}

function normalizeCompanyDomain(value: string): string | undefined {
  const trimmed = value.trim()
  if (trimmed.length === 0) return undefined

  try {
    const url = new URL(trimmed.includes('://') ? trimmed : `https://${trimmed}`)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined
    if (url.username !== '' || url.password !== '') return undefined
    if (url.pathname !== '/' || url.search !== '' || url.hash !== '') return undefined
    return url.hostname.toLocaleLowerCase('en-US').replace(/\.$/u, '')
  } catch {
    return undefined
  }
}

function websiteHostname(value: string): string | undefined {
  try {
    const url = new URL(value)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined
    return url.hostname.toLocaleLowerCase('en-US').replace(/\.$/u, '')
  } catch {
    return undefined
  }
}

function hostnameMatches(hostname: string, companyDomain: string): boolean {
  return hostname === companyDomain || hostname.endsWith(`.${companyDomain}`)
}

function hasCompanyWebsite(place: ParsedPlace, target: PlaceClassificationTarget): boolean {
  if (place.websiteUri === undefined) return false
  const hostname = websiteHostname(place.websiteUri)
  if (hostname === undefined) return false

  const companyDomain = normalizeCompanyDomain(target.companyDomain)
  return companyDomain !== undefined && hostnameMatches(hostname, companyDomain)
}

function componentValue(component: AddressComponent): string {
  return (component.shortText ?? component.longText ?? '').trim().toLocaleLowerCase('en-US')
}

function hasComponent(place: ParsedPlace, type: string): boolean {
  return place.addressComponents.some(
    (component) => component.types.includes(type) && componentValue(component).length > 0,
  )
}

function hasStreetLevelNycAddress(place: ParsedPlace): boolean {
  if (
    place.formattedAddress === undefined ||
    !NEW_YORK_MAILING_ADDRESS_PATTERN.test(place.formattedAddress)
  ) {
    return false
  }
  if (!hasComponent(place, 'street_number') || !hasComponent(place, 'route')) return false

  const inNewYorkState = place.addressComponents.some(
    (component) =>
      component.types.includes('administrative_area_level_1') &&
      (componentValue(component) === 'ny' || componentValue(component) === 'new york'),
  )
  const inNyc = place.addressComponents.some(
    (component) =>
      component.types.some((type) => NYC_COMPONENT_TYPES.has(type)) &&
      NYC_NAMES.has(componentValue(component)),
  )
  return inNewYorkState && inNyc
}

function isInsideJoamBounds(place: ParsedPlace): boolean {
  return (
    place.latitude !== undefined &&
    place.longitude !== undefined &&
    place.latitude >= 40.49 &&
    place.latitude <= 40.93 &&
    place.longitude >= -74.27 &&
    place.longitude <= -73.68
  )
}

function normalizedPlaceTypes(place: ParsedPlace): ReadonlySet<string> {
  return new Set(
    [place.primaryType, ...place.types]
      .filter((value): value is string => value !== undefined)
      .map((value) => value.trim().toLocaleLowerCase('en-US')),
  )
}

function hasAcceptableTypeIdentity(place: ParsedPlace): boolean {
  const types = normalizedPlaceTypes(place)
  return [...types].every((type) => ALLOWED_PLACE_TYPES.has(type))
}

function isAccepted(place: ParsedPlace, target: PlaceClassificationTarget): place is ParsedPlace & { id: string } {
  const id = place.id?.trim()
  if (id === undefined || id.length === 0) return false
  if (place.businessStatus !== undefined && place.businessStatus !== 'OPERATIONAL') return false
  if (!hasCompanyWebsite(place, target)) return false
  if (
    place.displayName === undefined ||
    !hasMeaningfulNameAgreement(place.displayName, target.companyName)
  ) {
    return false
  }
  if (!hasStreetLevelNycAddress(place)) return false
  if (!isInsideJoamBounds(place)) return false
  return hasAcceptableTypeIdentity(place)
}

export function classifyPlacesResponse(
  value: unknown,
  target: PlaceClassificationTarget,
): PlaceSelection {
  const places = parsePlaces(value)
  if (places.length === 0) return { outcome: 'no-match' }

  const acceptedIds = new Set<string>()
  for (const place of places) {
    if (isAccepted(place, target)) acceptedIds.add(place.id.trim())
  }

  if (acceptedIds.size === 0) return { outcome: 'rejected' }
  if (acceptedIds.size > 1) return { outcome: 'ambiguous' }

  const placeId = acceptedIds.values().next().value
  if (placeId === undefined) return { outcome: 'rejected' }
  return { outcome: 'selected', placeId }
}
