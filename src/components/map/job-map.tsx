import { AdvancedMarker, ColorScheme, Map, useMap } from '@vis.gl/react-google-maps'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react'
import { CameraIcon, MapIcon, MinusIcon, PlusIcon } from 'lucide-react'

import { Button } from '@/components/ui/button'
import type { CompanyWithJobs } from '@/data/types'
import { layoutMarkers, type MarkerLayout, type ViewportSize } from '@/lib/marker-layout'
import { cn } from '@/lib/utils'

import { CompanyMarker } from './company-marker'
import {
  createGoogleProjectionOverlay,
  type GoogleProjectionOverlay,
  type LatLngLiteral,
  type PixelPoint,
} from './google-projection-overlay'
import { MapError } from './map-error'
import { MapLegend } from './map-legend'
import { useMapRuntime } from './map-runtime-context'
import { useOfficeView } from './office-view-context'
import { StreetViewController } from './street-view-controller'

const MANHATTAN_BOUNDS = {
  west: -74.035,
  south: 40.68,
  east: -73.9,
  north: 40.89,
}
const INITIAL_CENTER = { lat: 40.747, lng: -73.987 }
const INITIAL_ZOOM = 12.6
const TEST_VIEWPORT = { width: 800, height: 600 }

type JobMapProps = {
  groups: CompanyWithJobs[]
  selectedCompanyId?: string
  highlightedCompanyId?: string
  onSelectCompany: (companyId: string) => void
  onClearCompany: () => void
  onHighlightCompany: (companyId?: string) => void
  className?: string
}

type LayoutById = Record<string, MarkerLayout>
type ProjectPosition = (position: LatLngLiteral) => PixelPoint | undefined

type MarkerSurfaceProps = JobMapProps & {
  rootRef: RefObject<HTMLElement | null>
}

function markerPosition(group: CompanyWithJobs): LatLngLiteral {
  return {
    lat: group.company.office.latitude,
    lng: group.company.office.longitude,
  }
}

function projectTestPosition(
  position: LatLngLiteral,
  viewport: ViewportSize,
  zoomLevel = 0,
): PixelPoint {
  const basePoint = {
    x:
      ((position.lng - MANHATTAN_BOUNDS.west) /
        (MANHATTAN_BOUNDS.east - MANHATTAN_BOUNDS.west)) *
      viewport.width,
    y:
      ((MANHATTAN_BOUNDS.north - position.lat) /
        (MANHATTAN_BOUNDS.north - MANHATTAN_BOUNDS.south)) *
      viewport.height,
  }
  const scale = 2 ** zoomLevel
  return {
    x: (basePoint.x - viewport.width / 2) * scale + viewport.width / 2,
    y: (basePoint.y - viewport.height / 2) * scale + viewport.height / 2,
  }
}

function useMarkerLayouts({
  enabled,
  groups,
  onError,
  onHighlightCompany,
  project,
  rootRef,
  selectedCompanyId,
  settledRevision,
  viewport,
}: {
  enabled: boolean
  groups: CompanyWithJobs[]
  onError?: (error: Error) => void
  onHighlightCompany: (companyId?: string) => void
  project: ProjectPosition
  rootRef: RefObject<HTMLElement | null>
  selectedCompanyId?: string
  settledRevision: number
  viewport: ViewportSize
}): LayoutById {
  const [markerLayouts, setMarkerLayouts] = useState<LayoutById>({})

  useEffect(() => {
    if (!enabled || viewport.width <= 0 || viewport.height <= 0) {
      setMarkerLayouts({})
      return
    }

    const visiblePoints = groups.flatMap((group) => {
      const point = project(markerPosition(group))
      const visible =
        point &&
        point.x >= 0 &&
        point.y >= 0 &&
        point.x <= viewport.width &&
        point.y <= viewport.height
      return visible ? [{ id: group.company.id, x: point.x, y: point.y }] : []
    })

    try {
      const nextLayouts = layoutMarkers(visiblePoints, viewport, {
        selectedId: selectedCompanyId,
        collisionRadius: 92,
        viewportPadding: 50,
      })
      const nextVisibleIds = new Set(nextLayouts.map(({ id }) => id))
      const activeElement = document.activeElement
      const focusedMarkerId =
        activeElement instanceof HTMLElement ? activeElement.dataset.companyMarkerId : undefined

      setMarkerLayouts(
        Object.fromEntries(nextLayouts.map((layout) => [layout.id, layout])) as LayoutById,
      )

      if (focusedMarkerId && !nextVisibleIds.has(focusedMarkerId)) {
        const nextFocusId = nextLayouts
          .map(({ id }) => id)
          .toSorted((left, right) => left.localeCompare(right))[0]

        window.requestAnimationFrame(() => {
          if (!nextFocusId) {
            rootRef.current?.focus()
            return
          }

          const nextButton = Array.from(
            rootRef.current?.querySelectorAll<HTMLButtonElement>('[data-company-marker-id]') ?? [],
          ).find((button) => button.dataset.companyMarkerId === nextFocusId)
          nextButton?.focus()
          onHighlightCompany(nextFocusId)
        })
      }
    } catch (error) {
      setMarkerLayouts({})
      onError?.(error instanceof Error ? error : new Error('Company markers could not be placed.'))
    }
  }, [
    enabled,
    groups,
    onError,
    onHighlightCompany,
    project,
    rootRef,
    selectedCompanyId,
    settledRevision,
    viewport,
  ])

  return markerLayouts
}

