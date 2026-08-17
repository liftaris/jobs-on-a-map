import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ExactAnchoredCompany } from '@/data/types'

import { LazyOfficeMediaGallery } from './lazy-office-media-gallery'
import { loadOfficeMediaGallery } from './office-media-gallery-loader'

const loader = vi.fn<typeof loadOfficeMediaGallery>()

const company: ExactAnchoredCompany = {
  id: 'acme',
  name: 'Acme',
  domain: 'acme.example',
  location: {
    state: 'anchored',
    office: {
      kind: 'exact',
      confidenceLevel: 3,
      label: 'Acme office',
      address: '123 Broadway, New York, NY',
      borough: 'manhattan',
      latitude: 40.71,
      longitude: -74,
      evidenceDate: '2026-08-09',
    },
  },
}

let consoleError: ReturnType<typeof vi.spyOn>

describe('LazyOfficeMediaGallery', () => {
  beforeEach(() => {
    loader.mockReset()
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })

  afterEach(() => consoleError.mockRestore())

  it('renders the raw lazy-chunk error and retries with a fresh lazy component', async () => {
    const user = userEvent.setup()
    loader
      .mockRejectedValueOnce(new Error('office media chunk unavailable'))
      .mockResolvedValueOnce({
        default: () => <div data-testid="loaded-office-media">Office media loaded</div>,
      })
    render(<LazyOfficeMediaGallery company={company} load={loader} />)

    expect(await screen.findByRole('alert')).toHaveTextContent('office media chunk unavailable')
    await user.click(screen.getByRole('button', { name: 'Retry office media' }))

    expect(await screen.findByTestId('loaded-office-media')).toBeInTheDocument()
    expect(loader).toHaveBeenCalledTimes(2)
    expect(consoleError).toHaveBeenCalled()
  })
})
