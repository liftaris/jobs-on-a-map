import { WorkerEntrypoint } from 'cloudflare:workers'
import { getAgentByName } from 'agents'

import {
  jsonValueSchema,
  officeAnchorInputSchema,
  type OfficeAnchorInput,
  type ResearchCleanupResult,
  type ResearchHealthResult,
  type ResearchServiceStatus,
  type ResearchStartResult,
} from './contracts'
import {
  summarizeWorkflowOutput,
  validateCompletedResearchResult,
} from './dev-contract'
import {
  isMissingWorkflowInstance,
  readWorkflowInstanceStatus,
} from './workflow-status'
export { OfficeAnchorResearchAgent } from './agent'
export { OfficeAnchorResearchWorkflow } from './workflow'

export default class OfficeAnchorResearchService extends WorkerEntrypoint<Env> {
  private workflowStatus(runId: string) {
    return readWorkflowInstanceStatus(async () => {
      const instance = await this.env.OFFICE_ANCHOR_WORKFLOW.get(runId)
      return instance.status()
    })
  }

  health(): ResearchHealthResult {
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
    const parsedOutput = jsonValueSchema.safeParse(status.output)
    const output = parsedOutput.success ? parsedOutput.data : null
    const outputSummary = summarizeWorkflowOutput(output)
    const evidenceIds = outputSummary.evidenceIds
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
    } catch (error) {
      console.warn(JSON.stringify({
        event: 'office-research-invalid-result',
        runId,
        outputStatus: outputSummary.status,
        requestedEvidenceCount: evidenceIds.length,
        fetchedEvidenceCount: evidence.length,
        code: error instanceof Error ? error.message : 'invalid-workflow-result',
      }))
      return { runId, state: 'closed', terminalCode: 'invalid-result' }
    }
  }

  async cleanupResearch(runId: string): Promise<ResearchCleanupResult> {
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/.test(runId)) {
      throw new Error('invalid-run-id')
    }
    const workflowStatus = await this.workflowStatus(runId)
    if (
      workflowStatus.status !== 'complete' &&
      workflowStatus.status !== 'errored' &&
      workflowStatus.status !== 'terminated' &&
      workflowStatus.status !== 'unknown'
    ) {
      return { runId, state: 'cleaned', verified: false }
    }

    const agent = await getAgentByName(this.env.OfficeAnchorResearchAgent, runId)
    if (!(await agent.verifyResearchCleanup())) {
      await agent.cleanupResearchStore()
      return { runId, state: 'cleaned', verified: false }
    }

    if (workflowStatus.status !== 'unknown') {
      const instance = await this.env.OFFICE_ANCHOR_WORKFLOW.get(runId)
      try {
        await instance.delete()
      } catch (error) {
        if (!isMissingWorkflowInstance(error)) throw error
      }
    }
    return { runId, state: 'cleaned', verified: true }
  }
}
