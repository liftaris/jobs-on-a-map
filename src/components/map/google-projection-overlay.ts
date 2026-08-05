type LatLngLiteral = {
  lat: number
  lng: number
}

type PixelPoint = {
  x: number
  y: number
}

type ProjectionLike = {
  fromLatLngToContainerPixel(position: object): PixelPoint | null
}

type OverlayViewLike = {
  getProjection(): ProjectionLike
  setMap(map: object | null): void
}

type OverlayViewConstructor = new () => OverlayViewLike
type LatLngConstructor = new (position: LatLngLiteral) => object

type GoogleProjectionOverlay = {
  project(position: LatLngLiteral): PixelPoint | undefined
  detach(): void
}

type GoogleMapsGlobal = {
  maps?: {
    OverlayView?: OverlayViewConstructor
    LatLng?: LatLngConstructor
  }
}

function getOverlayViewConstructor(): OverlayViewConstructor {
  const googleMaps = (globalThis as typeof globalThis & { google?: GoogleMapsGlobal }).google?.maps
  if (!googleMaps?.OverlayView) {
    throw new Error('Google Maps OverlayView is unavailable before the Maps API has loaded.')
  }

  return googleMaps.OverlayView
}

function getLatLngConstructor(): LatLngConstructor {
  const LatLng = (globalThis as typeof globalThis & { google?: GoogleMapsGlobal }).google?.maps
    ?.LatLng
  if (!LatLng) {
    throw new Error('Google Maps LatLng is unavailable before the Maps API has loaded.')
  }
  return LatLng
}

export function createGoogleProjectionOverlay(
  map: object,
  OverlayView = getOverlayViewConstructor(),
  LatLng = getLatLngConstructor(),
  onProjectionReady?: () => void,
): GoogleProjectionOverlay {
  let projectionReadyNotified = false

  class ProjectionOverlay extends OverlayView {
    onAdd() {}

    draw() {
      if (projectionReadyNotified) return
      projectionReadyNotified = true
      onProjectionReady?.()
    }

    onRemove() {}

    project(position: LatLngLiteral): PixelPoint | undefined {
      try {
        const point = this.getProjection().fromLatLngToContainerPixel(new LatLng(position))
        return point ? { x: point.x, y: point.y } : undefined
      } catch {
        return undefined
      }
    }
  }

  const overlay = new ProjectionOverlay()
  overlay.setMap(map)

  return {
    project: (position) => overlay.project(position),
    detach: () => overlay.setMap(null),
  }
}

export type {
  GoogleProjectionOverlay,
  LatLngConstructor,
  LatLngLiteral,
  OverlayViewConstructor,
  PixelPoint,
}
