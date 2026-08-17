import { describe, expect, it, vi } from 'vitest'

import {
  createGoogleProjectionOverlay,
  createProjectionOverlayWithDependencies,
} from './google-projection-overlay'

type FakeMap = {
  id: string
}

type Coordinate = {
  position: { lat: number; lng: number }
}

class FakeLatLng implements Coordinate {
  readonly position: { lat: number; lng: number }

  constructor(position: { lat: number; lng: number }) {
    this.position = position
  }
}

describe('Google projection overlay', () => {
  it('can expose its production factory before the Google Maps global exists', () => {
    expect(createGoogleProjectionOverlay).toBeTypeOf('function')
  })

  it('projects coordinates through container pixels and detaches cleanly', () => {
    const position = { lat: 40.747, lng: -73.987 }
    const projectedPoint = { x: 412.5, y: 287.25 }
    const fromLatLngToContainerPixel = vi.fn(() => projectedPoint)
    const map: FakeMap = { id: 'test-map' }
    const attachedMaps: Array<FakeMap | null> = []

    class FakeOverlayView {
      getProjection() {
        return { fromLatLngToContainerPixel }
      }

      setMap(nextMap: FakeMap | null) {
        attachedMaps.push(nextMap)
      }
    }

    const overlay = createProjectionOverlayWithDependencies(
      map,
      { OverlayView: FakeOverlayView, LatLng: FakeLatLng },
    )

    expect(overlay.project(position)).toEqual(projectedPoint)
    expect(fromLatLngToContainerPixel).toHaveBeenCalledWith(new FakeLatLng(position))
    expect(attachedMaps).toEqual([map])

    overlay.detach()
    expect(attachedMaps).toEqual([map, null])
  })

  it('announces projection readiness once when the overlay first draws', () => {
    const onProjectionReady = vi.fn()

    class DrawAwareOverlayView {
      draw() {}

      getProjection() {
        return { fromLatLngToContainerPixel: () => ({ x: 0, y: 0 }) }
      }

      setMap(map: FakeMap | null) {
        if (!map) return
        this.draw()
        this.draw()
      }
    }

    createProjectionOverlayWithDependencies(
      { id: 'test-map' },
      { OverlayView: DrawAwareOverlayView, LatLng: FakeLatLng },
      onProjectionReady,
    )

    expect(onProjectionReady).toHaveBeenCalledOnce()
  })

  it('returns undefined while the projection is not ready', () => {
    class UnreadyOverlayView {
      getProjection(): {
        fromLatLngToContainerPixel(position: Coordinate): { x: number; y: number } | null
      } {
        throw new Error('Projection is not initialized')
      }

      setMap(_map: FakeMap | null) {}
    }

    const overlay = createProjectionOverlayWithDependencies(
      { id: 'test-map' },
      { OverlayView: UnreadyOverlayView, LatLng: FakeLatLng },
    )

    expect(overlay.project({ lat: 40.747, lng: -73.987 })).toBeUndefined()
  })
})
