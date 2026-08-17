import {
  FEED_MEDIA_TYPE,
  type CompanyEnvelope,
  type FeedErrorRecord,
  type FeedHeader,
} from '../feed/protocol'
import {
  createFeedStreamAccumulator,
  parseFeedRecord,
} from '../feed/validation'
import type {
  FeedError,
  FeedProgress,
  JobDataSource,
  JobDataState,
} from '../job-boards/data-source'
import type { Dataset } from '../types'
import { iterateNdjson } from './ndjson'

export const MAX_FEED_CONTINUATIONS = 100

type FetchFeed = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
type Delay = (milliseconds: number, signal: AbortSignal) => Promise<void>

type WorkerJobDataSourceOptions = {
  endpoint?: string
  fetchFeed?: FetchFeed
  delay?: Delay
}

type AccumulatedFeedState = {
  dataset: Dataset
  progress: FeedProgress
  errors: FeedError[]
}

function abortError(): DOMException {
  return new DOMException('The operation was aborted', 'AbortError')
}

function delayWithAbort(milliseconds: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(abortError())
  return new Promise((resolve, reject) => {
    const timeout = globalThis.setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, milliseconds)
    const onAbort = (): void => {
      globalThis.clearTimeout(timeout)
      signal.removeEventListener('abort', onAbort)
      reject(abortError())
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

function compareSequence<T extends { sequence: number }>(left: T, right: T): number {
  return left.sequence - right.sequence
}

function continuationUrl(endpoint: string, runId: string, afterSequence: number): string {
  const separator = endpoint.includes('?') ? '&' : '?'
  return `${endpoint}${separator}${new URLSearchParams({
    runId,
    afterSequence: String(afterSequence),
  })}`
}

function retryDelay(response: Response): number {
  const seconds = Number(response.headers.get('Retry-After') ?? '1')
  return Number.isFinite(seconds) && seconds >= 0 && seconds <= 60 ? seconds * 1_000 : 1_000
}

function feedError(record: FeedErrorRecord): FeedError {
  return {
    companyId: record.companyId,
    provider: record.source.provider,
    boardId: record.source.boardId,
    code: record.error.code,
    message: record.error.message,
  }
}

function buildAccumulatedState(
  header: FeedHeader,
  complete: boolean,
  companiesBySequence: ReadonlyMap<number, CompanyEnvelope>,
  errorsBySequence: ReadonlyMap<number, FeedErrorRecord>,
): AccumulatedFeedState {
  const orderedCompanies = [...companiesBySequence.values()].toSorted(compareSequence)
  const orderedErrors = [...errorsBySequence.values()].toSorted(compareSequence)
  const companies: Dataset['companies'] = []
  const jobs: Dataset['jobs'] = []
  const retainedCompanyIds: string[] = []
  const errors: FeedError[] = []

  for (const envelope of orderedCompanies) {
    companies.push(envelope.company)
    jobs.push(...envelope.jobs)
    if (envelope.source.state === 'retained') retainedCompanyIds.push(envelope.company.id)
  }
  for (const record of orderedErrors) errors.push(feedError(record))

  return {
    dataset: {
      capturedAt: header.generatedAt.slice(0, 10),
      companies,
      jobs,
    },
    progress: {
      runId: header.runId,
      complete,
      companyCount: companies.length,
      jobCount: jobs.length,
      errorCount: errors.length,
      retainedCompanyIds,
    },
    errors,
  }
}

function emitAccumulated(
  emit: (state: JobDataState) => void,
  header: FeedHeader,
  complete: boolean,
  companiesBySequence: ReadonlyMap<number, CompanyEnvelope>,
  errorsBySequence: ReadonlyMap<number, FeedErrorRecord>,
): void {
  const accumulated = buildAccumulatedState(
    header,
    complete,
    companiesBySequence,
    errorsBySequence,
  )
  if (complete && accumulated.dataset.companies.length === 0 && accumulated.errors.length > 0) {
    emit({ status: 'error', errors: accumulated.errors })
    return
  }
  if (!complete && accumulated.dataset.companies.length === 0) return
  emit({ status: 'ready', ...accumulated })
}

export function createWorkerJobDataSource({
  endpoint = '/api/jobs/feed',
  fetchFeed = globalThis.fetch.bind(globalThis),
  delay = delayWithAbort,
}: WorkerJobDataSourceOptions = {}): JobDataSource {
  return {
    async load(signal, emit) {
      const companiesBySequence = new Map<number, CompanyEnvelope>()
      const errorsBySequence = new Map<number, FeedErrorRecord>()
      const companyIds = new Set<string>()
      const jobIds = new Set<string>()
      let requestUrl = endpoint
      let runHeader: FeedHeader | undefined
      let continuationCount = 0

      try {
        while (true) {
          if (signal.aborted) return
          const response = await fetchFeed(requestUrl, {
            signal,
            headers: { Accept: FEED_MEDIA_TYPE },
          })
          if (response.status !== 200 && response.status !== 202) {
            throw new Error(`Job feed request failed with status ${response.status}`)
          }
          const mediaType = response.headers.get('Content-Type')?.toLowerCase() ?? ''
          if (!mediaType.startsWith('application/x-ndjson')) {
            throw new Error('Job feed response is not NDJSON')
          }

          const segment = createFeedStreamAccumulator()
          let terminalSeen = false
          for await (const value of iterateNdjson(response, signal)) {
            const record = parseFeedRecord(value)
            if (terminalSeen) throw new Error('Job feed emitted records after its terminal record')
            segment.accept(record)
            switch (record.type) {
              case 'feed':
                if (
                  runHeader !== undefined &&
                  (record.runId !== runHeader.runId || record.generatedAt !== runHeader.generatedAt)
                ) {
                  throw new Error('Job feed continuation changed run identity')
                }
                runHeader ??= record
                break
              case 'company':
                if (companiesBySequence.has(record.sequence) || errorsBySequence.has(record.sequence)) {
                  throw new Error(`Job feed repeated sequence ${record.sequence}`)
                }
                if (companyIds.has(record.company.id)) {
                  throw new Error(`Job feed repeated company ${record.company.id}`)
                }
                for (const job of record.jobs) {
                  if (jobIds.has(job.id)) throw new Error(`Job feed repeated job ${job.id}`)
                  jobIds.add(job.id)
                }
                companyIds.add(record.company.id)
                companiesBySequence.set(record.sequence, record)
                if (runHeader !== undefined) {
                  emitAccumulated(
                    emit,
                    runHeader,
                    false,
                    companiesBySequence,
                    errorsBySequence,
                  )
                }
                break
              case 'error':
                if (
                  companiesBySequence.has(record.sequence) ||
                  errorsBySequence.has(record.sequence) ||
                  companyIds.has(record.companyId)
                ) {
                  throw new Error(`Job feed repeated error identity ${record.companyId}`)
                }
                companyIds.add(record.companyId)
                errorsBySequence.set(record.sequence, record)
                if (runHeader !== undefined) {
                  emitAccumulated(
                    emit,
                    runHeader,
                    false,
                    companiesBySequence,
                    errorsBySequence,
                  )
                }
                break
              case 'continuation':
              case 'completion':
                terminalSeen = true
                break
            }
          }

          const validated = segment.finish()
          if (runHeader === undefined) throw new Error('Job feed omitted its header')
          if (validated.terminal.type === 'completion') {
            emitAccumulated(
              emit,
              runHeader,
              true,
              companiesBySequence,
              errorsBySequence,
            )
            return
          }

          continuationCount += 1
          if (continuationCount > MAX_FEED_CONTINUATIONS) {
            throw new Error('Job feed exceeded its continuation limit')
          }
          requestUrl = continuationUrl(
            endpoint,
            validated.terminal.runId,
            validated.terminal.afterSequence,
          )
          await delay(retryDelay(response), signal)
        }
      } catch (error) {
        if (signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) return
        throw error
      }
    },
  }
}
