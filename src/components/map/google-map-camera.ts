export type MapCenter = { lat: number; lng: number }

export type CameraMove = {
  center: MapCenter
  heading: number
  tilt: number
  zoom: number
}

export type CameraIdleListener = {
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

export type GoogleBounds = {
  extend(center: MapCenter): void
}

export type GoogleMapCameraTarget<TBounds extends GoogleBounds> = {
  fitBounds(bounds: TBounds, padding: number): void
  getZoom(): number | undefined
  moveCamera(move: CameraMove): void
  panTo(center: MapCenter): void
  setHeading(heading: number): void
  setTilt(tilt: number): void
  setZoom(zoom: number): void
}

type GoogleMapCameraBindings<TBounds extends GoogleBounds> = {
  createBounds(): TBounds
  addIdleListener(
    map: GoogleMapCameraTarget<TBounds>,
    onIdle: () => void,
  ): CameraIdleListener
}

export const productionGoogleMapCameraBindings: GoogleMapCameraBindings<google.maps.LatLngBounds> = {
  createBounds: () => new google.maps.LatLngBounds(),
  addIdleListener: (map, onIdle) => google.maps.event.addListenerOnce(map, 'idle', onIdle),
}

export function createGoogleMapCamera<TBounds extends GoogleBounds>(
  map: GoogleMapCameraTarget<TBounds>,
  bindings: GoogleMapCameraBindings<TBounds>,
): MapCamera {
  return {
    fitCenters(centers, padding, onIdle) {
      const bounds = bindings.createBounds()
      for (const center of centers) bounds.extend(center)
      map.fitBounds(bounds, padding)
      return bindings.addIdleListener(map, onIdle)
    },
    getZoom: () => map.getZoom(),
    moveCamera: (move) => map.moveCamera(move),
    panTo: (center) => map.panTo(center),
    setHeading: (heading) => map.setHeading(heading),
    setTilt: (tilt) => map.setTilt(tilt),
    setZoom: (zoom) => map.setZoom(zoom),
  }
}
