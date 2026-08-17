import {
  lookupPlacePhotos,
  type PlacePhotoSearchClient,
} from './place-photo-client'

export type PlacePhotoCarouselDependencies = {
  apiIsLoaded: boolean
  loadPlacesLibrary(libraryName: 'places'): Promise<PlacePhotoSearchClient>
  lookup: typeof lookupPlacePhotos
}

async function loadPlacesLibrary(
  libraryName: 'places',
): Promise<PlacePhotoSearchClient> {
  return google.maps.importLibrary(libraryName)
}

export function createProductionPlacePhotoDependencies(
  apiIsLoaded: boolean,
): PlacePhotoCarouselDependencies {
  return {
    apiIsLoaded,
    loadPlacesLibrary,
    lookup: lookupPlacePhotos,
  }
}
