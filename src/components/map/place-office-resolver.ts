import type { CompanyOffice, NycBorough } from '@/data/types'

export type PlaceAddressComponent = {
  longText?: string | null
  shortText?: string | null
  types: readonly string[]
}

export type PlaceOfficeDetail = {
  displayName?: string | null
  formattedAddress?: string | null
  addressComponents?: readonly PlaceAddressComponent[] | null
  location?: {
    latitude?: number | null
    longitude?: number | null
  } | null
  businessStatus?: string | null
  websiteURI?: string | null
  primaryType?: string | null
  types?: readonly string[] | null
}

export type PlaceOfficeTarget = {
  companyName: string
  companyDomain: string
  evidenceDate: string
}

export type PlaceAttributionDetail = {
  provider?: string | null
  providerURI?: string | null
}

export type PlaceDataAttribution = {
  provider: string
  providerURI?: string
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
  'pbc',
  'plc',
  'services',
  'solutions',
  'systems',
  'tech',
  'technologies',
  'technology',
  'the',
])
const ALLOWED_PLACE_TYPES = new Set([
  'corporate_office',
  'establishment',
  'point_of_interest',
])
const NYC_COMPONENT_TYPES = new Set([
  'locality',
  'sublocality',
  'sublocality_level_1',
  'administrative_area_level_2',
])
const JOAM_BOUNDS = {
  south: 40.49,
  north: 40.93,
  west: -74.27,
  east: -73.68,
} as const

function normalizedText(value: string): string {
  return value.trim().toLocaleLowerCase('en-US')
}

function normalizedNameTokens(value: string): readonly string[] {
  return (
    value
      .normalize('NFKD')
      .replace(/\p{Mark}/gu, '')
      .toLocaleLowerCase('en-US')
      .match(/[\p{Letter}\p{Number}]+/gu) ?? []
  )
}

function hasMeaningfulNameAgreement(displayName: string, companyName: string): boolean {
  const companyTokens = normalizedNameTokens(companyName).filter(
    (token) => token.length > 1 && !GENERIC_COMPANY_NAME_TOKENS.has(token),
  )
  if (companyTokens.length === 0) return false

  const displayTokens = new Set(normalizedNameTokens(displayName))
  return companyTokens.every((token) => displayTokens.has(token))
}

function normalizeDomain(value: string): string | undefined {
  const trimmed = value.trim()
  if (!trimmed) return undefined

  try {
    const url = new URL(trimmed.includes('://') ? trimmed : `https://${trimmed}`)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined
    if (url.username || url.password || url.port) return undefined
    if (url.pathname !== '/' || url.search || url.hash) return undefined
    return url.hostname.toLocaleLowerCase('en-US').replace(/\.$/u, '')
  } catch {
    return undefined
  }
}

function websiteMatchesDomain(websiteURI: string, companyDomain: string): boolean {
  const domain = normalizeDomain(companyDomain)
  if (!domain) return false

  try {
    const url = new URL(websiteURI.trim())
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
    if (url.username || url.password) return false
    const hostname = url.hostname.toLocaleLowerCase('en-US').replace(/\.$/u, '')
    return hostname === domain || hostname.endsWith(`.${domain}`)
  } catch {
    return false
  }
}

function componentValues(component: PlaceAddressComponent): ReadonlySet<string> {
  const values = [component.longText, component.shortText]
    .filter((value): value is string => typeof value === 'string')
    .map(normalizedText)
    .filter(Boolean)
  return new Set(values)
}

function hasComponent(
  components: readonly PlaceAddressComponent[],
  type: string,
  acceptedValues?: ReadonlySet<string>,
): boolean {
  return components.some((component) => {
    if (!component.types.includes(type)) return false
    const values = componentValues(component)
    if (values.size === 0) return false
    return acceptedValues ? [...values].some((value) => acceptedValues.has(value)) : true
  })
}

