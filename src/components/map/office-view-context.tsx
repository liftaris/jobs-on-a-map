import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type PropsWithChildren,
} from 'react'

export type OfficeViewMode = 'map' | 'street-view'

export type OfficeViewContextValue = {
  mode: OfficeViewMode
  streetViewCompanyId?: string
  openStreetView: (companyId: string) => void
  showMap: () => void
}

type OfficeViewState =
  | { mode: 'map'; streetViewCompanyId?: undefined }
  | { mode: 'street-view'; streetViewCompanyId: string }

const fallbackOfficeView: OfficeViewContextValue = {
  mode: 'map',
  openStreetView: () => undefined,
  showMap: () => undefined,
}

const OfficeViewContext = createContext<OfficeViewContextValue>(fallbackOfficeView)

export function OfficeViewProvider({ children }: PropsWithChildren) {
  const [state, setState] = useState<OfficeViewState>({ mode: 'map' })
  const openStreetView = useCallback((companyId: string) => {
    setState({ mode: 'street-view', streetViewCompanyId: companyId })
  }, [])
  const showMap = useCallback(() => setState({ mode: 'map' }), [])
  const value = useMemo<OfficeViewContextValue>(
    () => ({ ...state, openStreetView, showMap }),
    [openStreetView, showMap, state],
  )

  return <OfficeViewContext value={value}>{children}</OfficeViewContext>
}

// Context modules intentionally colocate their provider and consumer hook.
// oxlint-disable-next-line react/only-export-components
export function useOfficeView(): OfficeViewContextValue {
  return useContext(OfficeViewContext)
}
