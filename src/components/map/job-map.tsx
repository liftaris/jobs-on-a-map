import {
  AdvancedMarker,
  AdvancedMarkerAnchorPoint,
  ColorScheme,
  Map,
  RenderingType,
  useMap,
} from '@vis.gl/react-google-maps'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import CameraIcon from 'lucide-react/dist/esm/icons/camera.mjs'
import MapIcon from 'lucide-react/dist/esm/icons/map.mjs'
import MinusIcon from 'lucide-react/dist/esm/icons/minus.mjs'
import PlusIcon from 'lucide-react/dist/esm/icons/plus.mjs'

import { Button } from '@/components/ui/button'
import type { AnchoredCompanyWithJobs } from '@/data/types'
import {
  buildIdentityMapNodes,
  type IdentityMapNode,
  type IdentityPoint,
  type IdentityStackNode,
} from '@/lib/identity-stack-layout'
import { layoutMarkers, type MarkerLayout, type ViewportSize } from '@/lib/marker-layout'
import { cn } from '@/lib/utils'

import { CompanyMarker } from './company-marker'
import { CompanyStackMarker } from './company-stack-marker'
import { CompanyLocationPoint } from './company-location-point'
import {
  createGoogleProjectionOverlay,
  type GoogleProjectionOverlay,
  type LatLngLiteral,
  type PixelPoint,
} from './google-projection-overlay'
import { MapError } from './map-error'
import {
  DEFAULT_MAP_ZOOM,
  MapCameraController,
  type MapCameraControllerProps,
} from './map-camera-controller'
import { useMapRuntime } from './map-runtime-context'
import { MapViewModeControl } from './map-view-mode-control'
import {
  useOfficeViewActions,
  useOfficeViewState,
  type MapCameraRequest,
} from './office-view-context'
import {
  StreetViewController,
  type StreetViewControllerProps,
} from './street-view-controller'

const NYC_BOUNDS = {
  west: -74.28,
  south: 40.47,
  east: -73.68,
  north: 40.95,
}
const INITIAL_CENTER = { lat: 40.706, lng: -73.98 }
const TEST_VIEWPORT = { width: 800, height: 600 }
const MARKER_POINT_GAP = 6
const LOW_ZOOM_THRESHOLD = 12.5

export type JobMapProps = {
  googleAdapter?: JobMapGoogleAdapter
  groups: AnchoredCompanyWithJobs[]
  selectedCompanyId?: string
  detailCompanyId?: string
  highlightedCompanyId?: string
  onSelectCompany: (companyId: string) => void
  onClearCompany: () => void
  onHighlightCompany: (companyId?: string) => void
  showViewModeControl?: boolean
  className?: string
}

export type GoogleMapCanvasProps = {
  children?: ReactNode
  colorScheme: 'light'
  mapId: string
  onIdle: () => void
  renderingType: 'vector'
  reuseMaps: boolean
}

export type GoogleMapMarkerProps = {
  anchor: 'bottom' | 'center'
  children?: ReactNode
  position: LatLngLiteral
  zIndex: number
}

export type GoogleMapViewport = {
  createProjectionOverlay(onProjectionReady: () => void): GoogleProjectionOverlay
  getSize(): ViewportSize
  getZoom(): number | undefined
  subscribeToResize(onResize: () => void): () => void
}

export type JobMapGoogleAdapter = {
  CameraController: ComponentType<MapCameraControllerProps>
  MapCanvas: ComponentType<GoogleMapCanvasProps>
  Marker: ComponentType<GoogleMapMarkerProps>
  StreetViewController: ComponentType<StreetViewControllerProps>
  useViewport: () => GoogleMapViewport | null
}

type LayoutById = Record<string, MarkerLayout>
type ProjectPosition = (position: LatLngLiteral) => PixelPoint | undefined

type IdentityLayoutSnapshot = {
  nodes: IdentityMapNode[]
  layouts: LayoutById
  pointsByCompanyId: globalThis.Map<string, PixelPoint>
}

type IdentityLayoutCalculation = {
  snapshot: IdentityLayoutSnapshot
  error?: Error
}

type MarkerSurfaceProps = Omit<JobMapProps, 'googleAdapter'> & {
  rootRef: RefObject<HTMLElement | null>
}

