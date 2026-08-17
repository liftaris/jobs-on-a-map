import { useMap } from '@vis.gl/react-google-maps'
import { useEffect, useMemo, useRef } from 'react'
import type { AnchoredCompanyWithJobs } from '@/data/types'
import type { MapCameraRequest } from './office-view-context'

export const DEFAULT_MAP_ZOOM = 10.8
const OFFICE_FOCUS_ZOOM = 14
const STACK_EXPANSION_ZOOM = 13
const DETAIL_MAP_ZOOM = 17
const DETAIL_MAP_TILT = 45
const STACK_FIT_PADDING = 72

type MapCenter = { lat: number; lng: number }

type CameraMove = {
  center: MapCenter
  heading: number
  tilt: number
  zoom: number
}

type CameraIdleListener = {
  remove(): void
}

export type MapCamera = {
  fitCenters(
    centers: readonly MapCenter[],
    padding: number,
    onIdle: () => void,
  ): CameraIdleListener
  getZoom(): number | undefined
  moveCamera(move: CameraMove): void
  panTo(center: MapCenter): void
  setHeading(heading: number): void
  setTilt(tilt: number): void
  setZoom(zoom: number): void
}

export type MapCameraControllerProps = {
  groups: AnchoredCompanyWithJobs[]
  prefersReducedMotion?: () => boolean
  request?: MapCameraRequest
}

export type InjectedMapCameraControllerProps = MapCameraControllerProps & {
  camera: MapCamera
}

function officeCenter(group: AnchoredCompanyWithJobs): MapCenter {
  return {
    lat: group.company.location.office.latitude,
    lng: group.company.location.office.longitude,
  }
}

function stackCenter(centers: readonly MapCenter[]): MapCenter {
  const latitudes = centers.map(({ lat }) => lat)
  const longitudes = centers.map(({ lng }) => lng)
  return {
    lat: (Math.min(...latitudes) + Math.max(...latitudes)) / 2,
    lng: (Math.min(...longitudes) + Math.max(...longitudes)) / 2,
  }
}

function googleMapCamera(map: google.maps.Map): MapCamera {
  return {
    fitCenters(centers, padding, onIdle) {
      const bounds = new google.maps.LatLngBounds()
      for (const center of centers) bounds.extend(center)
      map.fitBounds(bounds, padding)
      return google.maps.event.addListenerOnce(map, 'idle', onIdle)
    },
    getZoom: () => map.getZoom(),
    moveCamera: (move) => map.moveCamera(move),
    panTo: (center) => map.panTo(center),
    setHeading: (heading) => map.setHeading(heading),
    setTilt: (tilt) => map.setTilt(tilt),
    setZoom: (zoom) => map.setZoom(zoom),
  }
}

function systemPrefersReducedMotion(): boolean {
  return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
}

export function InjectedMapCameraController({
  camera,
  groups,
  prefersReducedMotion = systemPrefersReducedMotion,
  request,
}: InjectedMapCameraControllerProps) {
  const handledRevisionRef = useRef<number | undefined>(undefined)

  useEffect(() => {
    if (!camera || !request || handledRevisionRef.current === request.revision) return

    const currentZoom = camera.getZoom() ?? DEFAULT_MAP_ZOOM
    const reduceMotion = prefersReducedMotion()
    const focusImmediately = (center: MapCenter, zoomFloor: number) => {
      const targetZoom = Math.max(currentZoom, zoomFloor)
      if (reduceMotion) {
        camera.moveCamera({ center, zoom: targetZoom, heading: 0, tilt: 0 })
        return
      }

      camera.setHeading(0)
      camera.setTilt(0)
      if (currentZoom < zoomFloor) camera.setZoom(zoomFloor)
      camera.panTo(center)
    }

    if (request.kind === 'office' || request.kind === 'zoom-3d') {
      const group = groups.find(({ company }) => company.id === request.companyId)
      if (!group) return

      const center = officeCenter(group)
      if (request.kind === 'zoom-3d') {
        camera.moveCamera({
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

    if (reduceMotion) {
      camera.moveCamera({
        center: stackCenter(centers),
        zoom: Math.max(currentZoom, STACK_EXPANSION_ZOOM),
        heading: 0,
        tilt: 0,
      })
      handledRevisionRef.current = request.revision
      return
    }

    camera.setHeading(0)
    camera.setTilt(0)
    const idleListener = camera.fitCenters(centers, STACK_FIT_PADDING, () => {
      const fittedZoom = camera.getZoom() ?? DEFAULT_MAP_ZOOM
      if (fittedZoom < STACK_EXPANSION_ZOOM) camera.setZoom(STACK_EXPANSION_ZOOM)
      handledRevisionRef.current = request.revision
    })

    return () => idleListener.remove()
  }, [camera, groups, prefersReducedMotion, request])

  return null
}

export function MapCameraController(props: MapCameraControllerProps) {
  const map = useMap()
  const camera = useMemo(() => (map ? googleMapCamera(map) : undefined), [map])

  return camera ? <InjectedMapCameraController {...props} camera={camera} /> : null
}
