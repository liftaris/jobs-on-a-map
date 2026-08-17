import { describe, expect, it } from 'vitest'
import {
  deleteWorkflowInstance,
  readWorkflowInstanceStatus,
} from './workflow-status'

describe('Workflow instance status boundary', () => {
  it('maps the local and remote missing-instance code to unknown', async () => {
    await expect(readWorkflowInstanceStatus(async () => {
      throw new Error('instance.not_found')
    })).resolves.toEqual({ status: 'unknown' })

    await expect(readWorkflowInstanceStatus(async () => {
      throw { code: 'instance.not_found', message: 'Workflow instance was not found' }
    })).resolves.toEqual({ status: 'unknown' })

    await expect(readWorkflowInstanceStatus(async () => {
      throw { code: 'other', message: 'instance.not_found' }
    })).resolves.toEqual({ status: 'unknown' })
  })

  it('preserves real Workflow states and propagates unrelated errors', async () => {
    await expect(readWorkflowInstanceStatus(async () => ({ status: 'running' }))).resolves.toEqual({
      status: 'running',
    })
    await expect(readWorkflowInstanceStatus(async () => {
      throw new Error('binding-unavailable')
    })).rejects.toThrow('binding-unavailable')
  })

  it('keeps cleanup compatible with instances that do not expose deletion', async () => {
    await expect(deleteWorkflowInstance({})).resolves.toBeUndefined()
  })

  it('ignores a concurrently missing instance but propagates unrelated delete failures', async () => {
    await expect(deleteWorkflowInstance({
      delete: async () => {
        throw { code: 'instance.not_found', message: 'already deleted' }
      },
    })).resolves.toBeUndefined()

    await expect(deleteWorkflowInstance({
      delete: async () => {
        throw new Error('binding-unavailable')
      },
    })).rejects.toThrow('binding-unavailable')
  })
})
