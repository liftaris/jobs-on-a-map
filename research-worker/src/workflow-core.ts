import {
  officeAnchorInputSchema,
  officeAnchorModelOutputSchema,
  officeAnchorProposalSchema,
  type OfficeAnchorInput,
  type OfficeAnchorModelOutput,
  type OfficeAnchorProposal,
} from './contracts'
import { buildOfficeAnchorPrompt } from './prompt'

export type OfficeAnchorPromptStep = {
  prompt(
    name: string,
    options: {
      prompt: string
      output: typeof officeAnchorModelOutputSchema
      timeout: '10 minutes'
    },
  ): Promise<OfficeAnchorModelOutput>
}

function normalizeModelOutput(output: OfficeAnchorModelOutput): OfficeAnchorProposal {
  if (output.status === 'candidate') {
    return officeAnchorProposalSchema.parse({
      status: output.status,
      address: output.address,
      evidenceIds: output.evidenceIds,
      claimedConfidence: output.claimedConfidence,
    })
  }
  return officeAnchorProposalSchema.parse({
    status: output.status,
    reasonCode: output.reasonCode,
  })
}

export async function runOfficeAnchorPrompt(
  input: OfficeAnchorInput,
  step: OfficeAnchorPromptStep,
): Promise<OfficeAnchorProposal> {
  const checked = officeAnchorInputSchema.parse(input)
  const output = await step.prompt('research-office-anchor', {
    prompt: buildOfficeAnchorPrompt(checked),
    output: officeAnchorModelOutputSchema,
    timeout: '10 minutes',
  })
  return normalizeModelOutput(output)
}
