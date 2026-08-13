import type { BoardConfig, Company, PublishedJob } from '../types'

export const FEED_SCHEMA_VERSION = 4 as const
export const FEED_MEDIA_TYPE = 'application/x-ndjson; charset=utf-8' as const

export type FeedSchemaVersion = typeof FEED_SCHEMA_VERSION
export type BoardProvider = BoardConfig['provider']

export type FeedHeader = {
  type: 'feed'
  schemaVersion: FeedSchemaVersion
  runId: string
  generatedAt: string
  status: 'complete' | 'partial'
}

export type CompanySourceState = {
  provider: BoardProvider
  boardId: string
  lastGoodAt: string
  state: 'fresh' | 'retained'
}

export type CompanyEnvelope = {
  type: 'company'
  schemaVersion: FeedSchemaVersion
  sequence: number
  company: Company
  jobs: PublishedJob[]
  markerJobCount: number
  source: CompanySourceState
}

export type SanitizedFeedError = {
  code: string
  message: string
}

export type FeedErrorSource = {
  provider: BoardProvider
  boardId: string
}

export type FeedErrorRecord = {
  type: 'error'
  schemaVersion: FeedSchemaVersion
  sequence: number
  companyId: string
  source: FeedErrorSource
  error: SanitizedFeedError
}

export type FeedContinuation = {
  type: 'continuation'
  schemaVersion: FeedSchemaVersion
  runId: string
  afterSequence: number
}

export type FeedCompletion = {
  type: 'completion'
  schemaVersion: FeedSchemaVersion
  runId: string
  companyCount: number
  errorCount: number
}

export type FeedTerminalRecord = FeedContinuation | FeedCompletion

export type FeedRecord =
  | FeedHeader
  | CompanyEnvelope
  | FeedErrorRecord
  | FeedContinuation
  | FeedCompletion

export type ValidatedFeedStream = {
  header: FeedHeader
  companies: CompanyEnvelope[]
  errors: FeedErrorRecord[]
  terminal: FeedTerminalRecord
}
