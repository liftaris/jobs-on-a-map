import { z } from 'zod'

export type WorkflowInstanceStatus = {
  status: string
  output?: unknown
}

export type WorkflowCleanupInstance = {
  delete?: () => Promise<void>
}

const missingWorkflowInstanceSchema = z.union([
  z.object({ code: z.literal('instance.not_found') }).passthrough(),
  z.object({ message: z.literal('instance.not_found') }).passthrough(),
])

export function isMissingWorkflowInstance(cause: unknown): boolean {
  if (cause instanceof Error && cause.message === 'instance.not_found') return true
  return missingWorkflowInstanceSchema.safeParse(cause).success
}

function canDeleteWorkflowInstance(
  instance: WorkflowCleanupInstance,
): instance is Required<WorkflowCleanupInstance> {
  return typeof instance.delete === 'function'
}

export async function deleteWorkflowInstance(instance: WorkflowCleanupInstance): Promise<void> {
  if (!canDeleteWorkflowInstance(instance)) return
  try {
    await instance.delete()
  } catch (cause) {
    if (!isMissingWorkflowInstance(cause)) throw cause
  }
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
