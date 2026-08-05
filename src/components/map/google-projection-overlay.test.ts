import { afterEach, describe, expect, it, vi } from 'vitest'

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

  it('projects coordinates through OverlayView div pixels and detaches cleanly', async () => {
    const position = { lat: 40.747, lng: -73.987 }
    const projectedPoint = { x: 412.5, y: 287.25 }
    const fromLatLngToDivPixel = vi.fn(() => projectedPoint)
    const map = {}
    const attachedMaps: Array<object | null> = []

    class FakeOverlayView {
      getProjection() {
        return { fromLatLngToDivPixel }
      }

      setMap(nextMap: object | null) {
        attachedMaps.push(nextMap)
      }
    }

    const { createGoogleProjectionOverlay } = await import('./google-projection-overlay')
    const overlay = createGoogleProjectionOverlay(map, FakeOverlayView)

    expect(overlay.project(position)).toEqual(projectedPoint)
    expect(fromLatLngToDivPixel).toHaveBeenCalledWith(position)
    expect(attachedMaps).toEqual([map])

    overlay.detach()
    expect(attachedMaps).toEqual([map, null])
  })

  it('returns undefined while the Google projection is not ready', async () => {
    class FakeOverlayView {
      getProjection(): {
        fromLatLngToDivPixel(position: { lat: number; lng: number }): { x: number; y: number } | null
      } {
        throw new Error('Projection is not initialized')
      }

      setMap() {}
    }

    const { createGoogleProjectionOverlay } = await import('./google-projection-overlay')
    const overlay = createGoogleProjectionOverlay({}, FakeOverlayView)

    expect(overlay.project({ lat: 40.747, lng: -73.987 })).toBeUndefined()
  })
})
