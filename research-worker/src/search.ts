const SEARCH_MODEL = 'openai/gpt-4o-mini'
const SEARCH_GATEWAY = 'joam-office-anchor-research'
const MAX_SEARCH_RESULTS = 10
const MAX_QUERY_LENGTH = 500
const MAX_TITLE_LENGTH = 300
const MAX_EXTRACT_LENGTH = 500

export type SearchCandidate = {
  evidenceId: string
  title: string
  url: string
  sourceDomain: string
  extract: string
}

type SearchRunOptions = {
  gateway: { id: string }
  extraHeaders: Record<string, string>
}

export type AiGatewaySearchBinding = {
  run(
    model: string,
    input: Record<string, unknown>,
    options: SearchRunOptions,
  ): Promise<unknown>
}

type UrlCitation = {
  title: string
  url: string
  startIndex: number
  endIndex: number
  text: string
}

function object(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function canonicalHttpsUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2048) return null
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password) return null
    url.hash = ''
    return url.toString()
  } catch {
    return null
  }
}

function boundedText(value: unknown, maximum: number): string | null {
  if (typeof value !== 'string') return null
  const normalized = value.trim().replace(/\s+/g, ' ')
  if (!normalized) return null
  return normalized.slice(0, maximum)
}

function rawResponse(value: unknown): Record<string, unknown> | null {
  const root = object(value)
  if (root === null) return null
  const wrapped = object(root.raw_response)
  return wrapped ?? root
}

function citations(value: unknown): UrlCitation[] {
  const root = rawResponse(value)
  if (root === null || !Array.isArray(root.output)) return []
  const found: UrlCitation[] = []

  for (const output of root.output) {
    const message = object(output)
    if (message?.type !== 'message' || !Array.isArray(message.content)) continue
    for (const contentValue of message.content) {
      const content = object(contentValue)
      if (content?.type !== 'output_text' || typeof content.text !== 'string') continue
      if (!Array.isArray(content.annotations)) continue
      for (const annotationValue of content.annotations) {
        const annotation = object(annotationValue)
        if (annotation?.type !== 'url_citation') continue
        const title = boundedText(annotation.title, MAX_TITLE_LENGTH)
        const url = canonicalHttpsUrl(annotation.url)
        const startIndex = annotation.start_index
        const endIndex = annotation.end_index
        if (
          title === null ||
          url === null ||
          typeof startIndex !== 'number' ||
          typeof endIndex !== 'number' ||
          !Number.isSafeInteger(startIndex) ||
          !Number.isSafeInteger(endIndex) ||
          startIndex < 0 ||
          endIndex <= startIndex ||
          startIndex >= content.text.length
        ) {
          continue
        }
        found.push({
          title,
          url,
          startIndex,
          endIndex: Math.min(endIndex, content.text.length),
          text: content.text,
        })
      }
    }
  }
  return found
}

async function evidenceId(url: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(url))
  const bytes = new Uint8Array(digest)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return `ev_${btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '').slice(0, 16)}`
}

export async function parseOpenAiWebSearchResponse(value: unknown): Promise<SearchCandidate[]> {
  const unique = new Map<string, UrlCitation>()
  for (const citation of citations(value)) {
    if (!unique.has(citation.url)) unique.set(citation.url, citation)
    if (unique.size >= MAX_SEARCH_RESULTS) break
  }
  if (unique.size === 0) throw new Error('Web search returned no usable citations')

  return Promise.all(
    [...unique.values()].map(async (citation) => {
      const source = new URL(citation.url)
      const extract = boundedText(
        citation.text.slice(citation.startIndex, citation.endIndex),
        MAX_EXTRACT_LENGTH,
      ) ?? citation.title
      return {
        evidenceId: await evidenceId(citation.url),
        title: citation.title,
        url: citation.url,
        sourceDomain: source.hostname,
        extract,
      }
    }),
  )
}

export async function searchWeb(
  ai: AiGatewaySearchBinding,
  query: string,
): Promise<SearchCandidate[]> {
  const checkedQuery = query.trim()
  if (!checkedQuery || checkedQuery.length > MAX_QUERY_LENGTH) {
    throw new Error('Search query must contain between 1 and 500 characters')
  }
  const response = await ai.run(
    SEARCH_MODEL,
    {
      input: checkedQuery,
      max_output_tokens: 1200,
      tools: [{ type: 'web_search_preview' }],
    },
    {
      gateway: { id: SEARCH_GATEWAY },
      extraHeaders: { 'cf-aig-collect-log-payload': 'false' },
    },
  )
  return parseOpenAiWebSearchResponse(response)
}
