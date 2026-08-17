import { render, waitFor } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  InjectedStreetViewController,
  type OfficePosition,
  type PanoramaLookup,
  type StreetViewMap,
  type StreetViewPanorama,
  type StreetViewServices,
} from './street-view-controller'

const officePosition: OfficePosition = { lat: 40.747, lng: -73.987 }
const panoramaPosition = {
  lat: () => 40.7465,
  lng: () => -73.9865,
}
const computeHeading = vi.fn(() => 42)
const getPanorama = vi.fn()
const importLibrary = vi.fn()
const setPano = vi.fn()
const setPov = vi.fn()
const setVisible = vi.fn()
const panorama: StreetViewPanorama = {
  setPano,
  setPov,
  setVisible,
}
const getStreetView = vi.fn((): StreetViewPanorama => panorama)
const map: StreetViewMap = { getStreetView }
const lookup = vi.fn(async (_office: OfficePosition): Promise<PanoramaLookup> => ({}))
const services: StreetViewServices = { lookup }
const loadServices = vi.fn(async (): Promise<StreetViewServices> => services)

beforeEach(() => {
  computeHeading.mockClear()
  getPanorama.mockReset()
  getStreetView.mockClear()
  importLibrary.mockReset()
  loadServices.mockClear()
  lookup.mockReset()
  setPano.mockClear()
  setPov.mockClear()
  setVisible.mockClear()
  importLibrary.mockImplementation(async (library: string) => {
    if (library === 'geometry') {
      return { spherical: { computeHeading } }
    }
    return {
      StreetViewPreference: { NEAREST: 'nearest' },
      StreetViewService: class {
        getPanorama = getPanorama
      },
      StreetViewSource: { OUTDOOR: 'outdoor' },
    }
  })
  vi.stubGlobal('google', { maps: { importLibrary } })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('InjectedStreetViewController', () => {
  it('looks up the nearest outdoor panorama and points it toward the office', async () => {
    getPanorama.mockResolvedValue({
      data: { location: { latLng: panoramaPosition, pano: 'test-panorama' } },
    })
    const onError = vi.fn()

    render(
      <InjectedStreetViewController
        active
        companyId="acme"
        map={map}
        officePosition={officePosition}
        onError={onError}
      />,
    )

    await waitFor(() => expect(getPanorama).toHaveBeenCalledOnce())
    expect(importLibrary).toHaveBeenCalledWith('streetView')
    expect(importLibrary).toHaveBeenCalledWith('geometry')
    expect(getPanorama).toHaveBeenCalledWith({
      location: officePosition,
      preference: 'nearest',
      radius: 100,
      sources: ['outdoor'],
    })
    expect(computeHeading).toHaveBeenCalledWith(panoramaPosition, officePosition)
    expect(setPano).toHaveBeenCalledWith('test-panorama')
    expect(setPov).toHaveBeenCalledWith({ heading: 42, pitch: 0 })
    expect(setVisible).toHaveBeenLastCalledWith(true)
    expect(onError).toHaveBeenCalledWith(undefined)
    expect(getStreetView).toHaveBeenCalledOnce()
  })

  it('reuses one bound panorama when the selected company changes', async () => {
    lookup.mockResolvedValue({ heading: 42, panoramaId: 'test-panorama' })
    const onError = vi.fn()
    const { rerender } = render(
      <InjectedStreetViewController
        active
        companyId="acme"
        loadServices={loadServices}
        map={map}
        officePosition={officePosition}
        onError={onError}
      />,
    )
    await waitFor(() => expect(lookup).toHaveBeenCalledOnce())

    rerender(
      <InjectedStreetViewController
        active
        companyId="beta"
        loadServices={loadServices}
        map={map}
        officePosition={{ lat: 40.75, lng: -73.98 }}
        onError={onError}
      />,
    )

    await waitFor(() => expect(lookup).toHaveBeenCalledTimes(2))
    expect(getStreetView).toHaveBeenCalledOnce()
  })

  it('applies only the current panorama through StrictMode effect replay', async () => {
    lookup.mockResolvedValue({ heading: 42, panoramaId: 'strict-panorama' })

    render(
      <StrictMode>
        <InjectedStreetViewController
          active
          companyId="acme"
          loadServices={loadServices}
          map={map}
          officePosition={officePosition}
          onError={vi.fn()}
        />
      </StrictMode>,
    )

    await waitFor(() => expect(setPano).toHaveBeenCalledWith('strict-panorama'))
    expect(lookup).toHaveBeenCalledOnce()
    expect(setPano).toHaveBeenCalledOnce()
    expect(setVisible).toHaveBeenLastCalledWith(true)
  })

  it('ignores a stale panorama response after the selected company changes', async () => {
    let resolveFirst: ((lookupResult: PanoramaLookup) => void) | undefined
    lookup
      .mockImplementationOnce(
        () =>
          new Promise<PanoramaLookup>((resolve) => {
            resolveFirst = resolve
          }),
      )
      .mockResolvedValueOnce({ heading: 84, panoramaId: 'beta-panorama' })
    const onError = vi.fn()
    const { rerender } = render(
      <InjectedStreetViewController
        active
        companyId="acme"
        loadServices={loadServices}
        map={map}
        officePosition={officePosition}
        onError={onError}
      />,
    )
    await waitFor(() => expect(lookup).toHaveBeenCalledOnce())

    rerender(
      <InjectedStreetViewController
        active
        companyId="beta"
        loadServices={loadServices}
        map={map}
        officePosition={{ lat: 40.75, lng: -73.98 }}
        onError={onError}
      />,
    )
    await waitFor(() => {
      expect(setPano).toHaveBeenCalledWith('beta-panorama')
    })

    resolveFirst?.({ heading: 42, panoramaId: 'stale-acme-panorama' })
    await Promise.resolve()

    expect(setPano).toHaveBeenCalledTimes(1)
    expect(setPano).not.toHaveBeenCalledWith('stale-acme-panorama')
  })

  it('reports a missing panorama location and leaves the bound panorama hidden', async () => {
    lookup.mockResolvedValue({})
    const onError = vi.fn()

    render(
      <InjectedStreetViewController
        active
        companyId="acme"
        loadServices={loadServices}
        map={map}
        officePosition={officePosition}
        onError={onError}
      />,
    )

    await waitFor(() => {
      expect(onError).toHaveBeenLastCalledWith(
        expect.objectContaining({ message: 'Street View panorama location is unavailable.' }),
      )
    })
    expect(setVisible).toHaveBeenLastCalledWith(false)
  })

  it('preserves lookup errors and hides the reused panorama on map mode and unmount', async () => {
    const rawError = new Error('ZERO_RESULTS')
    lookup.mockRejectedValue(rawError)
    const onError = vi.fn()
    const { rerender, unmount } = render(
      <InjectedStreetViewController
        active
        companyId="acme"
        loadServices={loadServices}
        map={map}
        officePosition={officePosition}
        onError={onError}
      />,
    )

    await waitFor(() => expect(onError).toHaveBeenLastCalledWith(rawError))
    expect(setVisible).toHaveBeenLastCalledWith(false)

    rerender(
      <InjectedStreetViewController
        active={false}
        companyId="acme"
        loadServices={loadServices}
        map={map}
        officePosition={officePosition}
        onError={onError}
      />,
    )
    expect(setVisible).toHaveBeenLastCalledWith(false)

    unmount()
    expect(setVisible).toHaveBeenLastCalledWith(false)
  })
})
