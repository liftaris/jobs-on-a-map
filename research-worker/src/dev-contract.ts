import {
  officeAnchorProposalSchema,
  type OfficeAnchorProposal,
} from './contracts'
import { getDomain } from 'tldts'

export type EvidenceMetadata = {
  evidenceId: string
  sourceDomain: string
  url: string
}

function publisherIdentity(sourceDomain: string): string {
  const hostname = sourceDomain.toLowerCase().replace(/\.+$/, '')
  return getDomain(hostname, { allowPrivateDomains: true }) ?? hostname
}

export function validateCompletedResearchResult(
  output: unknown,
  evidence: readonly EvidenceMetadata[],
): { output: OfficeAnchorProposal; evidence: EvidenceMetadata[] } {
  const parsed = officeAnchorProposalSchema.safeParse(output)
  if (!parsed.success) throw new Error('invalid-workflow-result')
  if (parsed.data.status !== 'candidate') return { output: parsed.data, evidence: [] }

  const evidenceIds = parsed.data.evidenceIds
  if (
    evidence.length !== evidenceIds.length ||
    evidence.some((item, index) => item.evidenceId !== evidenceIds[index])
  ) {
    throw new Error('unknown-evidence-id')
  }
  if (
    parsed.data.claimedConfidence === 'corroborated' &&
    new Set(evidence.map(({ sourceDomain }) => publisherIdentity(sourceDomain))).size < 2
  ) {
    throw new Error('insufficient-source-diversity')
  }
  return { output: parsed.data, evidence: [...evidence] }
}
