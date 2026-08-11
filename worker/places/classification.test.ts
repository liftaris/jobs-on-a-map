import { describe, expect, it } from 'vitest'

import { classifyPlacesResponse } from './classification'
import type { PlaceClassificationTarget } from './contracts'

const target: PlaceClassificationTarget = {
  companyName: 'Acme Technologies, Inc.',
  companyDomain: 'acme.example',
}

function addressComponents(city = 'New York'): Record<string, unknown>[] {
  return [
    { longText: '123', shortText: '123', types: ['street_number'] },
    { longText: 'Broadway', shortText: 'Broadway', types: ['route'] },
    { longText: city, shortText: city, types: ['locality'] },
    { longText: 'New York', shortText: 'NY', types: ['administrative_area_level_1'] },
    { longText: '10001', shortText: '10001', types: ['postal_code'] },
  ]
}

function candidate(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'place-acme',
    displayName: { text: 'Acme Technologies', languageCode: 'en' },
    formattedAddress: '123 Broadway, New York, NY 10001, USA',
    addressComponents: addressComponents(),
    location: { latitude: 40.7484, longitude: -73.9857 },
    businessStatus: 'OPERATIONAL',
    websiteUri: 'https://acme.example/nyc',
    primaryType: 'corporate_office',
    types: ['corporate_office', 'establishment', 'point_of_interest'],
    ...overrides,
  }
}

function classify(...places: unknown[]) {
  return classifyPlacesResponse({ places }, target)
}

