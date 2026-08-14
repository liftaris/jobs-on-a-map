import {
  fetchEvidence,
  type EvidenceFetchOptions,
  type EvidenceFetchResult,
  type EvidenceSourceLookup,
} from './evidence'

export type EvidenceFetchReceipt = {
  evidenceId: string
  canonicalUrl: string
  sourceDomain: string
}

export type EvidenceReceiptWriter = (receipt: EvidenceFetchReceipt) => void | Promise<void>

export async function fetchAndRecordEvidence(
  evidenceId: string,
  lookup: EvidenceSourceLookup,
  saveReceipt: EvidenceReceiptWriter,
  options: EvidenceFetchOptions = {},
): Promise<EvidenceFetchResult> {
  const result = await fetchEvidence(evidenceId, lookup, options)
  if (result.status === 'fetched') {
    await saveReceipt({
      evidenceId: result.evidenceId,
      canonicalUrl: result.canonicalUrl,
      sourceDomain: result.sourceDomain,
    })
  }
  return result
}
