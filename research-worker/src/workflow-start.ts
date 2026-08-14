import { officeAnchorInputSchema, type OfficeAnchorInput } from './contracts'

export type WorkflowStarter = {
  getWorkflow(runId: string): { workflowId: string } | undefined
  runWorkflow(
    workflowName: 'OFFICE_ANCHOR_WORKFLOW',
    input: OfficeAnchorInput,
    options: { id: string; metadata: { caseId: string } },
  ): Promise<string>
}

export async function startStableOfficeAnchorWorkflow(
  starter: WorkflowStarter,
  runId: string,
  input: OfficeAnchorInput,
): Promise<string> {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/.test(runId)) {
    throw new Error('Invalid research run ID')
  }
  const checked = officeAnchorInputSchema.parse(input)
  const existing = starter.getWorkflow(runId)
  if (existing !== undefined) return existing.workflowId
  return starter.runWorkflow('OFFICE_ANCHOR_WORKFLOW', checked, {
    id: runId,
    metadata: { caseId: checked.caseId },
  })
}
