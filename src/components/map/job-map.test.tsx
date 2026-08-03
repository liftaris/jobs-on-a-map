import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ComponentProps, ReactNode } from 'react'
import { forwardRef, useEffect, useImperativeHandle } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Company, CompanyWithJobs, Job } from '@/data/types'

const mapMockState = vi.hoisted(() => ({
  shouldError: false,
}))

vi.mock('react-map-gl/maplibre', () => {
  const mapApi = {
    project: ([longitude, latitude]: [number, number]) => ({
      x: (longitude + 74.1) * 4_000,
      y: (40.9 - latitude) * 2_500,
    }),
    getContainer: () => ({ clientWidth: 800, clientHeight: 600 }),
    easeTo: vi.fn(),
  }

  const Map = forwardRef(function MockMap(
    props: {
      children?: ReactNode
      mapStyle?: string
      onLoad?: (event: { target: typeof mapApi }) => void
      onError?: (event: { error: Error }) => void
    },
    ref,
  ) {
    useImperativeHandle(ref, () => mapApi)
    useEffect(() => {
      if (mapMockState.shouldError) {
        props.onError?.({ error: new Error('Style request failed') })
      } else {
        props.onLoad?.({ target: mapApi })
      }
      // The map lifecycle only fires once in this focused mock.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])

    return (
      <div data-testid="map" data-map-style={props.mapStyle}>
        {props.children}
      </div>
    )
  })

  function Marker({ children, style }: { children?: ReactNode; style?: React.CSSProperties }) {
    return (
      <div data-testid="map-marker" style={style}>
        {children}
      </div>
    )
  }

  function NavigationControl() {
    return <div data-testid="navigation-control" />
  }

  return { Map, Marker, NavigationControl }
})

import { JobMap } from './job-map'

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

afterEach(() => {
  mapMockState.shouldError = false
})

describe('JobMap', () => {
  it('uses the approved map style and renders accessible logo/count markers', async () => {
    render(<JobMap {...defaultProps} />)

    expect(screen.getByTestId('map')).toHaveAttribute(
      'data-map-style',
      'https://tiles.openfreemap.org/styles/dark',
    )
    expect(
      await screen.findByRole('button', {
        name: 'Acme Labs, 2 open jobs, 123 Broadway, New York, NY',
      }),
    ).toBeInTheDocument()
    expect(screen.getByText('2')).toBeVisible()
    expect(screen.getByRole('complementary', { name: 'Map legend' })).toBeInTheDocument()
  })

  it('fans exact co-tenants into distinct deterministic offsets after load', async () => {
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

  it('shows a designed recoverable state when the map fails', async () => {
    mapMockState.shouldError = true
    render(<JobMap {...defaultProps} />)

    const error = await screen.findByRole('alert')
    expect(error).toHaveTextContent('Map unavailable')
    expect(error).toHaveTextContent('The job results are still available')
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

  it('renders and arrow-navigates only markers inside the settled viewport', async () => {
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
})
