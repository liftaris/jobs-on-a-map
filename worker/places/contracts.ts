export type PlaceClassificationTarget = {
  readonly companyName: string
  readonly companyDomain: string
}

export type PlaceSelection =
  | { outcome: 'selected'; placeId: string }
  | { outcome: 'no-match' | 'rejected' | 'ambiguous' }

export type PlacesQueryVariant = 'office' | 'corporate-office'

export type PlacesProviderErrorCode =
  | 'timeout'
  | 'response-too-large'
  | 'rate-limited'
  | 'authentication'
  | 'server-error'
  | 'malformed-response'
  | 'network-error'

export type PlacesLookupInput = PlaceClassificationTarget & {
  readonly apiKey: string
}

export type PlacesLookupResult =
  | {
      status: 'selected'
      placeId: string
      queryVariant: PlacesQueryVariant
      attempts: number
    }
  | {
      status: 'no-change'
      outcome: 'no-match' | 'rejected' | 'ambiguous'
      queryVariant: PlacesQueryVariant
      attempts: number
    }
  | { status: 'failed'; code: PlacesProviderErrorCode; attempts: number }
