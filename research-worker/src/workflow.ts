import { ThinkWorkflow } from '@cloudflare/think/workflows'
import type { ThinkWorkflowStep } from '@cloudflare/think/workflows'
import type { AgentWorkflowEvent } from 'agents/workflows'
import type {
  OfficeAnchorInput,
  OfficeAnchorProposal,
} from './contracts'
import type { OfficeAnchorResearchAgent } from './agent'
import { runOfficeAnchorPrompt } from './workflow-core'

export class OfficeAnchorResearchWorkflow extends ThinkWorkflow<
  OfficeAnchorResearchAgent,
  OfficeAnchorInput
> {
  async run(
    event: AgentWorkflowEvent<OfficeAnchorInput>,
    step: ThinkWorkflowStep,
  ): Promise<OfficeAnchorProposal> {
    return runOfficeAnchorPrompt(event.payload, step)
  }
}
