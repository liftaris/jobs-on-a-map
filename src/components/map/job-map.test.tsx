import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps, ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { AnchoredCompany, AnchoredCompanyWithJobs, Job } from '@/data/types'
import type { MapRuntimeContextValue } from './map-runtime-context'

const googleMockState = vi.hoisted(() => {
  const panTo = vi.fn()
  const moveCamera = vi.fn()
  const mapDiv = { clientWidth: 800, clientHeight: 600 }
  return {
    runtime: { status: 'ready', testMode: true } as MapRuntimeContextValue,
    mapProps: undefined as
      | {
          children?: ReactNode
          colorScheme?: string
          mapId?: string
          onIdle?: () => void
          reuseMaps?: boolean
        }
      | undefined,
    mapRenderCount: 0,
    advancedMarkerProps: [] as Array<{
      children?: ReactNode
      clickable?: boolean
      onClick?: () => void
      onKeyDown?: () => void
      onKeyUp?: () => void
      position: { lat: number; lng: number }
      zIndex?: number
    }>,
    hideEasternMarkers: false,
    mapDiv,
    resizeCallbacks: [] as ResizeObserverCallback[],
    panTo,
    moveCamera,
    zoom: 13,
    map: {
      getDiv: () => mapDiv,
      getZoom: () => googleMockState.zoom,
      panTo,
      moveCamera,
    },
    streetViewControllerProps: undefined as
      | {
          active: boolean
          companyId?: string
          officePosition?: { lat: number; lng: number }
          onError: (error?: Error) => void
        }
      | undefined,
    detachOverlay: vi.fn(),
  }
})

vi.mock('./map-runtime-context', () => ({
  useMapRuntime: () => googleMockState.runtime,
}))

vi.mock('./google-projection-overlay', () => ({
  createGoogleProjectionOverlay: vi.fn(() => ({
    project: ({ lat, lng }: { lat: number; lng: number }) => ({
      x: googleMockState.hideEasternMarkers && lng > -73.985 ? 1_200 : (lng + 74.1) * 4_000,
      y: (40.9 - lat) * 2_500,
    }),
    detach: googleMockState.detachOverlay,
  })),
}))

vi.mock('./street-view-controller', () => ({
  StreetViewController: (props: NonNullable<typeof googleMockState.streetViewControllerProps>) => {
    googleMockState.streetViewControllerProps = props
    return null
  },
}))

vi.mock('@vis.gl/react-google-maps', () => ({
  AdvancedMarkerAnchorPoint: { BOTTOM: 'BOTTOM', CENTER: 'CENTER' },
  ColorScheme: { LIGHT: 'LIGHT' },
  RenderingType: { VECTOR: 'VECTOR' },
  Map: (props: {
    children?: ReactNode
    colorScheme?: string
    mapId?: string
    onIdle?: () => void
    reuseMaps?: boolean
  }) => {
    googleMockState.mapProps = props
    googleMockState.mapRenderCount += 1
    return <div data-testid="google-map">{props.children}</div>
  },
  AdvancedMarker: (props: {
    children?: ReactNode
    clickable?: boolean
    onClick?: () => void
    onKeyDown?: () => void
    onKeyUp?: () => void
    position: { lat: number; lng: number }
    zIndex?: number
  }) => {
    googleMockState.advancedMarkerProps.push({
      children: props.children,
      clickable: props.clickable,
      onClick: props.onClick,
      onKeyDown: props.onKeyDown,
      onKeyUp: props.onKeyUp,
      position: props.position,
      zIndex: props.zIndex,
    })
    return (
      <div
        data-testid="advanced-marker"
        data-position={`${props.position.lat},${props.position.lng}`}
        style={{ zIndex: props.zIndex }}
      >
        {props.children}
      </div>
    )
  },
  useMap: () => googleMockState.map,
}))

import { JobMap } from './job-map'
import { OfficeViewProvider, useOfficeViewActions } from './office-view-context'

