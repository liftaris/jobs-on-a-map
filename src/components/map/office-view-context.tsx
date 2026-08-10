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
export type MapCameraRequest =
  | { kind: 'office'; companyId: string; revision: number }
  | { kind: 'stack'; companyIds: string[]; revision: number }
  | { kind: 'zoom-3d'; companyId: string; revision: number }

type MapCameraIntent =
  | { kind: 'office'; companyId: string }
  | { kind: 'stack'; companyIds: string[] }
  | { kind: 'zoom-3d'; companyId: string }

export type OfficeViewStateValue = {
  mode: OfficeViewMode
  streetViewCompanyId?: string
  cameraRequest?: MapCameraRequest
}

export type OfficeViewActions = {
  focusOffice: (companyId: string) => void
  focusStack: (companyIds: readonly string[]) => void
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
  focusOffice: () => undefined,
  focusStack: () => undefined,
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
  const requestCamera = useCallback((intent: MapCameraIntent) => {
    cameraRevisionRef.current += 1
    setState({ mode: 'map' })
    setCameraRequest({ ...intent, revision: cameraRevisionRef.current })
  }, [])
  const focusOffice = useCallback(
    (companyId: string) => requestCamera({ kind: 'office', companyId }),
    [requestCamera],
  )
  const focusStack = useCallback(
    (companyIds: readonly string[]) => requestCamera({ kind: 'stack', companyIds: [...companyIds] }),
    [requestCamera],
  )
  const zoomToOffice = useCallback(
    (companyId: string) => requestCamera({ kind: 'zoom-3d', companyId }),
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
      focusOffice,
      focusStack,
      zoomToOffice,
      openStreetView,
      showMap,
    }),
    [focusOffice, focusStack, openStreetView, showMap, zoomToOffice],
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