describe('Places candidate classification', () => {
  it.each([
    ['exact company domain', 'https://acme.example/nyc'],
    ['company subdomain', 'https://offices.acme.example/new-york'],
  ])('selects an operational street-level NYC office on the %s', (_label, websiteUri) => {
    expect(classify(candidate({ websiteUri }))).toEqual({
      outcome: 'selected',
      placeId: 'place-acme',
    })
  })

  it('rejects a secondary evidence domain even when the company name matches', () => {
    expect(
      classify(candidate({ websiteUri: 'https://directory.nyc.evidence.example/acme-office' })),
    ).toEqual({ outcome: 'rejected' })
  })

  it.each([
    'https://unrelated.example/acme',
    'https://acme.example.evil.test/acme',
    'not a URL',
  ])('rejects a website outside primary company hostname boundaries: %s', (websiteUri) => {
    expect(classify(candidate({ websiteUri }))).toEqual({ outcome: 'rejected' })
  })

  it('rejects a same-name unrelated customer-facing business', () => {
    expect(
      classify(
        candidate({
          displayName: { text: 'Acme Technologies Fitness', languageCode: 'en' },
          primaryType: 'fitness_center',
          types: ['fitness_center', 'establishment'],
        }),
      ),
    ).toEqual({ outcome: 'rejected' })
  })

  it('rejects a building-only identity even when its name and domain mention the company', () => {
    expect(
      classify(
        candidate({
          displayName: { text: 'Acme Technologies Building', languageCode: 'en' },
          primaryType: 'building',
          types: ['building', 'premise'],
        }),
      ),
    ).toEqual({ outcome: 'rejected' })
  })

  it.each([
    {
      label: 'building primary type',
      primaryType: 'building',
      types: ['corporate_office', 'building'],
    },
    {
      label: 'premise secondary type',
      primaryType: 'corporate_office',
      types: ['corporate_office', 'premise'],
    },
  ])('rejects $label even when corporate_office is also present', ({ primaryType, types }) => {
    expect(classify(candidate({ primaryType, types }))).toEqual({ outcome: 'rejected' })
  })

  it.each([
    'gym',
    'fitness_center',
    'yoga_studio',
    'store',
    'clothing_store',
    'shopping_mall',
    'supermarket',
    'restaurant',
    'food',
    'food_court',
    'hotel',
    'motel',
    'lodging',
    'apartment_building',
    'transit_station',
    'light_rail_station',
    'bus_stop',
    'event_venue',
    'bowling_alley',
    'dance_hall',
    'movie_theater',
    'market',
    'pilates_studio',
    'deli',
    'campground',
    'retirement_community',
    'taxi_stand',
    'comedy_club',
    'future_customer_venue',
  ])('rejects customer-facing or unrelated type %s', (rejectedType) => {
    expect(
      classify(
        candidate({
          primaryType: rejectedType,
          types: [rejectedType, 'establishment'],
        }),
      ),
    ).toEqual({ outcome: 'rejected' })
  })

  it('rejects an unknown specific type even when corporate_office is also present', () => {
    expect(
      classify(
        candidate({
          primaryType: 'corporate_office',
          types: ['corporate_office', 'future_customer_venue', 'establishment'],
        }),
      ),
    ).toEqual({ outcome: 'rejected' })
  })

  it('does not require corporate_office when all mandatory evidence agrees', () => {
    expect(
      classify(candidate({ primaryType: 'establishment', types: ['establishment'] })),
    ).toEqual({ outcome: 'selected', placeId: 'place-acme' })
  })

  it('allows absent place types when all mandatory evidence agrees', () => {
    const withoutTypes = candidate()
    delete withoutTypes.primaryType
    delete withoutTypes.types

    expect(classify(withoutTypes)).toEqual({ outcome: 'selected', placeId: 'place-acme' })
  })

  it('allows absent business status but rejects an explicit non-operational status', () => {
    const withoutStatus = candidate()
    delete withoutStatus.businessStatus

    expect(classify(withoutStatus)).toEqual({ outcome: 'selected', placeId: 'place-acme' })
    expect(classify(candidate({ businessStatus: 'CLOSED_TEMPORARILY' }))).toEqual({
      outcome: 'rejected',
    })
  })

  it('rejects coordinates outside JOAM bounds and addresses outside NYC', () => {
    expect(
      classify(candidate({ location: { latitude: 42.3601, longitude: -71.0589 } })),
    ).toEqual({ outcome: 'rejected' })
    expect(
      classify(
        candidate({
          formattedAddress: '123 Broadway, Albany, NY 12207, USA',
          addressComponents: addressComponents('Albany'),
        }),
      ),
    ).toEqual({ outcome: 'rejected' })
  })

  it('accepts NYC neighborhood mailing names when borough components establish the city', () => {
    expect(
      classify(
        candidate({
          formattedAddress: '27-01 Queens Plaza N, Long Island City, NY 11101, USA',
          addressComponents: [
            { longText: '27-01', shortText: '27-01', types: ['street_number'] },
            { longText: 'Queens Plaza North', shortText: 'Queens Plaza N', types: ['route'] },
            { longText: 'Long Island City', shortText: 'Long Island City', types: ['locality'] },
            { longText: 'Queens', shortText: 'Queens', types: ['sublocality_level_1'] },
            { longText: 'New York', shortText: 'NY', types: ['administrative_area_level_1'] },
          ],
          location: { latitude: 40.7505, longitude: -73.9402 },
        }),
      ),
    ).toEqual({ outcome: 'selected', placeId: 'place-acme' })
  })

  it('rejects an NYC label without street-number and route evidence', () => {
    expect(
      classify(
        candidate({
          formattedAddress: 'New York, NY, USA',
          addressComponents: addressComponents().filter(({ types }) => {
            return !Array.isArray(types) || (!types.includes('street_number') && !types.includes('route'))
          }),
        }),
      ),
    ).toEqual({ outcome: 'rejected' })
  })

  it('requires meaningful employer-name agreement rather than generic suffixes', () => {
    expect(
      classify(candidate({ displayName: { text: 'Beta Technologies', languageCode: 'en' } })),
    ).toEqual({ outcome: 'rejected' })

    for (const companyName of [
      'Labs Technologies LLC',
      'Technologies Group Incorporated',
      'Global Holdings Ltd',
    ]) {
      expect(
        classifyPlacesResponse(
          { places: [candidate({ displayName: { text: companyName } })] },
          {
            companyName,
            companyDomain: 'acme.example',
          },
        ),
      ).toEqual({ outcome: 'rejected' })
    }
  })

  it('distinguishes no-match, rejected, selected, and ambiguous without leaking fields', () => {
    expect(classify()).toEqual({ outcome: 'no-match' })
    expect(classify(candidate({ websiteUri: 'https://wrong.example' }))).toEqual({
      outcome: 'rejected',
    })

    const selected = classify(candidate())
    expect(selected).toEqual({ outcome: 'selected', placeId: 'place-acme' })
    expect(Object.keys(selected).sort()).toEqual(['outcome', 'placeId'])
    expect(JSON.stringify(selected)).not.toContain('Broadway')
    expect(JSON.stringify(selected)).not.toContain('acme.example')

    expect(
      classify(candidate(), candidate({ id: 'place-acme-2', formattedAddress: '124 Broadway, New York, NY 10001, USA' })),
    ).toEqual({ outcome: 'ambiguous' })
  })

  it('collapses duplicate accepted rows for one Place ID', () => {
    expect(classify(candidate(), candidate())).toEqual({
      outcome: 'selected',
      placeId: 'place-acme',
    })
  })

  it('runtime-validates external response values with a sanitized error', () => {
    expect(() =>
      classifyPlacesResponse({ places: 'raw-provider-secret' }, target),
    ).toThrowError('Malformed Places response')

    try {
      classifyPlacesResponse({ places: [{ ...candidate(), location: { latitude: '40.7' } }] }, target)
      throw new Error('Expected malformed response validation to throw')
    } catch (error) {
      expect(error).toBeInstanceOf(Error)
      expect(error instanceof Error ? error.message : '').toBe('Malformed Places response')
      expect(error instanceof Error ? error.message : '').not.toContain('40.7')
    }
  })
})
