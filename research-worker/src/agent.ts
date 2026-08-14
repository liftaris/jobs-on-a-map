import { Think } from '@cloudflare/think'
import type {
  StepContext,
  ToolCallContext,
  ToolCallDecision,
  TurnConfig,
  TurnContext,
} from '@cloudflare/think'
import type { ToolSet } from 'ai'
import { createWorkersAI } from 'workers-ai-provider'
import { openai } from 'workers-ai-provider/openai'
import { officeAnchorInputSchema, type OfficeAnchorInput } from './contracts'
import type { EvidenceSource } from './evidence'
import { fetchAndRecordEvidence, type EvidenceFetchReceipt } from './evidence-receipt'
import {
  researchToolDecision,
  researchTurnConfig,
} from './runtime-policy'
import {
  createResearchTools,
  type ResearchBudgetKind,
} from './research-tools'
import { searchWeb } from './search'

const RESEARCH_MODEL = 'openai/gpt-5.6-luna'
const RESEARCH_GATEWAY_ID = 'default'

type EvidenceRow = {
  evidence_id: string
  title: string
  url: string
  source_domain: string
}

export type ResearchMetrics = {
  modelSteps: number
  searchCalls: number
  fetchCalls: number
  inputTokens: number
  outputTokens: number
}

export class OfficeAnchorResearchAgent extends Think<Env> {
  private readonly researchEnv: Env

  workspaceBash = false
  includeMcpTools = false
  maxSteps = 6
  sendReasoning = false

  constructor(state: DurableObjectState, env: Env) {
    super(state, env)
    this.researchEnv = env
  }

  getModel() {
    return createWorkersAI({
      binding: this.researchEnv.AI,
      gateway: { id: RESEARCH_GATEWAY_ID },
      providers: [openai],
    })(RESEARCH_MODEL, {
      transport: 'gateway',
      collectLog: false,
    })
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

  onStepEnd(context: StepContext): void {
    this.ensureResearchTables()
    void this.sql`
      INSERT INTO office_research_metrics (
        singleton_id, model_steps, input_tokens, output_tokens
      ) VALUES (
        1, 1, ${context.usage.inputTokens ?? 0}, ${context.usage.outputTokens ?? 0}
      )
      ON CONFLICT(singleton_id) DO UPDATE SET
        model_steps = model_steps + 1,
        input_tokens = input_tokens + excluded.input_tokens,
        output_tokens = output_tokens + excluded.output_tokens
    `
  }

  getTools(): ToolSet {
    return createResearchTools({
      reserveBudget: (kind, limit) => this.reserveBudget(kind, limit),
      search: (query) => searchWeb(this.researchEnv.WEB_SEARCH, query),
      saveEvidenceSources: (sources) => this.saveEvidenceSources(sources),
      fetch: (evidenceId) => fetchAndRecordEvidence(
        evidenceId,
        (id) => Promise.resolve(this.readEvidenceSource(id)),
        (receipt) => this.saveEvidenceReceipt(receipt),
      ),
    })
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

  getEvidenceMetadata(evidenceIds: string[]): Array<{
    evidenceId: string
    sourceDomain: string
    url: string
  }> {
    return evidenceIds
      .slice(0, 3)
      .map((evidenceId) => this.readEvidenceSource(evidenceId))
      .filter((source): source is EvidenceSource => source !== null)
      .map(({ evidenceId, sourceDomain, url }) => ({ evidenceId, sourceDomain, url }))
  }

  getResearchMetrics(): ResearchMetrics {
    this.ensureResearchTables()
    const usage = this.sql<{
      model_steps: number
      input_tokens: number
      output_tokens: number
    }>`
      SELECT model_steps, input_tokens, output_tokens
      FROM office_research_metrics
      WHERE singleton_id = 1
      LIMIT 1
    `[0]
    const budget = new Map(
      this.sql<{ kind: ResearchBudgetKind; used: number }>`
        SELECT kind, used FROM office_research_budget
      `.map((row) => [row.kind, row.used]),
    )
    return {
      modelSteps: usage?.model_steps ?? 0,
      searchCalls: budget.get('search') ?? 0,
      fetchCalls: budget.get('fetch') ?? 0,
      inputTokens: usage?.input_tokens ?? 0,
      outputTokens: usage?.output_tokens ?? 0,
    }
  }

  private ensureResearchTables(): void {
    void this.sql`
      CREATE TABLE IF NOT EXISTS office_research_budget (
        kind TEXT PRIMARY KEY NOT NULL CHECK (kind IN ('search', 'fetch')),
        used INTEGER NOT NULL DEFAULT 0 CHECK (used >= 0)
      )
    `
    void this.sql`
      CREATE TABLE IF NOT EXISTS office_research_evidence (
        evidence_id TEXT PRIMARY KEY NOT NULL,
        title TEXT NOT NULL,
        url TEXT NOT NULL,
        source_domain TEXT NOT NULL,
        created_at INTEGER NOT NULL DEFAULT (unixepoch())
      )
    `
    void this.sql`
      CREATE TABLE IF NOT EXISTS office_research_metrics (
        singleton_id INTEGER PRIMARY KEY NOT NULL CHECK (singleton_id = 1),
        model_steps INTEGER NOT NULL DEFAULT 0 CHECK (model_steps >= 0),
        input_tokens INTEGER NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
        output_tokens INTEGER NOT NULL DEFAULT 0 CHECK (output_tokens >= 0)
      )
    `
  }

  private reserveBudget(kind: ResearchBudgetKind, limit: number): boolean {
    this.ensureResearchTables()
    void this.sql`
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
      void this.sql`
        INSERT OR IGNORE INTO office_research_evidence (
          evidence_id, title, url, source_domain
        ) VALUES (
          ${source.evidenceId}, ${source.title}, ${source.url}, ${source.sourceDomain}
        )
      `
    }
  }

  private saveEvidenceReceipt(receipt: EvidenceFetchReceipt): void {
    this.ensureResearchTables()
    void this.sql`
      UPDATE office_research_evidence
      SET url = ${receipt.canonicalUrl}, source_domain = ${receipt.sourceDomain}
      WHERE evidence_id = ${receipt.evidenceId}
    `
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
