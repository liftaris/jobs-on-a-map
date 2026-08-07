import type { Dataset } from '../types'
import type { BoardProvider } from './types'

export type FeedError = {
  companyId: string
  provider: BoardProvider
  boardId: string
  code: string
  message: string
}

export type FeedProgress = {
  runId: string
  complete: boolean
  companyCount: number
  jobCount: number
  errorCount: number
  retainedCompanyIds: string[]
}

export type JobDataState =
  | { status: 'loading' }
  | { status: 'ready'; dataset: Dataset; progress: FeedProgress; errors: FeedError[] }
  | { status: 'error'; errors: FeedError[] }

export type JobDataSource = {
  load(signal: AbortSignal, emit: (state: JobDataState) => void): Promise<void>
}
