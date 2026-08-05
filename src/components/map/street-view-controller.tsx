import { useMap } from '@vis.gl/react-google-maps'
import { useEffect, useRef } from 'react'

export type OfficePosition = {
  lat: number
  lng: number
}

type PanoramaPosition =
  | OfficePosition
  | {
      lat: () => number
      lng: () => number
    }

type StreetViewResponse = {
  data?: {
    location?: {
      latLng?: PanoramaPosition | null
      pano?: string | null
    }
  }
}

type StreetViewLibrary = {
  StreetViewPreference: { NEAREST: string }
  StreetViewService: new () => {
    getPanorama: (request: {
      location: OfficePosition
      preference: string
      radius: number
      sources: string[]
    }) => Promise<StreetViewResponse>
  }
  StreetViewSource: { OUTDOOR: string }
}

type GoogleMapsApi = {
  geometry?: {
    spherical?: {
      computeHeading: (from: PanoramaPosition, to: OfficePosition) => number
    }
  }
  importLibrary: (library: string) => Promise<unknown>
}

type StreetViewControllerProps = {
  active: boolean
  companyId?: string
  officePosition?: OfficePosition
  onError: (error?: Error) => void
}

function normalizeStreetViewError(error: unknown): Error {
  if (error instanceof Error) return error
  if (typeof error === 'string' && error.trim()) return new Error(error.trim())
  return new Error('Street View lookup failed.')
}

function getGoogleMapsApi(): GoogleMapsApi | undefined {
  return (
    globalThis as typeof globalThis & {
      google?: { maps?: GoogleMapsApi }
    }
  ).google?.maps
}

export function StreetViewController({
  active,
  companyId,
  officePosition,
  onError,
}: StreetViewControllerProps) {
  const map = useMap()
  const onErrorRef = useRef(onError)
  const panoramaRef = useRef<ReturnType<NonNullable<typeof map>['getStreetView']> | undefined>(
    undefined,
  )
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
        const mapsApi = getGoogleMapsApi()
        if (!mapsApi) throw new Error('Google Maps Street View library is unavailable.')

        const streetViewLibrary = (await mapsApi.importLibrary(
          'streetView',
        )) as StreetViewLibrary
        const service = new streetViewLibrary.StreetViewService()
        const response = await service.getPanorama({
          location: office,
          preference: streetViewLibrary.StreetViewPreference.NEAREST,
          radius: 100,
          sources: [streetViewLibrary.StreetViewSource.OUTDOOR],
        })
        if (cancelled) return

        const panoramaPosition = response.data?.location?.latLng
        const panoramaId = response.data?.location?.pano
        if (!panoramaPosition || !panoramaId) {
          throw new Error('Street View panorama location is unavailable.')
        }

        const computeHeading = mapsApi.geometry?.spherical?.computeHeading
        if (!computeHeading) {
          throw new Error('Google Maps geometry library is unavailable.')
        }

        const heading = computeHeading(panoramaPosition, office)
        panorama.setPano(panoramaId)
        panorama.setPov({ heading, pitch: 0 })
        panorama.setVisible(true)
      } catch (error) {
        if (cancelled) return
        panorama.setVisible(false)
        onErrorRef.current(normalizeStreetViewError(error))
      }
    }

    void loadPanorama()

    return () => {
      cancelled = true
      panorama.setVisible(false)
    }
  }, [active, companyId, map, officeLatitude, officeLongitude])

  return null
}

export type { StreetViewControllerProps }