function ExternalStreetViewControl() {
  const { openStreetView } = useOfficeViewActions()
  return (
    <button type="button" onClick={() => openStreetView('acme')}>
      Open Acme externally
    </button>
  )
}

function ExternalCameraControls() {
  const { focusOffice, focusStack, zoomToOffice } = useOfficeViewActions()
  return (
    <>
      <button type="button" onClick={() => focusOffice('acme')}>
        Focus Acme office
      </button>
      <button type="button" onClick={() => focusStack(['beta', 'acme'])}>
        Focus company stack
      </button>
      <button type="button" onClick={() => zoomToOffice('beta')}>
        Zoom Beta in 3D
      </button>
    </>
  )
}

function ExternalPendingCameraControls() {
  const { focusOffice, focusStack } = useOfficeViewActions()
  return (
    <>
      <button type="button" onClick={() => focusOffice('beta')}>
        Focus missing Beta office
      </button>
      <button type="button" onClick={() => focusStack(['missing', 'beta'])}>
        Focus unresolved company stack
      </button>
    </>
  )
}

function makeJob(id: string, companyId: string): Job {
  return {
    id,
    companyId,
    title: `Engineer ${id}`,
    locationLabel: 'New York, NY',
    workplaceType: 'hybrid',
    source: 'company',
    sourceUrl: `https://example.com/jobs/${id}`,
    capturedAt: '2026-08-02',
  }
}

function makeGroup(
  id: string,
  name: string,
  coordinates = [-73.987, 40.747],
): AnchoredCompanyWithJobs {
  const company: AnchoredCompany = {
    id,
    name,
    domain: `${id}.example`,
    logoPath: `/logos/${id}.png`,
    location: {
      state: 'anchored',
      office: {
        kind: 'exact',
        confidence: 'verified',
        label: 'Manhattan office',
        address: '123 Broadway, New York, NY',
        borough: 'manhattan',
        longitude: coordinates[0] as number,
        latitude: coordinates[1] as number,
        evidenceDate: '2026-08-07',
      },
    },
  }

  return {
    company,
    jobs: [makeJob(`${id}-1`, id), makeJob(`${id}-2`, id)],
  }
}

const defaultProps: ComponentProps<typeof JobMap> = {
  groups: [makeGroup('acme', 'Acme Labs')],
  onSelectCompany: vi.fn(),
  onClearCompany: vi.fn(),
  onHighlightCompany: vi.fn(),
}

async function settleGoogleMap() {
  await act(async () => {
    googleMockState.mapProps?.onIdle?.()
  })
}

