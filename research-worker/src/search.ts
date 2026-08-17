import {
  jsonValueSchema,
  type JsonInput,
  type JsonValue,
} from './contracts'

const SEARCH_MODEL = 'openai/gpt-4o-mini'
const SEARCH_GATEWAY_ID = 'default'
const MAX_SEARCH_RESULTS = 10
const MAX_QUERY_LENGTH = 500
const MAX_TITLE_LENGTH = 300
const MAX_RESPONSE_NODES = 2_000
const SEARCH_TIMEOUT_MS = 30_000

export type SearchCandidate = {
  evidenceId: string
  title: string
  url: string
  sourceDomain: string
  extract: string
}

type JsonObject = { [key: string]: JsonValue }
type JsonField = JsonValue | undefined

type SearchRequest = {
  input: string
  max_output_tokens: number
  max_tool_calls: number
  tools: Array<{ type: 'web_search_preview' }>
}

type SearchOptions = {
  gateway: {
    id: string
    collectLog: boolean
    requestTimeoutMs: number
  }
}

export type SearchRunner = (
  model: typeof SEARCH_MODEL,
  request: SearchRequest,
  options: SearchOptions,
) => Promise<JsonValue>

function object(value: JsonField): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function stringValue(value: JsonField): value is string {
  return typeof value === 'string'
}

function canonicalHttpsUrl(value: JsonField): string | null {
  if (!stringValue(value) || value.length > 2048) return null
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password) return null
    url.hash = ''
    for (const key of [...url.searchParams.keys()]) {
      if (key.toLowerCase().startsWith('utm_') || ['gclid', 'fbclid'].includes(key.toLowerCase())) {
        url.searchParams.delete(key)
      }
    }
    url.searchParams.sort()
    return url.toString()
  } catch {
    return null
  }
}

function boundedText(value: JsonField, maximum: number): string | null {
  if (!stringValue(value)) return null
  const normalized = value.trim().replace(/\s+/g, ' ')
  if (!normalized) return null
  return normalized.slice(0, maximum)
}

async function evidenceId(url: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(url))
  const bytes = new Uint8Array(digest)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return `ev_${btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '').slice(0, 16)}`
}

function collectCitations(
  value: JsonValue,
  candidates: Array<{ title: string; url: string }>,
): void {
  const pending: JsonValue[] = [value]
  let inspected = 0
  while (pending.length > 0 && inspected < MAX_RESPONSE_NODES) {
    const current = pending.pop()
    if (current === undefined) continue
    inspected += 1
    if (Array.isArray(current)) {
      for (let index = current.length - 1; index >= 0; index -= 1) {
        const child = current[index]
        if (child !== undefined) pending.push(child)
      }
      continue
    }
    if (!object(current)) continue
    const record = current
    if (record.type === 'url_citation') {
      const url = canonicalHttpsUrl(record.url)
      if (url !== null) {
        const title = boundedText(record.title, MAX_TITLE_LENGTH) ?? new URL(url).hostname
        candidates.push({ title, url })
      }
    }
    const children = Object.values(record)
    for (let index = children.length - 1; index >= 0; index -= 1) {
      const child = children[index]
      if (child !== undefined) pending.push(child)
    }
  }
}

export async function parseAiGatewayWebSearchResults(value: JsonInput): Promise<SearchCandidate[]> {
  const parsed = jsonValueSchema.safeParse(value)
  if (!parsed.success) throw new Error('Web search returned no usable results')
  const citations: Array<{ title: string; url: string }> = []
  collectCitations(parsed.data, citations)
  const unique = new Map<string, string>()
  for (const citation of citations) {
    if (!unique.has(citation.url)) unique.set(citation.url, citation.title)
    if (unique.size >= MAX_SEARCH_RESULTS) break
  }
  if (unique.size === 0) throw new Error('Web search returned no usable results')

  return Promise.all(
    [...unique.entries()].map(async ([url, title]) => ({
      evidenceId: await evidenceId(url),
      title,
      url,
      sourceDomain: new URL(url).hostname,
      extract: title,
    })),
  )
}

export async function searchWebWithRunner(
  run: SearchRunner,
  query: string,
): Promise<SearchCandidate[]> {
  const checkedQuery = query.trim()
  if (!checkedQuery || checkedQuery.length > MAX_QUERY_LENGTH) {
    throw new Error('Search query must contain between 1 and 500 characters')
  }
  const response = await run(
    SEARCH_MODEL,
    {
      input: `Search the public web for: ${checkedQuery}\nReturn up to ten relevant source pages. Prefer original publisher pages. Cite every listed page.`,
      max_output_tokens: 1200,
      max_tool_calls: 1,
      tools: [{ type: 'web_search_preview' }],
    },
    {
      gateway: {
        id: SEARCH_GATEWAY_ID,
        collectLog: false,
        requestTimeoutMs: SEARCH_TIMEOUT_MS,
      },
    },
  )
  return parseAiGatewayWebSearchResults(response)
}

export async function searchWeb(ai: Ai, query: string): Promise<SearchCandidate[]> {
  return searchWebWithRunner(
    async (model, request, options) => jsonValueSchema.parse(
      await ai.run(model, request, options),
    ),
    query,
  )
}
