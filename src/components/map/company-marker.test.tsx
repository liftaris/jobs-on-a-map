import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import type { Company } from '@/data/types'

import { CompanyMarker } from './company-marker'

const company: Company = {
  id: 'acme-labs',
  name: 'Acme Labs',
  domain: 'acme.example',
  logoPath: '/logos/acme-labs.png',
  location: {
    state: 'anchored',
    office: {
      kind: 'exact',
      confidenceLevel: 3,
      label: 'Manhattan HQ',
      address: '123 Broadway, New York, NY',
      borough: 'manhattan',
      latitude: 40.747,
      longitude: -73.987,
      evidenceDate: '2026-08-07',
    },
  },
}

describe('CompanyMarker', () => {
  it('announces the company and matching job count without duplicating its address', () => {
    render(
      <CompanyMarker
        company={company}
        jobCount={12}
        onSelect={vi.fn()}
        onHighlight={vi.fn()}
      />,
    )

    expect(
      screen.getByRole('button', {
        name: 'Acme Labs, 12 open jobs',
      }),
    ).toBeInTheDocument()
    expect(screen.getByText('12')).toBeVisible()
  })

  it('keeps compact visuals inside a 44px button target with button-owned focus styles', () => {
    const { container } = render(
      <CompanyMarker
        company={company}
        jobCount={12}
        onSelect={vi.fn()}
        onHighlight={vi.fn()}
      />,
    )

    const button = screen.getByRole('button')
    const logo = container.querySelector('[data-marker-logo]')
    const count = container.querySelector('[data-marker-count]')

    expect(button).toHaveClass(
      'pointer-events-auto',
      'min-h-11',
      'min-w-11',
      'focus-visible:ring-3',
    )
    expect(logo).toHaveClass('size-7')
    expect(count).toHaveClass('bg-primary', 'text-primary-foreground')
    expect(count).not.toHaveClass('bg-black', 'text-white')
  })

  it('selects through click and native keyboard activation', async () => {
    const user = userEvent.setup()
    const onSelect = vi.fn()

    render(
      <CompanyMarker
        company={company}
        jobCount={3}
        onSelect={onSelect}
        onHighlight={vi.fn()}
      />,
    )

    const marker = screen.getByRole('button')
    await user.click(marker)
    marker.focus()
    await user.keyboard('{Enter}')

    expect(onSelect).toHaveBeenNthCalledWith(1, 'acme-labs')
    expect(onSelect).toHaveBeenNthCalledWith(2, 'acme-labs')
  })

  it('mirrors pointer and focus intent through highlighting', async () => {
    const user = userEvent.setup()
    const onHighlight = vi.fn()

    render(
      <CompanyMarker
        company={company}
        jobCount={3}
        onSelect={vi.fn()}
        onHighlight={onHighlight}
      />,
    )

    const marker = screen.getByRole('button')
    await user.hover(marker)
    await user.unhover(marker)
    fireEvent.focus(marker)
    fireEvent.blur(marker)

    expect(onHighlight.mock.calls).toEqual([
      ['acme-labs'],
      [undefined],
      ['acme-labs'],
      [undefined],
    ])
  })

  it('replaces a failed local logo with a deterministic monogram', () => {
    const { container } = render(
      <CompanyMarker
        company={company}
        jobCount={3}
        onSelect={vi.fn()}
        onHighlight={vi.fn()}
      />,
    )

    const logo = container.querySelector('img')
    if (!logo) throw new Error('Expected the company logo to render.')
    fireEvent.error(logo)

    expect(container.querySelector('img')).not.toBeInTheDocument()
    expect(screen.getByText('AL')).toBeVisible()
  })

  it('does not clear keyboard highlighting when the pointer leaves a focused marker', () => {
    const onHighlight = vi.fn()
    render(
      <CompanyMarker
        company={company}
        jobCount={3}
        onSelect={vi.fn()}
        onHighlight={onHighlight}
      />,
    )

    const marker = screen.getByRole('button')
    marker.focus()
    fireEvent.pointerEnter(marker)
    const callsBeforeLeave = onHighlight.mock.calls.length
    fireEvent.pointerLeave(marker)

    expect(onHighlight.mock.calls).toHaveLength(callsBeforeLeave)
    expect(onHighlight).not.toHaveBeenLastCalledWith(undefined)
  })

  it('expands the selected marker to identify the company', () => {
    render(
      <CompanyMarker
        company={company}
        jobCount={3}
        selected
        onSelect={vi.fn()}
        onHighlight={vi.fn()}
      />,
    )

    expect(screen.getByText('Acme Labs')).toBeVisible()
    expect(screen.getByRole('button')).toHaveAttribute('aria-pressed', 'true')
  })
})
