import { useMap } from '@vis.gl/react-google-maps'
import { useEffect, useRef } from 'react'
import type { CompanyWithJobs } from '@/data/types'
import type { MapCameraRequest } from './office-view-context'

export const DEFAULT_MAP_ZOOM = 12.6
const DETAIL_MAP_ZOOM = 17
const DETAIL_MAP_TILT = 45

export type MapCameraControllerProps = {
  groups: CompanyWithJobs[]
  request?: MapCameraRequest
}

export function MapCameraController({ groups, request }: MapCameraControllerProps) {
  const map = useMap()
  const handledRevisionRef = useRef<number | undefined>(undefined)

  useEffect(() => {
    if (!map || !request || handledRevisionRef.current === request.revision) return
    const group = groups.find(({ company }) => company.id === request.companyId)
    if (!group) return

    const center = {
      lat: group.company.office.latitude,
      lng: group.company.office.longitude,
    }
    const currentZoom = map.getZoom() ?? DEFAULT_MAP_ZOOM

    if (request.kind === 'zoom-3d') {
      map.moveCamera({
        center,
        zoom: Math.max(currentZoom, DETAIL_MAP_ZOOM),
        heading: 0,
        tilt: DETAIL_MAP_TILT,
      })
    } else {
      const minimumZoom = currentZoom < DEFAULT_MAP_ZOOM ? DEFAULT_MAP_ZOOM : undefined
      const reduceMotion = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches

      if (reduceMotion) {
        map.moveCamera({ center, ...(minimumZoom ? { zoom: minimumZoom } : {}) })
      } else {
        if (minimumZoom) map.setZoom(minimumZoom)
        map.panTo(center)
      }
    }

    handledRevisionRef.current = request.revision
  }, [groups, map, request])

  return null
}
