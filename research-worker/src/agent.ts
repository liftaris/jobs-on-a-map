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
import {
  type OfficeAnchorInput,
  type ResearchEvidenceReference,
} from './contracts'
import type { EvidenceFetchResult, EvidenceSource } from './evidence'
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
import { startStableOfficeAnchorWorkflow } from './workflow-start'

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

export type ResearchEvidenceDiagnostic = {
  evidenceId: string
  title: string
  url: string
  sourceDomain: string
  fetchStatus: 'not-fetched' | 'fetched' | 'failed'
  failureCode: string | null
  byteCount: number | null
}

export type ResearchSearchDiagnostic = {
  sequence: number
  query: string
  status: 'ok' | 'failed'
  resultCount: number
}

const EMPTY_AGENT_BASELINE_KEYS = new Set([
  '__ps_name',
  'cf_think_action_ledger:last_swept_at',
  'cf_think_action_pending_approvals:last_swept_at',
])

export class OfficeAnchorResearchAgent extends Think<Env> {
  private readonly researchEnv: Env
  private readonly durableState: DurableObjectState

  workspaceBash = false
  includeMcpTools = false
  maxSteps = 6
  sendReasoning = false

  constructor(state: DurableObjectState, env: Env) {
    super(state, env)
    this.researchEnv = env
    this.durableState = state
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
      search: async (query) => {
        try {
          const results = await searchWeb(this.researchEnv.AI, query)
          this.saveSearchDiagnostic(query, 'ok', results.length)
          return results
        } catch (error) {
          this.saveSearchDiagnostic(query, 'failed', 0)
          throw error
        }
      },
      saveEvidenceSources: (sources) => this.saveEvidenceSources(sources),
      fetch: async (evidenceId) => {
        const result = await fetchAndRecordEvidence(
          evidenceId,
          (id) => Promise.resolve(this.readEvidenceSource(id)),
          (receipt) => this.saveEvidenceReceipt(receipt),
        )
        this.saveFetchDiagnostic(evidenceId, result)
        return result
      },
    })
  }

  async startResearch(runId: string, input: OfficeAnchorInput): Promise<string> {
    return startStableOfficeAnchorWorkflow(this, runId, input)
  }

  getSuccessfulEvidenceReferences(evidenceIds: string[]): ResearchEvidenceReference[] {
    this.ensureResearchTables()
    return evidenceIds
      .slice(0, 3)
      .map((evidenceId) => {
        const rows = this.sql<EvidenceRow>`
          SELECT evidence.evidence_id, evidence.title, evidence.url, evidence.source_domain
          FROM office_research_evidence AS evidence
          JOIN office_research_fetch_diagnostics AS fetch
            ON fetch.evidence_id = evidence.evidence_id
          WHERE evidence.evidence_id = ${evidenceId}
            AND fetch.status = 'fetched'
          LIMIT 1
        `
        const row = rows[0]
        return row === undefined
          ? null
          : {
              evidenceId: row.evidence_id,
              sourceDomain: row.source_domain,
              url: row.url,
            }
      })
      .filter((source): source is ResearchEvidenceReference => source !== null)
  }

  getEvidenceMetadata(evidenceIds: string[]): ResearchEvidenceReference[] {
    return this.getSuccessfulEvidenceReferences(evidenceIds)
  }

  async verifyResearchCleanup(): Promise<boolean> {
    const rows = this.sql<{ name: string }>`
      SELECT name
      FROM sqlite_master
      WHERE type = 'table' AND name LIKE 'office_research_%'
      LIMIT 1
    `
    if (rows.length !== 0) return false
    const [keyValues, alarm] = await Promise.all([
      this.durableState.storage.list(),
      this.durableState.storage.getAlarm(),
    ])
    return alarm === null && [...keyValues.keys()].every((key) => EMPTY_AGENT_BASELINE_KEYS.has(key))
  }

  async cleanupResearchStore(): Promise<void> {
    const [pending, alarm] = await Promise.all([
      this.durableState.storage.get('cf_agents_destroy_pending'),
      this.durableState.storage.getAlarm(),
    ])
    if (pending === true && alarm !== null) return
    await this._cf_scheduleDestroy()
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

  getResearchDiagnostics(): ResearchEvidenceDiagnostic[] {
    this.ensureResearchTables()
    return this.sql<{
      evidence_id: string
      title: string
      url: string
      source_domain: string
      fetch_status: 'not-fetched' | 'fetched' | 'failed'
      failure_code: string | null
      byte_count: number | null
    }>`
      SELECT
        evidence.evidence_id,
        evidence.title,
        evidence.url,
        evidence.source_domain,
        COALESCE(fetch.status, 'not-fetched') AS fetch_status,
        fetch.failure_code,
        fetch.byte_count
      FROM office_research_evidence AS evidence
      LEFT JOIN office_research_fetch_diagnostics AS fetch
        ON fetch.evidence_id = evidence.evidence_id
      ORDER BY evidence.created_at, evidence.evidence_id
      LIMIT 20
    `.map((row) => ({
      evidenceId: row.evidence_id,
      title: row.title,
      url: row.url,
      sourceDomain: row.source_domain,
      fetchStatus: row.fetch_status,
      failureCode: row.failure_code,
      byteCount: row.byte_count,
    }))
  }

  getResearchSearchDiagnostics(): ResearchSearchDiagnostic[] {
    this.ensureResearchTables()
    return this.sql<{
      sequence: number
      query: string
      status: 'ok' | 'failed'
      result_count: number
    }>`
      SELECT sequence, query, status, result_count
      FROM office_research_search_diagnostics
      ORDER BY sequence
      LIMIT 2
    `.map((row) => ({
      sequence: row.sequence,
      query: row.query,
      status: row.status,
      resultCount: row.result_count,
    }))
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
    void this.sql`
      CREATE TABLE IF NOT EXISTS office_research_fetch_diagnostics (
        evidence_id TEXT PRIMARY KEY NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('fetched', 'failed')),
        failure_code TEXT,
        byte_count INTEGER CHECK (byte_count IS NULL OR byte_count >= 0)
      )
    `
    void this.sql`
      CREATE TABLE IF NOT EXISTS office_research_search_diagnostics (
        sequence INTEGER PRIMARY KEY AUTOINCREMENT,
        query TEXT NOT NULL CHECK (length(query) BETWEEN 1 AND 500),
        status TEXT NOT NULL CHECK (status IN ('ok', 'failed')),
        result_count INTEGER NOT NULL CHECK (result_count BETWEEN 0 AND 10)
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

  private saveFetchDiagnostic(evidenceId: string, result: EvidenceFetchResult): void {
    this.ensureResearchTables()
    const status = result.status
    const failureCode = result.status === 'failed' ? result.code : null
    const byteCount = result.status === 'fetched' ? result.byteCount : null
    void this.sql`
      INSERT INTO office_research_fetch_diagnostics (
        evidence_id, status, failure_code, byte_count
      ) VALUES (
        ${evidenceId}, ${status}, ${failureCode}, ${byteCount}
      )
      ON CONFLICT(evidence_id) DO UPDATE SET
        status = excluded.status,
        failure_code = excluded.failure_code,
        byte_count = excluded.byte_count
    `
  }

  private saveSearchDiagnostic(
    query: string,
    status: ResearchSearchDiagnostic['status'],
    resultCount: number,
  ): void {
    this.ensureResearchTables()
    void this.sql`
      INSERT INTO office_research_search_diagnostics (query, status, result_count)
      VALUES (${query}, ${status}, ${resultCount})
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
