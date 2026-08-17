import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Company, CompanyWithJobs } from '@/data/types'

import { UnanchoredCompanyRail } from './unanchored-company-rail'

function group({
  anchored = false,
  id,
  jobCount,
  logoPath,
  name,
  officeAddress,
}: {
  anchored?: boolean
  id: string
  jobCount: number
  logoPath?: string
  name: string
  officeAddress?: string
}): CompanyWithJobs {
  const company: Company = {
    id,
    name,
    location: anchored
      ? {
          state: 'anchored',
          office: {
            kind: 'exact',
            confidenceLevel: 3,
            label: `${name} office`,
            address: '123 Broadway, New York, NY',
            borough: 'manhattan',
            latitude: 40.72,
            longitude: -74,
            evidenceDate: '2026-08-13',
          },
        }
      : officeAddress === undefined
        ? { state: 'unanchored' }
        : {
            state: 'unanchored',
            office: {
              kind: 'exact',
              confidenceLevel: 2,
              label: `${name} office`,
              address: officeAddress,
              evidenceDate: '2026-08-13',
            },
          },
  }
  if (logoPath) company.logoPath = logoPath

  return {
    company,
    jobs: Array.from({ length: jobCount }, (_, index) => ({
      id: `${id}-${index}`,
      companyId: id,
      title: `Role ${index}`,
      locationLabel: 'New York, NY',
      workplaceType: 'unknown',
      source: 'company',
      sourceUrl: `https://${id}.example/jobs/${index}`,
      capturedAt: '2026-08-13',
    })),
  }
}

const alpha = group({
  id: 'alpha-labs',
  jobCount: 2,
  logoPath: '/logos/alpha-labs.svg',
  name: 'Alpha Labs',
})
const beta = group({
  id: 'beta-works',
  jobCount: 1,
  name: 'Beta Works',
  officeAddress: '44 West 28th Street, New York, NY 10001',
})
const anchored = group({ anchored: true, id: 'mapped', jobCount: 3, name: 'Mapped Company' })

function renderRail({
  groups = [alpha, beta, anchored],
  onHighlightCompany = vi.fn(),
  onSelectCompany = vi.fn(),
  selectedCompanyId,
}: {
  groups?: CompanyWithJobs[]
  onHighlightCompany?: (companyId?: string) => void
  onSelectCompany?: (companyId: string) => void
  selectedCompanyId?: string
} = {}) {
  return render(
    <div data-map-workspace>
      <section aria-label="Job locations map" tabIndex={-1} />
      <UnanchoredCompanyRail
        groups={groups}
        selectedCompanyId={selectedCompanyId}
        onSelectCompany={onSelectCompany}
        onHighlightCompany={onHighlightCompany}
      />
    </div>,
  )
}

