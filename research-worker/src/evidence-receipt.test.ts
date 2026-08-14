import { describe, expect, it, vi } from 'vitest'
import { fetchAndRecordEvidence } from './evidence-receipt'
import type { EvidenceSource } from './evidence'

const source: EvidenceSource = {
  evidenceId: 'ev_redirect',
  title: 'Office page',
  url: 'https://original.example/office',
  sourceDomain: 'original.example',
}

describe('fetchAndRecordEvidence', () => {
  it('records the final URL and domain after a safe redirect', async () => {
    const saveReceipt = vi.fn()
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, {
        status: 302,
        headers: { location: 'https://final.example/nyc' },
      }))
      .mockResolvedValueOnce(new Response('Office at 120 Broadway', {
        headers: { 'content-type': 'text/plain' },
      }))

    const result = await fetchAndRecordEvidence(
      'ev_redirect',
      async () => source,
      saveReceipt,
      { fetch },
    )

    expect(result).toMatchObject({
      status: 'fetched',
      canonicalUrl: 'https://final.example/nyc',
      sourceDomain: 'final.example',
    })
    expect(saveReceipt).toHaveBeenCalledWith({
      evidenceId: 'ev_redirect',
      canonicalUrl: 'https://final.example/nyc',
      sourceDomain: 'final.example',
    })
  })

  it('does not save a receipt for a failed fetch', async () => {
    const saveReceipt = vi.fn()
    await fetchAndRecordEvidence('ev_redirect', async () => null, saveReceipt)
    expect(saveReceipt).not.toHaveBeenCalled()
  })
})
