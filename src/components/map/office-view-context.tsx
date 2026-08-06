import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react'

export type OfficeViewMode = 'map' | 'street-view'
export type MapCameraRequest = {
  companyId: string
  kind: 'pan' | 'zoom-3d'
  revision: number
}

export type OfficeViewContextValue = {
  mode: OfficeViewMode
  streetViewCompanyId?: string
  cameraRequest?: MapCameraRequest
  panToOffice: (companyId: string) => void
  zoomToOffice: (companyId: string) => void
  openStreetView: (companyId: string) => void
  showMap: () => void
}

type OfficeViewState =
  | { mode: 'map'; streetViewCompanyId?: undefined }
  | { mode: 'street-view'; streetViewCompanyId: string }

const fallbackOfficeView: OfficeViewContextValue = {
  mode: 'map',
  panToOffice: () => undefined,
  zoomToOffice: () => undefined,
  openStreetView: () => undefined,
  showMap: () => undefined,
}

const OfficeViewContext = createContext<OfficeViewContextValue>(fallbackOfficeView)

export function OfficeViewProvider({ children }: PropsWithChildren) {
  const [state, setState] = useState<OfficeViewState>({ mode: 'map' })
  const [cameraRequest, setCameraRequest] = useState<MapCameraRequest>()
  const cameraRevisionRef = useRef(0)
  const requestCamera = useCallback((companyId: string, kind: MapCameraRequest['kind']) => {
    cameraRevisionRef.current += 1
    setState({ mode: 'map' })
    setCameraRequest({ companyId, kind, revision: cameraRevisionRef.current })
  }, [])
  const panToOffice = useCallback(
    (companyId: string) => requestCamera(companyId, 'pan'),
    [requestCamera],
  )
  const zoomToOffice = useCallback(
    (companyId: string) => requestCamera(companyId, 'zoom-3d'),
    [requestCamera],
  )
  const openStreetView = useCallback((companyId: string) => {
    setState({ mode: 'street-view', streetViewCompanyId: companyId })
  }, [])
  const showMap = useCallback(() => setState({ mode: 'map' }), [])
  const value = useMemo<OfficeViewContextValue>(
    () => ({
      ...state,
      cameraRequest,
      panToOffice,
      zoomToOffice,
      openStreetView,
      showMap,
    }),
    [cameraRequest, openStreetView, panToOffice, showMap, state, zoomToOffice],
  )

  return <OfficeViewContext value={value}>{children}</OfficeViewContext>
}

// Context modules intentionally colocate their provider and consumer hook.
// oxlint-disable-next-line react/only-export-components
export function useOfficeView(): OfficeViewContextValue {
  return useContext(OfficeViewContext)
}
