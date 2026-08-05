import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { GoogleMapsProvider } from '@/components/map/google-maps-provider'
import { TooltipProvider } from '@/components/ui/tooltip'
import App from './App'
import './index.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <GoogleMapsProvider>
      <TooltipProvider>
        <App />
      </TooltipProvider>
    </GoogleMapsProvider>
  </StrictMode>,
)
