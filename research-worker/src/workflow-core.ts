import {
  officeAnchorInputSchema,
  officeAnchorWorkflowOutputSchema,
  type OfficeAnchorInput,
  type OfficeAnchorProposal,
} from './contracts'
import { buildOfficeAnchorPrompt } from './prompt'

export type OfficeAnchorPromptStep = {
  prompt(
    name: string,
    options: {
      prompt: string
      output: typeof officeAnchorWorkflowOutputSchema
      timeout: '10 minutes'
    },
  ): Promise<{ result: OfficeAnchorProposal }>
}

export async function runOfficeAnchorPrompt(
  input: OfficeAnchorInput,
  step: OfficeAnchorPromptStep,
): Promise<OfficeAnchorProposal> {
  const checked = officeAnchorInputSchema.parse(input)
  const output = await step.prompt('research-office-anchor', {
    prompt: buildOfficeAnchorPrompt(checked),
    output: officeAnchorWorkflowOutputSchema,
    timeout: '10 minutes',
  })
  return output.result
}
