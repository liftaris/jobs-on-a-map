import { ThinkWorkflow } from '@cloudflare/think/workflows'
import type { ThinkWorkflowStep } from '@cloudflare/think/workflows'
import type { AgentWorkflowEvent } from 'agents/workflows'
import {
  officeAnchorInputSchema,
  officeAnchorWorkflowOutputSchema,
  type OfficeAnchorInput,
  type OfficeAnchorProposal,
} from './contracts'
import { buildOfficeAnchorPrompt } from './prompt'
import type { OfficeAnchorResearchAgent } from './agent'

export class OfficeAnchorResearchWorkflow extends ThinkWorkflow<
  OfficeAnchorResearchAgent,
  OfficeAnchorInput
> {
  async run(
    event: AgentWorkflowEvent<OfficeAnchorInput>,
    step: ThinkWorkflowStep,
  ): Promise<OfficeAnchorProposal> {
    const input = officeAnchorInputSchema.parse(event.payload)
    const output = await step.prompt('research-office-anchor', {
      prompt: buildOfficeAnchorPrompt(input),
      output: officeAnchorWorkflowOutputSchema,
      timeout: '10 minutes',
    })
    return output.result
  }
}
