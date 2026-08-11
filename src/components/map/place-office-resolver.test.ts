import { describe, expect, it } from 'vitest'

import {
  normalizePlaceAttributions,
  resolvePlaceOffice,
  type PlaceAddressComponent,
  type PlaceOfficeDetail,
} from './place-office-resolver'

const EVIDENCE_DATE = '2026-08-11'

function validDetail(overrides: Partial<PlaceOfficeDetail> = {}): PlaceOfficeDetail {
  return {
    displayName: 'Acme Labs New York',
    formattedAddress: '123 Broadway, New York, NY 10006, USA',
    addressComponents: [
      { longText: '123', shortText: '123', types: ['street_number'] },
      { longText: 'Broadway', shortText: 'Broadway', types: ['route'] },
      { longText: 'Manhattan', shortText: 'Manhattan', types: ['sublocality_level_1'] },
      { longText: 'New York', shortText: 'New York', types: ['locality'] },
      {
        longText: 'New York County',
        shortText: 'New York County',
        types: ['administrative_area_level_2'],
      },
      { longText: 'New York', shortText: 'NY', types: ['administrative_area_level_1'] },
      { longText: 'United States', shortText: 'US', types: ['country'] },
    ],
    location: { latitude: 40.708, longitude: -74.012 },
    businessStatus: 'OPERATIONAL',
    websiteURI: 'https://www.acme.example/about',
    primaryType: 'corporate_office',
    types: ['corporate_office', 'point_of_interest', 'establishment'],
    ...overrides,
  }
}

function resolve(detail: PlaceOfficeDetail, companyName = 'Acme Labs') {
  return resolvePlaceOffice(detail, {
    companyName,
    companyDomain: 'acme.example',
    evidenceDate: EVIDENCE_DATE,
  })
}

describe('resolvePlaceOffice', () => {
  it('returns a new likely exact office for a strictly validated Place detail', () => {
    const detail = validDetail()

    expect(resolve(detail)).toEqual({
      kind: 'exact',
      confidence: 'likely',
      label: 'Acme Labs office',
      address: '123 Broadway, New York, NY 10006, USA',
      borough: 'manhattan',
      latitude: 40.708,
      longitude: -74.012,
      evidenceDate: EVIDENCE_DATE,
    })
  })

  it('accepts exact and suffix website hosts, absent status, and absent or generic-only types', () => {
    expect(
      resolve(
        validDetail({
          websiteURI: 'https://acme.example/',
          businessStatus: undefined,
          primaryType: undefined,
          types: undefined,
        }),
      ),
    ).not.toBeNull()

    expect(
      resolve(
        validDetail({
          websiteURI: 'http://careers.acme.example/',
          businessStatus: null,
          primaryType: 'establishment',
          types: ['point_of_interest'],
        }),
      ),
    ).not.toBeNull()
  })

  it.each([
    ['a sibling/spoof website domain', { websiteURI: 'https://evil-acme.example/' }],
    ['a credential-bearing website', { websiteURI: 'https://acme.example@evil.example/' }],
    ['a mismatched display name', { displayName: 'Unrelated Ventures' }],
    ['an explicitly closed business', { businessStatus: 'CLOSED_PERMANENTLY' }],
    ['a missing formatted address', { formattedAddress: null }],
    ['a missing location', { location: null }],
    ['a location north of JOAM bounds', { location: { latitude: 40.930_001, longitude: -74 } }],
    ['a location west of JOAM bounds', { location: { latitude: 40.75, longitude: -74.270_001 } }],
    ['a customer venue type', { primaryType: 'restaurant' }],
    ['a building type', { types: ['corporate_office', 'premise'] }],
    ['an unknown specific type', { types: ['corporate_office', 'business_center'] }],
  ] satisfies ReadonlyArray<readonly [string, Partial<PlaceOfficeDetail>]>) (
    'rejects %s',
    (_label, overrides) => {
      expect(resolve(validDetail(overrides))).toBeNull()
    },
  )

  it.each([
    ['street number', 'street_number'],
    ['route', 'route'],
    ['New York state', 'administrative_area_level_1'],
    ['US country', 'country'],
  ])('rejects an address without its %s component', (_label, type) => {
    const detail = validDetail()
    detail.addressComponents = detail.addressComponents?.filter(
      (component) => !component.types.includes(type),
    )

    expect(resolve(detail)).toBeNull()
  })

  it('rejects an address without any NYC locality or administrative component', () => {
    const detail = validDetail()
    const nycTypes = new Set([
      'locality',
      'sublocality',
      'sublocality_level_1',
      'administrative_area_level_2',
    ])
    detail.addressComponents = detail.addressComponents?.filter(
      (component: PlaceAddressComponent) =>
        !component.types.some((type: string) => nycTypes.has(type)),
    )

    expect(resolve(detail)).toBeNull()
  })

  it.each([
    ['Brooklyn', 'Kings County', 'brooklyn'],
    ['Queens', 'Queens County', 'queens'],
    ['The Bronx', 'Bronx County', 'bronx'],
    ['Staten Island', 'Richmond County', 'staten-island'],
  ] as const)('derives %s from NYC locality and county components', (locality, county, borough) => {
    const detail = validDetail({
      addressComponents: [
        { longText: '1', types: ['street_number'] },
        { longText: 'Example Street', types: ['route'] },
        { longText: locality, types: ['locality'] },
        { longText: county, types: ['administrative_area_level_2'] },
        { longText: 'New York', shortText: 'NY', types: ['administrative_area_level_1'] },
        { longText: 'United States', shortText: 'US', types: ['country'] },
      ],
    })

    expect(resolve(detail)).toMatchObject({ borough })
  })

  it('fails closed when the company name has no meaningful identity tokens', () => {
    expect(resolve(validDetail({ displayName: 'Global Holdings Office' }), 'Global Holdings')).toBeNull()
  })

  it('does not mutate the Place detail or target input', () => {
    const detail = validDetail()
    const target = {
      companyName: 'Acme Labs',
      companyDomain: 'acme.example',
      evidenceDate: EVIDENCE_DATE,
    }
    const detailBefore = structuredClone(detail)
    const targetBefore = structuredClone(target)

    resolvePlaceOffice(detail, target)

    expect(detail).toEqual(detailBefore)
    expect(target).toEqual(targetBefore)
  })
})

describe('normalizePlaceAttributions', () => {
  it('keeps provider text, allows only safe HTTPS provider links, and deduplicates', () => {
    expect(
      normalizePlaceAttributions([
        { provider: 'Open Data Partner', providerURI: 'https://data.example/source' },
        { provider: ' Open Data Partner ', providerURI: 'https://data.example/source' },
        { provider: 'Canonical Partner', providerURI: 'https://canonical.example' },
        { provider: 'Text Only', providerURI: 'http://data.example/insecure' },
        { provider: 'Credential Link', providerURI: 'https://user:secret@data.example/' },
        { provider: null, providerURI: null },
      ]),
    ).toEqual([
      { provider: 'Open Data Partner', providerURI: 'https://data.example/source' },
      { provider: 'Canonical Partner', providerURI: 'https://canonical.example/' },
      { provider: 'Text Only' },
      { provider: 'Credential Link' },
    ])
  })
})