beforeEach(() => {
  googleMockState.runtime = { status: 'ready', testMode: true }
  googleMockState.mapProps = undefined
  googleMockState.mapRenderCount = 0
  googleMockState.advancedMarkerProps = []
  googleMockState.hideEasternMarkers = false
  googleMockState.mapDiv.clientWidth = 800
  googleMockState.mapDiv.clientHeight = 600
  googleMockState.zoom = 13
  googleMockState.resizeCallbacks = []
  googleMockState.panTo.mockClear()
  googleMockState.moveCamera.mockClear()
  googleMockState.streetViewControllerProps = undefined
  googleMockState.detachOverlay.mockClear()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: ResizeObserverCallback) {
        googleMockState.resizeCallbacks.push(callback)
      }

      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('JobMap', () => {
  it('renders a deterministic zero-network test map with accessible markers and no legend', async () => {
    render(<JobMap {...defaultProps} />)

    expect(screen.getByTestId('test-map')).toBeInTheDocument()
    expect(screen.queryByTestId('google-map')).not.toBeInTheDocument()
    expect(googleMockState.mapRenderCount).toBe(0)
    expect(
      await screen.findByRole('button', {
        name: 'Acme Labs, 2 open jobs, 123 Broadway, New York, NY',
      }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('complementary', { name: 'Map legend' })).not.toBeInTheDocument()
    expect(screen.queryByText('Marker key')).not.toBeInTheDocument()
  })

  it('mirrors office, stack, and zoom-3d camera requests in the deterministic adapter', async () => {
    const user = userEvent.setup()
    render(
      <OfficeViewProvider>
        <ExternalCameraControls />
        <JobMap
          {...defaultProps}
          groups={[makeGroup('acme', 'Acme Labs'), makeGroup('beta', 'Beta Systems')]}
        />
      </OfficeViewProvider>,
    )
    const map = screen.getByTestId('test-map')
    const stackName = /Company stack: Acme Labs, 2 open jobs; Beta Systems, 2 open jobs/

    expect(await screen.findByRole('button', { name: stackName })).toBeInTheDocument()
    expect(document.querySelector('[data-company-marker-id]')).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Focus Acme office' }))
    await waitFor(() => {
      expect(map).toHaveAttribute('data-camera-kind', 'office')
      expect(map).toHaveAttribute('data-camera-company-ids', 'acme')
      expect(map).toHaveAttribute('data-camera-zoom', '2')
      expect(screen.queryByRole('button', { name: stackName })).toBeNull()
      expect(document.querySelector('[data-company-marker-id="acme"]')).not.toBeNull()
      expect(document.querySelector('[data-company-marker-id="beta"]')).not.toBeNull()
    })

    await user.click(screen.getByRole('button', { name: 'Zoom out' }))
    await user.click(screen.getByRole('button', { name: 'Zoom out' }))
    expect(map).toHaveAttribute('data-camera-zoom', '0')
    expect(await screen.findByRole('button', { name: stackName })).toBeInTheDocument()
    expect(document.querySelector('[data-company-marker-id]')).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Focus company stack' }))
    await waitFor(() => {
      expect(map).toHaveAttribute('data-camera-kind', 'stack')
      expect(map).toHaveAttribute('data-camera-company-ids', 'beta,acme')
      expect(map).toHaveAttribute('data-camera-zoom', '2')
      expect(screen.queryByRole('button', { name: stackName })).toBeNull()
      expect(document.querySelector('[data-company-marker-id="acme"]')).not.toBeNull()
      expect(document.querySelector('[data-company-marker-id="beta"]')).not.toBeNull()
    })

    await user.click(screen.getByRole('button', { name: 'Zoom out' }))
    await user.click(screen.getByRole('button', { name: 'Zoom out' }))
    await user.click(screen.getByRole('button', { name: 'Zoom Beta in 3D' }))
    await waitFor(() => {
      expect(map).toHaveAttribute('data-camera-kind', 'zoom-3d')
      expect(map).toHaveAttribute('data-camera-company-ids', 'beta')
      expect(map).toHaveAttribute('data-camera-zoom', '2')
    })
  })

  it('keeps a missing office request pending until its group is available', async () => {
    const user = userEvent.setup()
    const renderMap = (groups: AnchoredCompanyWithJobs[]) => (
      <OfficeViewProvider>
        <ExternalPendingCameraControls />
        <JobMap {...defaultProps} groups={groups} />
      </OfficeViewProvider>
    )
    const { rerender } = render(renderMap([makeGroup('acme', 'Acme Labs')]))
    const map = screen.getByTestId('test-map')

    await user.click(screen.getByRole('button', { name: 'Focus missing Beta office' }))

    expect(map).not.toHaveAttribute('data-camera-kind')
    expect(map).toHaveAttribute('data-camera-company-ids', '')
    expect(map).toHaveAttribute('data-camera-zoom', '0')

    rerender(
      renderMap([makeGroup('acme', 'Acme Labs'), makeGroup('beta', 'Beta Systems')]),
    )

    await waitFor(() => {
      expect(map).toHaveAttribute('data-camera-kind', 'office')
      expect(map).toHaveAttribute('data-camera-company-ids', 'beta')
      expect(map).toHaveAttribute('data-camera-zoom', '2')
    })
  })

  it('keeps a zero-resolution stack pending and records only resolved IDs', async () => {
    const user = userEvent.setup()
    const renderMap = (groups: AnchoredCompanyWithJobs[]) => (
      <OfficeViewProvider>
        <ExternalPendingCameraControls />
        <JobMap {...defaultProps} groups={groups} />
      </OfficeViewProvider>
    )
    const { rerender } = render(renderMap([makeGroup('acme', 'Acme Labs')]))
    const map = screen.getByTestId('test-map')

    await user.click(screen.getByRole('button', { name: 'Focus unresolved company stack' }))

    expect(map).not.toHaveAttribute('data-camera-kind')
    expect(map).toHaveAttribute('data-camera-company-ids', '')
    expect(map).toHaveAttribute('data-camera-zoom', '0')

    rerender(
      renderMap([makeGroup('acme', 'Acme Labs'), makeGroup('beta', 'Beta Systems')]),
    )

    await waitFor(() => {
      expect(map).toHaveAttribute('data-camera-kind', 'stack')
      expect(map).toHaveAttribute('data-camera-company-ids', 'beta')
      expect(map).toHaveAttribute('data-camera-zoom', '2')
    })
  })

  it('keeps exact office points visible across all five borough map bounds', async () => {
    render(
      <JobMap
        {...defaultProps}
        groups={[
          makeGroup('manhattan', 'Manhattan Co', [-73.99, 40.75]),
          makeGroup('brooklyn', 'Brooklyn Co', [-73.95, 40.65]),
          makeGroup('queens', 'Queens Co', [-73.82, 40.73]),
          makeGroup('bronx', 'Bronx Co', [-73.88, 40.85]),
          makeGroup('staten-island', 'Staten Island Co', [-74.15, 40.58]),
        ]}
      />,
    )

    await waitFor(() => {
      for (const companyId of ['manhattan', 'brooklyn', 'queens', 'bronx', 'staten-island']) {
        expect(document.querySelector(`[data-company-location-point="${companyId}"]`)).not.toBeNull()
      }
    })
  })

  it('omits the exact point for a centroid anchor while keeping its identity marker', async () => {
    const exact = makeGroup('exact-company', 'Exact Company')
    const centroid = makeGroup('centroid-company', 'Centroid Company')
    centroid.company.location.office = {
      kind: 'borough-centroid',
      confidence: 'borough',
      label: 'Brooklyn',
      address: null,
      borough: 'brooklyn',
      latitude: 40.6782,
      longitude: -73.9442,
      evidenceDate: '2026-08-07',
    }

    render(<JobMap {...defaultProps} groups={[exact, centroid]} />)

    await screen.findByRole('button', { name: /Centroid Company, 2 open jobs, Brooklyn/ })
    expect(document.querySelector('[data-company-location-point="exact-company"]')).not.toBeNull()
    expect(document.querySelector('[data-company-location-point="centroid-company"]')).toBeNull()
  })

  it('switches the zero-network surface with the detail-only mode toggle', async () => {
    const user = userEvent.setup()
    render(
      <OfficeViewProvider>
        <JobMap
          {...defaultProps}
          detailCompanyId="acme"
          selectedCompanyId="acme"
          showViewModeControl
        />
      </OfficeViewProvider>,
    )

    expect(screen.getByRole('group', { name: 'Map view mode' })).toBeInTheDocument()
    const mapButton = screen.getByRole('button', { name: 'Map' })
    const streetViewButton = screen.getByRole('button', { name: 'Street View' })
    expect(mapButton).toHaveAttribute('aria-pressed', 'true')
    expect(streetViewButton).toHaveAttribute('aria-pressed', 'false')

    streetViewButton.focus()
    await user.click(streetViewButton)

    expect(screen.queryByTestId('test-map')).not.toBeInTheDocument()
    expect(screen.getByTestId('test-street-view')).toHaveTextContent(
      'Street View preview for Acme Labs',
    )
    expect(streetViewButton).toHaveAttribute('aria-pressed', 'true')
    expect(streetViewButton).toHaveFocus()

    await user.click(mapButton)
    expect(screen.getByTestId('test-map')).toBeInTheDocument()
    expect(screen.queryByTestId('test-street-view')).not.toBeInTheDocument()
    expect(mapButton).toHaveAttribute('aria-pressed', 'true')
  })

  it('disables Street View actionably until a visible company is selected', () => {
    render(
      <OfficeViewProvider>
        <JobMap {...defaultProps} showViewModeControl />
      </OfficeViewProvider>,
    )

    expect(screen.getByRole('button', { name: 'Street View' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Street View' })).toHaveAttribute(
      'title',
      'Select a company to open Street View',
    )
  })

  it('keeps the active context company authoritative after external activation', async () => {
    const user = userEvent.setup()
    render(
      <OfficeViewProvider>
        <ExternalStreetViewControl />
        <JobMap {...defaultProps} showViewModeControl />
      </OfficeViewProvider>,
    )

    await user.click(screen.getByRole('button', { name: 'Open Acme externally' }))

    const streetViewButton = screen.getByRole('button', { name: 'Street View' })
    expect(screen.getByTestId('test-street-view')).toBeInTheDocument()
    expect(streetViewButton).toBeEnabled()
    expect(streetViewButton).toHaveAttribute('aria-pressed', 'true')
    expect(streetViewButton).toHaveAttribute('title', 'Open Street View for Acme Labs')
  })

  it('returns to the map and moves focus when the Street View company is filtered out', async () => {
    const user = userEvent.setup()
    const { rerender } = render(
      <OfficeViewProvider>
        <JobMap {...defaultProps} selectedCompanyId="acme" showViewModeControl />
      </OfficeViewProvider>,
    )

    await user.click(screen.getByRole('button', { name: 'Street View' }))
    expect(screen.getByTestId('test-street-view')).toBeInTheDocument()

    rerender(
      <OfficeViewProvider>
        <JobMap {...defaultProps} groups={[]} showViewModeControl />
      </OfficeViewProvider>,
    )

    const mapButton = screen.getByRole('button', { name: 'Map' })
    await waitFor(() => {
      expect(screen.getByTestId('test-map')).toBeInTheDocument()
      expect(mapButton).toHaveAttribute('aria-pressed', 'true')
      expect(mapButton).toHaveFocus()
    })
  })

  it('connects production Street View to the existing map and keeps raw errors local', async () => {
    googleMockState.runtime = { status: 'ready', testMode: false, mapId: 'jobs-map-id' }
    const user = userEvent.setup()
    render(
      <OfficeViewProvider>
        <JobMap {...defaultProps} selectedCompanyId="acme" showViewModeControl />
      </OfficeViewProvider>,
    )

    await user.click(screen.getByRole('button', { name: 'Street View' }))

    await waitFor(() => {
      expect(googleMockState.streetViewControllerProps).toMatchObject({
        active: true,
        companyId: 'acme',
        officePosition: { lat: 40.747, lng: -73.987 },
      })
    })
    expect(screen.getAllByTestId('google-map')).toHaveLength(1)

    await act(async () => {
      googleMockState.streetViewControllerProps?.onError(new Error('ZERO_RESULTS'))
    })
    expect(screen.getByRole('alert')).toHaveTextContent('Street View unavailable')
    expect(screen.getByRole('alert')).toHaveTextContent('ZERO_RESULTS')

    await user.click(screen.getByRole('button', { name: 'Return to map' }))
    await waitFor(() => {
      expect(googleMockState.streetViewControllerProps?.active).toBe(false)
      expect(screen.getByRole('button', { name: 'Map' })).toHaveFocus()
    })
    expect(screen.getAllByTestId('google-map')).toHaveLength(1)
  })

  it('stacks low-zoom co-tenants, expands every identity, and restores focus on Escape', async () => {
    const user = userEvent.setup()
    render(
      <JobMap
        {...defaultProps}
        groups={[makeGroup('acme', 'Acme Labs'), makeGroup('beta', 'Beta Systems')]}
      />,
    )

    const stack = await screen.findByRole('button', {
      name: /Company stack: Acme Labs, 2 open jobs; Beta Systems, 2 open jobs/,
    })
    expect(stack).toHaveAttribute('tabindex', '0')
    expect(document.querySelectorAll('[data-company-location-point]')).toHaveLength(2)
    await user.click(stack)

    const acme = await screen.findByRole('button', { name: /Acme Labs, 2 open jobs/ })
    const beta = await screen.findByRole('button', { name: /Beta Systems, 2 open jobs/ })
    await waitFor(() => {
      const offsets = Array.from(document.querySelectorAll('[data-marker-offset]')).map((element) =>
        element.getAttribute('style'),
      )
      expect(offsets).toHaveLength(2)
      expect(new Set(offsets).size).toBe(2)
    })

    for (const marker of document.querySelectorAll('[data-marker-offset]')) {
      expect(marker).toHaveAttribute('data-constellation-size', '2')
    }
    acme.focus()
    fireEvent.keyDown(acme, { key: 'Escape' })
    await waitFor(() => expect(screen.getByRole('button', { name: /Company stack:/ })).toHaveFocus())
    expect(document.querySelector('[data-company-marker-id="beta"]')).toBeNull()
    expect(beta).not.toBeInTheDocument()
  })

  it('renders and arrow-navigates only test markers inside the settled viewport', async () => {
    const user = userEvent.setup()
    const onHighlightCompany = vi.fn()
    render(
      <JobMap
        {...defaultProps}
        groups={[
          makeGroup('acme', 'Acme Labs'),
          makeGroup('beta', 'Beta Systems', [-73.98, 40.747]),
          makeGroup('gamma', 'Gamma Group', [-73.5, 40.747]),
        ]}
        onHighlightCompany={onHighlightCompany}
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Zoom in' }))
    await user.click(screen.getByRole('button', { name: 'Zoom in' }))

    const acme = await screen.findByRole('button', { name: /Acme Labs, 2 open jobs/ })
    const beta = await screen.findByRole('button', { name: /Beta Systems, 2 open jobs/ })
    expect(screen.queryByRole('button', { name: /Gamma Group, 2 open jobs/ })).toBeNull()
    expect(acme).toHaveAttribute('tabindex', '0')
    expect(beta).toHaveAttribute('tabindex', '-1')

    acme.focus()
    fireEvent.keyDown(acme, { key: 'ArrowRight' })

    await waitFor(() => expect(beta).toHaveFocus())
    expect(onHighlightCompany).toHaveBeenLastCalledWith('beta')
  })

  it('uses Google Map, mapId, AdvancedMarker, and settled projection in production', async () => {
    googleMockState.runtime = {
      status: 'ready',
      testMode: false,
      mapId: 'jobs-map-id',
    }
    render(<JobMap {...defaultProps} />)

    expect(screen.getByTestId('google-map')).toBeInTheDocument()
    expect(googleMockState.mapProps?.mapId).toBe('jobs-map-id')
    expect(googleMockState.mapProps?.reuseMaps).toBe(true)
    expect(googleMockState.mapProps?.colorScheme).toBe('LIGHT')
    expect(screen.queryByRole('button', { name: /Acme Labs/ })).toBeNull()

    await settleGoogleMap()

    expect(await screen.findByRole('button', { name: /Acme Labs, 2 open jobs/ })).toBeVisible()
    for (const marker of screen.getAllByTestId('advanced-marker')) {
      expect(marker).toHaveAttribute('data-position', '40.747,-73.987')
    }
  })

  it('keeps CompanyMarker as the sole pointer and focus target inside AdvancedMarker', async () => {
    googleMockState.runtime = { status: 'ready', testMode: false, mapId: 'jobs-map-id' }
    render(<JobMap {...defaultProps} />)

    await settleGoogleMap()

    const marker = await screen.findByRole('button', { name: /Acme Labs, 2 open jobs/ })
    expect(marker).toHaveClass('pointer-events-auto')
    expect(screen.getAllByRole('button', { name: /Acme Labs/ })).toHaveLength(1)
    expect(googleMockState.advancedMarkerProps.length).toBeGreaterThanOrEqual(2)
    for (const markerProps of googleMockState.advancedMarkerProps) {
      expect(markerProps.clickable).toBeUndefined()
      expect(markerProps.onClick).toBeUndefined()
      expect(markerProps.onKeyDown).toBeUndefined()
      expect(markerProps.onKeyUp).toBeUndefined()
    }
  })

  it('invalidates production marker layout when the map div resizes without another idle', async () => {
    googleMockState.runtime = { status: 'ready', testMode: false, mapId: 'jobs-map-id' }
    render(
      <JobMap
        {...defaultProps}
        groups={[
          makeGroup('acme', 'Acme Labs'),
          makeGroup('edge', 'Edge Works', [-73.92, 40.747]),
        ]}
      />,
    )
    await settleGoogleMap()

    expect(await screen.findByRole('button', { name: /Edge Works/ })).toBeVisible()
    expect(googleMockState.resizeCallbacks).not.toHaveLength(0)

    googleMockState.mapDiv.clientWidth = 600
    await act(async () => {
      for (const callback of googleMockState.resizeCallbacks) {
        callback([], {} as ResizeObserver)
      }
    })

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /Edge Works/ })).not.toBeInTheDocument()
    })
    expect(screen.getByRole('button', { name: /Acme Labs/ })).toBeVisible()
  })

  it('moves marker focus deterministically when a settled camera hides it', async () => {
    googleMockState.runtime = { status: 'ready', testMode: false, mapId: 'jobs-map-id' }
    const onHighlightCompany = vi.fn()
    render(
      <JobMap
        {...defaultProps}
        groups={[
          makeGroup('acme', 'Acme Labs'),
          makeGroup('beta', 'Beta Systems', [-73.98, 40.747]),
        ]}
        onHighlightCompany={onHighlightCompany}
      />,
    )
    await settleGoogleMap()

    const beta = await screen.findByRole('button', { name: /Beta Systems/ })
    beta.focus()
    googleMockState.hideEasternMarkers = true
    await settleGoogleMap()

    await waitFor(() => expect(screen.getByRole('button', { name: /Acme Labs/ })).toHaveFocus())
    expect(screen.queryByRole('button', { name: /Beta Systems/ })).toBeNull()
    expect(onHighlightCompany).toHaveBeenLastCalledWith('acme')
  })


  it('clears company focus when Escape is pressed on a marker', async () => {
    const onClearCompany = vi.fn()
    const onHighlightCompany = vi.fn()
    render(
      <JobMap
        {...defaultProps}
        selectedCompanyId="acme"
        onClearCompany={onClearCompany}
        onHighlightCompany={onHighlightCompany}
      />,
    )

    const marker = await screen.findByRole('button', { name: /Acme Labs, 2 open jobs/ })
    fireEvent.keyDown(marker, { key: 'Escape' })

    expect(onHighlightCompany).toHaveBeenCalledWith(undefined)
    expect(onClearCompany).toHaveBeenCalledOnce()
  })

  it('uses MapError for runtime failures while preserving the map region', () => {
    googleMockState.runtime = {
      status: 'error',
      testMode: false,
      error: new Error('VITE_GOOGLE_MAPS_API_KEY is required to load Google Maps.'),
    }

    render(<JobMap {...defaultProps} />)

    expect(screen.getByRole('region', { name: 'Job locations map' })).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('Map unavailable')
    expect(screen.getByRole('alert')).toHaveTextContent('The job results are still available')
    expect(screen.queryByTestId('google-map')).not.toBeInTheDocument()
  })
})
