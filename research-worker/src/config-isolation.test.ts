import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

function text(relative: string): string {
  return readFileSync(path.join(root, relative), 'utf8')
}

const isolatedWorkerConfigSchema = z.object({
  ai: z.json(),
  durable_objects: z.json(),
  workflows: z.json(),
  websearch: z.json().optional(),
  d1_databases: z.json().optional(),
  kv_namespaces: z.json().optional(),
  queues: z.json().optional(),
  assets: z.json().optional(),
  browser: z.json().optional(),
  worker_loaders: z.json().optional(),
})

function config(relative: string): z.infer<typeof isolatedWorkerConfigSchema> {
  return isolatedWorkerConfigSchema.parse(JSON.parse(text(relative)))
}

describe('research Worker isolation', () => {
  it('has only the required AI, Agent, and Workflow bindings', () => {
    for (const relative of ['research-worker/wrangler.jsonc', 'research-worker/wrangler.dev.jsonc']) {
      const value = config(relative)
      expect(value).toHaveProperty('ai')
      expect(value).not.toHaveProperty('websearch')
      expect(value).toHaveProperty('durable_objects')
      expect(value).toHaveProperty('workflows')
      expect(value).not.toHaveProperty('d1_databases')
      expect(value).not.toHaveProperty('kv_namespaces')
      expect(value).not.toHaveProperty('queues')
      expect(value).not.toHaveProperty('assets')
      expect(value).not.toHaveProperty('browser')
      expect(value).not.toHaveProperty('worker_loaders')
    }
  })

  it('keeps manual HTTP routes out of the production entry point', () => {
    const production = text('research-worker/src/index.ts')
    const development = `${text('research-worker/src/dev.ts')}\n${text('research-worker/src/dev-handler.ts')}`
    expect(production).not.toContain('/__dev/')
    expect(production).not.toMatch(/\bfetch\s*\(/)
    expect(development).toContain('/__dev/health')
    expect(development).toContain('/__dev/address-research')
  })

  it('uses one Think prompt step and no publication binding', () => {
    const workflow = `${text('research-worker/src/workflow.ts')}\n${text('research-worker/src/workflow-core.ts')}`
    expect(workflow).toContain("step.prompt('research-office-anchor'")
    expect(workflow).not.toMatch(/\b(?:DB|KV|QUEUE|publish)\b/)
  })

  it('uses the selected OpenAI model through AI Gateway', () => {
    const agent = text('research-worker/src/agent.ts')
    expect(agent).toContain("const RESEARCH_MODEL = 'openai/gpt-5.6-luna'")
    expect(agent).toContain("transport: 'gateway'")
    expect(agent).toContain('collectLog: false')
    expect(agent).not.toContain("const RESEARCH_MODEL = 'openai/gpt-4o-mini'")
  })
})
