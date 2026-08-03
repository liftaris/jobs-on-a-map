import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import {
  Map,
  Marker,
  NavigationControl,
  type ErrorEvent as MapErrorEvent,
  type MapRef,
} from 'react-map-gl/maplibre'
import 'maplibre-gl/dist/maplibre-gl.css'

import type { CompanyWithJobs } from '@/data/types'
import { layoutMarkers, type MarkerLayout } from '@/lib/marker-layout'
import { cn } from '@/lib/utils'

import { CompanyMarker } from './company-marker'
import { MapError } from './map-error'
import { MapLegend } from './map-legend'

const MAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/dark'
const MANHATTAN_BOUNDS: [number, number, number, number] = [-74.035, 40.68, -73.9, 40.89]
const INITIAL_VIEW = {
  longitude: -73.987,
  latitude: 40.747,
  zoom: 12.6,
  bearing: 0,
  pitch: 0,
}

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

export function JobMap({
  groups,
  selectedCompanyId,
  highlightedCompanyId,
  onSelectCompany,
  onClearCompany,
  onHighlightCompany,
  className,
}: JobMapProps) {
  const rootRef = useRef<HTMLElement>(null)
  const mapRef = useRef<MapRef>(null)
  const layoutFrameRef = useRef<number | undefined>(undefined)
  const movingRef = useRef(false)
  const [mapReady, setMapReady] = useState(false)
  const [mapError, setMapError] = useState<string>()
  const [markerLayouts, setMarkerLayouts] = useState<LayoutById>({})

  const keyboardOrder = useMemo(
    () =>
      groups
        .filter(({ company }) => Boolean(markerLayouts[company.id]))
        .map(({ company }) => company.id)
        .toSorted((left, right) => left.localeCompare(right)),
    [groups, markerLayouts],
  )

  const computeMarkerLayout = useCallback(() => {
    const map = mapRef.current
    if (!map) return

    const container = map.getContainer()
    const viewport = {
      width: container.clientWidth,
      height: container.clientHeight,
    }
    if (viewport.width <= 0 || viewport.height <= 0) return

    const visiblePoints = groups.flatMap(({ company }) => {
      const point = map.project([company.office.longitude, company.office.latitude])
      const visible = point.x >= 0 && point.y >= 0 && point.x <= viewport.width && point.y <= viewport.height
      return visible ? [{ id: company.id, x: point.x, y: point.y }] : []
    })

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
        const nextButton = rootRef.current?.querySelector<HTMLButtonElement>(
          `[data-company-marker-id="${nextFocusId}"]`,
        )
        nextButton?.focus()
        onHighlightCompany(nextFocusId)
      })
    }
  }, [groups, onHighlightCompany, selectedCompanyId])

  const cancelScheduledLayout = useCallback(() => {
    if (layoutFrameRef.current === undefined) return
    window.cancelAnimationFrame(layoutFrameRef.current)
    layoutFrameRef.current = undefined
  }, [])

  const scheduleMarkerLayout = useCallback(() => {
    cancelScheduledLayout()
    layoutFrameRef.current = window.requestAnimationFrame(() => {
      layoutFrameRef.current = undefined
      if (!movingRef.current) computeMarkerLayout()
    })
  }, [cancelScheduledLayout, computeMarkerLayout])

  useEffect(() => cancelScheduledLayout, [cancelScheduledLayout])

  useEffect(() => {
    if (mapReady && !movingRef.current) scheduleMarkerLayout()
  }, [mapReady, scheduleMarkerLayout])

  useEffect(() => {
    if (!mapReady || !selectedCompanyId) return

    const selectedGroup = groups.find(({ company }) => company.id === selectedCompanyId)
    if (!selectedGroup) return

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    mapRef.current?.easeTo({
      center: [selectedGroup.company.office.longitude, selectedGroup.company.office.latitude],
      duration: reduceMotion ? 0 : 420,
    })
  }, [groups, mapReady, selectedCompanyId])

  const handleMapLoad = useCallback(() => {
    movingRef.current = false
    setMapError(undefined)
    setMapReady(true)
    scheduleMarkerLayout()
  }, [scheduleMarkerLayout])

  const handleMapError = useCallback(
    (event: MapErrorEvent) => {
      if (mapReady) return
      setMapReady(false)
      setMapError(event.error.message)
    },
    [mapReady],
  )

  const handleMarkerKeyDown = useCallback(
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
        const buttons = rootRef.current?.querySelectorAll<HTMLButtonElement>(
          '[data-company-marker-id]',
        )
        Array.from(buttons ?? []).find((button) => button.dataset.companyMarkerId === nextId)?.focus()
      })
    },
    [keyboardOrder, onClearCompany, onHighlightCompany],
  )

  return (
    <section
      ref={rootRef}
      aria-label="Job locations map"
      tabIndex={-1}
      className={cn(
        'relative isolate h-full min-h-96 w-full overflow-hidden rounded-xl border border-border bg-muted',
        className,
      )}
    >
      <Map
        ref={mapRef}
        mapStyle={MAP_STYLE_URL}
        initialViewState={INITIAL_VIEW}
        maxBounds={MANHATTAN_BOUNDS}
        minZoom={10.5}
        maxZoom={18}
        attributionControl={{ compact: true }}
        style={{ width: '100%', height: '100%' }}
        onLoad={handleMapLoad}
        onError={handleMapError}
        onMoveStart={() => {
          movingRef.current = true
          cancelScheduledLayout()
        }}
        onMoveEnd={() => {
          movingRef.current = false
          scheduleMarkerLayout()
        }}
        onIdle={() => {
          if (!movingRef.current) scheduleMarkerLayout()
        }}
        onResize={() => {
          if (!movingRef.current) scheduleMarkerLayout()
        }}
      >
        <NavigationControl position="top-right" showCompass={false} />

        {groups.map(({ company, jobs }) => {
          const layout = markerLayouts[company.id]
          if (!layout) return null
          const selected = company.id === selectedCompanyId
          const highlighted = company.id === highlightedCompanyId
          const active = selected || highlighted

          return (
            <Marker
              key={company.id}
              longitude={company.office.longitude}
              latitude={company.office.latitude}
              anchor="center"
              style={{ zIndex: selected ? 40 : highlighted ? 30 : layout.groupSize > 1 ? 20 : 10 }}
            >
              <div
                data-marker-offset={company.id}
                data-constellation-size={layout.groupSize}
                className="transition-transform duration-150 ease-out motion-reduce:transition-none"
                style={{
                  transform: `translate3d(${layout.offsetX}px, ${layout.offsetY}px, 0)`,
                  zIndex: active ? 1 : undefined,
                }}
              >
                <CompanyMarker
                  company={company}
                  jobCount={jobs.length}
                  selected={selected}
                  highlighted={highlighted}
                  onSelect={onSelectCompany}
                  onHighlight={onHighlightCompany}
                  onKeyDown={(event) => handleMarkerKeyDown(event, company.id)}
                />
              </div>
            </Marker>
          )
        })}
      </Map>

      {!mapReady && !mapError ? (
        <div
          role="status"
          className="pointer-events-none absolute inset-0 z-30 grid place-items-center bg-background/70 backdrop-blur-sm"
        >
          <div className="rounded-lg border border-border bg-card px-4 py-3 font-mono text-xs text-card-foreground shadow-lg">
            Loading map…
          </div>
        </div>
      ) : null}

      <MapLegend />
      {mapError ? <MapError message={mapError} /> : null}
    </section>
  )
}

export type { JobMapProps }
