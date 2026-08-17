import { render, screen } from '@testing-library/react'
import type { PropsWithChildren } from 'react'
import { describe, expect, it, vi } from 'vitest'

import type { CompanyWithJobs } from '@/data/types'

import {
  JobMapFeature,
  type JobMapFeatureDependencies,
} from './job-map-feature'
import type { JobMapProps } from './job-map'

const groups: CompanyWithJobs[] = [
  {
    company: {
      id: 'anchored',
      name: 'Anchored',
      location: {
        state: 'anchored',
        office: {
          kind: 'exact',
          confidenceLevel: 3,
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
    let receivedMapProps: JobMapProps | undefined

    function TestMapProvider({ children }: PropsWithChildren) {
      return <div data-testid="google-maps-provider">{children}</div>
    }

    function TestMap(props: JobMapProps) {
      receivedMapProps = props
      return <div data-testid="job-map" />
    }

    const dependencies: JobMapFeatureDependencies = {
      MapComponent: TestMap,
      MapProvider: TestMapProvider,
    }
    const props = {
      dependencies,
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
    expect(receivedMapProps).toMatchObject({
      selectedCompanyId: 'acme',
      groups: [groups[0]],
    })
  })
})
