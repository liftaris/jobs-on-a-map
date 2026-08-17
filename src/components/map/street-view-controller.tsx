import { useMap } from '@vis.gl/react-google-maps'
import { useEffect, useRef } from 'react'

export type OfficePosition = {
  lat: number
  lng: number
}

type PanoramaLookup = {
  heading?: number
  panoramaId?: string
}

type StreetViewServices = {
  lookup(office: OfficePosition): Promise<PanoramaLookup>
}

type StreetViewPanorama = {
  setPano(panoramaId: string): void
  setPov(pointOfView: { heading: number; pitch: number }): void
  setVisible(visible: boolean): void
}

type StreetViewMap = {
  getStreetView(): StreetViewPanorama
}

type StreetViewControllerProps = {
  active: boolean
  companyId?: string
  loadServices?: () => Promise<StreetViewServices>
  officePosition?: OfficePosition
  onError: (error?: Error) => void
}

type InjectedStreetViewControllerProps = StreetViewControllerProps & {
  map: StreetViewMap
}

function isNonBlankString(cause: unknown): cause is string {
  return typeof cause === 'string' && cause.trim().length > 0
}

function normalizeStreetViewError(cause: unknown): Error {
  if (cause instanceof Error) return cause
  if (isNonBlankString(cause)) return new Error(cause.trim())
  return new Error('Street View lookup failed.')
}

async function loadGoogleStreetViewServices(): Promise<StreetViewServices> {
  const [streetViewLibrary, geometryLibrary] = await Promise.all([
    google.maps.importLibrary('streetView'),
    google.maps.importLibrary('geometry'),
  ])
  const service = new streetViewLibrary.StreetViewService()

  return {
    async lookup(office) {
      const response = await service.getPanorama({
        location: office,
        preference: streetViewLibrary.StreetViewPreference.NEAREST,
        radius: 100,
        sources: [streetViewLibrary.StreetViewSource.OUTDOOR],
      })
      const panoramaPosition = response.data?.location?.latLng
      return {
        heading: panoramaPosition
          ? geometryLibrary.spherical.computeHeading(panoramaPosition, office)
          : undefined,
        panoramaId: response.data?.location?.pano,
      }
    },
  }
}

export function InjectedStreetViewController({
  active,
  companyId,
  loadServices = loadGoogleStreetViewServices,
  map,
  officePosition,
  onError,
}: InjectedStreetViewControllerProps) {
  const onErrorRef = useRef(onError)
  const panoramaRef = useRef<StreetViewPanorama | undefined>(undefined)
  const officeLatitude = officePosition?.lat
  const officeLongitude = officePosition?.lng

  useEffect(() => {
    onErrorRef.current = onError
  }, [onError])

  useEffect(() => {
    if (!map) return

    const panorama = map.getStreetView()
    panoramaRef.current = panorama
    return () => {
      panorama.setVisible(false)
      if (panoramaRef.current === panorama) panoramaRef.current = undefined
    }
  }, [map])

  useEffect(() => {
    const panorama = panoramaRef.current
    if (!map || !panorama) return

    if (
      !active ||
      !companyId ||
      officeLatitude === undefined ||
      officeLongitude === undefined
    ) {
      panorama.setVisible(false)
      return
    }

    const office = { lat: officeLatitude, lng: officeLongitude }
    let cancelled = false
    panorama.setVisible(false)
    onErrorRef.current(undefined)

    const loadPanorama = async () => {
      try {
        const services = await loadServices()
        if (cancelled) return
        const { heading, panoramaId } = await services.lookup(office)
        if (cancelled) return

        if (heading === undefined || !panoramaId) {
          throw new Error('Street View panorama location is unavailable.')
        }

        panorama.setPano(panoramaId)
        panorama.setPov({ heading, pitch: 0 })
        panorama.setVisible(true)
      } catch (cause) {
        if (cancelled) return
        panorama.setVisible(false)
        onErrorRef.current(normalizeStreetViewError(cause))
      }
    }

    void loadPanorama()

    return () => {
      cancelled = true
      panorama.setVisible(false)
    }
  }, [active, companyId, loadServices, map, officeLatitude, officeLongitude])

  return null
}

export function StreetViewController(props: StreetViewControllerProps) {
  const map = useMap()

  return map ? <InjectedStreetViewController {...props} map={map} /> : null
}

export type {
  InjectedStreetViewControllerProps,
  PanoramaLookup,
  StreetViewControllerProps,
  StreetViewMap,
  StreetViewPanorama,
  StreetViewServices,
}
