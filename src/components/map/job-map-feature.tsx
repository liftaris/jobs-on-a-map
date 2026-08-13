import type { ResolvedJobMapProps } from './resolved-job-map'
import { GoogleMapsProvider } from './google-maps-provider'
import { ResolvedJobMap } from './resolved-job-map'

export function JobMapFeature(props: ResolvedJobMapProps) {
  return (
    <GoogleMapsProvider>
      <ResolvedJobMap {...props} />
    </GoogleMapsProvider>
  )
}