function useMarkerKeyboard({
  groups,
  markerLayouts,
  onClearCompany,
  onHighlightCompany,
  rootRef,
}: {
  groups: CompanyWithJobs[]
  markerLayouts: LayoutById
  onClearCompany: () => void
  onHighlightCompany: (companyId?: string) => void
  rootRef: RefObject<HTMLElement | null>
}) {
  const keyboardOrder = useMemo(
    () =>
      groups
        .filter(({ company }) => Boolean(markerLayouts[company.id]))
        .map(({ company }) => company.id)
        .toSorted((left, right) => left.localeCompare(right)),
    [groups, markerLayouts],
  )

  return useCallback(
    (event: KeyboardEvent<HTMLButtonElement>, companyId: string) => {
      const direction =
        event.key === 'ArrowRight' || event.key === 'ArrowDown'
          ? 1
          : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
            ? -1
            : 0

      if (direction === 0) {
        if (event.key === 'Escape') {
          event.preventDefault()
          onHighlightCompany(undefined)
          onClearCompany()
        }
        return
      }

      event.preventDefault()
      const currentIndex = keyboardOrder.indexOf(companyId)
      if (currentIndex < 0 || keyboardOrder.length === 0) return
      const nextIndex = (currentIndex + direction + keyboardOrder.length) % keyboardOrder.length
      const nextId = keyboardOrder[nextIndex]
      if (!nextId) return

      onHighlightCompany(nextId)
      window.requestAnimationFrame(() => {
        const nextButton = Array.from(
          rootRef.current?.querySelectorAll<HTMLButtonElement>('[data-company-marker-id]') ?? [],
        ).find((button) => button.dataset.companyMarkerId === nextId)
        nextButton?.focus()
      })
    },
    [keyboardOrder, onClearCompany, onHighlightCompany, rootRef],
  )
}

function MarkerControl({
  group,
  highlightedCompanyId,
  layout,
  onHighlightCompany,
  onKeyDown,
  onSelectCompany,
  selectedCompanyId,
}: {
  group: CompanyWithJobs
  highlightedCompanyId?: string
  layout: MarkerLayout
  onHighlightCompany: (companyId?: string) => void
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>, companyId: string) => void
  onSelectCompany: (companyId: string) => void
  selectedCompanyId?: string
}) {
  const { company, jobs } = group
  const selected = company.id === selectedCompanyId
  const highlighted = company.id === highlightedCompanyId

  return (
    <div
      data-marker-offset={company.id}
      data-constellation-size={layout.groupSize}
      className="transition-transform duration-150 ease-out motion-reduce:transition-none"
      style={{
        transform: `translate3d(${layout.offsetX}px, ${layout.offsetY}px, 0)`,
        zIndex: selected || highlighted ? 1 : undefined,
      }}
    >
      <CompanyMarker
        company={company}
        jobCount={jobs.length}
        selected={selected}
        highlighted={highlighted}
        onSelect={onSelectCompany}
        onHighlight={onHighlightCompany}
        onKeyDown={(event) => onKeyDown(event, company.id)}
      />
    </div>
  )
}

