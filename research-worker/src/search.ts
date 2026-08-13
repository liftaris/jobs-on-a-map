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

export type CloudflareWebSearchBinding = {
  search(options: { query: string; limit?: number }): Promise<unknown>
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

async function evidenceId(url: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(url))
  const bytes = new Uint8Array(digest)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return `ev_${btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '').slice(0, 16)}`
}

export async function parseCloudflareWebSearchResults(value: unknown): Promise<SearchCandidate[]> {
  const root = object(value)
  if (root === null || !Array.isArray(root.items)) {
    throw new Error('Web search returned no usable results')
  }
  const unique = new Map<string, { title: string; extract: string }>()
  for (const itemValue of root.items) {
    const item = object(itemValue)
    if (item === null) continue
    const url = canonicalHttpsUrl(item.url)
    const title = boundedText(item.title, MAX_TITLE_LENGTH)
    if (url === null || title === null) continue
    const extract = boundedText(item.description, MAX_EXTRACT_LENGTH) ?? title
    if (!unique.has(url)) unique.set(url, { title, extract })
    if (unique.size >= MAX_SEARCH_RESULTS) break
  }
  if (unique.size === 0) throw new Error('Web search returned no usable results')

  return Promise.all(
    [...unique.entries()].map(async ([url, item]) => ({
      evidenceId: await evidenceId(url),
      title: item.title,
      url,
      sourceDomain: new URL(url).hostname,
      extract: item.extract,
    })),
  )
}

export async function searchWeb(
  webSearch: CloudflareWebSearchBinding,
  query: string,
): Promise<SearchCandidate[]> {
  const checkedQuery = query.trim()
  if (!checkedQuery || checkedQuery.length > MAX_QUERY_LENGTH) {
    throw new Error('Search query must contain between 1 and 500 characters')
  }
  const response = await webSearch.search({
    query: checkedQuery,
    limit: MAX_SEARCH_RESULTS,
  })
  return parseCloudflareWebSearchResults(response)
}
