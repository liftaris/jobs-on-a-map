import { APIProvider } from '@vis.gl/react-google-maps'
import type { PropsWithChildren } from 'react'

import {
  googleMapsConfig,
  type GoogleMapsConfigResult,
} from '@/lib/google-maps-config'
import {
  MapRuntimeContext,
  type MapRuntimeContextValue,
} from './map-runtime-context'

const googleMapsLibraries = ['geometry']

type GoogleMapsProviderProps = PropsWithChildren<{
  config?: GoogleMapsConfigResult
}>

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

  const runtime: MapRuntimeContextValue = {
    status: 'ready',
    testMode: config.config.testMode,
    mapId: config.config.mapId,
  }

  if (config.config.testMode) {
    return <MapRuntimeContext value={runtime}>{children}</MapRuntimeContext>
  }

  return (
    <MapRuntimeContext value={runtime}>
      <APIProvider apiKey={config.config.apiKey} libraries={googleMapsLibraries}>
        {children}
      </APIProvider>
    </MapRuntimeContext>
  )
}
