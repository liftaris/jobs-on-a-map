import { render } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { AnchoredCompany, AnchoredCompanyWithJobs } from '@/data/types'

const googleMockState = vi.hoisted(() => {
  type Position = { lat: number; lng: number }
  type IdleListener = {
    callback: () => void
    eventName: string
    listener: { remove: ReturnType<typeof vi.fn> }
  }

  class LatLngBoundsStub {
    readonly points: Position[] = []

    extend(position: Position) {
      this.points.push(position)
      return this
    }

    getCenter() {
      const latitudes = this.points.map(({ lat }) => lat)
      const longitudes = this.points.map(({ lng }) => lng)
      return {
        lat: (Math.min(...latitudes) + Math.max(...latitudes)) / 2,
        lng: (Math.min(...longitudes) + Math.max(...longitudes)) / 2,
      }
    }
  }

  const listeners = new Set<IdleListener>()
  const panTo = vi.fn()
  const moveCamera = vi.fn()
  const setZoom = vi.fn()
  const setHeading = vi.fn()
  const setTilt = vi.fn()
  const fitBounds = vi.fn()
  const getZoom = vi.fn()
  const addListenerOnce = vi.fn((_map: unknown, eventName: string, callback: () => void) => {
    let record: IdleListener
    const listener = {
      remove: vi.fn(() => listeners.delete(record)),
    }
    record = { callback, eventName, listener }
    listeners.add(record)
    return listener
  })

  return {
    LatLngBoundsStub,
    addListenerOnce,
    fitBounds,
    getZoom,
    listeners,
    map: {
      fitBounds,
      getZoom,
      moveCamera,
      panTo,
      setHeading,
      setTilt,
      setZoom,
    },
    moveCamera,
    panTo,
    setHeading,
    setTilt,
    setZoom,
    zoom: 10.8 as number | undefined,
  }
})

vi.mock('@vis.gl/react-google-maps', () => ({
  useMap: () => googleMockState.map,
}))

import { MapCameraController } from './map-camera-controller'

function makeGroup(
  id: string,
  { lat = 40.747, lng = -73.987 }: { lat?: number; lng?: number } = {},
): AnchoredCompanyWithJobs {
  const company: AnchoredCompany = {
    id,
    name: `${id} company`,
    domain: `${id}.example`,
    logoPath: `/logos/${id}.png`,
    location: {
      state: 'anchored',
      office: {
        kind: 'exact',
        confidence: 'verified',
        label: `${id} office`,
        address: `${id} address`,
        borough: 'manhattan',
        latitude: lat,
        longitude: lng,
        evidenceDate: '2026-08-07',
      },
    },
  }
  return { company, jobs: [] }
}

function stubReducedMotion(matches: boolean) {
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches })))
}

function fireIdle() {
  for (const record of [...googleMockState.listeners]) {
    if (record.eventName !== 'idle') continue
    googleMockState.listeners.delete(record)
    record.callback()
  }
}

