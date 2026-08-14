export type WorkflowInstanceStatus = {
  status: string
  output?: unknown
}

export function isMissingWorkflowInstance(error: unknown): boolean {
  if (error instanceof Error && error.message === 'instance.not_found') return true
  if (typeof error !== 'object' || error === null) return false
  const value = error as { code?: unknown; message?: unknown }
  return value.code === 'instance.not_found' || value.message === 'instance.not_found'
}

export async function readWorkflowInstanceStatus(
  read: () => Promise<WorkflowInstanceStatus>,
): Promise<WorkflowInstanceStatus> {
  try {
    return await read()
  } catch (error) {
    if (isMissingWorkflowInstance(error)) return { status: 'unknown' }
    throw error
  }
}