function TestJobMap({ rootRef, ...props }: MarkerSurfaceProps) {
  const mapSurfaceRef = useRef<HTMLDivElement>(null)
  const [viewport, setViewport] = useState<ViewportSize>({ width: 0, height: 0 })
  const [zoomLevel, setZoomLevel] = useState(0)

  useLayoutEffect(() => {
    const surface = mapSurfaceRef.current
    if (!surface) return

    const measure = () => {
      const rect = surface.getBoundingClientRect()
      const width = rect.width || surface.clientWidth
      const height = rect.height || surface.clientHeight
      const nextViewport = width > 0 && height > 0 ? { width, height } : TEST_VIEWPORT
      setViewport((current) =>
        current.width === nextViewport.width && current.height === nextViewport.height
          ? current
          : nextViewport,
      )
    }

    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(surface)
    return () => observer.disconnect()
  }, [])

  const project = useCallback(
    (position: LatLngLiteral) => projectTestPosition(position, viewport, zoomLevel),
    [viewport, zoomLevel],
  )
  const markerLayouts = useMarkerLayouts({
    enabled: true,
    groups: props.groups,
    onHighlightCompany: props.onHighlightCompany,
    project,
    rootRef,
    selectedCompanyId: props.selectedCompanyId,
    settledRevision: zoomLevel,
    viewport,
  })
  const handleMarkerKeyDown = useMarkerKeyboard({
    groups: props.groups,
    markerLayouts,
    onClearCompany: props.onClearCompany,
    onHighlightCompany: props.onHighlightCompany,
    rootRef,
  })

  return (
    <div
      ref={mapSurfaceRef}
      data-testid="test-map"
      className="absolute inset-0 overflow-hidden bg-muted"
    >
      <div className="absolute top-3 right-3 z-20 flex flex-col gap-1">
        <Button
          aria-label="Zoom in"
          size="icon-sm"
          variant="secondary"
          onClick={() => setZoomLevel((current) => Math.min(current + 1, 4))}
        >
          <PlusIcon data-icon="inline-start" aria-hidden="true" />
        </Button>
        <Button
          aria-label="Zoom out"
          size="icon-sm"
          variant="secondary"
          disabled={zoomLevel === 0}
          onClick={() => setZoomLevel((current) => Math.max(current - 1, 0))}
        >
          <MinusIcon data-icon="inline-start" aria-hidden="true" />
        </Button>
      </div>
      {props.groups.map((group) => {
        const layout = markerLayouts[group.company.id]
        if (!layout) return null
        const anchor = project(markerPosition(group))

        return (
          <div
            key={group.company.id}
            data-test-marker-anchor={group.company.id}
            className="absolute"
            style={{ left: anchor.x, top: anchor.y, transform: 'translate(-50%, -50%)' }}
          >
            <MarkerControl
              group={group}
              highlightedCompanyId={props.highlightedCompanyId}
              layout={layout}
              onHighlightCompany={props.onHighlightCompany}
              onKeyDown={handleMarkerKeyDown}
              onSelectCompany={props.onSelectCompany}
              selectedCompanyId={props.selectedCompanyId}
            />
          </div>
        )
      })}
    </div>
  )
}

function TestStreetView({ group }: { group: CompanyWithJobs }) {
  return (
    <div
      data-testid="test-street-view"
      role="img"
      aria-label={`Street View preview for ${group.company.name}`}
      className="absolute inset-0 grid place-items-center bg-[linear-gradient(145deg,var(--muted),var(--background))] p-6 text-center"
    >
      <div className="max-w-sm rounded-xl border border-border/80 bg-card/95 p-5 text-card-foreground shadow-xl">
        <CameraIcon className="mx-auto mb-3 size-7 text-primary" aria-hidden="true" />
        <p className="font-semibold">Street View preview for {group.company.name}</p>
        <p className="mt-1 text-sm text-muted-foreground">{group.company.office.address}</p>
        <p className="mt-3 font-mono text-[10px] tracking-wide uppercase text-muted-foreground">
          Deterministic test mode
        </p>
      </div>
    </div>
  )
}

