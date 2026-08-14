import { getAgentByName } from 'agents'
import { OfficeAnchorResearchAgent } from './agent'
import {
  handleResearchDevRequest,
  type ResearchDevDependencies,
} from './dev-handler'
import { OfficeAnchorResearchWorkflow } from './workflow'

export { OfficeAnchorResearchAgent, OfficeAnchorResearchWorkflow }

const dependencies: ResearchDevDependencies<Env> = {
  createRunId: () => crypto.randomUUID(),
  getAgent: (env, runId) => getAgentByName(env.OfficeAnchorResearchAgent, runId),
  getWorkflowStatus: async (env, runId) => {
    const instance = await env.OFFICE_ANCHOR_WORKFLOW.get(runId)
    return instance.status()
  },
}

export default {
  fetch: (request, env) => handleResearchDevRequest(request, env, dependencies),
} satisfies ExportedHandler<Env>
