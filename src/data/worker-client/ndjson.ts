import type { ParsedJson } from '../types'

export const MAX_NDJSON_LINE_CHARACTERS = 2_000_000
export const MAX_NDJSON_RECORDS = 20_000

export type NdjsonOptions = {
  maxLineCharacters?: number
  maxRecords?: number
}

function abortError(): DOMException {
  return new DOMException('The operation was aborted', 'AbortError')
}

function parseLine(line: string, index: number): ParsedJson {
  const normalized = line.endsWith('\r') ? line.slice(0, -1) : line
  if (normalized.length === 0) throw new Error(`NDJSON line ${index} is empty`)
  try {
    return JSON.parse(normalized)
  } catch {
    throw new Error(`NDJSON line ${index} is not valid JSON`)
  }
}

export async function* iterateNdjson(
  response: Response,
  signal: AbortSignal,
  options: NdjsonOptions = {},
): AsyncGenerator<ParsedJson> {
  if (response.body === null) throw new Error('NDJSON response has no body')
  if (signal.aborted) throw abortError()

  const maxLineCharacters = options.maxLineCharacters ?? MAX_NDJSON_LINE_CHARACTERS
  const maxRecords = options.maxRecords ?? MAX_NDJSON_RECORDS
  if (!Number.isInteger(maxLineCharacters) || maxLineCharacters < 1) {
    throw new Error('maxLineCharacters must be a positive integer')
  }
  if (!Number.isInteger(maxRecords) || maxRecords < 1) {
    throw new Error('maxRecords must be a positive integer')
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false })
  let buffer = ''
  let recordCount = 0
  const onAbort = (): void => {
    void reader.cancel(abortError()).catch(() => undefined)
  }
  signal.addEventListener('abort', onAbort, { once: true })

  try {
    while (true) {
      if (signal.aborted) throw abortError()
      const { done, value } = await reader.read()
      buffer += decoder.decode(value, { stream: !done })
      if (buffer.length > maxLineCharacters && !buffer.includes('\n')) {
        throw new Error('NDJSON line exceeds the configured character limit')
      }

      let newlineIndex = buffer.indexOf('\n')
      while (newlineIndex >= 0) {
        const line = buffer.slice(0, newlineIndex)
        buffer = buffer.slice(newlineIndex + 1)
        recordCount += 1
        if (recordCount > maxRecords) throw new Error('NDJSON record limit exceeded')
        if (line.length > maxLineCharacters) {
          throw new Error('NDJSON line exceeds the configured character limit')
        }
        yield parseLine(line, recordCount)
        newlineIndex = buffer.indexOf('\n')
      }

      if (done) break
    }

    if (buffer.length > 0) {
      recordCount += 1
      if (recordCount > maxRecords) throw new Error('NDJSON record limit exceeded')
      if (buffer.length > maxLineCharacters) {
        throw new Error('NDJSON line exceeds the configured character limit')
      }
      yield parseLine(buffer, recordCount)
    }
  } finally {
    signal.removeEventListener('abort', onAbort)
    reader.releaseLock()
  }
}
