import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'

vi.mock('@/components/map/job-map', () => ({
  JobMap: () => <div data-testid="job-map">Map</div>,
}))

describe('App', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/?q=Klaviyo')
  })

  it('renders a focused static search result and updates the URL', async () => {
    const user = userEvent.setup()
    render(<App />)

    expect(screen.getByRole('heading', { name: 'Job on a Map' })).toBeInTheDocument()
    expect(screen.getByLabelText('Search job titles or companies')).toHaveValue('Klaviyo')
    expect(screen.getAllByText('Klaviyo').length).toBeGreaterThan(0)

    const search = screen.getByLabelText('Search job titles or companies')
    await user.clear(search)
    await user.type(search, 'Algolia')
    expect(window.location.search).toContain('q=Algolia')
    expect(screen.getAllByText('Algolia').length).toBeGreaterThan(0)
  })

  it('switches to the mobile map view', async () => {
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('radio', { name: 'Show office map' }))
    expect(screen.getByTestId('job-map')).toBeInTheDocument()
    expect(window.location.search).toContain('view=map')
  })
})
