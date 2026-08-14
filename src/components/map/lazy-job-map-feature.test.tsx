import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const loader = vi.hoisted(() => ({ load: vi.fn(), reset: vi.fn() }))

vi.mock('./job-map-feature-loader', () => ({
  loadJobMapFeature: loader.load,
  resetJobMapFeature: loader.reset,
}))

import { JobMapFeatureBoundary } from './lazy-job-map-feature'

let consoleError: ReturnType<typeof vi.spyOn>

describe('JobMapFeatureBoundary', () => {
  beforeEach(() => {
    loader.load.mockReset()
    loader.reset.mockReset()
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })

  afterEach(() => consoleError.mockRestore())

  it('renders the raw lazy-chunk error and retries with a fresh lazy component', async () => {
    const user = userEvent.setup()
    loader.load
      .mockRejectedValueOnce(new Error('map chunk unavailable'))
      .mockResolvedValueOnce({ default: () => <div data-testid="loaded-map">Map loaded</div> })
    render(
      <JobMapFeatureBoundary
        groups={[]}
        onSelectCompany={vi.fn()}
        onSelectUnanchoredCompany={vi.fn()}
        onClearCompany={vi.fn()}
        onHighlightCompany={vi.fn()}
      />,
    )

    expect(await screen.findByRole('alert')).toHaveTextContent('Map unavailable')
    expect(screen.getByRole('alert')).toHaveTextContent('map chunk unavailable')
    await user.click(screen.getByRole('button', { name: 'Retry map' }))

    expect(await screen.findByTestId('loaded-map')).toBeInTheDocument()
    expect(loader.reset).toHaveBeenCalledOnce()
    expect(loader.load).toHaveBeenCalledTimes(2)
    expect(consoleError).toHaveBeenCalled()
  })
})
