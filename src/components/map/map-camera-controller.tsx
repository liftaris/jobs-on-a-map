import { useMap } from '@vis.gl/react-google-maps'
import { useEffect, useRef } from 'react'
import type { AnchoredCompanyWithJobs } from '@/data/types'
import type { MapCameraRequest } from './office-view-context'

export const DEFAULT_MAP_ZOOM = 10.8
const OFFICE_FOCUS_ZOOM = 14
const STACK_EXPANSION_ZOOM = 13
const DETAIL_MAP_ZOOM = 17
const DETAIL_MAP_TILT = 45
const STACK_FIT_PADDING = 72

export type MapCameraControllerProps = {
  groups: AnchoredCompanyWithJobs[]
  request?: MapCameraRequest
}

type MapCenter = { lat: number; lng: number }

function officeCenter(group: AnchoredCompanyWithJobs): MapCenter {
  return {
    lat: group.company.location.office.latitude,
    lng: group.company.location.office.longitude,
  }
}

export function MapCameraController({ groups, request }: MapCameraControllerProps) {
  const map = useMap()
  const handledRevisionRef = useRef<number | undefined>(undefined)

  useEffect(() => {
    if (!map || !request || handledRevisionRef.current === request.revision) return

    const currentZoom = map.getZoom() ?? DEFAULT_MAP_ZOOM
    const reduceMotion = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const focusImmediately = (center: MapCenter, zoomFloor: number) => {
      const targetZoom = Math.max(currentZoom, zoomFloor)
      if (reduceMotion) {
        map.moveCamera({ center, zoom: targetZoom, heading: 0, tilt: 0 })
        return
      }

      map.setHeading(0)
      map.setTilt(0)
      if (currentZoom < zoomFloor) map.setZoom(zoomFloor)
      map.panTo(center)
    }

    if (request.kind === 'office' || request.kind === 'zoom-3d') {
      const group = groups.find(({ company }) => company.id === request.companyId)
      if (!group) return

      const center = officeCenter(group)
      if (request.kind === 'zoom-3d') {
        map.moveCamera({
          center,
          zoom: Math.max(currentZoom, DETAIL_MAP_ZOOM),
          heading: 0,
          tilt: DETAIL_MAP_TILT,
        })
      } else {
        focusImmediately(center, OFFICE_FOCUS_ZOOM)
      }

      handledRevisionRef.current = request.revision
      return
    }

    const groupsById = new globalThis.Map(groups.map((group) => [group.company.id, group]))
    const centers = request.companyIds.flatMap((companyId) => {
      const group = groupsById.get(companyId)
      return group ? [officeCenter(group)] : []
    })
    if (centers.length === 0) return

    const firstCenter = centers[0]
    const coLocated = centers.every(
      ({ lat, lng }) => lat === firstCenter.lat && lng === firstCenter.lng,
    )
    if (centers.length === 1 || coLocated) {
      focusImmediately(firstCenter, STACK_EXPANSION_ZOOM)
      handledRevisionRef.current = request.revision
      return
    }

    const bounds = new google.maps.LatLngBounds()
    for (const center of centers) bounds.extend(center)

    if (reduceMotion) {
      map.moveCamera({
        center: bounds.getCenter(),
        zoom: Math.max(currentZoom, STACK_EXPANSION_ZOOM),
        heading: 0,
        tilt: 0,
      })
      handledRevisionRef.current = request.revision
      return
    }

    map.setHeading(0)
    map.setTilt(0)
    map.fitBounds(bounds, STACK_FIT_PADDING)
    const idleListener = google.maps.event.addListenerOnce(map, 'idle', () => {
      const fittedZoom = map.getZoom() ?? DEFAULT_MAP_ZOOM
      if (fittedZoom < STACK_EXPANSION_ZOOM) map.setZoom(STACK_EXPANSION_ZOOM)
      handledRevisionRef.current = request.revision
    })

    return () => idleListener.remove()
  }, [groups, map, request])

  return null
}
