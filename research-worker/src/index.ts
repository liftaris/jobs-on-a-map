import { WorkerEntrypoint } from 'cloudflare:workers'
import { getAgentByName } from 'agents'

import {
  officeAnchorInputSchema,
  type OfficeAnchorInput,
  type ResearchCleanupResult,
  type ResearchServiceStatus,
  type ResearchStartResult,
} from './contracts'
import { validateCompletedResearchResult } from './dev-contract'
import { readWorkflowInstanceStatus } from './workflow-status'
export { OfficeAnchorResearchAgent } from './agent'
export { OfficeAnchorResearchWorkflow } from './workflow'

export default class OfficeAnchorResearchService extends WorkerEntrypoint<Env> {
  private workflowStatus(runId: string) {
    return readWorkflowInstanceStatus(async () => {
      const instance = await this.env.OFFICE_ANCHOR_WORKFLOW.get(runId)
      return instance.status()
    })
  }

  health(): { status: 'ready' } {
    return { status: 'ready' }
  }

  async startResearch(runId: string, input: OfficeAnchorInput): Promise<ResearchStartResult> {
    const checked = officeAnchorInputSchema.parse(input)
    const existingBeforeStart = await this.workflowStatus(runId)
    if (existingBeforeStart.status !== 'unknown') {
      return { runId, workflowId: runId, state: 'existing' }
    }
    const agent = await getAgentByName(this.env.OfficeAnchorResearchAgent, runId)
    let workflowId: string
    try {
      workflowId = await agent.startResearch(runId, checked)
    } catch (error) {
      const existingAfterError = await this.workflowStatus(runId)
      if (existingAfterError.status !== 'unknown') {
        return { runId, workflowId: runId, state: 'existing' }
      }
      throw error
    }
    if (workflowId !== runId) throw new Error('workflow-id-mismatch')
    return { runId, workflowId, state: 'started' }
  }

  async getResearchStatus(runId: string): Promise<ResearchServiceStatus> {
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/.test(runId)) {
      throw new Error('invalid-run-id')
    }
    const status = await this.workflowStatus(runId)
    if (status.status === 'unknown') return { runId, state: 'unknown' }
    if (
      status.status === 'queued' ||
      status.status === 'running' ||
      status.status === 'paused' ||
      status.status === 'waiting' ||
      status.status === 'waitingForPause'
    ) {
      return { runId, state: status.status }
    }
    if (status.status === 'errored' || status.status === 'terminated') {
      return { runId, state: 'closed', terminalCode: 'workflow-failed' }
    }

    const agent = await getAgentByName(this.env.OfficeAnchorResearchAgent, runId)
    const output = status.output
    const candidate = typeof output === 'object' && output !== null
      ? output as { status?: unknown; evidenceIds?: unknown }
      : null
    const evidenceIds = candidate?.status === 'candidate' && Array.isArray(candidate.evidenceIds)
      ? candidate.evidenceIds.filter((value): value is string => typeof value === 'string')
      : []
    const evidence = await agent.getSuccessfulEvidenceReferences(evidenceIds)
    try {
      const completed = validateCompletedResearchResult(output, evidence)
      if (completed.output.status === 'candidate') {
        return {
          runId,
          state: 'candidate',
          proposal: completed.output,
          evidence: completed.evidence,
        }
      }
      return {
        runId,
        state: 'closed',
        terminalCode: completed.output.status,
        reasonCode: completed.output.reasonCode,
      }
    } catch {
      return { runId, state: 'closed', terminalCode: 'invalid-result' }
    }
  }

  async cleanupResearch(runId: string): Promise<ResearchCleanupResult> {
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/.test(runId)) {
      throw new Error('invalid-run-id')
    }
    const agent = await getAgentByName(this.env.OfficeAnchorResearchAgent, runId)
    await agent.cleanupResearchStore()

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const verifier = await getAgentByName(this.env.OfficeAnchorResearchAgent, runId)
      if (await verifier.verifyResearchCleanup()) {
        return { runId, state: 'cleaned', verified: true }
      }
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    return { runId, state: 'cleaned', verified: false }
  }
}
