import { describe, expect, it, vi } from 'vitest'

import type { OfficeAnchorInput } from './contracts'
import { startStableOfficeAnchorWorkflow, type WorkflowStarter } from './workflow-start'

const input: OfficeAnchorInput = {
  companyName: 'Example Systems',
  knownDomain: 'example.com',
  knownAliases: ['Example Systems'],
  canonicalJobUrls: ['https://jobs.example.com/1'],
  observedNycLocationLabels: ['New York, NY'],
  caseId: 'example-systems',
}

describe('startStableOfficeAnchorWorkflow', () => {
  it('reconciles duplicate starts by the stable Workflow ID', async () => {
    const starter: WorkflowStarter = {
      getWorkflow: vi.fn(() => ({ workflowId: 'run-1' })),
      runWorkflow: vi.fn(async () => 'unexpected'),
    }

    await expect(startStableOfficeAnchorWorkflow(starter, 'run-1', input)).resolves.toBe('run-1')
    expect(starter.runWorkflow).not.toHaveBeenCalled()
  })

  it('does not hide uncertain start errors behind brittle error-string matching', async () => {
    const starter: WorkflowStarter = {
      getWorkflow: vi.fn(() => undefined),
      runWorkflow: vi.fn(async () => {
        throw new Error('Workflow with ID "run-2" is already being tracked')
      }),
    }

    await expect(startStableOfficeAnchorWorkflow(starter, 'run-2', input)).rejects.toThrow('already being tracked')
  })
})
