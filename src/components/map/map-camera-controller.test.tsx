import { render } from '@testing-library/react'
import { StrictMode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { AnchoredCompany, AnchoredCompanyWithJobs } from '@/data/types'
import {
  createGoogleMapCamera,
  type GoogleBounds,
  type GoogleMapCameraTarget,
  type MapCenter,
} from './google-map-camera'
import type { MapCameraRequest } from './office-view-context'
import {
  InjectedMapCameraController,
  type MapCamera,
} from './map-camera-controller'

type IdleListener = { remove: ReturnType<typeof vi.fn> }
type IdleRecord = {
  callback: () => void
  listener: IdleListener
}

function createCameraHarness() {
  const listeners = new Set<IdleRecord>()
  const moveCamera = vi.fn<MapCamera['moveCamera']>()
  const panTo = vi.fn<MapCamera['panTo']>()
  const setHeading = vi.fn<MapCamera['setHeading']>()
  const setTilt = vi.fn<MapCamera['setTilt']>()
  let zoom: number | undefined = 10.8
  let reducedMotion = false
  const getZoom = vi.fn<MapCamera['getZoom']>(() => zoom)
  const setZoom = vi.fn<MapCamera['setZoom']>((nextZoom) => {
    zoom = nextZoom
  })
  const fitCenters = vi.fn<MapCamera['fitCenters']>((_centers, _padding, callback) => {
    let record: IdleRecord
    const listener = {
      remove: vi.fn(() => listeners.delete(record)),
    }
    record = { callback, listener }
    listeners.add(record)
    return listener
  })
  const camera: MapCamera = {
    fitCenters,
    getZoom,
    moveCamera,
    panTo,
    setHeading,
    setTilt,
    setZoom,
  }

  return {
    camera,
    fitCenters,
    getZoom,
    listeners,
    moveCamera,
    panTo,
    prefersReducedMotion: () => reducedMotion,
    setHeading,
    setReducedMotion(value: boolean) {
      reducedMotion = value
    },
    setTilt,
    setZoom,
    setZoomValue(value: number | undefined) {
      zoom = value
    },
  }
}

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
        confidenceLevel: 3,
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

let harness = createCameraHarness()

function controller(groups: AnchoredCompanyWithJobs[], request: MapCameraRequest) {
  return (
    <InjectedMapCameraController
      camera={harness.camera}
      groups={groups}
      prefersReducedMotion={harness.prefersReducedMotion}
      request={request}
    />
  )
}

function fireIdle() {
  for (const record of [...harness.listeners]) {
    harness.listeners.delete(record)
    record.callback()
  }
}

beforeEach(() => {
  harness = createCameraHarness()
})

describe('MapCameraController', () => {
  it('forwards Google camera calls and removes the one-shot idle listener', () => {
    const extended: MapCenter[] = []
    const bounds = { extend: vi.fn((center: MapCenter) => extended.push(center)) }
    const listener = { remove: vi.fn() }
    const fitBounds = vi.fn<GoogleMapCameraTarget<GoogleBounds>['fitBounds']>()
    const getZoom = vi.fn<GoogleMapCameraTarget<GoogleBounds>['getZoom']>(() => 12)
    const moveCamera = vi.fn<GoogleMapCameraTarget<GoogleBounds>['moveCamera']>()
    const panTo = vi.fn<GoogleMapCameraTarget<GoogleBounds>['panTo']>()
    const setHeading = vi.fn<GoogleMapCameraTarget<GoogleBounds>['setHeading']>()
    const setTilt = vi.fn<GoogleMapCameraTarget<GoogleBounds>['setTilt']>()
    const setZoom = vi.fn<GoogleMapCameraTarget<GoogleBounds>['setZoom']>()
    const target: GoogleMapCameraTarget<GoogleBounds> = {
      fitBounds,
      getZoom,
      moveCamera,
      panTo,
      setHeading,
      setTilt,
      setZoom,
    }
    const addIdleListener = vi.fn(() => listener)
    const camera = createGoogleMapCamera(target, {
      createBounds: () => bounds,
      addIdleListener,
    })
    const onIdle = vi.fn()
    const firstCenter = { lat: 40.7, lng: -74 }
    const secondCenter = { lat: 40.76, lng: -73.94 }
    const centers = [firstCenter, secondCenter]

    expect(camera.fitCenters(centers, 72, onIdle)).toBe(listener)
    expect(extended).toEqual(centers)
    expect(fitBounds).toHaveBeenCalledWith(bounds, 72)
    expect(addIdleListener).toHaveBeenCalledWith(target, onIdle)

    const move = { center: firstCenter, heading: 20, tilt: 45, zoom: 16 }
    camera.moveCamera(move)
    camera.panTo(secondCenter)
    camera.setHeading(10)
    camera.setTilt(30)
    camera.setZoom(15)

    expect(camera.getZoom()).toBe(12)
    expect(moveCamera).toHaveBeenCalledWith(move)
    expect(panTo).toHaveBeenCalledWith(secondCenter)
    expect(setHeading).toHaveBeenCalledWith(10)
    expect(setTilt).toHaveBeenCalledWith(30)
    expect(setZoom).toHaveBeenCalledWith(15)
  })

  it('focuses an office from the default zoom with the office zoom floor', () => {
    render(controller([makeGroup('acme')], { kind: 'office', companyId: 'acme', revision: 1 }))

    const center = { lat: 40.747, lng: -73.987 }
    expect(harness.setHeading).toHaveBeenCalledWith(0)
    expect(harness.setTilt).toHaveBeenCalledWith(0)
    expect(harness.setZoom).toHaveBeenCalledWith(14)
    expect(harness.panTo).toHaveBeenCalledWith(center)
    expect(harness.moveCamera).not.toHaveBeenCalled()
  })

  it('preserves a closer office zoom while resetting heading and tilt', () => {
    harness.setZoomValue(16)

    render(controller([makeGroup('acme')], { kind: 'office', companyId: 'acme', revision: 1 }))

    expect(harness.setHeading).toHaveBeenCalledWith(0)
    expect(harness.setTilt).toHaveBeenCalledWith(0)
    expect(harness.setZoom).not.toHaveBeenCalled()
    expect(harness.panTo).toHaveBeenCalledWith({ lat: 40.747, lng: -73.987 })
  })

  it('never zooms out when focusing an office under reduced motion', () => {
    harness.setReducedMotion(true)
    harness.setZoomValue(16)

    render(controller([makeGroup('acme')], { kind: 'office', companyId: 'acme', revision: 1 }))

    expect(harness.moveCamera).toHaveBeenCalledWith({
      center: { lat: 40.747, lng: -73.987 },
      zoom: 16,
      heading: 0,
      tilt: 0,
    })
    expect(harness.setHeading).not.toHaveBeenCalled()
    expect(harness.setTilt).not.toHaveBeenCalled()
    expect(harness.setZoom).not.toHaveBeenCalled()
    expect(harness.panTo).not.toHaveBeenCalled()
  })

  it('keeps zoom-3d close and tilted', () => {
    harness.setZoomValue(16)

    render(controller([makeGroup('acme')], { kind: 'zoom-3d', companyId: 'acme', revision: 1 }))

    expect(harness.moveCamera).toHaveBeenCalledWith({
      center: { lat: 40.747, lng: -73.987 },
      zoom: 17,
      heading: 0,
      tilt: 45,
    })
    expect(harness.panTo).not.toHaveBeenCalled()
  })

  it('fits a distinct stack with padding and enforces the stack floor once', () => {
    const groups = [
      makeGroup('acme', { lat: 40.7, lng: -74 }),
      makeGroup('beta', { lat: 40.76, lng: -73.94 }),
    ]
    const { unmount } = render(
      controller(groups, { kind: 'stack', companyIds: ['beta', 'acme'], revision: 1 }),
    )

    expect(harness.setHeading).toHaveBeenCalledWith(0)
    expect(harness.setTilt).toHaveBeenCalledWith(0)
    expect(harness.fitCenters).toHaveBeenCalledWith(
      [
        { lat: 40.76, lng: -73.94 },
        { lat: 40.7, lng: -74 },
      ],
      72,
      expect.any(Function),
    )
    expect(harness.setZoom).not.toHaveBeenCalled()

    const listener = [...harness.listeners][0]?.listener
    harness.setZoomValue(12)
    fireIdle()
    expect(harness.setZoom).toHaveBeenCalledWith(13)

    fireIdle()
    expect(harness.setZoom).toHaveBeenCalledOnce()

    unmount()
    expect(listener?.remove).toHaveBeenCalledOnce()
  })

  it('keeps distinct-stack idle work live through the StrictMode effect lifecycle', () => {
    const groups = [
      makeGroup('acme', { lat: 40.7, lng: -74 }),
      makeGroup('beta', { lat: 40.76, lng: -73.94 }),
    ]
    const request: MapCameraRequest = {
      kind: 'stack',
      companyIds: ['acme', 'beta'],
      revision: 1,
    }
    const { rerender } = render(<StrictMode>{controller(groups, request)}</StrictMode>)

    expect(harness.listeners.size).toBe(1)
    const currentListener = [...harness.listeners][0]?.listener

    harness.setZoomValue(12)
    fireIdle()

    expect(harness.setZoom).toHaveBeenCalledWith(13)

    const fitCentersCallCount = harness.fitCenters.mock.calls.length
    rerender(
      <StrictMode>
        {controller([...groups], { ...request, companyIds: [...request.companyIds] })}
      </StrictMode>,
    )

    expect(harness.fitCenters).toHaveBeenCalledTimes(fitCentersCallCount)
    expect(harness.listeners.size).toBe(0)
    expect(currentListener?.remove).toHaveBeenCalledOnce()
  })

  it('replaces pending distinct-stack idle work when groups change before idle', () => {
    const groups = [
      makeGroup('acme', { lat: 40.7, lng: -74 }),
      makeGroup('beta', { lat: 40.76, lng: -73.94 }),
    ]
    const request: MapCameraRequest = {
      kind: 'stack',
      companyIds: ['acme', 'beta'],
      revision: 1,
    }
    const { rerender, unmount } = render(controller(groups, request))
    const oldListener = [...harness.listeners][0]
    if (!oldListener) throw new Error('Expected an initial idle listener')

    rerender(controller([...groups], request))

    expect(oldListener.listener.remove).toHaveBeenCalledOnce()
    expect(harness.listeners.has(oldListener)).toBe(false)
    expect(harness.listeners.size).toBe(1)
    const replacementListener = [...harness.listeners][0]
    expect(replacementListener).not.toBe(oldListener)

    harness.setZoomValue(12)
    fireIdle()

    expect(harness.setZoom).toHaveBeenCalledWith(13)

    unmount()
    expect(replacementListener?.listener.remove).toHaveBeenCalledOnce()
  })

  it('does not lower a fitted stack zoom that already meets the floor', () => {
    const groups = [
      makeGroup('acme', { lat: 40.7, lng: -74 }),
      makeGroup('beta', { lat: 40.76, lng: -73.94 }),
    ]
    render(controller(groups, { kind: 'stack', companyIds: ['acme', 'beta'], revision: 1 }))

    harness.setZoomValue(14)
    fireIdle()

    expect(harness.setZoom).not.toHaveBeenCalled()
  })

  it('enforces the distinct-stack zoom floor under reduced motion', () => {
    harness.setReducedMotion(true)
    const groups = [
      makeGroup('acme', { lat: 40.7, lng: -74 }),
      makeGroup('beta', { lat: 40.76, lng: -73.94 }),
    ]

    render(controller(groups, { kind: 'stack', companyIds: ['acme', 'beta'], revision: 1 }))

    expect(harness.moveCamera).toHaveBeenCalledWith({
      center: { lat: 40.730000000000004, lng: -73.97 },
      zoom: 13,
      heading: 0,
      tilt: 0,
    })
    expect(harness.fitCenters).not.toHaveBeenCalled()
  })

  it('falls back to immediate office-like focus for a co-located stack', () => {
    const groups = [makeGroup('acme'), makeGroup('beta')]

    render(controller(groups, { kind: 'stack', companyIds: ['acme', 'beta'], revision: 1 }))

    expect(harness.setHeading).toHaveBeenCalledWith(0)
    expect(harness.setTilt).toHaveBeenCalledWith(0)
    expect(harness.setZoom).toHaveBeenCalledWith(13)
    expect(harness.panTo).toHaveBeenCalledWith({ lat: 40.747, lng: -73.987 })
    expect(harness.fitCenters).not.toHaveBeenCalled()
  })

  it('keeps a zero-resolution stack request eligible for a later groups render', () => {
    const request: MapCameraRequest = {
      kind: 'stack',
      companyIds: ['acme', 'missing'],
      revision: 1,
    }
    const { rerender } = render(controller([], request))

    expect(harness.panTo).not.toHaveBeenCalled()
    expect(harness.fitCenters).not.toHaveBeenCalled()
    expect(harness.moveCamera).not.toHaveBeenCalled()

    rerender(controller([makeGroup('acme')], request))

    expect(harness.setZoom).toHaveBeenCalledWith(13)
    expect(harness.panTo).toHaveBeenCalledWith({ lat: 40.747, lng: -73.987 })
  })

  it('keeps a missing office request eligible for a later groups render', () => {
    const request: MapCameraRequest = { kind: 'office', companyId: 'acme', revision: 1 }
    const { rerender } = render(controller([], request))

    expect(harness.panTo).not.toHaveBeenCalled()
    expect(harness.moveCamera).not.toHaveBeenCalled()

    rerender(controller([makeGroup('acme')], request))

    expect(harness.setZoom).toHaveBeenCalledWith(14)
    expect(harness.panTo).toHaveBeenCalledWith({ lat: 40.747, lng: -73.987 })
  })

  it('executes repeated requests when their revision changes', () => {
    const groups = [makeGroup('acme')]
    const { rerender } = render(
      controller(groups, { kind: 'office', companyId: 'acme', revision: 1 }),
    )

    rerender(controller(groups, { kind: 'office', companyId: 'acme', revision: 2 }))

    expect(harness.panTo).toHaveBeenCalledTimes(2)
  })
})
