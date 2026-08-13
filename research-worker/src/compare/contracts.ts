export type ProviderFailureCode =
  | 'authentication'
  | 'rate-limited'
  | 'provider-error'
  | 'response-too-large'
  | 'malformed-response'
  | 'timeout'
  | 'network-error'

export type NycBorough =
  | 'manhattan'
  | 'brooklyn'
  | 'queens'
  | 'bronx'
  | 'staten-island'

export type GooglePlaceComparison =
  | { status: 'selected'; placeId: string; matchClass: 'address-and-name' | 'address-only' }
  | { status: 'no-match' }
  | { status: 'ambiguous' }
  | { status: 'failed'; code: ProviderFailureCode }

export type GeoclientComparison =
  | {
      status: 'matched'
      normalizedAddress: string
      borough: NycBorough
      latitude: number
      longitude: number
    }
  | { status: 'no-match' }
  | { status: 'ambiguous' }
  | { status: 'failed'; code: ProviderFailureCode }
