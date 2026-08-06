export type AerialViewLookupResult =
  | { status: 'active'; videoUri: string; posterUri?: string }
  | { status: 'processing' }
  | { status: 'failed' }
  | { status: 'unavailable' }

type JsonObject = Record<string, unknown>

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function getLandscapeUri(uris: unknown, mediaType: string) {
  if (!isJsonObject(uris)) {
    return undefined
  }

  const media = uris[mediaType]
  if (!isJsonObject(media)) {
    return undefined
  }

  const landscapeUri = media.landscapeUri
  if (typeof landscapeUri !== 'string' || landscapeUri.trim().length === 0) {
    return undefined
  }

  const normalizedUri = landscapeUri.trim()
  try {
    return new URL(normalizedUri).protocol === 'https:' ? normalizedUri : undefined
  } catch {
    return undefined
  }
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch (error) {
    if (isJsonObject(error) && error.name === 'AbortError') {
      throw error
    }

    return undefined
  }
}

function getProviderErrorMessage(body: unknown) {
  if (!isJsonObject(body) || !isJsonObject(body.error)) {
    return undefined
  }

  const message = body.error.message
  return typeof message === 'string' && message.length > 0 ? message : undefined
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

  if (!isJsonObject(body)) {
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
