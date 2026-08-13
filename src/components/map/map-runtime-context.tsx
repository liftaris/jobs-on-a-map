import { createContext, useContext } from 'react'

export type MapRuntimeContextValue =
  | {
      status: 'ready'
      testMode: true
      mapId?: string
      styleId?: string
    }
  | {
      status: 'ready'
      testMode: false
      mapId: string
      styleId: string

    }
  | {
      status: 'error'
      testMode: false
      error: Error
    }

export const MapRuntimeContext = createContext<MapRuntimeContextValue | null>(null)

export function useMapRuntime(): MapRuntimeContextValue {
  const runtime = useContext(MapRuntimeContext)

  if (!runtime) {
    throw new Error('useMapRuntime must be used within GoogleMapsProvider.')
  }

  return runtime
}
