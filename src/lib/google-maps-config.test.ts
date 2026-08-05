import { describe, expect, it } from 'vitest'
import { readGoogleMapsConfig } from './google-maps-config'


describe('Google Maps runtime configuration', () => {
  it('reads the production API key and map ID', () => {
    expect(readGoogleMapsConfig({
      VITE_GOOGLE_MAPS_API_KEY: 'key',
      VITE_GOOGLE_MAPS_ID: 'map-id',
    })).toEqual({
      apiKey: 'key',
      mapId: 'map-id',
      testMode: false,
    })
  })

  it('throws an actionable error when the production API key is missing', () => {
    expect(() => readGoogleMapsConfig({})).toThrow(
      'VITE_GOOGLE_MAPS_API_KEY is required to load Google Maps.',
    )
  })

  it('allows the explicit test adapter to run without Google credentials', () => {
    expect(readGoogleMapsConfig({
      VITE_GOOGLE_MAPS_TEST_MODE: '1',
    })).toEqual({
      apiKey: undefined,
      mapId: undefined,
      testMode: true,
    })
  })
})