function boroughForValue(value: string): NycBorough | undefined {
  switch (value) {
    case 'manhattan':
    case 'new york county':
      return 'manhattan'
    case 'brooklyn':
    case 'kings county':
      return 'brooklyn'
    case 'queens':
    case 'queens county':
      return 'queens'
    case 'bronx':
    case 'the bronx':
    case 'bronx county':
      return 'bronx'
    case 'staten island':
    case 'richmond county':
      return 'staten-island'
    default:
      return undefined
  }
}

function deriveBorough(components: readonly PlaceAddressComponent[]): NycBorough | undefined {
  for (const component of components) {
    if (!component.types.some((type) => NYC_COMPONENT_TYPES.has(type))) continue
    for (const value of componentValues(component)) {
      const borough = boroughForValue(value)
      if (borough) return borough
    }
  }

  const hasNewYorkLocality = components.some(
    (component) =>
      component.types.some((type) => NYC_COMPONENT_TYPES.has(type)) &&
      componentValues(component).has('new york'),
  )
  return hasNewYorkLocality ? 'manhattan' : undefined
}

function hasAcceptablePlaceTypes(detail: PlaceOfficeDetail): boolean {
  const types = [detail.primaryType, ...(detail.types ?? [])].filter(
    (value): value is string => typeof value === 'string',
  )
  return types.every((type) => ALLOWED_PLACE_TYPES.has(normalizedText(type)))
}

function safeHttpsURI(value: string | null | undefined): string | undefined {
  if (
    typeof value !== 'string' ||
    value.trim() !== value ||
    !value.startsWith('https://')
  ) {
    return undefined
  }

  try {
    const url = new URL(value)
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password
    ) {
      return undefined
    }
    return url.href
  } catch {
    return undefined
  }
}

export function normalizePlaceAttributions(
  attributions: readonly PlaceAttributionDetail[] | null | undefined,
): PlaceDataAttribution[] {
  const normalized = new Map<string, PlaceDataAttribution>()

  for (const attribution of attributions ?? []) {
    const providerURI = safeHttpsURI(attribution.providerURI)
    let provider =
      typeof attribution.provider === 'string' ? attribution.provider.trim() : ''
    if (!provider && providerURI) provider = new URL(providerURI).hostname
    if (!provider) continue

    const item = providerURI ? { provider, providerURI } : { provider }
    normalized.set(`${provider}\u0000${providerURI ?? ''}`, item)
  }

  return [...normalized.values()]
}

export function resolvePlaceOffice(
  detail: PlaceOfficeDetail,
  target: PlaceOfficeTarget,
): CompanyOffice | null {
  const displayName = detail.displayName?.trim()
  const formattedAddress = detail.formattedAddress?.trim()
  const websiteURI = detail.websiteURI?.trim()
  const components = detail.addressComponents ?? []
  const latitude = detail.location?.latitude
  const longitude = detail.location?.longitude

  if (!displayName || !formattedAddress || !websiteURI) return null
  if (!hasMeaningfulNameAgreement(displayName, target.companyName)) return null
  if (!websiteMatchesDomain(websiteURI, target.companyDomain)) return null
  if (detail.businessStatus != null && detail.businessStatus !== 'OPERATIONAL') return null
  if (!hasAcceptablePlaceTypes(detail)) return null
  if (typeof latitude !== 'number' || !Number.isFinite(latitude)) return null
  if (typeof longitude !== 'number' || !Number.isFinite(longitude)) return null
  if (
    latitude < JOAM_BOUNDS.south ||
    latitude > JOAM_BOUNDS.north ||
    longitude < JOAM_BOUNDS.west ||
    longitude > JOAM_BOUNDS.east
  ) {
    return null
  }

  if (!hasComponent(components, 'street_number') || !hasComponent(components, 'route')) {
    return null
  }
  if (
    !hasComponent(
      components,
      'administrative_area_level_1',
      new Set(['ny', 'new york']),
    ) ||
    !hasComponent(components, 'country', new Set(['us', 'usa', 'united states']))
  ) {
    return null
  }

  const borough = deriveBorough(components)
  if (!borough) return null

  return {
    kind: 'exact',
    confidence: 'likely',
    label: `${target.companyName.trim()} office`,
    address: formattedAddress,
    borough,
    latitude,
    longitude,
    evidenceDate: target.evidenceDate,
  }
}
