import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode, useLayoutEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { MapRuntimeContextValue } from '@/components/map/map-runtime-context'
import type { ExactAnchoredCompany } from '@/data/types'

import type { PlacePhotoLookupResult } from './place-photo-client'

type LookupArguments = {
  companyName: string
  address: string
  latitude: number
  longitude: number
  places: google.maps.PlacesLibrary
}

const lookupPlacePhotosMock = vi.hoisted(() =>
  vi.fn<(arguments_: LookupArguments) => Promise<PlacePhotoLookupResult>>(),
)
const useApiIsLoadedMock = vi.hoisted(() => vi.fn<() => boolean>())
const useMapRuntimeMock = vi.hoisted(() => vi.fn<() => MapRuntimeContextValue>())
const importLibraryMock = vi.hoisted(() =>
  vi.fn<(libraryName: string) => Promise<google.maps.PlacesLibrary>>(),
)
const runtimeState = vi.hoisted(() => ({
  value: {
    status: 'ready',
    testMode: false,
    mapId: 'places-test-map-id',
  } as MapRuntimeContextValue,
}))

vi.mock('./place-photo-client', () => ({
  lookupPlacePhotos: lookupPlacePhotosMock,
}))

vi.mock('@vis.gl/react-google-maps', () => ({
  useApiIsLoaded: useApiIsLoadedMock,
}))

vi.mock('@/components/map/map-runtime-context', () => ({
  useMapRuntime: useMapRuntimeMock,
}))

import { PlacePhotoCarousel } from './place-photo-carousel'

const officeAddress = '123 Broadway, New York, NY'

const company: ExactAnchoredCompany = {
  id: 'acme-labs',
  name: 'Acme Labs',
  domain: 'acme.example',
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

const placesLibrary = {} as google.maps.PlacesLibrary
const photoUris = [
  'https://places.googleapis.com/photo/first',
  'https://places.googleapis.com/photo/second',
  'https://places.googleapis.com/photo/third',
]

function activeResult(photoCount = 3): Extract<PlacePhotoLookupResult, { status: 'active' }> {
  return {
    status: 'active',
    placeName: 'Acme Labs',
    formattedAddress: officeAddress,
    matchKind: 'company',
    photos: photoUris.slice(0, photoCount).map((uri, index) => ({
      uri,
      width: 1280,
      height: 720,
      authors:
        index === 0
          ? [
              { displayName: 'Ada Lovelace', uri: 'https://example.com/ada' },
              { displayName: 'Grace Hopper' },
            ]
          : [{ displayName: `Contributor ${index + 1}` }],
    })),
  }
}

function activeResultWithUri(placeName: string, uri: string) {
  const result = activeResult(1)
  return {
    ...result,
    placeName,
    photos: [{ ...result.photos[0]!, uri }],
  }
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise
  })
  return { promise, resolve }
}

function CarouselWithCommitProbe({
  company: currentCompany,
  onCommit,
}: {
  company: ExactAnchoredCompany
  onCommit: (photoUri: string | null) => void
}) {
  useLayoutEffect(() => {
    onCommit(document.querySelector('[data-place-photo-root] img')?.getAttribute('src') ?? null)
  })

  return <PlacePhotoCarousel company={currentCompany} />
}

function getRoot(container: HTMLElement) {
  const root = container.querySelector('[data-place-photo-root]')
  expect(root).not.toBeNull()
  return root as HTMLElement
}

