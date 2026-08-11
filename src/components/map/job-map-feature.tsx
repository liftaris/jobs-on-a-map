import type { JobMapProps } from './job-map'
import { GoogleMapsProvider } from './google-maps-provider'
import { ResolvedJobMap } from './resolved-job-map'

export function JobMapFeature(props: JobMapProps) {
  return (
    <GoogleMapsProvider>
      <ResolvedJobMap {...props} />
    </GoogleMapsProvider>
  )
}
