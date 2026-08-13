import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ExactAnchoredCompany } from '@/data/types'

import type { AerialViewLookupResult } from './aerial-view-client'

type LookupArguments = {
  address: string
  apiKey: string
  signal: AbortSignal
}

type RuntimeConfig =
  | {
      status: 'ready'
      config:
        | { apiKey: string; mapId: string; testMode: false }
        | { apiKey?: string; mapId?: string; testMode: true }
    }
  | { status: 'error'; error: Error }

const lookupAerialViewMock = vi.hoisted(() =>
  vi.fn<(arguments_: LookupArguments) => Promise<AerialViewLookupResult>>(),
)

const runtimeConfigState = vi.hoisted(() => ({
  value: {
    status: 'ready',
    config: {
      apiKey: 'aerial-view-test-key',
      mapId: 'aerial-view-test-map-id',
      testMode: false,
    },
  } as RuntimeConfig,
}))

vi.mock('./aerial-view-client', () => ({
  lookupAerialView: lookupAerialViewMock,
}))

vi.mock('@/lib/google-maps-config', () => ({
  get googleMapsConfig() {
    return runtimeConfigState.value
  },
}))

import { AerialViewPreview } from './aerial-view-preview'

const company: ExactAnchoredCompany = {
  id: 'acme-labs',
  name: 'Acme Labs',
  domain: 'acme.example',
  logoPath: '/logos/acme-labs.png',
  location: {
    state: 'anchored',
    office: {
      kind: 'exact',
      confidence: 'verified',
      label: 'Manhattan HQ',
      address: '123 Broadway, New York, NY',
      borough: 'manhattan',
      latitude: 40.747,
      longitude: -73.987,
      evidenceDate: '2026-08-07',
    },
  },
}

const videoUri =
  'https://aerialview.googleapis.com/media/office.mp4?Expires=123&Signature=fake-video'
const posterUri =
  'https://aerialview.googleapis.com/media/office.jpg?Expires=123&Signature=fake-poster'

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })

  return { promise, resolve, reject }
}

function getRoot(container: HTMLElement) {
  const root = container.querySelector('[data-aerial-view-root]')
  expect(root).not.toBeNull()
  return root as HTMLElement
}