function ProductionGoogleMapCanvas({ children, mapId, onIdle }: GoogleMapCanvasProps) {
  return (
    <Map
      reuseMaps
      mapId={mapId}
      colorScheme={ColorScheme.LIGHT}
      renderingType={RenderingType.VECTOR}
      defaultCenter={INITIAL_CENTER}
      defaultZoom={DEFAULT_MAP_ZOOM}
      defaultHeading={0}
      defaultTilt={0}
      minZoom={9.5}
      maxZoom={18}
      restriction={{ latLngBounds: NYC_BOUNDS, strictBounds: false }}
      clickableIcons={false}
      mapTypeControl={false}
      fullscreenControl={false}
      streetViewControl={false}
      headingInteractionEnabled
      tiltInteractionEnabled
      internalUsageAttributionIds={['gmp_git_agentskills_v1']}
      onIdle={onIdle}
    >
      {children}
    </Map>
  )
}

function ProductionGoogleMapMarker({
  anchor,
  children,
  position,
  zIndex,
}: GoogleMapMarkerProps) {
  return (
    <AdvancedMarker
      position={position}
      anchorPoint={
        anchor === 'center' ? AdvancedMarkerAnchorPoint.CENTER : AdvancedMarkerAnchorPoint.BOTTOM
      }
      zIndex={zIndex}
    >
      {children}
    </AdvancedMarker>
  )
}

function useProductionGoogleMapViewport(): GoogleMapViewport | null {
  const map = useMap()

  return useMemo(() => {
    if (!map) return null

    return {
      createProjectionOverlay: (onProjectionReady) =>
        createGoogleProjectionOverlay(map, onProjectionReady),
      getSize: () => {
        const mapDiv = map.getDiv()
        return { width: mapDiv.clientWidth, height: mapDiv.clientHeight }
      },
      getZoom: () => map.getZoom(),
      subscribeToResize: (onResize) => {
        const observer = new ResizeObserver(onResize)
        observer.observe(map.getDiv())
        return () => observer.disconnect()
      },
    }
  }, [map])
}

const productionGoogleAdapter: JobMapGoogleAdapter = {
  CameraController: MapCameraController,
  MapCanvas: ProductionGoogleMapCanvas,
  Marker: ProductionGoogleMapMarker,
  StreetViewController,
  useViewport: useProductionGoogleMapViewport,
}

function markerPosition(group: AnchoredCompanyWithJobs): LatLngLiteral {
  return {
    lat: group.company.location.office.latitude,
    lng: group.company.location.office.longitude,
  }
}

function projectTestPosition(
  position: LatLngLiteral,
  viewport: ViewportSize,
  zoomLevel = 0,
): PixelPoint {
  const basePoint = {
    x:
      ((position.lng - NYC_BOUNDS.west) /
        (NYC_BOUNDS.east - NYC_BOUNDS.west)) *
      viewport.width,
    y:
      ((NYC_BOUNDS.north - position.lat) /
        (NYC_BOUNDS.north - NYC_BOUNDS.south)) *
      viewport.height,
  }
  const scale = 2 ** zoomLevel
  return {
    x: (basePoint.x - viewport.width / 2) * scale + viewport.width / 2,
    y: (basePoint.y - viewport.height / 2) * scale + viewport.height / 2,
  }
}

