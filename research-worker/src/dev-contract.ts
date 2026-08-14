import {
  officeAnchorProposalSchema,
  type OfficeAnchorProposal,
} from './contracts'

export type EvidenceMetadata = {
  evidenceId: string
  sourceDomain: string
  url: string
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
    new Set(evidence.map(({ sourceDomain }) => sourceDomain)).size < 2
  ) {
    throw new Error('insufficient-source-diversity')
  }
  return { output: parsed.data, evidence: [...evidence] }
}
