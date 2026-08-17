import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  JobMapFeatureBoundary,
  type JobMapFeatureBoundaryProps,
} from './lazy-job-map-feature'

let consoleError: ReturnType<typeof vi.spyOn>

describe('JobMapFeatureBoundary', () => {
  beforeEach(() => {
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })

  afterEach(() => consoleError.mockRestore())

  it('renders the raw lazy-chunk error and retries with a fresh lazy component', async () => {
    const user = userEvent.setup()
    const loadFeature = vi.fn<NonNullable<JobMapFeatureBoundaryProps['loadFeature']>>()
    const resetFeature = vi.fn()
    loadFeature
      .mockRejectedValueOnce(new Error('map chunk unavailable'))
      .mockResolvedValueOnce({ default: () => <div data-testid="loaded-map">Map loaded</div> })

    render(
      <JobMapFeatureBoundary
        loadFeature={loadFeature}
        resetFeature={resetFeature}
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
    expect(resetFeature).toHaveBeenCalledOnce()
    expect(loadFeature).toHaveBeenCalledTimes(2)
    expect(consoleError).toHaveBeenCalled()
  })
})
