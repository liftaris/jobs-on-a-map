type LatLngLiteral = {
  lat: number
  lng: number
}

type PixelPoint = {
  x: number
  y: number
}

type ProjectionLike = {
  fromLatLngToDivPixel(position: LatLngLiteral): PixelPoint | null
}

type OverlayViewLike = {
  getProjection(): ProjectionLike
  setMap(map: object | null): void
}

type OverlayViewConstructor = new () => OverlayViewLike

type GoogleProjectionOverlay = {
  project(position: LatLngLiteral): PixelPoint | undefined
  detach(): void
}

type GoogleMapsGlobal = {
  maps?: {
    OverlayView?: OverlayViewConstructor
  }
}

function getOverlayViewConstructor(): OverlayViewConstructor {
  const googleMaps = (globalThis as typeof globalThis & { google?: GoogleMapsGlobal }).google?.maps
  if (!googleMaps?.OverlayView) {
    throw new Error('Google Maps OverlayView is unavailable before the Maps API has loaded.')
  }

  return googleMaps.OverlayView
}

export function createGoogleProjectionOverlay(
  map: object,
  OverlayView = getOverlayViewConstructor(),
): GoogleProjectionOverlay {
  class ProjectionOverlay extends OverlayView {
    onAdd() {}

    draw() {}

    onRemove() {}

    project(position: LatLngLiteral): PixelPoint | undefined {
      try {
        const point = this.getProjection().fromLatLngToDivPixel(position)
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

export type { GoogleProjectionOverlay, LatLngLiteral, OverlayViewConstructor, PixelPoint }