function calculateIdentityMarkerLayouts({
  enabled,
  expandedStack,
  groups,
  lowZoom,
  project,
  selectedCompanyId,
  viewport,
}: {
  enabled: boolean
  expandedStack?: IdentityStackNode
  groups: AnchoredCompanyWithJobs[]
  lowZoom: boolean
  project: ProjectPosition
  selectedCompanyId?: string
  viewport: ViewportSize
}): IdentityLayoutCalculation {
  if (!enabled || viewport.width <= 0 || viewport.height <= 0) {
    return {
      snapshot: { nodes: [], layouts: {}, pointsByCompanyId: new globalThis.Map() },
    }
  }

  try {
    const visiblePoints: IdentityPoint[] = []
    const pointsByCompanyId = new globalThis.Map<string, PixelPoint>()
    for (const group of groups) {
      const point = project(markerPosition(group))
      const visible =
        point &&
        point.x >= 0 &&
        point.y >= 0 &&
        point.x <= viewport.width &&
        point.y <= viewport.height
      if (visible) {
        visiblePoints.push({ id: group.company.id, x: point.x, y: point.y })
        pointsByCompanyId.set(group.company.id, point)
      }
    }

    const collapsedNodes = buildIdentityMapNodes(visiblePoints, {
      lowZoom,
      collisionRadius: 92,
      maxStackSize: 4,
    })
    const selectedStack = collapsedNodes.find(
      (node): node is IdentityStackNode =>
        node.kind === 'stack' &&
        selectedCompanyId !== undefined &&
        node.memberIds.includes(selectedCompanyId),
    )
    const expandedStackId = expandedStack?.id ?? selectedStack?.id
    const nodes =
      expandedStackId === undefined
        ? collapsedNodes
        : buildIdentityMapNodes(visiblePoints, {
            lowZoom,
            collisionRadius: 92,
            maxStackSize: 4,
            expandedStackId,
          })
    const nodeLayouts = layoutMarkers(
      nodes.map(({ id, x, y }) => ({ id, x, y })),
      viewport,
      {
        selectedId: selectedCompanyId ? `company:${selectedCompanyId}` : undefined,
        collisionRadius: 92,
        viewportPadding: 50,
        reservedTopRight: { width: 72, height: 100 },
      },
    )
    const layouts: LayoutById = {}
    for (const layout of nodeLayouts) layouts[layout.id] = layout

    return {
      snapshot: {
        nodes,
        layouts,
        pointsByCompanyId,
      },
    }
  } catch (error) {
    return {
      snapshot: { nodes: [], layouts: {}, pointsByCompanyId: new globalThis.Map() },
      error: error instanceof Error ? error : new Error('Company markers could not be placed.'),
    }
  }
}

function useIdentityMarkerLayouts({
  enabled,
  expandedStack,
  groups,
  lowZoom,
  onError,
  onHighlightCompany,
  project,
  rootRef,
  selectedCompanyId,
  settledRevision,
  viewport,
}: {
  enabled: boolean
  expandedStack?: IdentityStackNode
  groups: AnchoredCompanyWithJobs[]
  lowZoom: boolean
  onError?: (error: Error) => void
  onHighlightCompany: (companyId?: string) => void
  project: ProjectPosition
  rootRef: RefObject<HTMLElement | null>
  selectedCompanyId?: string
  settledRevision: number
  viewport: ViewportSize
}): IdentityLayoutSnapshot {
  const activeElement = document.activeElement
  const focusedNodeId =
    activeElement instanceof HTMLElement && rootRef.current?.contains(activeElement)
      ? activeElement.dataset.mapNodeId
      : undefined
  const calculation = useMemo(
    () => {
      void settledRevision
      return calculateIdentityMarkerLayouts({
        enabled,
        expandedStack,
        groups,
        lowZoom,
        project,
        selectedCompanyId,
        viewport,
      })
    },
    [
      enabled,
      expandedStack,
      groups,
      lowZoom,
      project,
      selectedCompanyId,
      settledRevision,
      viewport,
    ],
  )

  useEffect(() => {
    if (calculation.error) onError?.(calculation.error)
  }, [calculation.error, onError])

  useEffect(() => {
    if (!enabled || !focusedNodeId || calculation.snapshot.layouts[focusedNodeId]) return
    const nextNode = calculation.snapshot.nodes
      .toSorted((left, right) => left.id.localeCompare(right.id))[0]
    const frame = window.requestAnimationFrame(() => {
      if (!nextNode) {
        rootRef.current?.focus()
        return
      }

      const nextButton = Array.from(
        rootRef.current?.querySelectorAll<HTMLButtonElement>('[data-map-node-id]') ?? [],
      ).find((button) => button.dataset.mapNodeId === nextNode.id)
      nextButton?.focus()
      onHighlightCompany(nextNode.kind === 'company' ? nextNode.companyId : undefined)
    })
    return () => window.cancelAnimationFrame(frame)
  }, [calculation.snapshot, enabled, focusedNodeId, onHighlightCompany, rootRef])

  return calculation.snapshot
}

