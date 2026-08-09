import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Company } from '@/data/types'

import type { PlacePhotoLookupResult } from './place-photo-client'

type LookupArguments = {
  companyName: string
  address: string
  latitude: number
  longitude: number
  places: google.maps.PlacesLibrary
}

type RuntimeConfig =
  | {
      status: 'ready'
      config:
        | { apiKey: string; mapId: string; testMode: false }
        | { apiKey?: string; mapId?: string; testMode: true }
    }
  | { status: 'error'; error: Error }

const lookupPlacePhotosMock = vi.hoisted(() =>
  vi.fn<(arguments_: LookupArguments) => Promise<PlacePhotoLookupResult>>(),
)
const useApiIsLoadedMock = vi.hoisted(() => vi.fn<() => boolean>())
const importLibraryMock = vi.hoisted(() =>
  vi.fn<(libraryName: string) => Promise<google.maps.PlacesLibrary>>(),
)
const runtimeConfigState = vi.hoisted(() => ({
  value: {
    status: 'ready',
    config: {
      apiKey: 'places-test-key',
      mapId: 'places-test-map-id',
      testMode: false,
    },
  } as RuntimeConfig,
}))

vi.mock('./place-photo-client', () => ({
  lookupPlacePhotos: lookupPlacePhotosMock,
}))

vi.mock('@vis.gl/react-google-maps', () => ({
  useApiIsLoaded: useApiIsLoadedMock,
}))

vi.mock('@/lib/google-maps-config', () => ({
  get googleMapsConfig() {
    return runtimeConfigState.value
  },
}))

import { PlacePhotoCarousel } from './place-photo-carousel'

const officeAddress = '123 Broadway, New York, NY'

const company: Company = {
  id: 'acme-labs',
  name: 'Acme Labs',
  domain: 'acme.example',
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

function getRoot(container: HTMLElement) {
  const root = container.querySelector('[data-place-photo-root]')
  expect(root).not.toBeNull()
  return root as HTMLElement
}

beforeEach(() => {
  lookupPlacePhotosMock.mockReset()
  useApiIsLoadedMock.mockReset()
  importLibraryMock.mockReset()
  useApiIsLoadedMock.mockReturnValue(true)
  importLibraryMock.mockResolvedValue(placesLibrary)
  runtimeConfigState.value = {
    status: 'ready',
    config: {
      apiKey: 'places-test-key',
      mapId: 'places-test-map-id',
      testMode: false,
    },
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
      latitude: company.office.latitude,
      longitude: company.office.longitude,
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
    expect(screen.getByText('Grace Hopper')).toBeVisible()
    expect(screen.getByText('Google Places')).toBeVisible()
    expect(screen.getByText('1 / 3')).toBeVisible()

    const previous = screen.getByRole('button', { name: 'Previous photo' })
    const next = screen.getByRole('button', { name: 'Next photo' })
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

  it('uses a deterministic zero-network surface in explicit Google test mode', () => {
    runtimeConfigState.value = {
      status: 'ready',
      config: {
        apiKey: 'must-not-be-used',
        mapId: 'must-not-be-used',
        testMode: true,
      },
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
