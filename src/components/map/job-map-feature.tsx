import type { JobMapProps } from './job-map'
import { GoogleMapsProvider } from './google-maps-provider'
import { JobMap } from './job-map'

export function JobMapFeature(props: JobMapProps) {
  return (
    <GoogleMapsProvider>
      <JobMap {...props} />
    </GoogleMapsProvider>
  )
}
