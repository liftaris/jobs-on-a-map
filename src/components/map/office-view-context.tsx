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

export type OfficeViewStateValue = {
  mode: OfficeViewMode
  streetViewCompanyId?: string
  cameraRequest?: MapCameraRequest
}

export type OfficeViewActions = {
  panToOffice: (companyId: string) => void
  zoomToOffice: (companyId: string) => void
  openStreetView: (companyId: string) => void
  showMap: () => void
}

type OfficeViewState =
  | { mode: 'map'; streetViewCompanyId?: undefined }
  | { mode: 'street-view'; streetViewCompanyId: string }

const fallbackOfficeViewState: OfficeViewStateValue = {
  mode: 'map',
}

const fallbackOfficeViewActions: OfficeViewActions = {
  panToOffice: () => undefined,
  zoomToOffice: () => undefined,
  openStreetView: () => undefined,
  showMap: () => undefined,
}

const OfficeViewStateContext = createContext<OfficeViewStateValue>(fallbackOfficeViewState)
const OfficeViewActionsContext = createContext<OfficeViewActions>(fallbackOfficeViewActions)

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
  const stateValue = useMemo<OfficeViewStateValue>(
    () => ({
      ...state,
      cameraRequest,
    }),
    [cameraRequest, state],
  )
  const actions = useMemo<OfficeViewActions>(
    () => ({
      panToOffice,
      zoomToOffice,
      openStreetView,
      showMap,
    }),
    [openStreetView, panToOffice, showMap, zoomToOffice],
  )

  return (
    <OfficeViewActionsContext value={actions}>
      <OfficeViewStateContext value={stateValue}>{children}</OfficeViewStateContext>
    </OfficeViewActionsContext>
  )
}

// Context modules intentionally colocate their provider and consumer hook.
// oxlint-disable-next-line react/only-export-components
export function useOfficeViewState(): OfficeViewStateValue {
  return useContext(OfficeViewStateContext)
}

// Context modules intentionally colocate their provider and consumer hook.
// oxlint-disable-next-line react/only-export-components
export function useOfficeViewActions(): OfficeViewActions {
  return useContext(OfficeViewActionsContext)
}