function useMapNodeKeyboard({
  collapseExpandedStack,
  expandedStack,
  nodes,
  onClearCompany,
  onHighlightCompany,
  rootRef,
}: {
  collapseExpandedStack: (stackId: string) => void
  expandedStack?: IdentityStackNode
  nodes: IdentityMapNode[]
  onClearCompany: () => void
  onHighlightCompany: (companyId?: string) => void
  rootRef: RefObject<HTMLElement | null>
}) {
  const keyboardOrder = useMemo(
    () => nodes.map(({ id }) => id).toSorted((left, right) => left.localeCompare(right)),
    [nodes],
  )
  const [rovingNodeId, setRovingNodeId] = useState<string>()
  const effectiveRovingNodeId =
    rovingNodeId && keyboardOrder.includes(rovingNodeId) ? rovingNodeId : keyboardOrder[0]

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>, node: IdentityMapNode) => {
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
          if (
            expandedStack &&
            node.kind === 'company' &&
            expandedStack.memberIds.includes(node.companyId)
          ) {
            setRovingNodeId(expandedStack.id)
            collapseExpandedStack(expandedStack.id)
          }
        }
        return
      }

      event.preventDefault()
      const currentIndex = keyboardOrder.indexOf(node.id)
      if (currentIndex < 0 || keyboardOrder.length === 0) return
      const nextIndex = (currentIndex + direction + keyboardOrder.length) % keyboardOrder.length
      const nextId = keyboardOrder[nextIndex]
      if (!nextId) return

      setRovingNodeId(nextId)
      const nextNode = nodes.find(({ id }) => id === nextId)
      onHighlightCompany(nextNode?.kind === 'company' ? nextNode.companyId : undefined)
      window.requestAnimationFrame(() => {
        const nextButton = Array.from(
          rootRef.current?.querySelectorAll<HTMLButtonElement>('[data-map-node-id]') ?? [],
        ).find((button) => button.dataset.mapNodeId === nextId)
        nextButton?.focus()
      })
    },
    [
      collapseExpandedStack,
      expandedStack,
      keyboardOrder,
      nodes,
      onClearCompany,
      onHighlightCompany,
      rootRef,
    ],
  )

  return {
    handleKeyDown,
    handleNodeFocus: setRovingNodeId,
    tabIndexFor: (nodeId: string): 0 | -1 => (nodeId === effectiveRovingNodeId ? 0 : -1),
  }
}

function useMapNodeFocusRestoration(
  rootRef: RefObject<HTMLElement | null>,
  nodes: readonly IdentityMapNode[],
): (nodeId: string) => void {
  const [pendingNodeId, setPendingNodeId] = useState<string>()

  useEffect(() => {
    if (!pendingNodeId || !nodes.some(({ id }) => id === pendingNodeId)) return
    const frame = window.requestAnimationFrame(() => {
      const button = Array.from(
        rootRef.current?.querySelectorAll<HTMLButtonElement>('[data-map-node-id]') ?? [],
      ).find((candidate) => candidate.dataset.mapNodeId === pendingNodeId)
      if (button) {
        button.focus()
        setPendingNodeId(undefined)
      }
    })
    return () => window.cancelAnimationFrame(frame)
  }, [nodes, pendingNodeId, rootRef])

  return setPendingNodeId
}

function MarkerControl({
  group,
  highlightedCompanyId,
  layout,
  onHighlightCompany,
  onKeyDown,
  onNodeFocus,
  onSelectCompany,
  node,
  selectedCompanyId,
  tabIndex,
  xCorrection = 0,
  yCorrection = 0,
}: {
  group: AnchoredCompanyWithJobs
  highlightedCompanyId?: string
  layout: MarkerLayout
  onHighlightCompany: (companyId?: string) => void
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>, node: IdentityMapNode) => void
  onNodeFocus: (nodeId: string) => void
  onSelectCompany: (companyId: string) => void
  node: Extract<IdentityMapNode, { kind: 'company' }>
  selectedCompanyId?: string
  tabIndex: 0 | -1
  xCorrection?: number
  yCorrection?: number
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
        transform: `translate3d(${layout.offsetX + xCorrection}px, ${layout.offsetY + yCorrection - MARKER_POINT_GAP}px, 0)`,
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
        onNodeFocus={onNodeFocus}
        onKeyDown={(event) => onKeyDown(event, node)}
        nodeId={node.id}
        tabIndex={tabIndex}
      />
    </div>
  )
}

