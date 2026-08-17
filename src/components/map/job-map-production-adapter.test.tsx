import { render, screen } from '@testing-library/react'
import { useEffect } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { GoogleProjectionOverlay } from './google-projection-overlay'
import type { GoogleMapViewport, JobMapGoogleAdapter } from './job-map'
import {
  createProductionGoogleAdapter,
  type GoogleViewportMap,
  type ProductionMapProps,
  type ProductionMarkerProps,
} from './job-map-production-adapter'

let currentViewport: GoogleMapViewport | null = null

type ResizeState = {
  callback?: () => void
}

function ViewportProbe({ adapter }: { adapter: JobMapGoogleAdapter }) {
  const viewport = adapter.useViewport()
  useEffect(() => {
    currentViewport = viewport
    return () => {
      currentViewport = null
    }
  }, [viewport])
  return null
}

afterEach(() => {
  currentViewport = null
})

describe('production Google map adapter', () => {
  it('forwards map, marker, projection, viewport, and resize contracts', () => {
    let mapProps: ProductionMapProps<'light', 'vector'> | null = null
    let markerProps: ProductionMarkerProps<'bottom' | 'center'> | null = null
    const resizeState: ResizeState = {}
    const disconnect = vi.fn()
    const observe = vi.fn()
    const mapDiv = document.createElement('div')
    Object.defineProperties(mapDiv, {
      clientWidth: { configurable: true, value: 960 },
      clientHeight: { configurable: true, value: 540 },
    })
    const map: GoogleViewportMap = {
      getDiv: () => mapDiv,
      getZoom: () => 12.5,
    }
    const overlay: GoogleProjectionOverlay = {
      project: () => undefined,
      detach: vi.fn(),
    }
    const createProjectionOverlay = vi.fn(() => overlay)
    const MapComponent = (props: ProductionMapProps<'light', 'vector'>) => {
      mapProps = props
      return <div data-testid="map-bridge">{props.children}</div>
    }
    const AdvancedMarkerComponent = (
      props: ProductionMarkerProps<'bottom' | 'center'>,
    ) => {
      markerProps = props
      return <div data-testid="marker-bridge">{props.children}</div>
    }
    const EmptyController = () => null
    const adapter = createProductionGoogleAdapter({
      AdvancedMarkerComponent,
      CameraController: EmptyController,
      MapComponent,
      StreetViewController: EmptyController,
      bottomAnchor: 'bottom' as const,
      centerAnchor: 'center' as const,
      createProjectionOverlay,
      createResizeObserver: (onResize) => {
        resizeState.callback = onResize
        return { disconnect, observe }
      },
      lightColorScheme: 'light' as const,
      useMapHook: () => map,
      vectorRenderingType: 'vector' as const,
    })
    const onIdle = vi.fn()

    render(
      <>
        <adapter.MapCanvas
          colorScheme="light"
          mapId="jobs-map-id"
          onIdle={onIdle}
          renderingType="vector"
          reuseMaps
        >
          map child
        </adapter.MapCanvas>
        <adapter.Marker
          anchor="center"
          position={{ lat: 40.7, lng: -74 }}
          zIndex={7}
        >
          marker child
        </adapter.Marker>
        <ViewportProbe adapter={adapter} />
      </>,
    )

    expect(screen.getByTestId('map-bridge')).toHaveTextContent('map child')
    expect(mapProps).toMatchObject({
      mapId: 'jobs-map-id',
      colorScheme: 'light',
      renderingType: 'vector',
      reuseMaps: true,
      defaultCenter: { lat: 40.706, lng: -73.98 },
      defaultZoom: 10.8,
      minZoom: 9.5,
      maxZoom: 18,
      onIdle,
    })
    expect(markerProps).toMatchObject({
      anchorPoint: 'center',
      position: { lat: 40.7, lng: -74 },
      zIndex: 7,
    })
    expect(currentViewport?.getSize()).toEqual({ width: 960, height: 540 })
    expect(currentViewport?.getZoom()).toBe(12.5)

    const onProjectionReady = vi.fn()
    expect(currentViewport?.createProjectionOverlay(onProjectionReady)).toBe(overlay)
    expect(createProjectionOverlay).toHaveBeenCalledWith(map, onProjectionReady)

    const onResize = vi.fn()
    const unsubscribe = currentViewport?.subscribeToResize(onResize)
    expect(observe).toHaveBeenCalledWith(mapDiv)
    resizeState.callback?.()
    expect(onResize).toHaveBeenCalledOnce()
    unsubscribe?.()
    expect(disconnect).toHaveBeenCalledOnce()
  })
})
