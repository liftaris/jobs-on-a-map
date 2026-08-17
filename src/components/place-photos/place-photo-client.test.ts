import { describe, expect, it, vi } from 'vitest'
import {
  lookupPlacePhotos,
  type PlacePhotoProviderAuthor,
  type PlacePhotoProviderMedia,
  type PlacePhotoProviderPlace,
  type PlacePhotoSearchClient,
} from './place-photo-client'

const companyName = 'Acme Labs'
const address = '1600 Amphitheatre Pkwy, Mountain View, CA 94043'
const latitude = 37.422
const longitude = -122.084

const expectedRequest = {
  fields: ['id', 'displayName', 'formattedAddress', 'location', 'photos'],
  locationBias: {
    center: { lat: latitude, lng: longitude },
    radius: 250,
  },
  maxResultCount: 5,
}

type SearchByText = PlacePhotoSearchClient['Place']['searchByText']

function makePlacesLibrary(searchByText: SearchByText): PlacePhotoSearchClient {
  return {
    Place: { searchByText },
  }
}

function makeAuthor(
  displayName: string,
  uri: string | null = null,
): PlacePhotoProviderAuthor {
  return { displayName, uri }
}

function makePhoto(
  index: number,
  authorAttributions: PlacePhotoProviderAuthor[] = [],
) {
  const getURI = vi.fn((_options?: google.maps.places.PhotoOptions) =>
    `https://places.googleapis.test/photo-${index}.jpg`,
  )
  const photo: PlacePhotoProviderMedia = {
    authorAttributions,
    getURI,
    heightPx: 720 + index,
    widthPx: 1280 + index,
  }

  return { getURI, photo }
}

function makePlace({
  displayName = 'Acme Labs Mountain View',
  formattedAddress = address,
  placeLatitude = latitude,
  placeLongitude = longitude,
  photos = [],
}: {
  displayName?: string
  formattedAddress?: string
  placeLatitude?: number
  placeLongitude?: number
  photos?: PlacePhotoProviderMedia[]
} = {}): PlacePhotoProviderPlace {
  return {
    displayName,
    formattedAddress,
    location: {
      lat: () => placeLatitude,
      lng: () => placeLongitude,
    },
    photos,
  }
}

function lookup(places: PlacePhotoSearchClient) {
  return lookupPlacePhotos({
    address,
    companyName,
    latitude,
    longitude,
    places,
  })
}

function latitudeNorthByMeters(distanceMeters: number) {
  const earthRadiusMeters = 6_371_000
  return latitude + (distanceMeters / earthRadiusMeters) * (180 / Math.PI)
}

