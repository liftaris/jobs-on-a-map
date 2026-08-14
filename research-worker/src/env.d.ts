import type { OfficeAnchorResearchAgent } from './agent'
import type { OfficeAnchorResearchWorkflow } from './workflow'

type OfficeAnchorResearchBindings = {
  AI: Ai
  OfficeAnchorResearchAgent: DurableObjectNamespace<OfficeAnchorResearchAgent>
  OFFICE_ANCHOR_WORKFLOW: Workflow<Parameters<OfficeAnchorResearchWorkflow['run']>[0]['payload']>
}

declare global {
  namespace Cloudflare {
    interface Env extends OfficeAnchorResearchBindings {}
  }

  interface Env extends OfficeAnchorResearchBindings {}
}