beforeEach(() => {
  lookupAerialViewMock.mockReset()
  runtimeConfigState.value = {
    status: 'ready',
    config: {
      apiKey: 'aerial-view-test-key',
      mapId: 'aerial-view-test-map-id',
      testMode: false,
    },
  }
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('AerialViewPreview', () => {
  it('renders a stable announced loading state and starts exactly one office lookup', async () => {
    const lookup = deferred<AerialViewLookupResult>()
    lookupAerialViewMock.mockReturnValue(lookup.promise)

    const { container } = render(<AerialViewPreview company={company} />)

    expect(getRoot(container)).toHaveClass('w-full', 'aspect-video')
    expect(screen.getByRole('status')).toHaveTextContent(/^Loading Aerial View…$/)
    await waitFor(() => expect(lookupAerialViewMock).toHaveBeenCalledTimes(1))
    expect(lookupAerialViewMock).toHaveBeenCalledWith({
      address: company.location.office.address,
      apiKey: 'aerial-view-test-key',
      signal: expect.any(AbortSignal),
    })
  })

  it('starts exactly one office lookup in StrictMode with the surviving signal', async () => {
    const lookup = deferred<AerialViewLookupResult>()
    lookupAerialViewMock.mockReturnValue(lookup.promise)

    render(
      <StrictMode>
        <AerialViewPreview company={company} />
      </StrictMode>,
    )

    await waitFor(() => expect(lookupAerialViewMock).toHaveBeenCalledTimes(1))
    expect(lookupAerialViewMock).toHaveBeenCalledWith({
      address: company.location.office.address,
      apiKey: 'aerial-view-test-key',
      signal: expect.any(AbortSignal),
    })
    expect(lookupAerialViewMock.mock.calls[0]![0].signal.aborted).toBe(false)
  })

  it('renders one accessible captionless native video with signed media only in attributes', async () => {
    const consoleSpies = [
      vi.spyOn(console, 'log').mockImplementation(() => undefined),
      vi.spyOn(console, 'info').mockImplementation(() => undefined),
      vi.spyOn(console, 'warn').mockImplementation(() => undefined),
      vi.spyOn(console, 'error').mockImplementation(() => undefined),
    ]
    lookupAerialViewMock.mockResolvedValue({
      status: 'active',
      videoUri,
      posterUri,
    })

    const { container } = render(<AerialViewPreview company={company} />)
    const video = await screen.findByLabelText(
      `Google Aerial View video of ${company.location.office.address}`,
    )

    expect(video.tagName).toBe('VIDEO')
    expect(container.querySelectorAll('video')).toHaveLength(1)
    expect(video).toHaveAttribute('controls')
    expect(video).toHaveAttribute('playsinline')
    expect(video).toHaveAttribute('preload', 'metadata')
    expect(video).toHaveAttribute('src', videoUri)
    expect(video).toHaveAttribute('poster', posterUri)
    expect(video).toHaveAttribute('autoplay')
    expect(video).toHaveProperty('muted', true)
    expect(video).not.toHaveAttribute('loop')
    const root = getRoot(container)
    expect(root.children).toHaveLength(1)
    expect(root.firstElementChild).toBe(video)
    expect(
      screen.queryByText(
        `Photorealistic aerial view of ${company.location.office.address} provided by Google Maps.`,
      ),
    ).not.toBeInTheDocument()
    expect(screen.queryByText('Google')).not.toBeInTheDocument()

    expect(document.body.textContent).not.toContain(videoUri)
    expect(document.body.textContent).not.toContain(posterUri)
    expect(document.body.textContent).not.toContain('aerial-view-test-key')
    expect(document.body.innerHTML).not.toContain('aerial-view-test-key')
    for (const spy of consoleSpies) {
      const calls = JSON.stringify(spy.mock.calls)
      expect(calls).not.toContain(videoUri)
      expect(calls).not.toContain(posterUri)
      expect(calls).not.toContain('aerial-view-test-key')
    }
  })

  it('omits the poster attribute when the active result has no poster', async () => {
    lookupAerialViewMock.mockResolvedValue({ status: 'active', videoUri })

    render(<AerialViewPreview company={company} />)

    const video = await screen.findByLabelText(
      `Google Aerial View video of ${company.location.office.address}`,
    )
    expect(video).not.toHaveAttribute('poster')
  })

  it.each([
    ['processing', 'Aerial View is still processing for this office address.'],
    ['unavailable', 'Aerial View unavailable for this office address.'],
    ['failed', 'Aerial View could not be generated for this office address.'],
  ] as const)('renders the exact %s state without polling', async (status, message) => {
    lookupAerialViewMock.mockResolvedValue({ status })

    const { container } = render(<AerialViewPreview company={company} />)

    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(message))
    const statusRegion = screen.getByRole('status')
    expect(statusRegion).toBeVisible()
    expect(getRoot(container)).toHaveClass('w-full', 'aspect-video')
    expect(lookupAerialViewMock).toHaveBeenCalledTimes(1)
  })

  it.each([
    'Aerial View request was rejected.',
    'Google Aerial View returned a malformed response.',
  ])('renders the raw normalized client error in a local alert: %s', async (message) => {
    lookupAerialViewMock.mockRejectedValue(new Error(message))

    render(<AerialViewPreview company={company} />)

    expect(await screen.findByRole('alert')).toHaveTextContent(message)
    expect(screen.getByRole('button', { name: 'Retry Aerial View' })).toBeVisible()
  })

  it('retries a request error exactly once with a new abort signal', async () => {
    const user = userEvent.setup()
    const retryLookup = deferred<AerialViewLookupResult>()
    lookupAerialViewMock
      .mockRejectedValueOnce(new Error('Aerial View request was rejected.'))
      .mockReturnValueOnce(retryLookup.promise)

    render(<AerialViewPreview company={company} />)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Aerial View request was rejected.',
    )
    const firstSignal = lookupAerialViewMock.mock.calls[0]![0].signal

    await user.click(screen.getByRole('button', { name: 'Retry Aerial View' }))

    await waitFor(() => expect(lookupAerialViewMock).toHaveBeenCalledTimes(2))
    expect(firstSignal.aborted).toBe(true)
    const secondSignal = lookupAerialViewMock.mock.calls[1]![0].signal
    expect(secondSignal).not.toBe(firstSignal)
    expect(secondSignal.aborted).toBe(false)
    expect(screen.getByRole('status')).toHaveTextContent(/^Loading Aerial View…$/)
  })

  it('aborts the in-flight lookup on unmount without surfacing AbortError', async () => {
    const lookup = deferred<AerialViewLookupResult>()
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    lookupAerialViewMock.mockReturnValue(lookup.promise)

    const { unmount } = render(<AerialViewPreview company={company} />)
    await waitFor(() => expect(lookupAerialViewMock).toHaveBeenCalledTimes(1))
    const signal = lookupAerialViewMock.mock.calls[0]![0].signal

    unmount()
    expect(signal.aborted).toBe(true)

    lookup.reject(new DOMException('The operation was aborted.', 'AbortError'))
    await Promise.resolve()
    expect(consoleError).not.toHaveBeenCalled()
  })

  it('aborts on company change and ignores stale results from the previous office', async () => {
    const firstLookup = deferred<AerialViewLookupResult>()
    const secondLookup = deferred<AerialViewLookupResult>()
    lookupAerialViewMock
      .mockReturnValueOnce(firstLookup.promise)
      .mockReturnValueOnce(secondLookup.promise)
    const nextCompany: ExactAnchoredCompany = {
      ...company,
      id: 'beta-labs',
      name: 'Beta Labs',
      location: {
        state: 'anchored',
        office: {
          ...company.location.office,
          kind: 'exact',
          confidence: 'verified',
          address: '500 Market Street, San Francisco, CA',
          borough: 'manhattan',
        },
      },
    }

    const { container, rerender } = render(<AerialViewPreview company={company} />)
    await waitFor(() => expect(lookupAerialViewMock).toHaveBeenCalledTimes(1))
    const firstSignal = lookupAerialViewMock.mock.calls[0]![0].signal

    rerender(<AerialViewPreview company={nextCompany} />)

    expect(firstSignal.aborted).toBe(true)
    await waitFor(() => expect(lookupAerialViewMock).toHaveBeenCalledTimes(2))
    expect(lookupAerialViewMock.mock.calls[1]![0].address).toBe(nextCompany.location.office.address)

    secondLookup.resolve({ status: 'processing' })
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(
        /^Aerial View is still processing for this office address\.$/,
      ),
    )

    await act(async () => {
      firstLookup.resolve({ status: 'active', videoUri, posterUri })
      await firstLookup.promise
    })
    expect(screen.getByRole('status')).toHaveTextContent(
      /^Aerial View is still processing for this office address\.$/,
    )
    expect(container.querySelector('video')).not.toBeInTheDocument()
    expect(container.innerHTML).not.toContain(videoUri)
  })

  it('never presents active media from the previous company as the next office', async () => {
    const firstLookup = deferred<AerialViewLookupResult>()
    const secondLookup = deferred<AerialViewLookupResult>()
    const nextVideoUri =
      'https://aerialview.googleapis.com/media/beta-office.mp4?Expires=456&Signature=fake-video'
    lookupAerialViewMock
      .mockReturnValueOnce(firstLookup.promise)
      .mockReturnValueOnce(secondLookup.promise)
    const nextCompany: ExactAnchoredCompany = {
      ...company,
      id: 'beta-labs',
      name: 'Beta Labs',
      location: {
        state: 'anchored',
        office: {
          ...company.location.office,
          kind: 'exact',
          confidence: 'verified',
          address: '500 Market Street, San Francisco, CA',
          borough: 'manhattan',
        },
      },
    }

    const { container, rerender } = render(<AerialViewPreview company={company} />)
    await waitFor(() => expect(lookupAerialViewMock).toHaveBeenCalledTimes(1))

    firstLookup.resolve({ status: 'active', videoUri, posterUri })
    expect(
      await screen.findByLabelText(`Google Aerial View video of ${company.location.office.address}`),
    ).toHaveAttribute('src', videoUri)

    rerender(<AerialViewPreview company={nextCompany} />)

    expect(screen.getByRole('status')).toHaveTextContent(/^Loading Aerial View…$/)
    expect(container.querySelector('video')).not.toBeInTheDocument()
    expect(container.innerHTML).not.toContain(videoUri)

    await waitFor(() => expect(lookupAerialViewMock).toHaveBeenCalledTimes(2))
    secondLookup.resolve({ status: 'active', videoUri: nextVideoUri })
    expect(
      await screen.findByLabelText(`Google Aerial View video of ${nextCompany.location.office.address}`),
    ).toHaveAttribute('src', nextVideoUri)
  })

  it('keeps the loading state when the client rejects with a native AbortError', async () => {
    lookupAerialViewMock.mockRejectedValue(
      new DOMException('The operation was aborted.', 'AbortError'),
    )

    render(<AerialViewPreview company={company} />)

    await waitFor(() => expect(lookupAerialViewMock).toHaveBeenCalledTimes(1))
    expect(screen.getByRole('status')).toHaveTextContent(/^Loading Aerial View…$/)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('keeps configuration errors local with corrective context and no client call', () => {
    const configurationError = new Error('Aerial View API runtime configuration is unavailable.')
    runtimeConfigState.value = { status: 'error', error: configurationError }

    const { container } = render(<AerialViewPreview company={company} />)

    expect(getRoot(container)).toHaveClass('w-full', 'aspect-video')
    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent(configurationError.message)
    expect(alert).toHaveTextContent('Check the Google Maps runtime configuration')
    expect(screen.queryByRole('button', { name: 'Retry Aerial View' })).not.toBeInTheDocument()
    expect(lookupAerialViewMock).not.toHaveBeenCalled()
  })

  it('renders a deterministic aspect-video placeholder in explicit test mode with zero network', () => {
    runtimeConfigState.value = {
      status: 'ready',
      config: {
        apiKey: 'must-not-be-used',
        mapId: 'must-not-be-used',
        testMode: true,
      },
    }

    const { container } = render(<AerialViewPreview company={company} />)

    expect(getRoot(container)).toHaveClass('w-full', 'aspect-video')
    const placeholder = screen.getByTestId('aerial-view-test-placeholder')
    expect(placeholder).toHaveClass('w-full', 'aspect-video')
    expect(placeholder).toHaveTextContent(`Aerial View test preview for ${company.name}`)
    expect(lookupAerialViewMock).not.toHaveBeenCalled()
    expect(document.body.textContent).not.toContain('must-not-be-used')
  })
})
