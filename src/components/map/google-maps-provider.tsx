import { APIProvider, type APIProviderProps } from '@vis.gl/react-google-maps'
import {
  useCallback,
  useState,
  type ComponentType,
  type PropsWithChildren,
} from 'react'

import {
  googleMapsConfig,
  type GoogleMapsConfigResult,
  type GoogleMapsRuntimeConfig,
} from '@/lib/google-maps-config'
import {
  MapRuntimeContext,
  type MapRuntimeContextValue,
} from './map-runtime-context'

type GoogleMapsProviderProps = PropsWithChildren<{
  apiProvider?: ComponentType<APIProviderProps>
  config?: GoogleMapsConfigResult
}>

type GoogleMapsProductionRuntimeConfig = Extract<
  GoogleMapsRuntimeConfig,
  { testMode: false }
>

function isNonBlankString(cause: unknown): cause is string {
  return typeof cause === 'string' && cause.trim().length > 0
}

function normalizeGoogleMapsLoadError(cause: unknown): Error {
  if (cause instanceof Error) return cause
  if (isNonBlankString(cause)) return new Error(cause.trim())
  return new Error('Google Maps failed to load.')
}

function ProductionGoogleMapsProvider({
  children,
  config,
  provider: Provider,
}: PropsWithChildren<{
  config: GoogleMapsProductionRuntimeConfig
  provider: ComponentType<APIProviderProps>
}>) {
  const [loadError, setLoadError] = useState<Error>()
  const handleLoadError = useCallback((cause: unknown) => {
    setLoadError(normalizeGoogleMapsLoadError(cause))
  }, [])
  const runtime: MapRuntimeContextValue = loadError
    ? { status: 'error', testMode: false, error: loadError }
    : { status: 'ready', testMode: false, mapId: config.mapId }

  return (
    <MapRuntimeContext value={runtime}>
      <Provider
        apiKey={config.apiKey}
        onError={handleLoadError}
      >
        {children}
      </Provider>
    </MapRuntimeContext>
  )
}

export function GoogleMapsProvider({
  apiProvider = APIProvider,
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
    <ProductionGoogleMapsProvider config={config.config} provider={apiProvider}>
      {children}
    </ProductionGoogleMapsProvider>
  )
}
