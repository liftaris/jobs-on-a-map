export type GoogleMapsRuntimeConfig = {
  apiKey?: string
  mapId?: string
  testMode: boolean
}

export function readGoogleMapsConfig(
  env: Record<string, string | boolean | undefined>,
): GoogleMapsRuntimeConfig {
  const testMode = env.VITE_GOOGLE_MAPS_TEST_MODE === '1'
  const apiKey = typeof env.VITE_GOOGLE_MAPS_API_KEY === 'string'
    ? env.VITE_GOOGLE_MAPS_API_KEY
    : undefined

  if (!testMode && !apiKey) {
    throw new Error('VITE_GOOGLE_MAPS_API_KEY is required to load Google Maps.')
  }

  return {
    apiKey,
    mapId: typeof env.VITE_GOOGLE_MAPS_ID === 'string'
      ? env.VITE_GOOGLE_MAPS_ID
      : undefined,
    testMode,
  }
}

export const googleMapsConfig = readGoogleMapsConfig({
  ...import.meta.env,
  VITE_GOOGLE_MAPS_TEST_MODE: import.meta.env.VITE_GOOGLE_MAPS_TEST_MODE
    ?? (import.meta.env.MODE === 'test' ? '1' : undefined),
})
