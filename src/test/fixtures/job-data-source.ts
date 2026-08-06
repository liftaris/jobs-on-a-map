import type { JobDataSource } from '@/data/job-boards/data-source'
import type { Dataset } from '@/data/types'

export function createTestJobDataSource(dataset: Dataset): JobDataSource {
  return {
    load(signal, emit) {
      if (!signal.aborted) {
        emit({ status: 'ready', dataset, staleBoardIds: [], errors: [] })
      }

      return Promise.resolve()
    },
  }
}