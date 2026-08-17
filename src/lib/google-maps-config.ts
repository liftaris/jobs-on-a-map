type GoogleMapsTestRuntimeConfig = {
  apiKey?: string
  mapId?: string
  testMode: true
}

type GoogleMapsProductionRuntimeConfig = {
  apiKey: string
  mapId: string
  testMode: false
}

export type GoogleMapsRuntimeConfig =
  | GoogleMapsTestRuntimeConfig
  | GoogleMapsProductionRuntimeConfig

export type GoogleMapsConfigResult =
  | { status: 'ready'; config: GoogleMapsRuntimeConfig }
  | { status: 'error'; error: Error }

function isStringValue(value: string | boolean | undefined): value is string {
  return typeof value === 'string'
}

function normalizeOptionalString(value: string | boolean | undefined) {
  if (!isStringValue(value)) {
    return undefined
  }

  const normalized = value.trim()
  return normalized.length > 0 ? normalized : undefined
}

export function readGoogleMapsConfig(
  env: Record<string, string | boolean | undefined>,
): GoogleMapsRuntimeConfig {
  const explicitTestMode = normalizeOptionalString(env.VITE_GOOGLE_MAPS_TEST_MODE)
  const testMode = explicitTestMode === undefined
    ? env.MODE === 'test'
    : explicitTestMode === '1'
  const apiKey = normalizeOptionalString(env.VITE_GOOGLE_MAPS_API_KEY)
  const mapId = normalizeOptionalString(env.VITE_GOOGLE_MAPS_ID)

  if (testMode) {
    return {
      apiKey,
      mapId,
      testMode: true,
    }
  }

  if (!apiKey) {
    throw new Error('VITE_GOOGLE_MAPS_API_KEY is required to load Google Maps.')
  }

  if (!mapId) {
    throw new Error(
      'VITE_GOOGLE_MAPS_ID is required to use Advanced Markers in Google Maps.',
    )
  }

  return {
    apiKey,
    mapId,
    testMode: false,
  }
}

export function resolveGoogleMapsConfig(
  env: Record<string, string | boolean | undefined>,
): GoogleMapsConfigResult {
  try {
    return {
      status: 'ready',
      config: readGoogleMapsConfig(env),
    }
  } catch (error) {
    return {
      status: 'error',
      error: error instanceof Error ? error : new Error(String(error)),
    }
  }
}

export const googleMapsConfig = resolveGoogleMapsConfig(import.meta.env)
