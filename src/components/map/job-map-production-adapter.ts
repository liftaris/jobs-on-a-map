import {
  AdvancedMarker,
  AdvancedMarkerAnchorPoint,
  ColorScheme,
  Map,
  RenderingType,
  useMap,
} from '@vis.gl/react-google-maps'
import { createElement, useMemo, type ComponentType, type ReactNode } from 'react'

import { createGoogleProjectionOverlay } from './google-projection-overlay'
import { NYC_BOUNDS } from './map-bounds'
import {
  DEFAULT_MAP_ZOOM,
  MapCameraController,
  type MapCameraControllerProps,
} from './map-camera-controller'
import type {
  GoogleMapCanvasProps,
  GoogleMapMarkerProps,
  GoogleMapViewport,
  JobMapGoogleAdapter,
} from './job-map'
import {
  StreetViewController,
  type StreetViewControllerProps,
} from './street-view-controller'

const INITIAL_CENTER = { lat: 40.706, lng: -73.98 }

export type GoogleViewportMap = {
  getDiv(): HTMLElement
  getZoom(): number | undefined
}

type ResizeObserverHandle = {
  disconnect(): void
  observe(target: Element): void
}

export type ProductionMapProps<TColorScheme, TRenderingType> = {
  children?: ReactNode
  clickableIcons: boolean
  colorScheme: TColorScheme
  defaultCenter: typeof INITIAL_CENTER
  defaultHeading: number
  defaultTilt: number
  defaultZoom: number
  fullscreenControl: boolean
  headingInteractionEnabled: boolean
  internalUsageAttributionIds: string[]
  mapId: string
  mapTypeControl: boolean
  maxZoom: number
  minZoom: number
  onIdle: () => void
  renderingType: TRenderingType
  restriction: { latLngBounds: typeof NYC_BOUNDS; strictBounds: boolean }
  reuseMaps: boolean
  streetViewControl: boolean
  tiltInteractionEnabled: boolean
}

export type ProductionMarkerProps<TAnchor> = {
  anchorPoint: TAnchor
  children?: ReactNode
  position: GoogleMapMarkerProps['position']
  zIndex: number
}

export type ProductionJobMapBindings<
  TColorScheme,
  TRenderingType,
  TAnchor,
  TMap extends GoogleViewportMap,
> = {
  AdvancedMarkerComponent: ComponentType<ProductionMarkerProps<TAnchor>>
  CameraController: ComponentType<MapCameraControllerProps>
  MapComponent: ComponentType<ProductionMapProps<TColorScheme, TRenderingType>>
  StreetViewController: ComponentType<StreetViewControllerProps>
  bottomAnchor: TAnchor
  centerAnchor: TAnchor
  createProjectionOverlay(
    map: TMap,
    onProjectionReady: () => void,
  ): ReturnType<typeof createGoogleProjectionOverlay>
  createResizeObserver(onResize: () => void): ResizeObserverHandle
  lightColorScheme: TColorScheme
  useMapHook(): TMap | null
  vectorRenderingType: TRenderingType
}

export function createProductionGoogleAdapter<
  TColorScheme,
  TRenderingType,
  TAnchor,
  TMap extends GoogleViewportMap,
>(
  bindings: ProductionJobMapBindings<TColorScheme, TRenderingType, TAnchor, TMap>,
): JobMapGoogleAdapter {
  function ProductionGoogleMapCanvas({ children, mapId, onIdle }: GoogleMapCanvasProps) {
    return createElement(bindings.MapComponent, {
      reuseMaps: true,
      mapId,
      colorScheme: bindings.lightColorScheme,
      renderingType: bindings.vectorRenderingType,
      defaultCenter: INITIAL_CENTER,
      defaultZoom: DEFAULT_MAP_ZOOM,
      defaultHeading: 0,
      defaultTilt: 0,
      minZoom: 9.5,
      maxZoom: 18,
      restriction: { latLngBounds: NYC_BOUNDS, strictBounds: false },
      clickableIcons: false,
      mapTypeControl: false,
      fullscreenControl: false,
      streetViewControl: false,
      headingInteractionEnabled: true,
      tiltInteractionEnabled: true,
      internalUsageAttributionIds: ['gmp_git_agentskills_v1'],
      onIdle,
    }, children)
  }

  function ProductionGoogleMapMarker({
    anchor,
    children,
    position,
    zIndex,
  }: GoogleMapMarkerProps) {
    return createElement(bindings.AdvancedMarkerComponent, {
      position,
      anchorPoint: anchor === 'center' ? bindings.centerAnchor : bindings.bottomAnchor,
      zIndex,
    }, children)
  }

  function useProductionGoogleMapViewport(): GoogleMapViewport | null {
    const map = bindings.useMapHook()

    return useMemo(() => {
      if (!map) return null

      return {
        createProjectionOverlay: (onProjectionReady) =>
          bindings.createProjectionOverlay(map, onProjectionReady),
        getSize: () => {
          const mapDiv = map.getDiv()
          return { width: mapDiv.clientWidth, height: mapDiv.clientHeight }
        },
        getZoom: () => map.getZoom(),
        subscribeToResize: (onResize) => {
          const observer = bindings.createResizeObserver(onResize)
          observer.observe(map.getDiv())
          return () => observer.disconnect()
        },
      }
    }, [map])
  }

  return {
    CameraController: bindings.CameraController,
    MapCanvas: ProductionGoogleMapCanvas,
    Marker: ProductionGoogleMapMarker,
    StreetViewController: bindings.StreetViewController,
    useViewport: useProductionGoogleMapViewport,
  }
}

export const productionGoogleAdapter = createProductionGoogleAdapter({
  AdvancedMarkerComponent: AdvancedMarker,
  CameraController: MapCameraController,
  MapComponent: Map,
  StreetViewController,
  bottomAnchor: AdvancedMarkerAnchorPoint.BOTTOM,
  centerAnchor: AdvancedMarkerAnchorPoint.CENTER,
  createProjectionOverlay: createGoogleProjectionOverlay,
  createResizeObserver: (onResize) => new ResizeObserver(onResize),
  lightColorScheme: ColorScheme.LIGHT,
  useMapHook: useMap,
  vectorRenderingType: RenderingType.VECTOR,
})