beforeEach(() => {
  googleMockState.zoom = 10.8
  googleMockState.fitBounds.mockClear()
  googleMockState.getZoom.mockReset()
  googleMockState.getZoom.mockImplementation(() => googleMockState.zoom)
  googleMockState.moveCamera.mockClear()
  googleMockState.panTo.mockClear()
  googleMockState.setHeading.mockClear()
  googleMockState.setTilt.mockClear()
  googleMockState.setZoom.mockReset()
  googleMockState.setZoom.mockImplementation((zoom: number) => {
    googleMockState.zoom = zoom
  })
  googleMockState.addListenerOnce.mockClear()
  googleMockState.listeners.clear()
  stubReducedMotion(false)
  vi.stubGlobal('google', {
    maps: {
      LatLngBounds: googleMockState.LatLngBoundsStub,
      event: { addListenerOnce: googleMockState.addListenerOnce },
    },
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('MapCameraController', () => {
  it('focuses an office from the default zoom with the office zoom floor', () => {
    const group = makeGroup('acme')

    render(
      <MapCameraController
        groups={[group]}
        request={{ kind: 'office', companyId: 'acme', revision: 1 }}
      />,
    )

    const center = { lat: 40.747, lng: -73.987 }
    expect(googleMockState.setHeading).toHaveBeenCalledWith(0)
    expect(googleMockState.setTilt).toHaveBeenCalledWith(0)
    expect(googleMockState.setZoom).toHaveBeenCalledWith(14)
    expect(googleMockState.panTo).toHaveBeenCalledWith(center)
    expect(googleMockState.moveCamera).not.toHaveBeenCalled()
  })

  it('preserves a closer office zoom while resetting heading and tilt', () => {
    googleMockState.zoom = 16

    render(
      <MapCameraController
        groups={[makeGroup('acme')]}
        request={{ kind: 'office', companyId: 'acme', revision: 1 }}
      />,
    )

    expect(googleMockState.setHeading).toHaveBeenCalledWith(0)
    expect(googleMockState.setTilt).toHaveBeenCalledWith(0)
    expect(googleMockState.setZoom).not.toHaveBeenCalled()
    expect(googleMockState.panTo).toHaveBeenCalledWith({ lat: 40.747, lng: -73.987 })
  })

  it('never zooms out when focusing an office under reduced motion', () => {
    stubReducedMotion(true)
    googleMockState.zoom = 16

    render(
      <MapCameraController
        groups={[makeGroup('acme')]}
        request={{ kind: 'office', companyId: 'acme', revision: 1 }}
      />,
    )

    expect(googleMockState.moveCamera).toHaveBeenCalledOnce()
    expect(googleMockState.moveCamera).toHaveBeenCalledWith({
      center: { lat: 40.747, lng: -73.987 },
      zoom: 16,
      heading: 0,
      tilt: 0,
    })
    expect(googleMockState.setHeading).not.toHaveBeenCalled()
    expect(googleMockState.setTilt).not.toHaveBeenCalled()
    expect(googleMockState.setZoom).not.toHaveBeenCalled()
    expect(googleMockState.panTo).not.toHaveBeenCalled()
  })

  it('keeps zoom-3d close and tilted', () => {
    googleMockState.zoom = 16

    render(
      <MapCameraController
        groups={[makeGroup('acme')]}
        request={{ kind: 'zoom-3d', companyId: 'acme', revision: 1 }}
      />,
    )

    expect(googleMockState.moveCamera).toHaveBeenCalledWith({
      center: { lat: 40.747, lng: -73.987 },
      zoom: 17,
      heading: 0,
      tilt: 45,
    })
    expect(googleMockState.panTo).not.toHaveBeenCalled()
  })

  it('fits a distinct stack with padding and enforces the stack floor once', () => {
    const groups = [
      makeGroup('acme', { lat: 40.7, lng: -74 }),
      makeGroup('beta', { lat: 40.76, lng: -73.94 }),
    ]
    const { unmount } = render(
      <MapCameraController
        groups={groups}
        request={{ kind: 'stack', companyIds: ['beta', 'acme'], revision: 1 }}
      />,
    )

    expect(googleMockState.setHeading).toHaveBeenCalledWith(0)
    expect(googleMockState.setTilt).toHaveBeenCalledWith(0)
    expect(googleMockState.fitBounds).toHaveBeenCalledOnce()
    const [bounds, padding] = googleMockState.fitBounds.mock.calls[0] as [
      InstanceType<typeof googleMockState.LatLngBoundsStub>,
      number,
    ]
    expect(bounds.points).toEqual([
      { lat: 40.76, lng: -73.94 },
      { lat: 40.7, lng: -74 },
    ])
    expect(padding).toBe(72)
    expect(googleMockState.addListenerOnce).toHaveBeenCalledWith(
      googleMockState.map,
      'idle',
      expect.any(Function),
    )
    expect(googleMockState.setZoom).not.toHaveBeenCalled()

    const listener = [...googleMockState.listeners][0]?.listener
    googleMockState.zoom = 12
    fireIdle()
    expect(googleMockState.setZoom).toHaveBeenCalledOnce()
    expect(googleMockState.setZoom).toHaveBeenCalledWith(13)

    fireIdle()
    expect(googleMockState.setZoom).toHaveBeenCalledOnce()

    unmount()
    expect(listener?.remove).toHaveBeenCalledOnce()
  })

  it('keeps distinct-stack idle work live through the StrictMode effect lifecycle', () => {
    const groups = [
      makeGroup('acme', { lat: 40.7, lng: -74 }),
      makeGroup('beta', { lat: 40.76, lng: -73.94 }),
    ]
    const request = {
      kind: 'stack' as const,
      companyIds: ['acme', 'beta'],
      revision: 1,
    }
    const { rerender } = render(
      <StrictMode>
        <MapCameraController groups={groups} request={request} />
      </StrictMode>,
    )

    expect(googleMockState.listeners.size).toBe(1)
    const currentListener = [...googleMockState.listeners][0]?.listener

    googleMockState.zoom = 12
    fireIdle()

    expect(googleMockState.setZoom).toHaveBeenCalledOnce()
    expect(googleMockState.setZoom).toHaveBeenCalledWith(13)

    const fitBoundsCallCount = googleMockState.fitBounds.mock.calls.length
    rerender(
      <StrictMode>
        <MapCameraController
          groups={[...groups]}
          request={{ ...request, companyIds: [...request.companyIds] }}
        />
      </StrictMode>,
    )

    expect(googleMockState.fitBounds).toHaveBeenCalledTimes(fitBoundsCallCount)
    expect(googleMockState.listeners.size).toBe(0)
    expect(currentListener?.remove).toHaveBeenCalledOnce()
  })

  it('replaces pending distinct-stack idle work when groups change before idle', () => {
    const groups = [
      makeGroup('acme', { lat: 40.7, lng: -74 }),
      makeGroup('beta', { lat: 40.76, lng: -73.94 }),
    ]
    const request = {
      kind: 'stack' as const,
      companyIds: ['acme', 'beta'],
      revision: 1,
    }
    const { rerender, unmount } = render(
      <MapCameraController groups={groups} request={request} />,
    )
    const oldListener = [...googleMockState.listeners][0]

    rerender(<MapCameraController groups={[...groups]} request={request} />)

    expect(oldListener?.listener.remove).toHaveBeenCalledOnce()
    expect(googleMockState.listeners.has(oldListener!)).toBe(false)
    expect(googleMockState.listeners.size).toBe(1)
    const replacementListener = [...googleMockState.listeners][0]
    expect(replacementListener).not.toBe(oldListener)

    googleMockState.zoom = 12
    fireIdle()

    expect(googleMockState.setZoom).toHaveBeenCalledOnce()
    expect(googleMockState.setZoom).toHaveBeenCalledWith(13)

    unmount()
    expect(replacementListener?.listener.remove).toHaveBeenCalledOnce()
  })

  it('does not lower a fitted stack zoom that already meets the floor', () => {
    const groups = [
      makeGroup('acme', { lat: 40.7, lng: -74 }),
      makeGroup('beta', { lat: 40.76, lng: -73.94 }),
    ]
    render(
      <MapCameraController
        groups={groups}
        request={{ kind: 'stack', companyIds: ['acme', 'beta'], revision: 1 }}
      />,
    )

    googleMockState.zoom = 14
    fireIdle()

    expect(googleMockState.setZoom).not.toHaveBeenCalled()
  })

  it('enforces the distinct-stack zoom floor under reduced motion', () => {
    stubReducedMotion(true)
    googleMockState.zoom = 10.8
    const groups = [
      makeGroup('acme', { lat: 40.7, lng: -74 }),
      makeGroup('beta', { lat: 40.76, lng: -73.94 }),
    ]

    render(
      <MapCameraController
        groups={groups}
        request={{ kind: 'stack', companyIds: ['acme', 'beta'], revision: 1 }}
      />,
    )

    expect(googleMockState.moveCamera).toHaveBeenCalledOnce()
    expect(googleMockState.moveCamera).toHaveBeenCalledWith({
      center: { lat: 40.730000000000004, lng: -73.97 },
      zoom: 13,
      heading: 0,
      tilt: 0,
    })
    expect(googleMockState.fitBounds).not.toHaveBeenCalled()
    expect(googleMockState.addListenerOnce).not.toHaveBeenCalled()
  })

  it('falls back to immediate office-like focus for a co-located stack', () => {
    const groups = [makeGroup('acme'), makeGroup('beta')]

    render(
      <MapCameraController
        groups={groups}
        request={{ kind: 'stack', companyIds: ['acme', 'beta'], revision: 1 }}
      />,
    )

    expect(googleMockState.setHeading).toHaveBeenCalledWith(0)
    expect(googleMockState.setTilt).toHaveBeenCalledWith(0)
    expect(googleMockState.setZoom).toHaveBeenCalledWith(13)
    expect(googleMockState.panTo).toHaveBeenCalledWith({ lat: 40.747, lng: -73.987 })
    expect(googleMockState.fitBounds).not.toHaveBeenCalled()
  })

  it('keeps a zero-resolution stack request eligible for a later groups render', () => {
    const request = { kind: 'stack' as const, companyIds: ['acme', 'missing'], revision: 1 }
    const { rerender } = render(<MapCameraController groups={[]} request={request} />)

    expect(googleMockState.panTo).not.toHaveBeenCalled()
    expect(googleMockState.fitBounds).not.toHaveBeenCalled()
    expect(googleMockState.moveCamera).not.toHaveBeenCalled()

    rerender(<MapCameraController groups={[makeGroup('acme')]} request={request} />)

    expect(googleMockState.setZoom).toHaveBeenCalledWith(13)
    expect(googleMockState.panTo).toHaveBeenCalledWith({ lat: 40.747, lng: -73.987 })
  })

  it('keeps a missing office request eligible for a later groups render', () => {
    const request = { kind: 'office' as const, companyId: 'acme', revision: 1 }
    const { rerender } = render(<MapCameraController groups={[]} request={request} />)

    expect(googleMockState.panTo).not.toHaveBeenCalled()
    expect(googleMockState.moveCamera).not.toHaveBeenCalled()

    rerender(<MapCameraController groups={[makeGroup('acme')]} request={request} />)

    expect(googleMockState.setZoom).toHaveBeenCalledWith(14)
    expect(googleMockState.panTo).toHaveBeenCalledWith({ lat: 40.747, lng: -73.987 })
  })

  it('executes repeated requests when their revision changes', () => {
    const groups = [makeGroup('acme')]
    const { rerender } = render(
      <MapCameraController
        groups={groups}
        request={{ kind: 'office', companyId: 'acme', revision: 1 }}
      />,
    )

    rerender(
      <MapCameraController
        groups={groups}
        request={{ kind: 'office', companyId: 'acme', revision: 2 }}
      />,
    )

    expect(googleMockState.panTo).toHaveBeenCalledTimes(2)
  })
})
