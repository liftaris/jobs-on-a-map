import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { GoogleMapsProvider } from '@/components/map/google-maps-provider'
import { OfficeViewProvider } from '@/components/map/office-view-context'
import { TooltipProvider } from '@/components/ui/tooltip'
import { companyRegistry } from '@/data/company-registry'
import { createCacheStorageBoardCache } from '@/data/job-boards/cache'
import { createBrowserJobDataSource } from '@/data/job-boards/data-source'
import App from './App'
import './index.css'

const jobDataSource = createBrowserJobDataSource({
  registry: companyRegistry,
  cache: createCacheStorageBoardCache(window.caches, window.location.origin),
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <GoogleMapsProvider>
      <OfficeViewProvider>
        <TooltipProvider>
          <App jobDataSource={jobDataSource} />
        </TooltipProvider>
      </OfficeViewProvider>
    </GoogleMapsProvider>
  </StrictMode>,
)