function GoogleMarkerLayer({
  onMapError,
  rootRef,
  settledRevision,
  ...props
}: MarkerSurfaceProps & {
  onMapError: (error: Error) => void
  settledRevision: number
}) {
  const map = useMap()
  const [overlay, setOverlay] = useState<GoogleProjectionOverlay>()
  const [projectionRevision, setProjectionRevision] = useState(0)

  useEffect(() => {
    if (!map) return

    try {
      let active = true
      const nextOverlay = createGoogleProjectionOverlay(
        map,
        undefined,
        undefined,
        () => {
          if (active) setProjectionRevision((revision) => revision + 1)
        },
      )
      setOverlay(nextOverlay)
      return () => {
        active = false
        nextOverlay.detach()
      }
    } catch (error) {
      onMapError(error instanceof Error ? error : new Error('Google map projection failed.'))
    }
  }, [map, onMapError])

  useEffect(() => {
    if (!map || !props.selectedCompanyId) return
    const selectedGroup = props.groups.find(
      ({ company }) => company.id === props.selectedCompanyId,
    )
    if (!selectedGroup) return

    const center = markerPosition(selectedGroup)
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      map.moveCamera({ center })
    } else {
      map.panTo(center)
    }
  }, [map, props.groups, props.selectedCompanyId])

  const [viewport, setViewport] = useState<ViewportSize>({ width: 0, height: 0 })
  const measureViewport = useCallback(() => {
    if (!map) return
    const mapDiv = map.getDiv()
    const nextViewport = {
      width: mapDiv.clientWidth,
      height: mapDiv.clientHeight,
    }
    setViewport((current) =>
      current.width === nextViewport.width && current.height === nextViewport.height
        ? current
        : nextViewport,
    )
  }, [map])

  useEffect(() => {
    if (!map) return
    const mapDiv = map.getDiv()

    measureViewport()
    const observer = new ResizeObserver(measureViewport)
    observer.observe(mapDiv)
    return () => observer.disconnect()
  }, [map, measureViewport])
  const project = useCallback(
    (position: LatLngLiteral) => overlay?.project(position),
    [overlay],
  )
  const markerLayouts = useMarkerLayouts({
    enabled: settledRevision > 0 && Boolean(overlay),
    groups: props.groups,
    onError: onMapError,
    onHighlightCompany: props.onHighlightCompany,
    project,
    rootRef,
    selectedCompanyId: props.selectedCompanyId,
    settledRevision: settledRevision + projectionRevision,
    viewport,
  })
  const handleMarkerKeyDown = useMarkerKeyboard({
    groups: props.groups,
    markerLayouts,
    onClearCompany: props.onClearCompany,
    onHighlightCompany: props.onHighlightCompany,
    rootRef,
  })
  const markers = props.groups.map((group) => {
    const layout = markerLayouts[group.company.id]
    if (!layout) return null
    const selected = group.company.id === props.selectedCompanyId
    const highlighted = group.company.id === props.highlightedCompanyId

    return (
      <AdvancedMarker
        key={group.company.id}
        position={markerPosition(group)}
        anchorLeft="-50%"
        anchorTop="-50%"
        zIndex={selected ? 40 : highlighted ? 30 : layout.groupSize > 1 ? 20 : 10}
      >
        <MarkerControl
          group={group}
          highlightedCompanyId={props.highlightedCompanyId}
          layout={layout}
          onHighlightCompany={props.onHighlightCompany}
          onKeyDown={handleMarkerKeyDown}
          onSelectCompany={props.onSelectCompany}
          selectedCompanyId={props.selectedCompanyId}
        />
      </AdvancedMarker>
    )
  })

  return markers
}

function GoogleJobMap({
  mapId,
  onStreetViewError,
  rootRef,
  streetViewActive,
  streetViewGroup,
  ...props
}: MarkerSurfaceProps & {
  mapId: string
  onStreetViewError: (error?: Error) => void
  streetViewActive: boolean
  streetViewGroup?: CompanyWithJobs
}) {
  const [settledRevision, setSettledRevision] = useState(0)
  const [mapError, setMapError] = useState<Error>()
  const handleMapError = useCallback((error: Error) => setMapError(error), [])

  return (
    <>
      <Map
        mapId={mapId}
        colorScheme={ColorScheme.LIGHT}
        defaultCenter={INITIAL_CENTER}
        defaultZoom={INITIAL_ZOOM}
        minZoom={10.5}
        maxZoom={18}
        restriction={{ latLngBounds: MANHATTAN_BOUNDS, strictBounds: false }}
        clickableIcons={false}
        mapTypeControl={false}
        fullscreenControl={false}
        streetViewControl={false}
        onIdle={() => setSettledRevision((revision) => revision + 1)}
      >
        <GoogleMarkerLayer
          {...props}
          rootRef={rootRef}
          settledRevision={settledRevision}
          onMapError={handleMapError}
        />
        <StreetViewController
          active={streetViewActive}
          companyId={streetViewGroup?.company.id}
          officePosition={streetViewGroup ? markerPosition(streetViewGroup) : undefined}
          onError={onStreetViewError}
        />
      </Map>

      {settledRevision === 0 && !mapError ? (
        <div
          role="status"
          className="pointer-events-none absolute inset-0 z-30 grid place-items-center bg-background/70 backdrop-blur-sm"
        >
          <div className="rounded-lg border border-border bg-card px-4 py-3 font-mono text-xs text-card-foreground shadow-lg">
            Loading map…
          </div>
        </div>
      ) : null}
      {mapError ? <MapError message={mapError.message} /> : null}
    </>
  )
}

