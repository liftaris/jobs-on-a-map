import { preconnect } from 'react-dom'

let jobMapFeaturePromise: Promise<typeof import('./job-map-feature')> | undefined

function prepareGoogleMapsConnections(): void {
  preconnect('https://maps.googleapis.com')
  preconnect('https://maps.gstatic.com', { crossOrigin: 'anonymous' })
}

function importJobMapFeature() {
  if (!jobMapFeaturePromise) {
    const pending = import('./job-map-feature')
    jobMapFeaturePromise = pending
    void pending.catch(() => {
      if (jobMapFeaturePromise === pending) jobMapFeaturePromise = undefined
    })
  }
  return jobMapFeaturePromise
}

export function prepareJobMapFeature(): void {
  prepareGoogleMapsConnections()
  void importJobMapFeature().catch(() => undefined)
}

export function resetJobMapFeature(): void {
  jobMapFeaturePromise = undefined
}

export function loadJobMapFeature() {
  prepareGoogleMapsConnections()
  return importJobMapFeature().then(({ JobMapFeature }) => ({ default: JobMapFeature }))
}
