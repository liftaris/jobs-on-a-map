export async function readBoundedJson(
  response: Response,
  maximumBytes: number,
  controller: AbortController,
): Promise<unknown> {
  if (response.body === null) throw new Error('malformed-response')
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let byteCount = 0
  try {
    while (true) {
      const result = await reader.read()
      if (result.done) break
      byteCount += result.value.byteLength
      if (byteCount > maximumBytes) {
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
  try {
    const decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return JSON.parse(decoded) as unknown
  } catch {
    throw new Error('malformed-response')
  }
}