function StackControl({
  expandedStack,
  groupsById,
  layout,
  node,
  onExpand,
  onKeyDown,
  onNodeFocus,
  tabIndex,
  xCorrection = 0,
  yCorrection = 0,
}: {
  expandedStack?: IdentityStackNode
  groupsById: globalThis.Map<string, AnchoredCompanyWithJobs>
  layout: MarkerLayout
  node: IdentityStackNode
  onExpand: (node: IdentityStackNode) => void
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>, node: IdentityMapNode) => void
  onNodeFocus: (nodeId: string) => void
  tabIndex: 0 | -1
  xCorrection?: number
  yCorrection?: number
}) {
  const members = node.memberIds.flatMap((companyId) => {
    const group = groupsById.get(companyId)
    return group ? [group] : []
  })
  if (members.length !== node.memberIds.length) return null

  return (
    <div
      data-marker-offset={node.id}
      data-constellation-size={layout.groupSize}
      className="transition-transform duration-150 ease-out motion-reduce:transition-none"
      style={{
        transform: `translate3d(${layout.offsetX + xCorrection}px, ${layout.offsetY + yCorrection - MARKER_POINT_GAP}px, 0)`,
      }}
    >
      <CompanyStackMarker
        nodeId={node.id}
        members={members}
        expanded={expandedStack?.id === node.id}
        tabIndex={tabIndex}
        onExpand={() => onExpand(node)}
        onNodeFocus={onNodeFocus}
        onKeyDown={(event) => onKeyDown(event, node)}
      />
    </div>
  )
}

