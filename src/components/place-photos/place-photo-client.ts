/// <reference types="google.maps" />

export type PlacePhotoAuthor = {
  displayName: string
  uri?: string
}

export type PlacePhoto = {
  uri: string
  width: number
  height: number
  authors: PlacePhotoAuthor[]
}

export type PlacePhotoLookupResult =
  | {
      status: 'active'
      placeName: string
      formattedAddress?: string
      matchKind: 'company' | 'building'
      photos: PlacePhoto[]
    }
  | { status: 'unavailable' }

const SEARCH_FIELDS = ['id', 'displayName', 'formattedAddress', 'location', 'photos']
const SEARCH_RADIUS_METERS = 250
const EARTH_RADIUS_METERS = 6_371_000

function toRadians(degrees: number) {
  return degrees * (Math.PI / 180)
}

function haversineDistanceMeters(
  latitudeA: number,
  longitudeA: number,
  latitudeB: number,
  longitudeB: number,
) {
  const latitudeDelta = toRadians(latitudeB - latitudeA)
  const longitudeDelta = toRadians(longitudeB - longitudeA)
  const latitudeARadians = toRadians(latitudeA)
  const latitudeBRadians = toRadians(latitudeB)

  const haversine =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(latitudeARadians) *
      Math.cos(latitudeBRadians) *
      Math.sin(longitudeDelta / 2) ** 2

  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(haversine)))
}

function isUsableCandidate(
  place: google.maps.places.Place,
  latitude: number,
  longitude: number,
) {
  const location = place.location
  if (!location || !place.photos || place.photos.length === 0) {
    return false
  }

  return (
    haversineDistanceMeters(latitude, longitude, location.lat(), location.lng()) <=
    SEARCH_RADIUS_METERS
  )
}

async function searchForPlace({
  latitude,
  longitude,
  places,
  textQuery,
}: {
  latitude: number
  longitude: number
  places: google.maps.PlacesLibrary
  textQuery: string
}) {
  const { places: candidates } = await places.Place.searchByText({
    textQuery,
    fields: SEARCH_FIELDS,
    locationBias: {
      center: { lat: latitude, lng: longitude },
      radius: SEARCH_RADIUS_METERS,
    },
    maxResultCount: 5,
  })

  return candidates.find((place) => isUsableCandidate(place, latitude, longitude))
}

function normalizePhoto(photo: google.maps.places.Photo): PlacePhoto {
  return {
    uri: photo.getURI({ maxWidth: 1280, maxHeight: 720 }),
    width: photo.widthPx,
    height: photo.heightPx,
    authors: photo.authorAttributions.map((author) => {
      const uri = author.uri?.trim()
      return uri
        ? { displayName: author.displayName, uri }
        : { displayName: author.displayName }
    }),
  }
}

function normalizePlace(
  place: google.maps.places.Place,
  matchKind: 'company' | 'building',
  fallbackPlaceName: string,
): PlacePhotoLookupResult {
  const formattedAddress = place.formattedAddress

  return {
    status: 'active',
    placeName: place.displayName ?? fallbackPlaceName,
    ...(formattedAddress ? { formattedAddress } : {}),
    matchKind,
    photos: place.photos!.slice(0, 10).map(normalizePhoto),
  }
}

export async function lookupPlacePhotos({
  companyName,
  address,
  latitude,
  longitude,
  places,
}: {
  companyName: string
  address: string
  latitude: number
  longitude: number
  places: google.maps.PlacesLibrary
}): Promise<PlacePhotoLookupResult> {
  const companyPlace = await searchForPlace({
    latitude,
    longitude,
    places,
    textQuery: `${companyName}, ${address}`,
  })

  if (companyPlace) {
    return normalizePlace(companyPlace, 'company', companyName)
  }

  const buildingPlace = await searchForPlace({
    latitude,
    longitude,
    places,
    textQuery: address,
  })

  return buildingPlace
    ? normalizePlace(buildingPlace, 'building', address)
    : { status: 'unavailable' }
}
