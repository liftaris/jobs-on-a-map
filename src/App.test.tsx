import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FeedError, JobDataSource, JobDataState } from '@/data/job-boards/data-source'
import { testDataset } from '@/test/fixtures/job-dataset'
import App from './App'

vi.mock('@/components/map/job-map', () => ({
  JobMap: () => <div data-testid="job-map">Map</div>,
}))

const googleMapsProviderSpy = vi.hoisted(() => vi.fn())

vi.mock('@/components/map/google-maps-provider', async (importOriginal) => {
  const actual = await importOriginal<
    typeof import('@/components/map/google-maps-provider')
  >()
  const ActualGoogleMapsProvider = actual.GoogleMapsProvider
  return {
    ...actual,
    GoogleMapsProvider: (props: ComponentProps<typeof ActualGoogleMapsProvider>) => {
      googleMapsProviderSpy()
      return <ActualGoogleMapsProvider {...props} />
    },
  }
})

type Deferred<T> = {
  promise: Promise<T>
  resolve(value: T): void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise
  })
  return { promise, resolve }
}

function readyState(): Extract<JobDataState, { status: 'ready' }> {
  return {
    status: 'ready',
    dataset: testDataset,
    progress: {
      runId: 'test-run',
      complete: true,
      companyCount: testDataset.companies.length,
      jobCount: testDataset.jobs.length,
      errorCount: 0,
      retainedCompanyIds: [],
    },
    errors: [],
  }
}

function createReadySource(): JobDataSource {
  return {
    load(signal, emit) {
      if (!signal.aborted) emit(readyState())
      return Promise.resolve()
    },
  }
}

function renderApp(jobDataSource: JobDataSource) {
  return render(<App jobDataSource={jobDataSource} />)
}

function createDeferredSource() {
  const started = deferred<void>()
  const finished = deferred<void>()
  let emitState: ((state: JobDataState) => void) | undefined

  return {
    source: {
      load(_signal, emit) {
        emitState = emit
        started.resolve(undefined)
        return finished.promise
      },
    } satisfies JobDataSource,
    started: started.promise,
    emitReady() {
      if (!emitState) throw new Error('Deferred source has not started')
      emitState(readyState())
      finished.resolve(undefined)
      return finished.promise
    },
  }
}

