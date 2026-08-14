import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FeedError, JobDataSource, JobDataState } from '@/data/job-boards/data-source'
import type { CompanyOffice } from '@/data/types'
import {
  OfficeViewProvider,
  useOfficeViewActions,
  useOfficeViewState,
  type MapCameraRequest,
} from '@/components/map/office-view-context'
import { testDataset } from '@/test/fixtures/job-dataset'
import App from './App'

vi.mock('@/components/map/job-map', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/map/job-map')>()
  return {
    ...actual,
    JobMap: ({
      groups,
      onSelectCompany,
      selectedCompanyId,
    }: ComponentProps<typeof actual.JobMap>) => (
      <div data-testid="job-map">
        {groups.map(({ company }) => (
          <button
            key={company.id}
            type="button"
            aria-pressed={company.id === selectedCompanyId}
            onClick={() => onSelectCompany(company.id)}
          >
            Select {company.name} marker
          </button>
        ))}
      </div>
    ),
  }
})

const jobMapFeatureBoundaryState = vi.hoisted(() => ({
  props: null as ComponentProps<
    typeof import('@/components/map/lazy-job-map-feature').JobMapFeatureBoundary
  > | null,
}))

vi.mock('@/components/map/lazy-job-map-feature', async (importOriginal) => {
  const actual = await importOriginal<
    typeof import('@/components/map/lazy-job-map-feature')
  >()
  const ActualJobMapFeatureBoundary = actual.JobMapFeatureBoundary
  return {
    ...actual,
    JobMapFeatureBoundary: (
      props: ComponentProps<typeof ActualJobMapFeatureBoundary>,
    ) => {
      jobMapFeatureBoundaryState.props = props
      return <ActualJobMapFeatureBoundary {...props} />
    },
  }
})

const googleMapsProviderSpy = vi.hoisted(() => vi.fn())
const jobListScrollTo = vi.fn()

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

function createReadySource(state = readyState()): JobDataSource {
  return {
    load(signal, emit) {
      if (!signal.aborted) emit(state)
      return Promise.resolve()
    },
  }
}

function readyStateWithUnanchoredCompany(): Extract<JobDataState, { status: 'ready' }> {
  const state = readyState()
  const pendingCompany = {
    id: 'pending-works',
    name: 'Pending Works',
    location: { state: 'unanchored' as const },
  }
  const pendingJobs = [
    {
      id: 'pending-works-platform-engineer',
      companyId: pendingCompany.id,
      title: 'Platform Engineer',
      locationLabel: 'New York, NY',
      workplaceType: 'unknown' as const,
      source: 'company' as const,
      sourceUrl: 'https://pending.example/jobs/platform-engineer',
      capturedAt: '2026-08-13',
    },
    {
      id: 'pending-works-product-engineer',
      companyId: pendingCompany.id,
      title: 'Product Engineer',
      locationLabel: 'New York, NY',
      workplaceType: 'unknown' as const,
      source: 'company' as const,
      sourceUrl: 'https://pending.example/jobs/product-engineer',
      capturedAt: '2026-08-13',
    },
  ]
  const dataset = {
    ...state.dataset,
    companies: [...state.dataset.companies, pendingCompany],
    jobs: [...state.dataset.jobs, ...pendingJobs],
  }
  return {
    ...state,
    dataset,
    progress: {
      ...state.progress,
      companyCount: dataset.companies.length,
      jobCount: dataset.jobs.length,
    },
  }
}

function CameraStateProbe() {
  const { cameraRequest, mode, streetViewCompanyId } = useOfficeViewState()
  const { openStreetView } = useOfficeViewActions()
  return (
    <>
      <div data-testid="camera-state">{JSON.stringify(cameraRequest ?? null)}</div>
      <div data-testid="office-view-state">
        {JSON.stringify({ mode, streetViewCompanyId: streetViewCompanyId ?? null })}
      </div>
      <button type="button" onClick={() => openStreetView('squarespace')}>
        Open test Street View
      </button>
    </>
  )
}

function renderApp(jobDataSource: JobDataSource) {
  return render(
    <OfficeViewProvider>
      <App jobDataSource={jobDataSource} />
      <CameraStateProbe />
    </OfficeViewProvider>,
  )
}

function readCameraRequest(): MapCameraRequest | null {
  return JSON.parse(screen.getByTestId('camera-state').textContent ?? 'null') as MapCameraRequest | null
}

async function findCompanyHeader(companyName: string): Promise<HTMLElement> {
  const buttons = await screen.findAllByRole('button', { name: new RegExp(companyName) })
  const header = buttons.find((button) => button.hasAttribute('aria-expanded'))
  if (!header) throw new Error(`Could not find the ${companyName} company header`)
  return header
}

