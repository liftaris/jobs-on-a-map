import { afterEach, describe, expect, it, vi } from 'vitest'

class FakeLatLng {
  readonly position: { lat: number; lng: number }

  constructor(position: { lat: number; lng: number }) {
    this.position = position
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

describe('createGoogleProjectionOverlay', () => {
  it('can be imported before the Google Maps API creates its global', async () => {
    vi.stubGlobal('google', undefined)

    await expect(import('./google-projection-overlay')).resolves.toHaveProperty(
      'createGoogleProjectionOverlay',
    )
  })

  it('projects coordinates through OverlayView container pixels and detaches cleanly', async () => {
    const position = { lat: 40.747, lng: -73.987 }
    const projectedPoint = { x: 412.5, y: 287.25 }
    const fromLatLngToContainerPixel = vi.fn(() => projectedPoint)
    const map = {}
    const attachedMaps: Array<object | null> = []

    class FakeOverlayView {
      getProjection() {
        return { fromLatLngToContainerPixel }
      }

      setMap(nextMap: object | null) {
        attachedMaps.push(nextMap)
      }
    }

    const { createGoogleProjectionOverlay } = await import('./google-projection-overlay')
    const overlay = createGoogleProjectionOverlay(map, FakeOverlayView, FakeLatLng)

    expect(overlay.project(position)).toEqual(projectedPoint)
    expect(fromLatLngToContainerPixel).toHaveBeenCalledWith(new FakeLatLng(position))
    expect(attachedMaps).toEqual([map])

    overlay.detach()
    expect(attachedMaps).toEqual([map, null])
  })

  it('announces projection readiness once when Google first draws the overlay', async () => {
    const onProjectionReady = vi.fn()

    class FakeOverlayView {
      getProjection() {
        return { fromLatLngToContainerPixel: () => ({ x: 0, y: 0 }) }
      }

      setMap(map: object | null) {
        if (!map) return
        const overlay = this as unknown as { draw(): void }
        overlay.draw()
        overlay.draw()
      }
    }

    const { createGoogleProjectionOverlay } = await import('./google-projection-overlay')
    createGoogleProjectionOverlay({}, FakeOverlayView, FakeLatLng, onProjectionReady)

    expect(onProjectionReady).toHaveBeenCalledOnce()
  })

  it('returns undefined while the Google projection is not ready', async () => {
    class FakeOverlayView {
      getProjection(): {
        fromLatLngToContainerPixel(position: object): { x: number; y: number } | null
      } {
        throw new Error('Projection is not initialized')
      }

      setMap() {}
    }

    const { createGoogleProjectionOverlay } = await import('./google-projection-overlay')
    const overlay = createGoogleProjectionOverlay({}, FakeOverlayView, FakeLatLng)

    expect(overlay.project({ lat: 40.747, lng: -73.987 })).toBeUndefined()
  })
})
