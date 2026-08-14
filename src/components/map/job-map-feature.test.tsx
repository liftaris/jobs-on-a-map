import { render, screen } from '@testing-library/react'
import type { PropsWithChildren } from 'react'
import { describe, expect, it, vi } from 'vitest'

import type { CompanyWithJobs } from '@/data/types'

const featureMock = vi.hoisted(() => ({ mapProps: undefined as unknown }))

vi.mock('./google-maps-provider', () => ({
  GoogleMapsProvider: ({ children }: PropsWithChildren) => (
    <div data-testid="google-maps-provider">{children}</div>
  ),
}))

vi.mock('./job-map', () => ({
  JobMap: (props: unknown) => {
    featureMock.mapProps = props
    return <div data-testid="job-map" />
  },
}))

import { JobMapFeature } from './job-map-feature'

const groups: CompanyWithJobs[] = [
  {
    company: {
      id: 'anchored',
      name: 'Anchored',
      location: {
        state: 'anchored',
        office: {
          kind: 'exact',
          confidence: 'verified',
          label: 'Anchored office',
          address: '10 Broadway, New York, NY',
          borough: 'manhattan',
          latitude: 40.71,
          longitude: -74,
          evidenceDate: '2026-08-13',
        },
      },
    },
    jobs: [],
  },
  {
    company: {
      id: 'unanchored',
      name: 'Unanchored',
      location: { state: 'unanchored' },
    },
    jobs: [],
  },
]

describe('JobMapFeature', () => {
  it('keeps the lazy Google provider and forwards only anchored groups to the map', () => {
    const props = {
      groups,
      selectedCompanyId: 'acme',
      onSelectCompany: vi.fn(),
      onSelectUnanchoredCompany: vi.fn(),
      onClearCompany: vi.fn(),
      onHighlightCompany: vi.fn(),
    }

    render(<JobMapFeature {...props} />)

    expect(screen.getByTestId('google-maps-provider')).toContainElement(
      screen.getByTestId('job-map'),
    )
    expect(featureMock.mapProps).toMatchObject({
      selectedCompanyId: 'acme',
      groups: [groups[0]],
    })
  })
})
