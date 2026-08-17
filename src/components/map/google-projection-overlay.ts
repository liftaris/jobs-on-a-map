type LatLngLiteral = {
  lat: number
  lng: number
}

type PixelPoint = {
  x: number
  y: number
}

type ProjectionLike<CoordinateOwner> = {
  fromLatLngToContainerPixel(position: CoordinateOwner): PixelPoint | null
}

type OverlayViewLike<MapOwner, CoordinateOwner> = {
  getProjection(): ProjectionLike<CoordinateOwner>
  setMap(map: MapOwner | null): void
}

type OverlayViewConstructor<MapOwner, CoordinateOwner> = new () => OverlayViewLike<
  MapOwner,
  CoordinateOwner
>
type LatLngConstructor<CoordinateOwner> = new (position: LatLngLiteral) => CoordinateOwner

type ProjectionOverlayDependencies<MapOwner, CoordinateOwner> = {
  OverlayView: OverlayViewConstructor<MapOwner, CoordinateOwner>
  LatLng: LatLngConstructor<CoordinateOwner>
}

type GoogleProjectionOverlay = {
  project(position: LatLngLiteral): PixelPoint | undefined
  detach(): void
}

function getOverlayViewConstructor(): typeof google.maps.OverlayView {
  try {
    return google.maps.OverlayView
  } catch {
    throw new Error('Google Maps OverlayView is unavailable before the Maps API has loaded.')
  }
}

function getLatLngConstructor(): typeof google.maps.LatLng {
  try {
    return google.maps.LatLng
  } catch {
    throw new Error('Google Maps LatLng is unavailable before the Maps API has loaded.')
  }
}

export function createProjectionOverlayWithDependencies<MapOwner, CoordinateOwner>(
  map: MapOwner,
  dependencies: ProjectionOverlayDependencies<MapOwner, CoordinateOwner>,
  onProjectionReady?: () => void,
): GoogleProjectionOverlay {
  let projectionReadyNotified = false
  const { OverlayView, LatLng } = dependencies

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

export function createGoogleProjectionOverlay(
  map: google.maps.Map,
  onProjectionReady?: () => void,
): GoogleProjectionOverlay {
  return createProjectionOverlayWithDependencies(
    map,
    {
      OverlayView: getOverlayViewConstructor(),
      LatLng: getLatLngConstructor(),
    },
    onProjectionReady,
  )
}

export type {
  GoogleProjectionOverlay,
  LatLngConstructor,
  LatLngLiteral,
  OverlayViewConstructor,
  PixelPoint,
  ProjectionOverlayDependencies,
}