describe('lookupPlacePhotos', () => {
  it('skips unusable candidates and normalizes only the first usable candidate', async () => {
    const distantPhoto = makePhoto(1)
    const nearbyPhoto = makePhoto(2)
    const searchByText = vi
      .fn<SearchByText>()
      .mockResolvedValue({
        places: [
          makePlace({ displayName: 'Acme Without Photos', photos: [] }),
          makePlace({
            displayName: 'Acme Outside Search Radius',
            placeLatitude: latitudeNorthByMeters(251),
            photos: [distantPhoto.photo],
          }),
          makePlace({
            displayName: 'Acme Nearby Office',
            placeLatitude: latitudeNorthByMeters(249),
            photos: [nearbyPhoto.photo],
          }),
        ],
      })

    await expect(lookup(makePlacesLibrary(searchByText))).resolves.toEqual({
      status: 'active',
      placeName: 'Acme Nearby Office',
      formattedAddress: address,
      matchKind: 'company',
      photos: [
        {
          uri: 'https://places.googleapis.test/photo-2.jpg',
          width: 1282,
          height: 722,
          authors: [],
        },
      ],
    })

    expect(searchByText).toHaveBeenCalledTimes(1)
    expect(searchByText).toHaveBeenCalledWith({
      ...expectedRequest,
      textQuery: `${companyName}, ${address}`,
    })
    expect(distantPhoto.getURI).not.toHaveBeenCalled()
    expect(nearbyPhoto.getURI).toHaveBeenCalledTimes(1)
    expect(nearbyPhoto.getURI).toHaveBeenCalledWith({ maxWidth: 1280, maxHeight: 720 })
  })

  it('falls back to the address when company results contain no usable photos', async () => {
    const companyPlace = makePlace({ photos: [] })
    const { photo } = makePhoto(2)
    const buildingPlace = makePlace({
      displayName: 'Amphitheatre Office Building',
      photos: [photo],
    })
    const searchByText = vi
      .fn<SearchByText>()
      .mockResolvedValueOnce({ places: [companyPlace] })
      .mockResolvedValueOnce({ places: [buildingPlace] })

    await expect(lookup(makePlacesLibrary(searchByText))).resolves.toMatchObject({
      status: 'active',
      placeName: 'Amphitheatre Office Building',
      matchKind: 'building',
    })

    expect(searchByText).toHaveBeenCalledTimes(2)
    expect(searchByText.mock.calls).toEqual([
      [{ ...expectedRequest, textQuery: `${companyName}, ${address}` }],
      [{ ...expectedRequest, textQuery: address }],
    ])
  })

  it('rejects results outside 250 meters', async () => {
    const companyPhoto = makePhoto(3)
    const buildingPhoto = makePhoto(4)
    const searchByText = vi
      .fn<SearchByText>()
      .mockResolvedValueOnce({
        places: [
          makePlace({
            placeLatitude: latitude + 0.01,
            photos: [companyPhoto.photo],
          }),
        ],
      })
      .mockResolvedValueOnce({
        places: [
          makePlace({
            placeLongitude: longitude + 0.01,
            photos: [buildingPhoto.photo],
          }),
        ],
      })

    await expect(lookup(makePlacesLibrary(searchByText))).resolves.toEqual({
      status: 'unavailable',
    })

    expect(searchByText).toHaveBeenCalledTimes(2)
    expect(companyPhoto.getURI).not.toHaveBeenCalled()
    expect(buildingPhoto.getURI).not.toHaveBeenCalled()
  })

  it('normalizes up to ten photos and their author attribution in provider order', async () => {
    const providerPhotos = Array.from({ length: 12 }, (_, index) =>
      makePhoto(index + 1, [
        makeAuthor(`Author ${index + 1}`, `  https://profiles.test/${index + 1}  `),
        makeAuthor(`Unlinked ${index + 1}`, '   '),
      ]),
    )
    const searchByText = vi
      .fn<SearchByText>()
      .mockResolvedValue({
        places: [makePlace({ photos: providerPhotos.map(({ photo }) => photo) })],
      })

    const result = await lookup(makePlacesLibrary(searchByText))

    expect(result).toEqual({
      status: 'active',
      placeName: 'Acme Labs Mountain View',
      formattedAddress: address,
      matchKind: 'company',
      photos: Array.from({ length: 10 }, (_, index) => ({
        uri: `https://places.googleapis.test/photo-${index + 1}.jpg`,
        width: 1281 + index,
        height: 721 + index,
        authors: [
          {
            displayName: `Author ${index + 1}`,
            uri: `https://profiles.test/${index + 1}`,
          },
          { displayName: `Unlinked ${index + 1}` },
        ],
      })),
    })
    expect(providerPhotos.slice(0, 10).map(({ getURI }) => getURI.mock.calls)).toEqual(
      Array.from({ length: 10 }, () => [[{ maxWidth: 1280, maxHeight: 720 }]]),
    )
    expect(providerPhotos.slice(10).every(({ getURI }) => getURI.mock.calls.length === 0)).toBe(
      true,
    )
  })

  it('preserves provider error rejections', async () => {
    const providerError = new Error('Places request failed')
    const searchByText = vi
      .fn<SearchByText>()
      .mockRejectedValue(providerError)

    await expect(lookup(makePlacesLibrary(searchByText))).rejects.toBe(providerError)
    expect(searchByText).toHaveBeenCalledTimes(1)
  })
})