async function flushAnimationFrame(): Promise<void> {
  await act(async () => {
    await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()))
  })
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('UnanchoredCompanyRail', () => {
  it('is a labelled region that renders only filtered unanchored companies without address labels', () => {
    const { container } = renderRail()

    expect(
      screen.getByRole('region', { name: 'Companies without mapped offices' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', {
        name: 'Alpha Labs, 2 matching jobs',
      }),
    ).toHaveAttribute('aria-pressed', 'false')
    expect(
      screen.getByRole('button', {
        name: 'Beta Works, 1 matching job',
      }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Mapped Company/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('img', { name: /Office address confidence/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /office address/i })).not.toBeInTheDocument()
    expect(container.querySelector('img[src="/logos/alpha-labs.svg"]')).toHaveAttribute('alt', '')
    expect(screen.getByText('BW')).toBeVisible()
  })

  it('replaces a failed logo with the deterministic company monogram', () => {
    const { container } = renderRail()
    const logo = container.querySelector('img[src="/logos/alpha-labs.svg"]')

    if (!logo) throw new Error('Expected the unanchored company logo to render.')
    fireEvent.error(logo)

    expect(container.querySelector('img[src="/logos/alpha-labs.svg"]')).not.toBeInTheDocument()
    expect(screen.getByText('AL')).toBeVisible()
  })

  it('moves focus with Arrow Up and Arrow Down and activates with Enter and Space', async () => {
    const user = userEvent.setup()
    const onSelectCompany = vi.fn()
    renderRail({ onSelectCompany })
    const alphaButton = screen.getByRole('button', { name: 'Alpha Labs, 2 matching jobs' })
    const betaButton = screen.getByRole('button', { name: 'Beta Works, 1 matching job' })

    alphaButton.focus()
    await user.keyboard('{ArrowDown}')
    expect(betaButton).toHaveFocus()
    await user.keyboard('{Enter}')
    await user.keyboard('{ArrowUp}')
    expect(alphaButton).toHaveFocus()
    await user.keyboard(' ')

    expect(onSelectCompany.mock.calls).toEqual([['beta-works'], ['alpha-labs']])
  })

  it('preserves keyboard-owned highlighting when the pointer leaves', () => {
    const onHighlightCompany = vi.fn()
    renderRail({ onHighlightCompany })
    const button = screen.getByRole('button', { name: 'Alpha Labs, 2 matching jobs' })

    button.focus()
    fireEvent.pointerEnter(button)
    const callsBeforeLeave = onHighlightCompany.mock.calls.length
    fireEvent.pointerLeave(button)

    expect(onHighlightCompany.mock.calls).toHaveLength(callsBeforeLeave)
    expect(onHighlightCompany).toHaveBeenLastCalledWith('alpha-labs')
  })

  it('restores a different keyboard-focused company after pointer ownership leaves', () => {
    const onHighlightCompany = vi.fn()
    renderRail({ onHighlightCompany })
    const alphaButton = screen.getByRole('button', { name: 'Alpha Labs, 2 matching jobs' })
    const betaButton = screen.getByRole('button', { name: 'Beta Works, 1 matching job' })

    alphaButton.focus()
    fireEvent.pointerEnter(betaButton)
    expect(onHighlightCompany).toHaveBeenLastCalledWith('beta-works')

    fireEvent.pointerLeave(betaButton)

    expect(alphaButton).toHaveFocus()
    expect(onHighlightCompany).toHaveBeenLastCalledWith('alpha-labs')
  })

  it('clears keyboard highlight ownership when blur has no next target', () => {
    const onHighlightCompany = vi.fn()
    renderRail({ onHighlightCompany })
    const alphaButton = screen.getByRole('button', { name: 'Alpha Labs, 2 matching jobs' })

    alphaButton.focus()
    fireEvent.blur(alphaButton, { relatedTarget: null })

    expect(onHighlightCompany).toHaveBeenLastCalledWith(undefined)
  })

  it('clears keyboard highlight ownership when focus moves outside the rail', () => {
    const onHighlightCompany = vi.fn()
    renderRail({ onHighlightCompany })
    const alphaButton = screen.getByRole('button', { name: 'Alpha Labs, 2 matching jobs' })
    const outsideButton = document.createElement('button')
    document.body.append(outsideButton)

    alphaButton.focus()
    fireEvent.blur(alphaButton, { relatedTarget: outsideButton })

    expect(onHighlightCompany).toHaveBeenLastCalledWith(undefined)
    outsideButton.remove()
  })

  it('expands only the selected item and starts marquee movement only for measured overflow', () => {
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute('data-unanchored-company-name-viewport') ? 180 : 0
    })
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute('data-unanchored-company-name-viewport') ? 80 : 0
    })

    const { container } = renderRail({ selectedCompanyId: 'alpha-labs' })
    const names = container.querySelectorAll('[data-unanchored-company-name]')
    const selectedName = container.querySelector('[data-unanchored-company-name="alpha-labs"]')

    expect(names).toHaveLength(1)
    expect(selectedName).toHaveTextContent('Alpha Labs')
    expect(selectedName).toHaveAttribute('data-name-overflow', 'true')
    expect(selectedName).toHaveAttribute('data-marquee-active', 'true')
  })

  it('keeps an overflowing visual name static and clipped under reduced motion', () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation((query: string) => ({
        matches: query === '(prefers-reduced-motion: reduce)',
        media: query,
        onchange: null,
        addListener: () => undefined,
        removeListener: () => undefined,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        dispatchEvent: () => false,
      })),
    )
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute('data-unanchored-company-name-viewport') ? 180 : 0
    })
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute('data-unanchored-company-name-viewport') ? 80 : 0
    })

    const { container } = renderRail({ selectedCompanyId: 'alpha-labs' })
    const selectedName = container.querySelector('[data-unanchored-company-name="alpha-labs"]')

    expect(selectedName).toHaveAttribute('data-name-overflow', 'true')
    expect(selectedName).toHaveAttribute('data-marquee-active', 'false')
    expect(selectedName).toHaveAttribute('data-reduced-motion', 'true')
    expect(
      screen.getByRole('button', {
        name: 'Alpha Labs, 2 matching jobs',
      }),
    ).toBeInTheDocument()
  })

  it('restores focus to the new marker when a focused selected rail company becomes anchored', async () => {
    function Harness() {
      const [isAnchored, setIsAnchored] = useState(false)
      const currentAlpha = group({
        anchored: isAnchored,
        id: 'alpha-labs',
        jobCount: 2,
        name: 'Alpha Labs',
      })
      return (
        <div data-map-workspace>
          <section aria-label="Job locations map" tabIndex={-1}>
            {isAnchored ? (
              <button type="button" data-company-marker-id="alpha-labs">
                Alpha marker
              </button>
            ) : null}
          </section>
          <UnanchoredCompanyRail
            groups={[currentAlpha, beta]}
            selectedCompanyId="alpha-labs"
            onSelectCompany={() => undefined}
            onHighlightCompany={() => undefined}
          />
          <button type="button" onClick={() => setIsAnchored(true)}>
            Resolve office
          </button>
        </div>
      )
    }

    render(<Harness />)
    const railButton = screen.getByRole('button', { name: /^Alpha Labs,/ })
    railButton.focus()
    fireEvent.click(screen.getByRole('button', { name: 'Resolve office' }))
    await flushAnimationFrame()

    expect(screen.getByRole('button', { name: 'Alpha marker' })).toHaveFocus()
  })

  it('restores focus to a marker when an unselected focused rail company becomes anchored', async () => {
    function Harness() {
      const [isAnchored, setIsAnchored] = useState(false)
      const currentAlpha = group({
        anchored: isAnchored,
        id: 'alpha-labs',
        jobCount: 2,
        name: 'Alpha Labs',
      })
      return (
        <div data-map-workspace>
          <section aria-label="Job locations map" tabIndex={-1}>
            {isAnchored ? (
              <button type="button" data-company-marker-id="alpha-labs">
                Alpha marker
              </button>
            ) : null}
          </section>
          <UnanchoredCompanyRail
            groups={[currentAlpha, beta]}
            selectedCompanyId="beta-works"
            onSelectCompany={() => undefined}
            onHighlightCompany={() => undefined}
          />
          <button type="button" onClick={() => setIsAnchored(true)}>
            Resolve office
          </button>
        </div>
      )
    }

    render(<Harness />)
    screen.getByRole('button', { name: /^Alpha Labs,/ }).focus()
    fireEvent.click(screen.getByRole('button', { name: 'Resolve office' }))
    await flushAnimationFrame()

    expect(screen.getByRole('button', { name: 'Alpha marker' })).toHaveFocus()
  })

  it('keeps pointer highlight ownership when focus falls back to another rail item', async () => {
    const gamma = group({ id: 'gamma-group', jobCount: 1, name: 'Gamma Group' })
    const onHighlightCompany = vi.fn()
    const { rerender } = renderRail({
      groups: [alpha, beta, gamma],
      selectedCompanyId: 'alpha-labs',
      onHighlightCompany,
    })
    screen.getByRole('button', { name: /^Alpha Labs,/ }).focus()
    fireEvent.pointerEnter(screen.getByRole('button', { name: /^Gamma Group,/ }))
    expect(onHighlightCompany).toHaveBeenLastCalledWith('gamma-group')

    rerender(
      <div data-map-workspace>
        <section aria-label="Job locations map" tabIndex={-1} />
        <UnanchoredCompanyRail
          groups={[anchored, beta, gamma]}
          selectedCompanyId="alpha-labs"
          onSelectCompany={() => undefined}
          onHighlightCompany={onHighlightCompany}
        />
      </div>,
    )
    await flushAnimationFrame()

    expect(screen.getByRole('button', { name: /^Beta Works,/ })).toHaveFocus()
    expect(onHighlightCompany).toHaveBeenLastCalledWith('gamma-group')
  })

  it('falls back to the next rail item and then the map region when no marker is available', async () => {
    const { rerender } = renderRail({ groups: [alpha, beta], selectedCompanyId: 'alpha-labs' })
    screen.getByRole('button', { name: /^Alpha Labs,/ }).focus()

    rerender(
      <div data-map-workspace>
        <section aria-label="Job locations map" tabIndex={-1} />
        <UnanchoredCompanyRail
          groups={[anchored, beta]}
          selectedCompanyId="alpha-labs"
          onSelectCompany={() => undefined}
          onHighlightCompany={() => undefined}
        />
      </div>,
    )
    await flushAnimationFrame()
    expect(screen.getByRole('button', { name: /^Beta Works,/ })).toHaveFocus()

    screen.getByRole('button', { name: /^Beta Works,/ }).focus()
    rerender(
      <div data-map-workspace>
        <section aria-label="Job locations map" tabIndex={-1} />
        <UnanchoredCompanyRail
          groups={[anchored]}
          selectedCompanyId="beta-works"
          onSelectCompany={() => undefined}
          onHighlightCompany={() => undefined}
        />
      </div>,
    )
    await flushAnimationFrame()
    expect(screen.getByRole('region', { name: 'Job locations map' })).toHaveFocus()
  })
})