function createUpdatingReadySource() {
  let emitState: ((state: JobDataState) => void) | undefined

  return {
    source: {
      load(signal, emit) {
        emitState = (state) => {
          if (!signal.aborted) emit(state)
        }
        emitState(readyState())
        return new Promise<void>((resolve) => {
          signal.addEventListener('abort', () => resolve(), { once: true })
        })
      },
    } satisfies JobDataSource,
    emitReady(state: Extract<JobDataState, { status: 'ready' }>) {
      if (!emitState) throw new Error('Updating source has not started')
      emitState(state)
    },
  }
}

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
    googleMapsProviderSpy.mockClear()
    setDesktop(false)
    window.history.replaceState(null, '', '/?q=Klaviyo')
  })

  it('renders a focused search result and updates the URL', async () => {
    const user = userEvent.setup()
    renderApp(createReadySource())

    const search = await screen.findByLabelText('Search job titles or companies')
    const heading = screen.getByRole('heading', { name: 'Job on a Map' })
    const header = heading.closest('header')
    expect(header).toHaveTextContent(/^JM\s*Job on a Map$/)
    expect(screen.queryByText('Static snapshot')).not.toBeInTheDocument()
    expect(search).toHaveValue('Klaviyo')
    expect(screen.getAllByText('Klaviyo').length).toBeGreaterThan(0)

    await user.clear(search)
    await user.type(search, 'Algolia')
    expect(window.location.search).toContain('q=Algolia')
    expect(screen.getAllByText('Algolia').length).toBeGreaterThan(0)
  })

  it('switches to the mobile map view', async () => {
    const user = userEvent.setup()
    renderApp(createReadySource())
    expect(screen.queryByTestId('job-map')).not.toBeInTheDocument()
    expect(googleMapsProviderSpy).not.toHaveBeenCalled()
    await user.click(await screen.findByRole('radio', { name: 'Show office map' }))
    expect(await screen.findByTestId('job-map')).toBeInTheDocument()
    expect(googleMapsProviderSpy).toHaveBeenCalled()
    expect(window.location.search).toContain('view=map')
  })

  it('preserves mobile list collapse state across map toggles', async () => {
    const user = userEvent.setup()
    window.history.replaceState(null, '', '/')
    renderApp(createReadySource())

    const companyHeader = await screen.findByRole('button', { name: /Squarespace/ })
    await user.click(companyHeader)
    expect(companyHeader).toHaveAttribute('aria-expanded', 'false')

    await user.click(screen.getByRole('radio', { name: 'Show office map' }))
    expect(await screen.findByTestId('job-map')).toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: 'Show job list' }))

    expect(screen.getByRole('button', { name: /Squarespace/ })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
  })

  it('replaces the one-column desktop list with job details and related listings', async () => {
    const user = userEvent.setup()
    setDesktop(true)
    const { container } = renderApp(createReadySource())

    const initialJobTrigger = await screen.findByRole('button', {
      name: 'Account Executive, Large Enterprise',
    })
    await user.click(initialJobTrigger)

    expect(screen.getByRole('complementary', { name: 'Job details' })).toBeInTheDocument()
    const detailFocusTarget = container.querySelector<HTMLElement>('[data-job-detail-focus]')!
    expect(detailFocusTarget).toHaveFocus()
    expect(
      screen.getByRole('heading', { name: 'Account Executive, Large Enterprise' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Other jobs' })).toBeInTheDocument()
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

  it('preserves desktop company collapse state across detail navigation', async () => {
    const user = userEvent.setup()
    setDesktop(true)
    window.history.replaceState(null, '', '/')
    renderApp(createReadySource())

    const companyHeader = await screen.findByRole('button', { name: /Squarespace/ })
    await user.click(companyHeader)
    expect(companyHeader).toHaveAttribute('aria-expanded', 'false')

    await user.click(
      screen.getByRole('button', { name: 'Account Executive, Large Enterprise' }),
    )
    await user.click(screen.getByRole('button', { name: 'Back to results' }))

    expect(screen.getByRole('button', { name: /Squarespace/ })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
  })

  it('keeps a related job open when it falls outside the active title query', async () => {
    const user = userEvent.setup()
    setDesktop(true)
    window.history.replaceState(null, '', '/?q=Large%20Enterprise')
    const controlled = createUpdatingReadySource()
    renderApp(controlled.source)

    await user.click(
      await screen.findByRole('button', { name: 'Account Executive, Large Enterprise' }),
    )
    await user.click(screen.getByRole('button', { name: /Account Executive, Mid-Enterprise/ }))

    expect(
      screen.getByRole('heading', { name: 'Account Executive, Mid-Enterprise' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('complementary', { name: 'Job details' })).toBeInTheDocument()

    await act(async () => {
      controlled.emitReady({
        ...readyState(),
        dataset: {
          ...testDataset,
          jobs: testDataset.jobs.filter(
            (job) => job.id !== 'klaviyo-account-executive-mid-enterprise',
          ),
        },
      })
    })

    expect(screen.queryByRole('complementary', { name: 'Job details' })).not.toBeInTheDocument()
    const remainingTrigger = screen.getByRole('button', {
      name: 'Account Executive, Large Enterprise',
    })
    await waitFor(() => expect(remainingTrigger).toHaveFocus())
    expect(document.body).not.toHaveFocus()
  })

  it('resolves the semantic loading state into the normal application', async () => {
    const controlled = createDeferredSource()
    renderApp(controlled.source)

    expect(screen.getByRole('status')).toBeInTheDocument()
    await controlled.started
    await act(async () => {
      await controlled.emitReady()
    })

    expect(await screen.findByLabelText('Search job titles or companies')).toBeInTheDocument()
  })

  it('announces one summary only after progressive feed completion', async () => {
    window.history.replaceState(null, '', '/')
    const started = deferred<void>()
    let emitState: ((state: JobDataState) => void) | undefined
    const source: JobDataSource = {
      load(signal, emit) {
        emitState = (state) => {
          if (!signal.aborted) emit(state)
        }
        started.resolve(undefined)
        return new Promise<void>((resolve) => {
          signal.addEventListener('abort', () => resolve(), { once: true })
        })
      },
    }
    const { container } = renderApp(source)
    await started.promise
    const partialDataset = {
      ...testDataset,
      companies: testDataset.companies.slice(0, 1),
      jobs: testDataset.jobs.filter((job) => job.companyId === testDataset.companies[0]?.id),
    }
    const emitProgress = (complete: boolean, dataset = partialDataset) => {
      if (!emitState) throw new Error('Progressive source has not started')
      emitState({
        status: 'ready',
        dataset,
        progress: {
          runId: 'progressive-run',
          complete,
          companyCount: dataset.companies.length,
          jobCount: dataset.jobs.length,
          errorCount: 0,
          retainedCompanyIds: [],
        },
        errors: [],
      })
    }

    await act(async () => emitProgress(false))
    const liveRegion = () => container.querySelector<HTMLElement>('[aria-live="polite"]')!
    expect(liveRegion()).toHaveTextContent('')
    await act(async () => emitProgress(false, testDataset))
    expect(liveRegion()).toHaveTextContent('')
    await act(async () => emitProgress(true, testDataset))
    await waitFor(() =>
      expect(liveRegion()).toHaveTextContent(
        `${testDataset.jobs.length} jobs at ${testDataset.companies.length} companies`,
      ),
    )
  })

  it('retries a terminal feed error and renders the recovered dataset', async () => {
    const user = userEvent.setup()
    const failure = new Error('Squarespace public board request failed')
    const feedError: FeedError = {
      companyId: 'squarespace',
      provider: 'greenhouse',
      boardId: 'squarespace',
      code: 'provider-request-failed',
      message: failure.message,
    }
    let attempt = 0
    const source: JobDataSource = {
      load: vi.fn((signal, emit) => {
        attempt += 1
        if (!signal.aborted) {
          emit(attempt === 1 ? { status: 'error', errors: [feedError] } : readyState())
        }
        return Promise.resolve()
      }),
    }

    renderApp(source)

    expect(await screen.findByRole('alert')).toHaveTextContent(failure.message)
    await user.click(screen.getByRole('button', { name: /retry/i }))

    expect(await screen.findByLabelText('Search job titles or companies')).toBeInTheDocument()
    expect(source.load).toHaveBeenCalledTimes(2)
  })
})
