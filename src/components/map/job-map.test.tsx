import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps, ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Company, CompanyWithJobs, Job } from '@/data/types'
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
    map: {
      getDiv: () => mapDiv,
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
  ColorScheme: { LIGHT: 'LIGHT' },
  Map: (props: {
    children?: ReactNode
    colorScheme?: string
    mapId?: string
    onIdle?: () => void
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
    googleMockState.advancedMarkerProps.push(props)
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
import { OfficeViewProvider, useOfficeView } from './office-view-context'

function ExternalStreetViewControl() {
  const { openStreetView } = useOfficeView()
  return (
    <button type="button" onClick={() => openStreetView('acme')}>
      Open Acme externally
    </button>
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

function makeGroup(id: string, name: string, coordinates = [-73.987, 40.747]): CompanyWithJobs {
  const company: Company = {
    id,
    name,
    domain: `${id}.example`,
    logoPath: `/logos/${id}.png`,
    office: {
      label: 'Manhattan office',
      address: '123 Broadway, New York, NY',
      longitude: coordinates[0] as number,
      latitude: coordinates[1] as number,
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

  it('switches the zero-network surface with a persistent accessible mode toggle', async () => {
    const user = userEvent.setup()
    render(
      <OfficeViewProvider>
        <JobMap {...defaultProps} selectedCompanyId="acme" />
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
        <JobMap {...defaultProps} />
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
        <JobMap {...defaultProps} />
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
        <JobMap {...defaultProps} selectedCompanyId="acme" />
      </OfficeViewProvider>,
    )

    await user.click(screen.getByRole('button', { name: 'Street View' }))
    expect(screen.getByTestId('test-street-view')).toBeInTheDocument()

    rerender(
      <OfficeViewProvider>
        <JobMap {...defaultProps} groups={[]} />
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
        <JobMap {...defaultProps} selectedCompanyId="acme" />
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

  it('fans exact co-tenants into distinct deterministic test-map offsets', async () => {
    render(
      <JobMap
        {...defaultProps}
        groups={[makeGroup('acme', 'Acme Labs'), makeGroup('beta', 'Beta Systems')]}
      />,
    )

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
  })

  it('renders and arrow-navigates only test markers inside the settled viewport', async () => {
    const onHighlightCompany = vi.fn()
    render(
      <JobMap
        {...defaultProps}
        groups={[
          makeGroup('acme', 'Acme Labs'),
          makeGroup('beta', 'Beta Systems', [-73.98, 40.747]),
          makeGroup('gamma', 'Gamma Group', [-73.8, 40.747]),
        ]}
        onHighlightCompany={onHighlightCompany}
      />,
    )

    const acme = await screen.findByRole('button', { name: /Acme Labs, 2 open jobs/ })
    const beta = await screen.findByRole('button', { name: /Beta Systems, 2 open jobs/ })
    expect(screen.queryByRole('button', { name: /Gamma Group, 2 open jobs/ })).toBeNull()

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
    expect(googleMockState.mapProps?.colorScheme).toBe('LIGHT')
    expect(screen.queryByRole('button', { name: /Acme Labs/ })).toBeNull()

    await settleGoogleMap()

    expect(await screen.findByRole('button', { name: /Acme Labs, 2 open jobs/ })).toBeVisible()
    expect(screen.getByTestId('advanced-marker')).toHaveAttribute('data-position', '40.747,-73.987')
  })

  it('keeps CompanyMarker as the sole pointer and focus target inside AdvancedMarker', async () => {
    googleMockState.runtime = { status: 'ready', testMode: false, mapId: 'jobs-map-id' }
    render(<JobMap {...defaultProps} />)

    await settleGoogleMap()

    const marker = await screen.findByRole('button', { name: /Acme Labs, 2 open jobs/ })
    expect(marker).toHaveClass('pointer-events-auto')
    expect(screen.getAllByRole('button', { name: /Acme Labs/ })).toHaveLength(1)
    expect(googleMockState.advancedMarkerProps).toHaveLength(1)
    expect(googleMockState.advancedMarkerProps[0]).not.toHaveProperty('clickable')
    expect(googleMockState.advancedMarkerProps[0]).not.toHaveProperty('onClick')
    expect(googleMockState.advancedMarkerProps[0]).not.toHaveProperty('onKeyDown')
    expect(googleMockState.advancedMarkerProps[0]).not.toHaveProperty('onKeyUp')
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

  it('pans to a selected company and switches to immediate camera movement for reduced motion', async () => {
    googleMockState.runtime = { status: 'ready', testMode: false, mapId: 'jobs-map-id' }
    const matchMedia = vi.spyOn(window, 'matchMedia')
    const { rerender } = render(<JobMap {...defaultProps} selectedCompanyId="acme" />)

    await waitFor(() => {
      expect(googleMockState.panTo).toHaveBeenCalledWith({ lat: 40.747, lng: -73.987 })
    })

    matchMedia.mockReturnValue({ matches: true } as MediaQueryList)
    rerender(
      <JobMap
        {...defaultProps}
        groups={[makeGroup('beta', 'Beta Systems', [-73.98, 40.75])]}
        selectedCompanyId="beta"
      />,
    )

    await waitFor(() => {
      expect(googleMockState.moveCamera).toHaveBeenCalledWith({
        center: { lat: 40.75, lng: -73.98 },
      })
    })
    matchMedia.mockRestore()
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
