import { render, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const googleMockState = vi.hoisted(() => ({
  computeHeading: vi.fn(() => 42),
  getPanorama: vi.fn(),
  getStreetView: vi.fn(),
  importLibrary: vi.fn(),
  map: undefined as
    | {
        getStreetView: () => {
          setPano: ReturnType<typeof vi.fn>
          setPosition: ReturnType<typeof vi.fn>
          setPov: ReturnType<typeof vi.fn>
          setVisible: ReturnType<typeof vi.fn>
        }
      }
    | undefined,
  panorama: {
    setPano: vi.fn(),
    setPosition: vi.fn(),
    setPov: vi.fn(),
    setVisible: vi.fn(),
  },
}))

vi.mock('@vis.gl/react-google-maps', () => ({
  useMap: () => googleMockState.map,
}))

import { StreetViewController } from './street-view-controller'

const officePosition = { lat: 40.747, lng: -73.987 }
const panoramaPosition = {
  lat: () => 40.7465,
  lng: () => -73.9865,
}

beforeEach(() => {
  googleMockState.computeHeading.mockClear()
  googleMockState.getPanorama.mockReset()
  googleMockState.getStreetView.mockReset()
  googleMockState.importLibrary.mockReset()
  googleMockState.panorama.setPosition.mockClear()
  googleMockState.panorama.setPano.mockClear()
  googleMockState.panorama.setPov.mockClear()
  googleMockState.panorama.setVisible.mockClear()
  googleMockState.getStreetView.mockReturnValue(googleMockState.panorama)
  googleMockState.map = { getStreetView: googleMockState.getStreetView }
  googleMockState.importLibrary.mockImplementation(async (library: string) => {
    if (library === 'geometry') {
      return { spherical: { computeHeading: googleMockState.computeHeading } }
    }
    return {
      StreetViewPreference: { NEAREST: 'nearest' },
      StreetViewService: class {
        getPanorama = googleMockState.getPanorama
      },
      StreetViewSource: { OUTDOOR: 'outdoor' },
    }
  })
  vi.stubGlobal('google', {
    maps: {
      importLibrary: googleMockState.importLibrary,
    },
  })
})

describe('StreetViewController', () => {
  it('looks up the nearest outdoor panorama and points it toward the office', async () => {
    googleMockState.getPanorama.mockResolvedValue({
      data: { location: { latLng: panoramaPosition, pano: 'test-panorama' } },
    })
    const onError = vi.fn()

    render(
      <StreetViewController
        active
        companyId="acme"
        officePosition={officePosition}
        onError={onError}
      />,
    )

    await waitFor(() => expect(googleMockState.getPanorama).toHaveBeenCalledOnce())
    expect(googleMockState.importLibrary).toHaveBeenCalledWith('streetView')
    expect(googleMockState.importLibrary).toHaveBeenCalledWith('geometry')
    expect(googleMockState.getPanorama).toHaveBeenCalledWith({
      location: officePosition,
      preference: 'nearest',
      radius: 100,
      sources: ['outdoor'],
    })
    expect(googleMockState.computeHeading).toHaveBeenCalledWith(
      panoramaPosition,
      officePosition,
    )
    expect(googleMockState.panorama.setPano).toHaveBeenCalledWith('test-panorama')
    expect(googleMockState.panorama.setPosition).not.toHaveBeenCalled()
    expect(googleMockState.panorama.setPov).toHaveBeenCalledWith({ heading: 42, pitch: 0 })
    expect(googleMockState.panorama.setVisible).toHaveBeenLastCalledWith(true)
    expect(onError).toHaveBeenCalledWith(undefined)
    expect(googleMockState.getStreetView).toHaveBeenCalledOnce()
  })

  it('reuses one bound panorama when the selected company changes', async () => {
    googleMockState.getPanorama.mockResolvedValue({
      data: { location: { latLng: panoramaPosition, pano: 'test-panorama' } },
    })
    const onError = vi.fn()
    const { rerender } = render(
      <StreetViewController
        active
        companyId="acme"
        officePosition={officePosition}
        onError={onError}
      />,
    )
    await waitFor(() => expect(googleMockState.getPanorama).toHaveBeenCalledOnce())

    rerender(
      <StreetViewController
        active
        companyId="beta"
        officePosition={{ lat: 40.75, lng: -73.98 }}
        onError={onError}
      />,
    )

    await waitFor(() => expect(googleMockState.getPanorama).toHaveBeenCalledTimes(2))
    expect(googleMockState.getStreetView).toHaveBeenCalledOnce()
  })

  it('ignores a stale panorama response after the selected company changes', async () => {
    let resolveFirst: ((value: unknown) => void) | undefined
    googleMockState.getPanorama
      .mockImplementationOnce(
        () => new Promise((resolve) => {
          resolveFirst = resolve
        }),
      )
      .mockResolvedValueOnce({
        data: {
          location: {
            latLng: { lat: () => 40.75, lng: () => -73.98 },
            pano: 'beta-panorama',
          },
        },
      })
    const onError = vi.fn()
    const { rerender } = render(
      <StreetViewController
        active
        companyId="acme"
        officePosition={officePosition}
        onError={onError}
      />,
    )
    await waitFor(() => expect(googleMockState.getPanorama).toHaveBeenCalledOnce())

    rerender(
      <StreetViewController
        active
        companyId="beta"
        officePosition={{ lat: 40.75, lng: -73.98 }}
        onError={onError}
      />,
    )
    await waitFor(() => {
      expect(googleMockState.panorama.setPano).toHaveBeenCalledWith('beta-panorama')
    })

    resolveFirst?.({
      data: { location: { latLng: panoramaPosition, pano: 'stale-acme-panorama' } },
    })
    await Promise.resolve()

    expect(googleMockState.panorama.setPano).toHaveBeenCalledTimes(1)
    expect(googleMockState.panorama.setPano).not.toHaveBeenCalledWith('stale-acme-panorama')
  })

  it('reports a missing panorama location and leaves the bound panorama hidden', async () => {
    googleMockState.getPanorama.mockResolvedValue({ data: {} })
    const onError = vi.fn()

    render(
      <StreetViewController
        active
        companyId="acme"
        officePosition={officePosition}
        onError={onError}
      />,
    )

    await waitFor(() => {
      expect(onError).toHaveBeenLastCalledWith(
        expect.objectContaining({ message: 'Street View panorama location is unavailable.' }),
      )
    })
    expect(googleMockState.panorama.setPosition).not.toHaveBeenCalled()
    expect(googleMockState.panorama.setVisible).toHaveBeenLastCalledWith(false)
  })

  it('preserves lookup errors and hides the reused panorama on map mode and unmount', async () => {
    const rawError = new Error('ZERO_RESULTS')
    googleMockState.getPanorama.mockRejectedValue(rawError)
    const onError = vi.fn()
    const { rerender, unmount } = render(
      <StreetViewController
        active
        companyId="acme"
        officePosition={officePosition}
        onError={onError}
      />,
    )

    await waitFor(() => expect(onError).toHaveBeenLastCalledWith(rawError))
    expect(googleMockState.panorama.setVisible).toHaveBeenLastCalledWith(false)

    rerender(
      <StreetViewController
        active={false}
        companyId="acme"
        officePosition={officePosition}
        onError={onError}
      />,
    )
    expect(googleMockState.panorama.setVisible).toHaveBeenLastCalledWith(false)

    unmount()
    expect(googleMockState.panorama.setVisible).toHaveBeenLastCalledWith(false)
  })
})
