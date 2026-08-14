export const MAX_EVIDENCE_RESPONSE_BYTES = 256 * 1024
export const MAX_EVIDENCE_TEXT_LENGTH = 12_000
export const EVIDENCE_FETCH_TIMEOUT_MS = 10_000
const MAX_REDIRECTS = 3

export type EvidenceSource = {
  evidenceId: string
  title: string
  url: string
  sourceDomain: string
}

export type EvidenceSourceLookup = (evidenceId: string) => Promise<EvidenceSource | null>
export type EvidenceFetch = (url: string, init: RequestInit) => Promise<Response>

export type EvidenceFailureCode =
  | 'unknown-evidence-id'
  | 'unsafe-url'
  | 'redirect-error'
  | 'unsupported-content-type'
  | 'response-too-large'
  | 'provider-error'
  | 'timeout'
  | 'network-error'
  | 'malformed-response'

export type EvidenceFetchResult =
  | {
      status: 'fetched'
      evidenceId: string
      canonicalUrl: string
      sourceDomain: string
      title: string
      text: string
      byteCount: number
    }
  | { status: 'failed'; code: EvidenceFailureCode }

export type EvidenceFetchOptions = {
  fetch?: EvidenceFetch
  timeoutMilliseconds?: number
}

const ipv4Pattern = /^(?:\d{1,3}\.){3}\d{1,3}$/

function safeHttpsUrl(value: string, base?: string): URL | null {
  try {
    const url = base === undefined ? new URL(value) : new URL(value, base)
    const hostname = url.hostname.toLowerCase()
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      (url.port && url.port !== '443') ||
      hostname === 'localhost' ||
      hostname.endsWith('.localhost') ||
      hostname.endsWith('.internal') ||
      hostname.includes(':') ||
      ipv4Pattern.test(hostname)
    ) {
      return null
    }
    url.hash = ''
    return url
  } catch {
    return null
  }
}

function acceptedContentType(response: Response): boolean {
  const type = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase()
  return type === 'text/html' || type === 'application/xhtml+xml' || type === 'text/plain'
}

async function readBoundedBody(response: Response, controller: AbortController): Promise<Uint8Array> {
  if (response.body === null) throw new Error('missing-body')
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let byteCount = 0
  try {
    while (true) {
      const result = await reader.read()
      if (result.done) break
      byteCount += result.value.byteLength
      if (byteCount > MAX_EVIDENCE_RESPONSE_BYTES) {
        controller.abort()
        await reader.cancel().catch(() => undefined)
        throw new Error('response-too-large')
      }
      chunks.push(result.value)
    }
  } finally {
    reader.releaseLock()
  }
  const bytes = new Uint8Array(byteCount)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

function decodeEntities(value: string): string {
  return value
    .replaceAll('&nbsp;', ' ')
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
}

function visibleText(value: string, contentType: string): string {
  if (contentType === 'text/plain') return value.trim().replace(/\s+/g, ' ').slice(0, MAX_EVIDENCE_TEXT_LENGTH)
  return decodeEntities(
    value
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<(script|style|form)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
      .replace(/<[^>]+>/g, ' '),
  )
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, MAX_EVIDENCE_TEXT_LENGTH)
}

function redirectStatus(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308
}

export async function fetchEvidence(
  evidenceId: string,
  lookup: EvidenceSourceLookup,
  options: EvidenceFetchOptions = {},
): Promise<EvidenceFetchResult> {
  const source = await lookup(evidenceId)
  if (source === null || source.evidenceId !== evidenceId) {
    return { status: 'failed', code: 'unknown-evidence-id' }
  }

  let current = safeHttpsUrl(source.url)
  if (current === null) return { status: 'failed', code: 'unsafe-url' }

  const fetcher = options.fetch ?? fetch
  const controller = new AbortController()
  let timedOut = false
  const timeout = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, options.timeoutMilliseconds ?? EVIDENCE_FETCH_TIMEOUT_MS)

  try {
    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
      let response: Response
      try {
        response = await fetcher(current.toString(), {
          method: 'GET',
          redirect: 'manual',
          headers: { Accept: 'text/html, application/xhtml+xml, text/plain' },
          signal: controller.signal,
        })
      } catch {
        return { status: 'failed', code: timedOut ? 'timeout' : 'network-error' }
      }

      if (redirectStatus(response.status)) {
        const location = response.headers.get('location')
        await response.body?.cancel().catch(() => undefined)
        if (location === null || redirects === MAX_REDIRECTS) {
          return { status: 'failed', code: 'redirect-error' }
        }
        const redirected = safeHttpsUrl(location, current.toString())
        if (redirected === null) return { status: 'failed', code: 'unsafe-url' }
        current = redirected
        continue
      }

      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined)
        return { status: 'failed', code: 'provider-error' }
      }
      if (!acceptedContentType(response)) {
        await response.body?.cancel().catch(() => undefined)
        return { status: 'failed', code: 'unsupported-content-type' }
      }

      let bytes: Uint8Array
      try {
        bytes = await readBoundedBody(response, controller)
      } catch (error) {
        return {
          status: 'failed',
          code: error instanceof Error && error.message === 'response-too-large'
            ? 'response-too-large'
            : timedOut
              ? 'timeout'
              : 'malformed-response',
        }
      }
      let decoded: string
      try {
        decoded = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes)
      } catch {
        return { status: 'failed', code: 'malformed-response' }
      }
      const contentType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() ?? ''
      const text = visibleText(decoded, contentType)
      if (!text) return { status: 'failed', code: 'malformed-response' }
      return {
        status: 'fetched',
        evidenceId,
        canonicalUrl: current.toString(),
        sourceDomain: current.hostname,
        title: source.title,
        text,
        byteCount: bytes.byteLength,
      }
    }
    return { status: 'failed', code: 'redirect-error' }
  } finally {
    clearTimeout(timeout)
  }
}
