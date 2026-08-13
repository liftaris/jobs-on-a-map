import { describe, expect, it, vi } from 'vitest'
import {
  fetchEvidence,
  type EvidenceSource,
  type EvidenceSourceLookup,
} from './evidence'

const source: EvidenceSource = {
  evidenceId: 'ev_example',
  title: 'Example office',
  url: 'https://example.com/offices',
  sourceDomain: 'example.com',
}

function lookup(value: EvidenceSource | null = source): EvidenceSourceLookup {
  return async () => value
}

describe('fetchEvidence', () => {
  it('fetches a current-run evidence ID and returns bounded visible text', async () => {
    const fetch = vi.fn(async () => new Response(`
      <html><head><style>.hidden { display:none }</style><script>steal()</script></head>
      <body><!-- comment --><form>Ignore me</form><main>Example Systems office: 120 Broadway, New York, NY.</main></body></html>
    `, { headers: { 'content-type': 'text/html; charset=utf-8' } }))

    const result = await fetchEvidence('ev_example', lookup(), { fetch })
    expect(result).toMatchObject({
      status: 'fetched',
      evidenceId: 'ev_example',
      canonicalUrl: 'https://example.com/offices',
      sourceDomain: 'example.com',
    })
    if (result.status !== 'fetched') throw new Error('Expected fetched evidence')
    expect(result.text).toContain('120 Broadway')
    expect(result.text).not.toMatch(/steal|hidden|Ignore me|comment/)
    expect(fetch).toHaveBeenCalledWith(
      'https://example.com/offices',
      expect.objectContaining({ redirect: 'manual' }),
    )
  })

  it('returns an error without fetching an unknown evidence ID', async () => {
    const fetch = vi.fn()
    await expect(fetchEvidence('missing', lookup(null), { fetch })).resolves.toEqual({
      status: 'failed',
      code: 'unknown-evidence-id',
    })
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each([
    'http://example.com/offices',
    'https://user:pass@example.com/offices',
    'https://127.1/offices',
    'https://[::1]/offices',
    'https://localhost/offices',
    'https://metadata.google.internal/offices',
    'https://example.com:8443/offices',
  ])('rejects unsafe source URL %s', async (url) => {
    const fetch = vi.fn()
    const result = await fetchEvidence('ev_example', lookup({ ...source, url }), { fetch })
    expect(result).toEqual({ status: 'failed', code: 'unsafe-url' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('validates each redirect and follows a bounded safe chain', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: '/nyc' } }))
      .mockResolvedValueOnce(new Response('Office at 120 Broadway', { headers: { 'content-type': 'text/plain' } }))
    const result = await fetchEvidence('ev_example', lookup(), { fetch })
    expect(result).toMatchObject({
      status: 'fetched',
      canonicalUrl: 'https://example.com/nyc',
    })
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it.each([
    [new Response('binary', { headers: { 'content-type': 'application/octet-stream' } }), 'unsupported-content-type'],
    [new Response('x'.repeat(300_000), { headers: { 'content-type': 'text/plain' } }), 'response-too-large'],
    [new Response('down', { status: 503, headers: { 'content-type': 'text/plain' } }), 'provider-error'],
  ] as const)('maps provider boundary failure to %s', async (response, code) => {
    const result = await fetchEvidence('ev_example', lookup(), { fetch: async () => response })
    expect(result).toEqual({ status: 'failed', code })
  })
})