function TestJobMap({
  hidden,
  rootRef,
  cameraRequest,
  ...props
}: MarkerSurfaceProps & { cameraRequest?: MapCameraRequest; hidden?: boolean }) {
  const mapSurfaceRef = useRef<HTMLDivElement>(null)
  const handledRevisionRef = useRef<number | undefined>(undefined)
  const [viewport, setViewport] = useState<ViewportSize>({ width: 0, height: 0 })
  const [zoomLevel, setZoomLevel] = useState(0)
  const [cameraState, setCameraState] = useState<{
    kind?: MapCameraRequest['kind']
    companyIds: string[]
  }>({ companyIds: [] })

  useEffect(() => {
    if (!cameraRequest || handledRevisionRef.current === cameraRequest.revision) return
    const availableCompanyIds = new Set(props.groups.map(({ company }) => company.id))
    const resolvedCompanyIds =
      cameraRequest.kind === 'stack'
        ? cameraRequest.companyIds.filter((companyId) => availableCompanyIds.has(companyId))
        : availableCompanyIds.has(cameraRequest.companyId)
          ? [cameraRequest.companyId]
          : []
    if (resolvedCompanyIds.length === 0) return

    setCameraState({
      kind: cameraRequest.kind,
      companyIds: resolvedCompanyIds,
    })
    setZoomLevel((current) => Math.max(current, 2))
    handledRevisionRef.current = cameraRequest.revision
  }, [cameraRequest, props.groups])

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
  const [expandedStack, setExpandedStack] = useState<IdentityStackNode>()
  const groupsById = useMemo(
    () => new globalThis.Map(props.groups.map((group) => [group.company.id, group])),
    [props.groups],
  )
  const lowZoom = zoomLevel < 2
  useEffect(() => {
    if (!lowZoom) setExpandedStack(undefined)
  }, [lowZoom])
  const markerSnapshot = useIdentityMarkerLayouts({
    enabled: true,
    expandedStack,
    groups: props.groups,
    lowZoom,
    onHighlightCompany: props.onHighlightCompany,
    project,
    rootRef,
    selectedCompanyId: props.selectedCompanyId,
    settledRevision: zoomLevel,
    viewport,
  })
  const requestNodeFocus = useMapNodeFocusRestoration(rootRef, markerSnapshot.nodes)
  const collapseExpandedStack = useCallback(
    (stackId: string) => {
      setExpandedStack(undefined)
      requestNodeFocus(stackId)
    },
    [requestNodeFocus],
  )
  const markerKeyboard = useMapNodeKeyboard({
    collapseExpandedStack,
    expandedStack,
    nodes: markerSnapshot.nodes,
    onClearCompany: props.onClearCompany,
    onHighlightCompany: props.onHighlightCompany,
    rootRef,
  })

  return (
    <div
      ref={mapSurfaceRef}
      data-testid="test-map"
      data-camera-request-revision={cameraRequest?.revision}
      data-camera-kind={cameraState.kind}
      data-camera-company-ids={cameraState.companyIds.join(',')}
      data-camera-zoom={zoomLevel}
      hidden={hidden}
      className="absolute inset-0 overflow-hidden bg-muted"
    >
      <div className="absolute top-3 right-3 z-[10000] flex flex-col gap-1">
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
        if (group.company.location.office.kind !== 'exact') return null
        const anchor = markerSnapshot.pointsByCompanyId.get(group.company.id)
        if (!anchor) return null
        const active =
          group.company.id === props.selectedCompanyId ||
          group.company.id === props.highlightedCompanyId

        return (
          <div
            key={group.company.id}
            data-test-marker-anchor={group.company.id}
            className="absolute size-0"
            style={{ left: anchor.x, top: anchor.y }}
          >
            <div className="absolute -translate-x-1/2 -translate-y-1/2">
              <CompanyLocationPoint companyId={group.company.id} active={active} />
            </div>
          </div>
        )
      })}
      {markerSnapshot.nodes.map((node) => {
        const layout = markerSnapshot.layouts[node.id]
        const baseCompanyId = node.memberIds[0]
        const basePoint = baseCompanyId
          ? markerSnapshot.pointsByCompanyId.get(baseCompanyId)
          : undefined
        if (!layout || !baseCompanyId || !basePoint) return null
        const xCorrection = node.x - basePoint.x
        const yCorrection = node.y - basePoint.y
        const companyGroup =
          node.kind === 'company' ? groupsById.get(node.companyId) : undefined

        return (
          <div
            key={node.id}
            data-test-node-anchor={node.id}
            className="absolute size-0"
            style={{ left: basePoint.x, top: basePoint.y }}
          >
            <div className="absolute -translate-x-1/2 -translate-y-full">
              {node.kind === 'company' ? (
                companyGroup ? (
                  <MarkerControl
                    node={node}
                    group={companyGroup}
                    highlightedCompanyId={props.highlightedCompanyId}
                    layout={layout}
                    onHighlightCompany={props.onHighlightCompany}
                    onKeyDown={markerKeyboard.handleKeyDown}
                    onNodeFocus={markerKeyboard.handleNodeFocus}
                    onSelectCompany={props.onSelectCompany}
                    selectedCompanyId={props.selectedCompanyId}
                    tabIndex={markerKeyboard.tabIndexFor(node.id)}
                    xCorrection={xCorrection}
                    yCorrection={yCorrection}
                  />
                ) : null
              ) : (
                <StackControl
                  node={node}
                  groupsById={groupsById}
                  layout={layout}
                  expandedStack={expandedStack}
                  onExpand={setExpandedStack}
                  onKeyDown={markerKeyboard.handleKeyDown}
                  onNodeFocus={markerKeyboard.handleNodeFocus}
                  tabIndex={markerKeyboard.tabIndexFor(node.id)}
                  xCorrection={xCorrection}
                  yCorrection={yCorrection}
                />
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}

function TestStreetView({ group }: { group: AnchoredCompanyWithJobs }) {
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
        <p className="mt-3 font-mono text-[10px] tracking-wide uppercase text-muted-foreground">
          Deterministic test mode
        </p>
      </div>
    </div>
  )
}

function GoogleMarkerLayer({
  adapter,
  onMapError,
  rootRef,
  settledRevision,
  ...props
}: MarkerSurfaceProps & {
  adapter: JobMapGoogleAdapter
  onMapError: (error: Error) => void
  settledRevision: number
}) {
  const { Marker, useViewport } = adapter
  const map = useViewport()
  const [overlay, setOverlay] = useState<GoogleProjectionOverlay>()
  const [projectionRevision, setProjectionRevision] = useState(0)

  useEffect(() => {
    if (!map) return

    try {
      let active = true
      const nextOverlay = map.createProjectionOverlay(() => {
        if (active) setProjectionRevision((revision) => revision + 1)
      })
      setOverlay(nextOverlay)
      return () => {
        active = false
        nextOverlay.detach()
      }
    } catch (error) {
      onMapError(error instanceof Error ? error : new Error('Google map projection failed.'))
    }
  }, [map, onMapError])

  const [viewport, setViewport] = useState<ViewportSize>({ width: 0, height: 0 })
  const measureViewport = useCallback(() => {
    if (!map) return
    const nextViewport = map.getSize()
    setViewport((current) =>
      current.width === nextViewport.width && current.height === nextViewport.height
        ? current
        : nextViewport,
    )
  }, [map])

  useEffect(() => {
    if (!map) return

    measureViewport()
    return map.subscribeToResize(measureViewport)
  }, [map, measureViewport])
  const project = useCallback(
    (position: LatLngLiteral) => overlay?.project(position),
    [overlay],
  )
  const [expandedStack, setExpandedStack] = useState<IdentityStackNode>()
  const groupsById = useMemo(
    () => new globalThis.Map(props.groups.map((group) => [group.company.id, group])),
    [props.groups],
  )
  const lowZoom = (map?.getZoom() ?? DEFAULT_MAP_ZOOM) < LOW_ZOOM_THRESHOLD
  useEffect(() => {
    if (!lowZoom) setExpandedStack(undefined)
  }, [lowZoom])
  const markerSnapshot = useIdentityMarkerLayouts({
    enabled: settledRevision > 0 && Boolean(overlay),
    expandedStack,
    groups: props.groups,
    lowZoom,
    onError: onMapError,
    onHighlightCompany: props.onHighlightCompany,
    project,
    rootRef,
    selectedCompanyId: props.selectedCompanyId,
    settledRevision: settledRevision + projectionRevision,
    viewport,
  })
  const requestNodeFocus = useMapNodeFocusRestoration(rootRef, markerSnapshot.nodes)
  const collapseExpandedStack = useCallback(
    (stackId: string) => {
      setExpandedStack(undefined)
      requestNodeFocus(stackId)
    },
    [requestNodeFocus],
  )
  const markerKeyboard = useMapNodeKeyboard({
    collapseExpandedStack,
    expandedStack,
    nodes: markerSnapshot.nodes,
    onClearCompany: props.onClearCompany,
    onHighlightCompany: props.onHighlightCompany,
    rootRef,
  })
  const exactMarkers = props.groups.map((group) => {
    if (group.company.location.office.kind !== 'exact') return null
    if (!markerSnapshot.pointsByCompanyId.has(group.company.id)) return null
    const selected = group.company.id === props.selectedCompanyId
    const highlighted = group.company.id === props.highlightedCompanyId

    return (
      <Marker
        key={`point:${group.company.id}`}
        position={markerPosition(group)}
        anchor="center"
        zIndex={5}
      >
        <CompanyLocationPoint
          companyId={group.company.id}
          active={selected || highlighted}
        />
      </Marker>
    )
  })
  const identityMarkers = markerSnapshot.nodes.map((node) => {
    const layout = markerSnapshot.layouts[node.id]
    const baseCompanyId = node.memberIds[0]
    const baseGroup = baseCompanyId ? groupsById.get(baseCompanyId) : undefined
    const basePoint = baseCompanyId
      ? markerSnapshot.pointsByCompanyId.get(baseCompanyId)
      : undefined
    if (!layout || !baseGroup || !basePoint) return null
    const xCorrection = node.x - basePoint.x
    const yCorrection = node.y - basePoint.y
    const selected = node.kind === 'company' && node.companyId === props.selectedCompanyId
    const highlighted =
      node.kind === 'company' && node.companyId === props.highlightedCompanyId
    const companyGroup =
      node.kind === 'company' ? groupsById.get(node.companyId) : undefined

    return (
      <Marker
        key={node.id}
        position={markerPosition(baseGroup)}
        anchor="bottom"
        zIndex={selected ? 40 : highlighted ? 30 : node.kind === 'stack' ? 20 : 10}
      >
        {node.kind === 'company' ? (
          companyGroup ? (
            <MarkerControl
              node={node}
              group={companyGroup}
              highlightedCompanyId={props.highlightedCompanyId}
              layout={layout}
              onHighlightCompany={props.onHighlightCompany}
              onKeyDown={markerKeyboard.handleKeyDown}
              onNodeFocus={markerKeyboard.handleNodeFocus}
              onSelectCompany={props.onSelectCompany}
              selectedCompanyId={props.selectedCompanyId}
              tabIndex={markerKeyboard.tabIndexFor(node.id)}
              xCorrection={xCorrection}
              yCorrection={yCorrection}
            />
          ) : null
        ) : (
          <StackControl
            node={node}
            groupsById={groupsById}
            layout={layout}
            expandedStack={expandedStack}
            onExpand={setExpandedStack}
            onKeyDown={markerKeyboard.handleKeyDown}
            onNodeFocus={markerKeyboard.handleNodeFocus}
            tabIndex={markerKeyboard.tabIndexFor(node.id)}
            xCorrection={xCorrection}
            yCorrection={yCorrection}
          />
        )}
      </Marker>
    )
  })

  return <>{exactMarkers}{identityMarkers}</>
}

function GoogleJobMap({
  adapter,
  cameraRequest,
  mapId,
  onStreetViewError,
  rootRef,
  streetViewActive,
  streetViewGroup,
  ...props
}: MarkerSurfaceProps & {
  adapter: JobMapGoogleAdapter
  cameraRequest?: MapCameraRequest
  mapId: string
  onStreetViewError: (error?: Error) => void
  streetViewActive: boolean
  streetViewGroup?: AnchoredCompanyWithJobs
}) {
  const {
    CameraController,
    MapCanvas,
    StreetViewController: GoogleStreetViewController,
  } = adapter
  const [settledRevision, setSettledRevision] = useState(0)
  const [mapError, setMapError] = useState<Error>()
  const handleMapError = useCallback((error: Error) => setMapError(error), [])

  return (
    <>
      <MapCanvas
        reuseMaps
        mapId={mapId}
        colorScheme="light"
        renderingType="vector"
        onIdle={() => setSettledRevision((revision) => revision + 1)}
      >
        <CameraController groups={props.groups} request={cameraRequest} />
        <GoogleMarkerLayer
          {...props}
          adapter={adapter}
          rootRef={rootRef}
          settledRevision={settledRevision}
          onMapError={handleMapError}
        />
        <GoogleStreetViewController
          active={streetViewActive}
          companyId={streetViewGroup?.company.id}
          officePosition={streetViewGroup ? markerPosition(streetViewGroup) : undefined}
          onError={onStreetViewError}
        />
      </MapCanvas>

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

export function JobMap({ googleAdapter = productionGoogleAdapter, ...props }: JobMapProps) {
  const runtime = useMapRuntime()
  const { cameraRequest, mode, streetViewCompanyId } = useOfficeViewState()
  const { openStreetView, showMap } = useOfficeViewActions()
  const rootRef = useRef<HTMLElement>(null)
  const mapModeButtonRef = useRef<HTMLButtonElement>(null)
  const [streetViewError, setStreetViewError] = useState<Error>()
  const selectedGroup = props.groups.find(
    ({ company }) => company.id === props.selectedCompanyId,
  )
  const detailGroup = props.groups.find(({ company }) => company.id === props.detailCompanyId)
  const streetViewGroup = props.groups.find(
    ({ company }) => company.id === streetViewCompanyId,
  )
  const requestedStreetViewGroup =
    mode === 'street-view' ? streetViewGroup : (detailGroup ?? selectedGroup)
  const streetViewControlGroup =
    requestedStreetViewGroup?.company.location.office.kind === 'exact'
      ? requestedStreetViewGroup
      : undefined
  const streetViewActive = mode === 'street-view' && Boolean(streetViewControlGroup)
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
  const showStreetView = useCallback(() => {
    if (!streetViewControlGroup || runtime.status === 'error') return
    setStreetViewError(undefined)
    openStreetView(streetViewControlGroup.company.id)
  }, [openStreetView, runtime.status, streetViewControlGroup])

  useEffect(() => {
    if (mode === 'map') setStreetViewError(undefined)
  }, [mode])

  useEffect(() => {
    if (mode === 'street-view' && !streetViewControlGroup) showMapAndFocus()
  }, [mode, showMapAndFocus, streetViewControlGroup])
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
        import.meta.env.DEV ? (
          <>
            <TestJobMap
              {...props}
              rootRef={rootRef}
              cameraRequest={cameraRequest}
              hidden={streetViewActive}
            />
            {streetViewActive && streetViewGroup ? (
              <TestStreetView group={streetViewGroup} />
            ) : null}
          </>
        ) : (
          <MapError message="Test map mode is unavailable in production builds" />
        )
      ) : (
        <GoogleJobMap
          {...props}
          adapter={googleAdapter}
          cameraRequest={cameraRequest}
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

      {props.showViewModeControl ? (
        <MapViewModeControl
          mode={mode}
          mapButtonRef={mapModeButtonRef}
          streetViewDescription={streetViewDescription}
          streetViewDisabled={streetViewDisabled}
          onShowMap={showMap}
          onShowStreetView={showStreetView}
        />
      ) : null}
    </section>
  )
}
