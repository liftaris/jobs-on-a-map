import { render, screen } from '@testing-library/react'
import type { PropsWithChildren } from 'react'
import { describe, expect, it, vi } from 'vitest'

import type { CompanyWithJobs } from '@/data/types'

const featureMock = vi.hoisted(() => ({ resolvedProps: undefined as unknown }))

vi.mock('./google-maps-provider', () => ({
  GoogleMapsProvider: ({ children }: PropsWithChildren) => (
    <div data-testid="google-maps-provider">{children}</div>
  ),
}))

vi.mock('./resolved-job-map', () => ({
  ResolvedJobMap: (props: unknown) => {
    featureMock.resolvedProps = props
    return <div data-testid="resolved-job-map" />
  },
}))

import { JobMapFeature } from './job-map-feature'

const groups: CompanyWithJobs[] = []

describe('JobMapFeature', () => {
  it('keeps resolution inside the lazy Google provider and forwards the map contract unchanged', () => {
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
      screen.getByTestId('resolved-job-map'),
    )
    expect(featureMock.resolvedProps).toEqual(props)
  })
})
