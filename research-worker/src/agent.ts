import { Think } from '@cloudflare/think'
import type {
  ToolCallContext,
  ToolCallDecision,
  TurnConfig,
  TurnContext,
} from '@cloudflare/think'
import { tool, type ToolSet } from 'ai'
import { z } from 'zod'
import { officeAnchorInputSchema, type OfficeAnchorInput } from './contracts'
import {
  fetchEvidence,
  type EvidenceSource,
} from './evidence'
import {
  researchToolDecision,
  researchTurnConfig,
} from './runtime-policy'
import { searchWeb } from './search'

const SEARCH_LIMIT = 2
const FETCH_LIMIT = 4

type BudgetKind = 'search' | 'fetch'

type EvidenceRow = {
  evidence_id: string
  title: string
  url: string
  source_domain: string
}

export class OfficeAnchorResearchAgent extends Think<Env> {
  workspaceBash = false
  includeMcpTools = false
  maxSteps = 6
  sendReasoning = false

  getModel() {
    return 'openai/gpt-4o-mini'
  }

  getSystemPrompt() {
    return 'You are a bounded company-office researcher. Use only the supplied research tools and finish with the required typed result.'
  }

  beforeTurn(_context: TurnContext): TurnConfig {
    return researchTurnConfig()
  }

  beforeToolCall(context: ToolCallContext): ToolCallDecision {
    return researchToolDecision(context.toolName)
  }

  getTools(): ToolSet {
    return {
      search_web: tool({
        description: 'Search the public web for evidence about the company office.',
        inputSchema: z.object({ query: z.string().trim().min(1).max(500) }).strict(),
        execute: async ({ query }) => {
          if (!this.reserveBudget('search', SEARCH_LIMIT)) {
            return { status: 'budget-exhausted' as const }
          }
          try {
            const candidates = await searchWeb(
              {
                run: (model, input, options) => this.getAIBinding().run(model, input, options),
              },
              query,
            )
            this.saveEvidenceSources(candidates)
            return {
              status: 'ok' as const,
              candidates: candidates.map(({ evidenceId, title, sourceDomain, extract }) => ({
                evidenceId,
                title,
                sourceDomain,
                extract,
              })),
            }
          } catch {
            return { status: 'provider-error' as const }
          }
        },
      }),
      fetch_evidence: tool({
        description: 'Read one search result by its evidence ID.',
        inputSchema: z.object({ evidenceId: z.string().min(1).max(128) }).strict(),
        execute: async ({ evidenceId }) => {
          if (!this.reserveBudget('fetch', FETCH_LIMIT)) {
            return { status: 'budget-exhausted' as const }
          }
          return fetchEvidence(evidenceId, (id) => Promise.resolve(this.readEvidenceSource(id)))
        },
      }),
    }
  }

  async startResearch(runId: string, input: OfficeAnchorInput): Promise<string> {
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/.test(runId)) {
      throw new Error('Invalid research run ID')
    }
    const checked = officeAnchorInputSchema.parse(input)
    return this.runWorkflow('OFFICE_ANCHOR_WORKFLOW', checked, {
      id: runId,
      metadata: { caseId: checked.caseId },
    })
  }

  private ensureResearchTables(): void {
    this.sql`
      CREATE TABLE IF NOT EXISTS office_research_budget (
        kind TEXT PRIMARY KEY NOT NULL CHECK (kind IN ('search', 'fetch')),
        used INTEGER NOT NULL DEFAULT 0 CHECK (used >= 0)
      )
    `
    this.sql`
      CREATE TABLE IF NOT EXISTS office_research_evidence (
        evidence_id TEXT PRIMARY KEY NOT NULL,
        title TEXT NOT NULL,
        url TEXT NOT NULL,
        source_domain TEXT NOT NULL,
        created_at INTEGER NOT NULL DEFAULT (unixepoch())
      )
    `
  }

  private reserveBudget(kind: BudgetKind, limit: number): boolean {
    this.ensureResearchTables()
    this.sql`
      INSERT OR IGNORE INTO office_research_budget (kind, used)
      VALUES (${kind}, 0)
    `
    const rows = this.sql<{ used: number }>`
      UPDATE office_research_budget
      SET used = used + 1
      WHERE kind = ${kind} AND used < ${limit}
      RETURNING used
    `
    return rows.length === 1
  }

  private saveEvidenceSources(sources: readonly EvidenceSource[]): void {
    this.ensureResearchTables()
    for (const source of sources) {
      this.sql`
        INSERT OR IGNORE INTO office_research_evidence (
          evidence_id, title, url, source_domain
        ) VALUES (
          ${source.evidenceId}, ${source.title}, ${source.url}, ${source.sourceDomain}
        )
      `
    }
  }

  private readEvidenceSource(evidenceId: string): EvidenceSource | null {
    this.ensureResearchTables()
    const rows = this.sql<EvidenceRow>`
      SELECT evidence_id, title, url, source_domain
      FROM office_research_evidence
      WHERE evidence_id = ${evidenceId}
      LIMIT 1
    `
    const row = rows[0]
    return row === undefined
      ? null
      : {
          evidenceId: row.evidence_id,
          title: row.title,
          url: row.url,
          sourceDomain: row.source_domain,
        }
  }
}
