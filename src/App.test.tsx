import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'

vi.mock('@/components/map/job-map', () => ({
  JobMap: () => <div data-testid="job-map">Map</div>,
}))

function setDesktop(matches: boolean) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: query.includes('1024px') ? matches : false,
    media: query,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  }))
}

describe('App', () => {
  beforeEach(() => {
    setDesktop(false)
    window.history.replaceState(null, '', '/?q=Klaviyo')
  })

  it('renders only the monogram and product name in the header', () => {
    render(<App />)

    const heading = screen.getByRole('heading', { name: 'Job on a Map' })
    const header = heading.closest('header')
    expect(header).toHaveTextContent(/^JM\s*Job on a Map$/)
    expect(screen.queryByText('Static snapshot')).not.toBeInTheDocument()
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

  it('replaces the one-column desktop list with job details and related listings', async () => {
    const user = userEvent.setup()
    setDesktop(true)
    const { container } = render(<App />)

    const initialJobTrigger = screen.getByRole('button', {
      name: 'Account Executive, Large Enterprise',
    })
    await user.click(initialJobTrigger)

    expect(screen.getByRole('complementary', { name: 'Job details' })).toBeInTheDocument()
    const detailFocusTarget = container.querySelector<HTMLElement>('[data-job-detail-focus]')!
    expect(detailFocusTarget).toHaveFocus()
    expect(
      screen.getByRole('heading', { name: 'Account Executive, Large Enterprise' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Other jobs at this location' })).toBeInTheDocument()
    expect(screen.getByTestId('job-map')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Account Executive, Mid-Enterprise/ }))
    expect(
      screen.getByRole('heading', { name: 'Account Executive, Mid-Enterprise' }),
    ).toBeInTheDocument()
    expect(detailFocusTarget).toHaveFocus()

    await user.click(screen.getByRole('button', { name: 'Back to results' }))
    expect(screen.getByRole('complementary', { name: 'Job results' })).toBeInTheDocument()
    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'Account Executive, Large Enterprise' }),
      ).toHaveFocus()
    })
  })

  it('keeps a related job open when it falls outside the active title query', async () => {
    const user = userEvent.setup()
    setDesktop(true)
    window.history.replaceState(null, '', '/?q=Large%20Enterprise')
    render(<App />)

    await user.click(
      screen.getByRole('button', { name: 'Account Executive, Large Enterprise' }),
    )
    await user.click(screen.getByRole('button', { name: /Account Executive, Mid-Enterprise/ }))

    expect(
      screen.getByRole('heading', { name: 'Account Executive, Mid-Enterprise' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('complementary', { name: 'Job details' })).toBeInTheDocument()
  })
})
