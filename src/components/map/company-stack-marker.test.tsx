import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import type { AnchoredCompanyWithJobs } from '@/data/types'
import { CompanyStackMarker } from './company-stack-marker'

function member(id: string, name: string, jobs: number): AnchoredCompanyWithJobs {
  return {
    company: {
      id,
      name,
      domain: `${id}.example`,
      logoPath: `/logos/${id}.svg`,
      location: {
        state: 'anchored',
        office: {
          kind: 'exact',
          confidence: 'verified',
          label: `${name} office`,
          address: `${id} Broadway, New York, NY`,
          borough: 'manhattan',
          latitude: 40.72,
          longitude: -73.99,
          evidenceDate: '2026-08-07',
        },
      },
    },
    jobs: Array.from({ length: jobs }, (_, index) => ({
      id: `${id}-${index}`,
      companyId: id,
      title: `Engineer ${index}`,
      locationLabel: 'New York, NY',
      workplaceType: 'hybrid' as const,
      source: 'company' as const,
      sourceUrl: `https://${id}.example/jobs/${index}`,
      capturedAt: '2026-08-06',
    })),
  }
}

describe('CompanyStackMarker', () => {
  it('enumerates every company and count without anonymous overflow', () => {
    render(
      <CompanyStackMarker
        nodeId="stack:alpha|beta|gamma"
        members={[
          member('alpha', 'Alpha Labs', 2),
          member('beta', 'Beta Systems', 3),
          member('gamma', 'Gamma Group', 1),
        ]}
        expanded={false}
        tabIndex={0}
        onExpand={vi.fn()}
      />,
    )

    const stack = screen.getByRole('button', {
      name: 'Company stack: Alpha Labs, 2 open jobs; Beta Systems, 3 open jobs; Gamma Group, 1 open jobs',
    })
    expect(stack).toHaveAttribute('aria-expanded', 'false')
    expect(stack).toHaveAttribute('tabindex', '0')
    expect(screen.getAllByText(/^[123]$/)).toHaveLength(3)
    expect(stack).not.toHaveTextContent('+')
  })

  it('expands through its one native control and falls back to a monogram', async () => {
    const user = userEvent.setup()
    const onExpand = vi.fn()
    render(
      <CompanyStackMarker
        nodeId="stack:alpha|beta"
        members={[member('alpha', 'Alpha Labs', 2), member('beta', 'Beta Systems', 3)]}
        expanded={false}
        tabIndex={-1}
        onExpand={onExpand}
      />,
    )

    const stack = screen.getByRole('button', { name: /Company stack:/ })
    fireEvent.error(stack.querySelector('img')!)
    expect(stack).toHaveTextContent('AL')
    await user.click(stack)
    expect(onExpand).toHaveBeenCalledWith('stack:alpha|beta')
    expect(stack.querySelectorAll('button')).toHaveLength(0)
  })

  it('keeps a failed logo suppressed across parent rerenders and retries a changed URL', async () => {
    const members = [member('alpha', 'Alpha Labs', 2), member('beta', 'Beta Systems', 3)]
    const { rerender } = render(
      <CompanyStackMarker
        nodeId="stack:alpha|beta"
        members={members}
        expanded={false}
        tabIndex={0}
        onExpand={vi.fn()}
      />,
    )
    const alphaMember = () =>
      document.querySelector<HTMLElement>('[data-stack-member-id="alpha"]')!

    fireEvent.error(alphaMember().querySelector('img')!)
    expect(alphaMember()).toHaveTextContent('AL')

    rerender(
      <CompanyStackMarker
        nodeId="stack:alpha|beta"
        members={[member('alpha', 'Alpha Labs', 2), member('beta', 'Beta Systems', 3)]}
        expanded={false}
        tabIndex={0}
        onExpand={vi.fn()}
      />,
    )
    await waitFor(() => expect(alphaMember().querySelector('img')).toBeNull())

    const changedAlpha = member('alpha', 'Alpha Labs', 2)
    changedAlpha.company.logoPath = '/logos/alpha-v2.svg'
    rerender(
      <CompanyStackMarker
        nodeId="stack:alpha|beta"
        members={[changedAlpha, member('beta', 'Beta Systems', 3)]}
        expanded={false}
        tabIndex={0}
        onExpand={vi.fn()}
      />,
    )

    expect(alphaMember().querySelector('img')).toHaveAttribute(
      'src',
      '/logos/alpha-v2.svg',
    )
  })
})
