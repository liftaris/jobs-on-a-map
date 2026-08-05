import { APIProvider } from '@vis.gl/react-google-maps'
import { useCallback, useState, type PropsWithChildren } from 'react'

import {
  googleMapsConfig,
  type GoogleMapsConfigResult,
  type GoogleMapsRuntimeConfig,
} from '@/lib/google-maps-config'
import {
  MapRuntimeContext,
  type MapRuntimeContextValue,
} from './map-runtime-context'

const googleMapsLibraries = ['geometry']

type GoogleMapsProviderProps = PropsWithChildren<{
  config?: GoogleMapsConfigResult
}>

type GoogleMapsProductionRuntimeConfig = Extract<
  GoogleMapsRuntimeConfig,
  { testMode: false }
>

function normalizeGoogleMapsLoadError(error: unknown): Error {
  if (error instanceof Error) return error
  if (typeof error === 'string' && error.trim()) return new Error(error.trim())
  return new Error('Google Maps failed to load.')
}

function ProductionGoogleMapsProvider({
  children,
  config,
}: PropsWithChildren<{ config: GoogleMapsProductionRuntimeConfig }>) {
  const [loadError, setLoadError] = useState<Error>()
  const handleLoadError = useCallback((error: unknown) => {
    setLoadError(normalizeGoogleMapsLoadError(error))
  }, [])
  const runtime: MapRuntimeContextValue = loadError
    ? { status: 'error', testMode: false, error: loadError }
    : { status: 'ready', testMode: false, mapId: config.mapId }

  return (
    <MapRuntimeContext value={runtime}>
      <APIProvider
        apiKey={config.apiKey}
        libraries={googleMapsLibraries}
        onError={handleLoadError}
      >
        {children}
      </APIProvider>
    </MapRuntimeContext>
  )
}

export function GoogleMapsProvider({
  children,
  config = googleMapsConfig,
}: GoogleMapsProviderProps) {
  if (config.status === 'error') {
    const runtime: MapRuntimeContextValue = {
      status: 'error',
      testMode: false,
      error: config.error,
    }

    return <MapRuntimeContext value={runtime}>{children}</MapRuntimeContext>
  }

  if (config.config.testMode) {
    const runtime: MapRuntimeContextValue = {
      status: 'ready',
      testMode: true,
      mapId: config.config.mapId,
    }
    return <MapRuntimeContext value={runtime}>{children}</MapRuntimeContext>
  }

  return (
    <ProductionGoogleMapsProvider config={config.config}>
      {children}
    </ProductionGoogleMapsProvider>
  )
}
