import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { GoogleMapsProvider } from '@/components/map/google-maps-provider'
import { OfficeViewProvider } from '@/components/map/office-view-context'
import { TooltipProvider } from '@/components/ui/tooltip'
import App from './App'
import './index.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <GoogleMapsProvider>
      <OfficeViewProvider>
        <TooltipProvider>
          <App />
        </TooltipProvider>
      </OfficeViewProvider>
    </GoogleMapsProvider>
  </StrictMode>,
)