async function flushAnimationFrame(): Promise<void> {
  await act(async () => {
    await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()))
  })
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
    jobMapFeatureBoundaryState.props = null
    jobListScrollTo.mockReset()
    Object.defineProperty(HTMLElement.prototype, 'scrollTo', {
      configurable: true,
      value: jobListScrollTo,
    })
    setDesktop(false)
    window.history.replaceState(null, '', '/?q=Klaviyo')
  })

  afterEach(() => {
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollTo')
  })

  it('renders a focused search result and updates the URL', async () => {
    const user = userEvent.setup()
    renderApp(createReadySource())

    const search = await screen.findByLabelText('Search job titles or companies')
    const heading = screen.getByRole('heading', { name: 'Job on a Map' })
    const header = heading.closest('header')
    expect(header).toHaveTextContent(/JM\s*Job on a Map/)
    expect(header).toContainElement(search)
    expect(screen.queryByRole('region', { name: 'Search controls' })).not.toBeInTheDocument()
    expect(screen.queryByText('Static snapshot')).not.toBeInTheDocument()
    expect(search).toHaveValue('Klaviyo')
    expect(screen.getAllByText('Klaviyo').length).toBeGreaterThan(0)

    await user.clear(search)
    await user.type(search, 'Algolia')
    expect(window.location.search).toContain('q=Algolia')
    expect(screen.getAllByText('Algolia').length).toBeGreaterThan(0)
  })

  it('replaces a centroid label in the result list after the map resolves its Place office', async () => {
    setDesktop(true)
    window.history.replaceState(null, '', '/?q=Mixpanel')
    const state = readyState()
    state.dataset = {
      ...state.dataset,
      companies: state.dataset.companies.map((company) =>
        company.id === 'mixpanel'
          ? { ...company, officePlaceId: 'place-mixpanel' }
          : company,
      ),
    }
    const source: JobDataSource = {
      load(signal, emit) {
        if (!signal.aborted) emit(state)
        return Promise.resolve()
      },
    }
    const resolvedOffice: CompanyOffice = {
      kind: 'exact',
      confidence: 'likely',
      label: 'Mixpanel New York',
      address: '114 Crosby St, New York, NY 10012, USA',
      borough: 'manhattan',
      latitude: 40.7243,
      longitude: -73.9966,
      evidenceDate: '2026-08-11',
    }

    renderApp(source)
    const header = await findCompanyHeader('Mixpanel')
    expect(header).toHaveTextContent('Fixture outer-borough office')
    await waitFor(() => expect(jobMapFeatureBoundaryState.props).not.toBeNull())

    act(() => {
      jobMapFeatureBoundaryState.props?.onResolveOffice?.(
        'mixpanel',
        resolvedOffice,
        'place-mixpanel',
      )
    })

    expect(header).toHaveTextContent('114 Crosby St, New York, NY 10012, USA')
    expect(header).not.toHaveTextContent('Fixture outer-borough office')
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

  it('defers mobile marker scrolling until View jobs reveals the list', async () => {
    const user = userEvent.setup()
    window.history.replaceState(null, '', '/')
    renderApp(createReadySource())

    await user.click(await screen.findByRole('radio', { name: 'Show office map' }))
    await user.click(await screen.findByRole('button', { name: 'Select Squarespace marker' }))
    await flushAnimationFrame()
    expect(jobListScrollTo).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: /View \d+ jobs/ }))

    await waitFor(() => expect(jobListScrollTo).toHaveBeenCalledOnce())
  })

  it('selects an unanchored desktop company and scrolls its open group without moving the camera', async () => {
    const user = userEvent.setup()
    setDesktop(true)
    window.history.replaceState(null, '', '/')
    renderApp(createReadySource(readyStateWithUnanchoredCompany()))

    const companyHeader = await findCompanyHeader('Pending Works')
    await user.click(companyHeader)
    expect(companyHeader).toHaveAttribute('aria-expanded', 'false')
    expect(readCameraRequest()).toBeNull()

    const rail = screen.getByRole('region', { name: 'Companies without mapped offices' })
    const railButton = within(rail).getByRole('button', {
      name: 'Pending Works, 2 matching jobs, office address pending',
    })
    await user.click(railButton)
    await flushAnimationFrame()

    expect(railButton).toHaveAttribute('aria-pressed', 'true')
    expect(companyHeader).toHaveAttribute('aria-expanded', 'true')
    expect(jobListScrollTo).toHaveBeenCalledOnce()
    expect(readCameraRequest()).toBeNull()
    expect(window.location.search).toBe('?company=pending-works')
  })

  it('returns from Street View when an unanchored company is selected without revising the camera request', async () => {
    const user = userEvent.setup()
    setDesktop(true)
    window.history.replaceState(null, '', '/')
    renderApp(createReadySource(readyStateWithUnanchoredCompany()))

    await user.click(await screen.findByRole('button', { name: 'Select Squarespace marker' }))
    const cameraRequestBeforeStreetView = readCameraRequest()
    expect(cameraRequestBeforeStreetView).toEqual({
      kind: 'office',
      companyId: 'squarespace',
      revision: 1,
    })

    await user.click(screen.getByRole('button', { name: 'Open test Street View' }))
    expect(screen.getByTestId('office-view-state')).toHaveTextContent(
      JSON.stringify({ mode: 'street-view', streetViewCompanyId: 'squarespace' }),
    )

    const pendingHeader = await findCompanyHeader('Pending Works')
    await user.click(pendingHeader)
    jobListScrollTo.mockClear()
    const rail = screen.getByRole('region', { name: 'Companies without mapped offices' })
    await user.click(
      within(rail).getByRole('button', {
        name: 'Pending Works, 2 matching jobs, office address pending',
      }),
    )
    await flushAnimationFrame()

    expect(screen.getByTestId('office-view-state')).toHaveTextContent(
      JSON.stringify({ mode: 'map', streetViewCompanyId: null }),
    )
    expect(readCameraRequest()).toEqual(cameraRequestBeforeStreetView)
    expect(pendingHeader).toHaveAttribute('aria-expanded', 'true')
    expect(jobListScrollTo).toHaveBeenCalledOnce()
  })

  it('keeps mobile rail selection camera-free and scrolls when the normal list returns', async () => {
    const user = userEvent.setup()
    window.history.replaceState(null, '', '/')
    renderApp(createReadySource(readyStateWithUnanchoredCompany()))

    const companyHeader = await findCompanyHeader('Pending Works')
    await user.click(companyHeader)
    await user.click(screen.getByRole('radio', { name: 'Show office map' }))
    const railButton = await screen.findByRole('button', {
      name: 'Pending Works, 2 matching jobs, office address pending',
    })
    await user.click(railButton)
    await flushAnimationFrame()

    expect(jobListScrollTo).not.toHaveBeenCalled()
    expect(readCameraRequest()).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'View 2 jobs' }))

    await waitFor(() => expect(jobListScrollTo).toHaveBeenCalledOnce())
    expect(companyHeader).toHaveAttribute('aria-expanded', 'true')
    expect(readCameraRequest()).toBeNull()
    expect(screen.getByRole('radio', { name: 'Show job list' })).toHaveFocus()
  })

  it('preserves mobile list collapse state across map toggles', async () => {
    const user = userEvent.setup()
    window.history.replaceState(null, '', '/')
    renderApp(createReadySource())

    const companyHeader = await findCompanyHeader('Squarespace')
    await user.click(companyHeader)
    expect(companyHeader).toHaveAttribute('aria-expanded', 'false')

    await user.click(screen.getByRole('radio', { name: 'Show office map' }))
    expect(await screen.findByTestId('job-map')).toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: 'Show job list' }))

    expect(await findCompanyHeader('Squarespace')).toHaveAttribute(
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
    expect(await screen.findByRole('button', { name: 'Select Klaviyo marker' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(readCameraRequest()).toEqual({ kind: 'office', companyId: 'klaviyo', revision: 1 })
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

  it('exits stale details and preserves marker focus when a different office marker is selected', async () => {
    const user = userEvent.setup()
    setDesktop(true)
    window.history.replaceState(null, '', '/')
    renderApp(createReadySource())

    const oldJobTrigger = await screen.findByRole('button', {
      name: 'Account Executive, Large Enterprise',
    })
    await user.click(oldJobTrigger)
    expect(screen.getByRole('complementary', { name: 'Job details' })).toBeInTheDocument()
    expect(readCameraRequest()).toEqual({ kind: 'office', companyId: 'klaviyo', revision: 1 })

    const squarespaceMarker = await screen.findByRole('button', {
      name: 'Select Squarespace marker',
    })
    await user.click(squarespaceMarker)

    expect(screen.queryByRole('complementary', { name: 'Job details' })).not.toBeInTheDocument()
    expect(screen.getByRole('complementary', { name: 'Job results' })).toBeInTheDocument()
    expect(squarespaceMarker).toHaveAttribute('aria-pressed', 'true')
    expect(readCameraRequest()).toEqual({
      kind: 'office',
      companyId: 'squarespace',
      revision: 2,
    })
    await waitFor(() => expect(window.location.search).toBe('?company=squarespace'))
    await flushAnimationFrame()
    expect(squarespaceMarker).toHaveFocus()
    expect(oldJobTrigger).not.toHaveFocus()
  })

  it('preserves desktop company collapse state across detail navigation', async () => {
    const user = userEvent.setup()
    setDesktop(true)
    window.history.replaceState(null, '', '/')
    renderApp(createReadySource())

    const companyHeader = await findCompanyHeader('Squarespace')
    await user.click(companyHeader)
    expect(companyHeader).toHaveAttribute('aria-expanded', 'false')

    await user.click(
      screen.getByRole('button', { name: 'Account Executive, Large Enterprise' }),
    )
    await user.click(screen.getByRole('button', { name: 'Back to results' }))

    expect(await findCompanyHeader('Squarespace')).toHaveAttribute(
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