export function JobMap(props: JobMapProps) {
  const runtime = useMapRuntime()
  const { mode, streetViewCompanyId, openStreetView, showMap } = useOfficeView()
  const rootRef = useRef<HTMLElement>(null)
  const mapModeButtonRef = useRef<HTMLButtonElement>(null)
  const [streetViewError, setStreetViewError] = useState<Error>()
  const selectedGroup = props.groups.find(
    ({ company }) => company.id === props.selectedCompanyId,
  )
  const streetViewGroup = props.groups.find(
    ({ company }) => company.id === streetViewCompanyId,
  )
  const streetViewActive = mode === 'street-view' && Boolean(streetViewGroup)
  const streetViewControlGroup = mode === 'street-view' ? streetViewGroup : selectedGroup
  const streetViewDisabled = runtime.status === 'error' || !streetViewControlGroup
  const streetViewDescription = runtime.status === 'error'
    ? 'Street View is unavailable while the map is offline'
    : streetViewControlGroup
      ? `Open Street View for ${streetViewControlGroup.company.name}`
      : 'Select a company to open Street View'
  const handleStreetViewError = useCallback((error?: Error) => {
    setStreetViewError(error)
  }, [])
  const showMapAndFocus = useCallback(() => {
    showMap()
    window.requestAnimationFrame(() => mapModeButtonRef.current?.focus())
  }, [showMap])

  useEffect(() => {
    if (mode === 'map') setStreetViewError(undefined)
  }, [mode])

  useEffect(() => {
    if (mode === 'street-view' && !streetViewGroup) showMapAndFocus()
  }, [mode, showMapAndFocus, streetViewGroup])

  return (
    <section
      ref={rootRef}
      aria-label="Job locations map"
      tabIndex={-1}
      className={cn(
        'relative isolate h-full min-h-96 w-full overflow-hidden rounded-xl border border-border bg-muted',
        props.className,
      )}
    >
      {runtime.status === 'error' ? (
        <MapError message={runtime.error.message} />
      ) : runtime.testMode ? (
        streetViewActive && streetViewGroup ? (
          <TestStreetView group={streetViewGroup} />
        ) : (
          <TestJobMap {...props} rootRef={rootRef} />
        )
      ) : (
        <GoogleJobMap
          {...props}
          rootRef={rootRef}
          mapId={runtime.mapId}
          streetViewActive={streetViewActive}
          streetViewGroup={streetViewGroup}
          onStreetViewError={handleStreetViewError}
        />
      )}

      {streetViewActive && streetViewError ? (
        <div
          role="alert"
          className="absolute inset-0 z-40 grid place-items-center bg-background/85 p-5 backdrop-blur-sm"
        >
          <div className="max-w-sm rounded-xl border border-border/80 bg-card/95 p-5 text-card-foreground shadow-xl">
            <h2 className="font-semibold">Street View unavailable</h2>
            <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
              {streetViewError.message}
            </p>
            <Button className="mt-4" size="sm" onClick={showMapAndFocus}>
              <MapIcon data-icon="inline-start" aria-hidden="true" />
              Return to map
            </Button>
          </div>
        </div>
      ) : null}

      <div
        role="group"
        aria-label="Map view mode"
        className="absolute top-3 left-1/2 z-50 flex -translate-x-1/2 gap-1 rounded-lg border border-border/80 bg-card/95 p-1 shadow-lg backdrop-blur-sm"
      >
        <Button
          ref={mapModeButtonRef}
          type="button"
          size="sm"
          variant={mode === 'map' ? 'default' : 'ghost'}
          aria-pressed={mode === 'map'}
          onClick={showMap}
        >
          <MapIcon data-icon="inline-start" aria-hidden="true" />
          Map
        </Button>
        <Button
          type="button"
          size="sm"
          variant={mode === 'street-view' ? 'default' : 'ghost'}
          aria-pressed={mode === 'street-view'}
          aria-describedby="street-view-mode-description"
          disabled={streetViewDisabled}
          title={streetViewDescription}
          onClick={() => {
            if (!streetViewControlGroup || runtime.status === 'error') return
            setStreetViewError(undefined)
            openStreetView(streetViewControlGroup.company.id)
          }}
        >
          <CameraIcon data-icon="inline-start" aria-hidden="true" />
          Street View
        </Button>
        <span id="street-view-mode-description" className="sr-only">
          {streetViewDescription}
        </span>
      </div>

      {mode === 'map' ? <MapLegend /> : null}
    </section>
  )
}

export type { JobMapProps }
