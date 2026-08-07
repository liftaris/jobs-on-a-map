import type { JobDataSource } from '@/data/job-boards/data-source'
import type { Dataset } from '@/data/types'

export function createTestJobDataSource(dataset: Dataset): JobDataSource {
  return {
    load(signal, emit) {
      if (!signal.aborted) {
        emit({
          status: 'ready',
          dataset,
          progress: {
            runId: 'test-fixture',
            complete: true,
            companyCount: dataset.companies.length,
            jobCount: dataset.jobs.length,
            errorCount: 0,
            retainedCompanyIds: [],
          },
          errors: [],
        })
      }

      return Promise.resolve()
    },
  }
}