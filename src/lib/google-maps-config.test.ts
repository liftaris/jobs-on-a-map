import { afterEach, describe, expect, it, vi } from 'vitest'
import { readGoogleMapsConfig } from './google-maps-config'

const missingApiKeyMessage = 'VITE_GOOGLE_MAPS_API_KEY is required to load Google Maps.'
const missingMapIdMessage =
  'VITE_GOOGLE_MAPS_ID is required to use Advanced Markers in Google Maps.'

async function importFreshGoogleMapsConfig() {
  vi.resetModules()
  return import('./google-maps-config')
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
})

describe('Google Maps runtime configuration', () => {
  it('reads and trims the production API key and map ID', () => {
    const config = readGoogleMapsConfig({
      VITE_GOOGLE_MAPS_API_KEY: '  test-key  ',
      VITE_GOOGLE_MAPS_ID: '  test-map-id  ',
    })

    expect(config).toEqual({
      apiKey: 'test-key',
      mapId: 'test-map-id',
      testMode: false,
    })
    if (!config.testMode) {
      expect(config.apiKey).toBe('test-key')
    }
  })

  it('throws an actionable error when the production map ID is missing or blank', () => {
    expect(() => readGoogleMapsConfig({
      VITE_GOOGLE_MAPS_API_KEY: 'test-key',
    })).toThrow(missingMapIdMessage)
    expect(() => readGoogleMapsConfig({
      VITE_GOOGLE_MAPS_API_KEY: 'test-key',
      VITE_GOOGLE_MAPS_ID: '   ',
    })).toThrow(missingMapIdMessage)
  })

  it('throws an actionable error when the production API key is missing or blank', () => {
    expect(() => readGoogleMapsConfig({})).toThrow(missingApiKeyMessage)
    expect(() => readGoogleMapsConfig({
      VITE_GOOGLE_MAPS_API_KEY: '   ',
    })).toThrow(missingApiKeyMessage)
  })

  it('normalizes blank optional values in explicit test mode', () => {
    expect(readGoogleMapsConfig({
      VITE_GOOGLE_MAPS_API_KEY: '   ',
      VITE_GOOGLE_MAPS_ID: '   ',
      VITE_GOOGLE_MAPS_TEST_MODE: '1',
    })).toEqual({
      apiKey: undefined,
      mapId: undefined,
      testMode: true,
    })
  })

  it('falls back to Vite test mode when the explicit test-mode value is blank', () => {
    expect(readGoogleMapsConfig({
      MODE: 'test',
      VITE_GOOGLE_MAPS_TEST_MODE: '   ',
    })).toEqual({
      apiKey: undefined,
      mapId: undefined,
      testMode: true,
    })
  })

  it("keeps an explicit '0' false even in Vite test mode", () => {
    expect(() => readGoogleMapsConfig({
      MODE: 'test',
      VITE_GOOGLE_MAPS_TEST_MODE: '0',
    })).toThrow(missingApiKeyMessage)
  })

  it('exports a ready result when blank environment values fall back to Vite test mode', async () => {
    vi.stubEnv('MODE', 'test')
    vi.stubEnv('VITE_GOOGLE_MAPS_API_KEY', '')
    vi.stubEnv('VITE_GOOGLE_MAPS_ID', '')
    vi.stubEnv('VITE_GOOGLE_MAPS_TEST_MODE', '')

    const { googleMapsConfig } = await importFreshGoogleMapsConfig()

    expect(googleMapsConfig).toEqual({
      status: 'ready',
      config: {
        apiKey: undefined,
        mapId: undefined,
        testMode: true,
      },
    })
  })

  it('exports an error result instead of throwing during module evaluation', async () => {
    vi.stubEnv('MODE', 'production')
    vi.stubEnv('VITE_GOOGLE_MAPS_API_KEY', '   ')
    vi.stubEnv('VITE_GOOGLE_MAPS_ID', '   ')
    vi.stubEnv('VITE_GOOGLE_MAPS_TEST_MODE', '0')

    const { googleMapsConfig } = await importFreshGoogleMapsConfig()

    expect(googleMapsConfig.status).toBe('error')
    if (googleMapsConfig.status === 'error') {
      expect(googleMapsConfig.error).toEqual(new Error(missingApiKeyMessage))
    }
  })

  it('exports a non-throwing singleton error when the production map ID is missing', async () => {
    vi.stubEnv('MODE', 'production')
    vi.stubEnv('VITE_GOOGLE_MAPS_API_KEY', 'test-key')
    vi.stubEnv('VITE_GOOGLE_MAPS_ID', '   ')
    vi.stubEnv('VITE_GOOGLE_MAPS_TEST_MODE', '0')

    const { googleMapsConfig } = await importFreshGoogleMapsConfig()

    expect(googleMapsConfig.status).toBe('error')
    if (googleMapsConfig.status === 'error') {
      expect(googleMapsConfig.error).toEqual(new Error(missingMapIdMessage))
    }
  })
})
