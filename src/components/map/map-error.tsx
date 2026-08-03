import { MapPinOff } from 'lucide-react'

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'

export function MapError({ message }: { message?: string }) {
  return (
    <div className="absolute inset-0 z-40 grid place-items-center bg-background/85 p-5 backdrop-blur-sm">
      <Alert className="max-w-sm border-border/80 bg-card/95 p-4 shadow-xl">
        <MapPinOff className="mt-0.5" aria-hidden="true" />
        <AlertTitle className="text-base">Map unavailable</AlertTitle>
        <AlertDescription className="mt-1 leading-relaxed">
          The job results are still available. Keep browsing the list while the map service
          reconnects.
          {message ? <span className="sr-only"> Map error: {message}</span> : null}
        </AlertDescription>
      </Alert>
    </div>
  )
}
