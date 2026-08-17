import { z } from 'zod'
import {
  officeAnchorProposalSchema,
  type JsonInput,
  type OfficeAnchorProposal,
} from './contracts'
import { getDomain } from 'tldts'

export type EvidenceMetadata = {
  evidenceId: string
  sourceDomain: string
  url: string
}

export type CompletedResearchResult = {
  output: OfficeAnchorProposal
  evidence: EvidenceMetadata[]
}

export type WorkflowOutputSummary = {
  status: string
  evidenceIds: string[]
}

const workflowOutputStatusSchema = z
  .object({ status: z.string() })
  .passthrough()

const candidateEvidenceRequestSchema = z
  .object({
    status: z.literal('candidate'),
    evidenceIds: z.array(z.string()),
  })
  .passthrough()

function publisherIdentity(sourceDomain: string): string {
  const hostname = sourceDomain.toLowerCase().replace(/\.+$/, '')
  return getDomain(hostname, { allowPrivateDomains: true }) ?? hostname
}

export function validateCompletedResearchResult(
  output: JsonInput,
  evidence: readonly EvidenceMetadata[],
): CompletedResearchResult {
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

export function summarizeWorkflowOutput(output: JsonInput): WorkflowOutputSummary {
  const status = workflowOutputStatusSchema.safeParse(output)
  const candidate = candidateEvidenceRequestSchema.safeParse(output)
  return {
    status: status.success ? status.data.status : 'invalid',
    evidenceIds: candidate.success ? candidate.data.evidenceIds : [],
  }
}