beforeEach(() => {
  lookupPlacePhotosMock.mockReset()
  useApiIsLoadedMock.mockReset()
  useMapRuntimeMock.mockReset()
  importLibraryMock.mockReset()
  useApiIsLoadedMock.mockReturnValue(true)
  useMapRuntimeMock.mockImplementation(() => runtimeState.value)
  importLibraryMock.mockResolvedValue(placesLibrary)
  runtimeState.value = {
    status: 'ready',
    testMode: false,
    mapId: 'places-test-map-id',
  }
  vi.stubGlobal('google', {
    maps: { importLibrary: importLibraryMock },
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('PlacePhotoCarousel', () => {
  it('renders only the current photo with attribution and bounded navigation', async () => {
    const user = userEvent.setup()
    lookupPlacePhotosMock.mockResolvedValue(activeResult())

    const { container } = render(
      <StrictMode>
        <PlacePhotoCarousel company={company} />
      </StrictMode>,
    )

    const image = await screen.findByRole('img', {
      name: `Google Places photo of Acme Labs at ${officeAddress}, photo 1 of 3`,
    })
    expect(getRoot(container)).toHaveClass('w-full', 'aspect-video')
    expect(screen.getByRole('region', { name: `Google Places photos for ${company.name}` }))
      .toBeInTheDocument()
    expect(importLibraryMock).toHaveBeenCalledTimes(1)
    expect(importLibraryMock).toHaveBeenCalledWith('places')
    expect(lookupPlacePhotosMock).toHaveBeenCalledTimes(1)
    expect(lookupPlacePhotosMock).toHaveBeenCalledWith({
      companyName: company.name,
      address: officeAddress,
      latitude: company.location.office.latitude,
      longitude: company.location.office.longitude,
      places: placesLibrary,
    })
    expect(image).toHaveAttribute('src', photoUris[0])
    expect(image).toHaveAttribute('loading', 'lazy')
    expect(image).toHaveAttribute('decoding', 'async')
    expect(container.innerHTML).not.toContain(photoUris[1])
    expect(container.innerHTML).not.toContain(photoUris[2])

    const linkedAuthor = screen.getByRole('link', { name: 'Ada Lovelace' })
    expect(linkedAuthor).toHaveAttribute('href', 'https://example.com/ada')
    expect(linkedAuthor).toHaveAttribute('target', '_blank')
    expect(linkedAuthor).toHaveAttribute('rel', 'noreferrer')
    expect(linkedAuthor).toHaveClass('pointer-events-auto')
    expect(screen.getByText('Grace Hopper')).toBeVisible()
    expect(screen.getByText('Google Places')).toBeVisible()
    expect(screen.getByText('1 / 3')).toBeVisible()

    const previous = screen.getByRole('button', { name: 'Previous photo' })
    const next = screen.getByRole('button', { name: 'Next photo' })
    const navigationLayer = previous.parentElement
    const attribution = linkedAuthor.closest('p')
    const attributionScrim = linkedAuthor.closest('.absolute')
    const authorSeparator = Array.from(attribution?.querySelectorAll('span') ?? []).find(
      (element) => element.textContent === ', ',
    )
    expect(navigationLayer).toHaveClass('z-10')
    expect(attributionScrim).toHaveClass('pointer-events-none')
    expect(previous).toHaveClass('size-11')
    expect(next).toHaveClass('size-11')
    expect(authorSeparator).not.toHaveAttribute('aria-hidden')
    expect(previous).toBeDisabled()
    expect(next).toBeEnabled()

    await user.click(next)
    expect(screen.getByText('2 / 3')).toBeVisible()
    expect(screen.getByRole('img')).toHaveAttribute('src', photoUris[1])
    expect(container.innerHTML).not.toContain(photoUris[0])
    expect(container.innerHTML).not.toContain(photoUris[2])
    expect(previous).toBeEnabled()

    await user.click(next)
    expect(screen.getByText('3 / 3')).toBeVisible()
    expect(screen.getByRole('img')).toHaveAttribute('src', photoUris[2])
    expect(container.innerHTML).not.toContain(photoUris[0])
    expect(container.innerHTML).not.toContain(photoUris[1])
    expect(next).toBeDisabled()
  })

  it('does not render navigation controls for one photo', async () => {
    lookupPlacePhotosMock.mockResolvedValue(activeResult(1))

    render(<PlacePhotoCarousel company={company} />)

    expect(await screen.findByRole('img')).toHaveAttribute('src', photoUris[0])
    expect(screen.queryByRole('button', { name: 'Previous photo' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Next photo' })).not.toBeInTheDocument()
  })

  it('preserves the 16:9 root and status semantics while loading and unavailable', async () => {
    useApiIsLoadedMock.mockReturnValue(false)
    const loadingRender = render(<PlacePhotoCarousel company={company} />)

    expect(getRoot(loadingRender.container)).toHaveClass('w-full', 'aspect-video')
    expect(screen.getByRole('status')).toHaveTextContent(
      'Loading Google Places photo library…',
    )
    expect(importLibraryMock).not.toHaveBeenCalled()
    loadingRender.unmount()

    useApiIsLoadedMock.mockReturnValue(true)
    lookupPlacePhotosMock.mockResolvedValue({ status: 'unavailable' })
    const unavailableRender = render(<PlacePhotoCarousel company={company} />)

    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(
        'Google Places photos unavailable for this office address.',
      ),
    )
    expect(getRoot(unavailableRender.container)).toHaveClass('w-full', 'aspect-video')
  })

  it('replaces library loading with the raw provider runtime error', () => {
    const providerError = new Error('Google Maps JavaScript API failed to load.')
    useApiIsLoadedMock.mockReturnValue(false)
    const { rerender } = render(<PlacePhotoCarousel company={company} />)

    expect(screen.getByRole('status')).toHaveTextContent(
      'Loading Google Places photo library…',
    )

    const apiIsLoadedCallsWhileReady = useApiIsLoadedMock.mock.calls.length
    runtimeState.value = { status: 'error', testMode: false, error: providerError }
    rerender(<PlacePhotoCarousel company={company} />)

    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent(providerError.message)
    expect(screen.queryByRole('button', { name: 'Retry Places photos' })).not.toBeInTheDocument()
    expect(useApiIsLoadedMock).toHaveBeenCalledTimes(apiIsLoadedCallsWhileReady)
    expect(importLibraryMock).not.toHaveBeenCalled()
    expect(lookupPlacePhotosMock).not.toHaveBeenCalled()
  })

  it('invalidates active media immediately when the same company id gets a new name', async () => {
    const oldLookup = deferred<PlacePhotoLookupResult>()
    const newLookup = deferred<PlacePhotoLookupResult>()
    const oldUri = 'https://places.googleapis.com/photo/acme-labs'
    const newUri = 'https://places.googleapis.com/photo/acme-research'
    const renamedCompany = { ...company, name: 'Acme Research' }
    const committedPhotoUris: Array<string | null> = []
    lookupPlacePhotosMock
      .mockReturnValueOnce(oldLookup.promise)
      .mockReturnValueOnce(newLookup.promise)

    const { container, rerender } = render(
      <CarouselWithCommitProbe
        company={company}
        onCommit={(photoUri) => committedPhotoUris.push(photoUri)}
      />,
    )
    await waitFor(() => expect(lookupPlacePhotosMock).toHaveBeenCalledTimes(1))

    await act(async () => {
      oldLookup.resolve(activeResultWithUri(company.name, oldUri))
      await oldLookup.promise
    })
    expect(await screen.findByRole('img')).toHaveAttribute('src', oldUri)
    committedPhotoUris.length = 0

    rerender(
      <CarouselWithCommitProbe
        company={renamedCompany}
        onCommit={(photoUri) => committedPhotoUris.push(photoUri)}
      />,
    )

    expect(committedPhotoUris).toEqual([null])
    expect(screen.getByRole('status')).toHaveTextContent(
      'Loading Google Places photo library…',
    )
    expect(container.querySelector('img')).not.toBeInTheDocument()
    expect(container.innerHTML).not.toContain(oldUri)
    await waitFor(() => expect(lookupPlacePhotosMock).toHaveBeenCalledTimes(2))
    expect(lookupPlacePhotosMock.mock.calls.map(([arguments_]) => arguments_.companyName)).toEqual([
      company.name,
      renamedCompany.name,
    ])

    await act(async () => {
      newLookup.resolve(activeResultWithUri(renamedCompany.name, newUri))
      await newLookup.promise
    })
    expect(await screen.findByRole('img')).toHaveAttribute('src', newUri)
    expect(container.innerHTML).not.toContain(oldUri)
  })

  it('ignores a late photo result for the previous name of the same company id', async () => {
    const oldLookup = deferred<PlacePhotoLookupResult>()
    const newLookup = deferred<PlacePhotoLookupResult>()
    const oldUri = 'https://places.googleapis.com/photo/stale-acme-labs'
    const newUri = 'https://places.googleapis.com/photo/current-acme-research'
    const renamedCompany = { ...company, name: 'Acme Research' }
    lookupPlacePhotosMock
      .mockReturnValueOnce(oldLookup.promise)
      .mockReturnValueOnce(newLookup.promise)

    const { container, rerender } = render(<PlacePhotoCarousel company={company} />)
    await waitFor(() => expect(lookupPlacePhotosMock).toHaveBeenCalledTimes(1))

    rerender(<PlacePhotoCarousel company={renamedCompany} />)

    await waitFor(() => expect(lookupPlacePhotosMock).toHaveBeenCalledTimes(2))
    expect(lookupPlacePhotosMock.mock.calls.map(([arguments_]) => arguments_.companyName)).toEqual([
      company.name,
      renamedCompany.name,
    ])

    await act(async () => {
      oldLookup.resolve(activeResultWithUri(company.name, oldUri))
      await oldLookup.promise
    })
    expect(container.querySelector('img')).not.toBeInTheDocument()
    expect(container.innerHTML).not.toContain(oldUri)

    await act(async () => {
      newLookup.resolve(activeResultWithUri(renamedCompany.name, newUri))
      await newLookup.promise
    })
    expect(await screen.findByRole('img')).toHaveAttribute('src', newUri)
    expect(container.innerHTML).not.toContain(oldUri)
  })

  it('uses a deterministic zero-network surface in explicit Google test mode', () => {
    runtimeState.value = {
      status: 'ready',
      mapId: 'must-not-be-used',
      testMode: true,
    }
    vi.stubGlobal('google', undefined)

    const { container } = render(<PlacePhotoCarousel company={company} />)

    expect(getRoot(container)).toHaveClass('w-full', 'aspect-video')
    const placeholder = screen.getByTestId('place-photo-test-placeholder')
    expect(placeholder).toHaveClass('w-full', 'aspect-video', 'paper-grid')
    expect(placeholder).toHaveTextContent(`Google Places photo test preview for ${company.name}`)
    expect(useApiIsLoadedMock).not.toHaveBeenCalled()
    expect(importLibraryMock).not.toHaveBeenCalled()
    expect(lookupPlacePhotosMock).not.toHaveBeenCalled()
    expect(document.body.textContent).not.toContain('must-not-be-used')
  })
})
