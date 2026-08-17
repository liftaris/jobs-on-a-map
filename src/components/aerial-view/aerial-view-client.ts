import type { JsonField, JsonRecord, ParsedJson } from '@/data/types'

export type AerialViewLookupResult =
  | { status: 'active'; videoUri: string; posterUri?: string }
  | { status: 'processing' }
  | { status: 'failed' }
  | { status: 'unavailable' }

type AerialViewMediaType = 'MP4_HIGH' | 'MP4_MEDIUM' | 'MP4_LOW' | 'IMAGE'
type AerialViewProviderMedia = { landscapeUri?: string }
type AerialViewProviderUris = Partial<Record<AerialViewMediaType, AerialViewProviderMedia>>
type AerialViewProviderBody = {
  state?: string
  uris?: AerialViewProviderUris
  error?: { message?: string }
}

const AERIAL_VIEW_MEDIA_TYPES = [
  'MP4_HIGH',
  'MP4_MEDIUM',
  'MP4_LOW',
  'IMAGE',
] as const satisfies readonly AerialViewMediaType[]

function isRecord(value: JsonField): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isString(value: JsonField): value is string {
  return typeof value === 'string'
}

function optionalString(value: JsonField): string | null | undefined {
  if (value === undefined) return undefined
  return isString(value) ? value : null
}

function parseMedia(value: JsonField): AerialViewProviderMedia | undefined {
  if (value === undefined) return undefined
  if (!isRecord(value)) return undefined
  const landscapeUri = optionalString(value.landscapeUri)
  if (landscapeUri === null) return undefined
  return landscapeUri === undefined ? {} : { landscapeUri }
}

function parseUris(value: JsonField): AerialViewProviderUris | null | undefined {
  if (value === undefined) return undefined
  if (!isRecord(value)) return null
  const uris: AerialViewProviderUris = {}
  for (const mediaType of AERIAL_VIEW_MEDIA_TYPES) {
    const media = parseMedia(value[mediaType])
    if (media !== undefined) uris[mediaType] = media
  }
  return uris
}

function parseProviderError(value: JsonField): { message?: string } | null | undefined {
  if (value === undefined) return undefined
  if (!isRecord(value)) return null
  const message = optionalString(value.message)
  if (message === null) return null
  return message === undefined ? {} : { message }
}

function parseProviderBody(value: ParsedJson): AerialViewProviderBody | undefined {
  if (!isRecord(value)) return undefined
  const state = optionalString(value.state)
  const uris = parseUris(value.uris)
  const error = parseProviderError(value.error)
  if (state === null || uris === null || error === null) return undefined

  const body: AerialViewProviderBody = {}
  if (state !== undefined) body.state = state
  if (uris !== undefined) body.uris = uris
  if (error !== undefined) body.error = error
  return body
}

function getLandscapeUri(
  uris: AerialViewProviderBody['uris'],
  mediaType: AerialViewMediaType,
) {
  const landscapeUri = uris?.[mediaType]?.landscapeUri?.trim()
  if (!landscapeUri) return undefined

  try {
    return new URL(landscapeUri).protocol === 'https:' ? landscapeUri : undefined
  } catch {
    return undefined
  }
}

async function readJson(response: Response): Promise<AerialViewProviderBody | undefined> {
  try {
    const value: ParsedJson = await response.json()
    return parseProviderBody(value)
  } catch (cause) {
    if (
      (cause instanceof Error || cause instanceof DOMException) &&
      cause.name === 'AbortError'
    ) {
      throw cause
    }

    return undefined
  }
}

function getProviderErrorMessage(body: AerialViewProviderBody | undefined) {
  const message = body?.error?.message?.trim()
  return message || undefined
}

function sanitizeProviderMessage(message: string, apiKey: string) {
  const withoutApiKey = apiKey.length > 0
    ? message.split(apiKey).join('[REDACTED]')
    : message

  return withoutApiKey.replace(
    /[a-z][a-z\d+.-]*:\/\/[^\s<>"']*\?[^\s<>"']*/gi,
    '[REDACTED]',
  )
}

export async function lookupAerialView({
  address,
  apiKey,
  signal,
}: {
  address: string
  apiKey: string
  signal: AbortSignal
}): Promise<AerialViewLookupResult> {
  const endpoint = new URL('https://aerialview.googleapis.com/v1/videos:lookupVideo')
  endpoint.searchParams.set('address', address)

  const response = await fetch(endpoint, {
    method: 'GET',
    cache: 'no-store',
    headers: {
      'X-Goog-Api-Key': apiKey,
    },
    signal,
  })

  if (response.status === 404) {
    return { status: 'unavailable' }
  }

  const body = await readJson(response)

  if (!response.ok) {
    const providerMessage = getProviderErrorMessage(body)
    throw new Error(
      providerMessage
        ? sanitizeProviderMessage(providerMessage, apiKey)
        : `Google Aerial View lookup failed with HTTP ${response.status}.`,
    )
  }

  if (!body) {
    throw new Error('Google Aerial View returned a malformed response.')
  }

  if (body.state === 'PROCESSING') {
    return { status: 'processing' }
  }

  if (body.state === 'FAILED') {
    return { status: 'failed' }
  }

  if (body.state === 'ACTIVE') {
    const videoUri =
      getLandscapeUri(body.uris, 'MP4_HIGH') ??
      getLandscapeUri(body.uris, 'MP4_MEDIUM') ??
      getLandscapeUri(body.uris, 'MP4_LOW')

    if (!videoUri) {
      throw new Error(
        'Google Aerial View returned an ACTIVE response without a supported landscape MP4 URI.',
      )
    }

    const posterUri = getLandscapeUri(body.uris, 'IMAGE')
    return posterUri
      ? { status: 'active', videoUri, posterUri }
      : { status: 'active', videoUri }
  }

  throw new Error('Google Aerial View returned an unrecognized response state.')
}
