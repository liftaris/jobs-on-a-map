import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { prepareJobMapFeature } from '@/components/map/job-map-feature-loader'
import { OfficeViewProvider } from '@/components/map/office-view-context'
import { TooltipProvider } from '@/components/ui/tooltip'
import { createWorkerJobDataSource } from '@/data/worker-client/data-source'
import App from './App'
import './index.css'

async function createJobDataSource() {
  if (import.meta.env.VITE_JOB_DATA_TEST_MODE === '1') {
    const [{ createTestJobDataSource }, { testDataset }] = await Promise.all([
      import('@/test/fixtures/job-data-source'),
      import('@/test/fixtures/job-dataset'),
    ])
    return createTestJobDataSource(testDataset)
  }

  return createWorkerJobDataSource()
}

if (window.matchMedia('(min-width: 1024px)').matches) prepareJobMapFeature()

const jobDataSource = await createJobDataSource()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <OfficeViewProvider>
      <TooltipProvider>
        <App jobDataSource={jobDataSource} />
      </TooltipProvider>
    </OfficeViewProvider>
  </StrictMode>,
)
