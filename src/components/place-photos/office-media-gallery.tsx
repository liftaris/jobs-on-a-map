import { AerialViewPreview } from '@/components/aerial-view/aerial-view-preview'
import { GoogleMapsProvider } from '@/components/map/google-maps-provider'
import type { ExactAnchoredCompany } from '@/data/types'

import { PlacePhotoCarousel } from './place-photo-carousel'

export type OfficeMediaGalleryProps = {
  company: ExactAnchoredCompany
}

export function OfficeMediaGallery({ company }: OfficeMediaGalleryProps) {
  return (
    <GoogleMapsProvider>
      <section
        data-office-media-root
        aria-label={`Office media for ${company.name}`}
        className="@container/office-media min-w-0"
      >
        <div
          data-office-media-grid
          className="grid min-w-0 gap-2 @md/office-media:grid-cols-2"
        >
          <AerialViewPreview company={company} />
          <PlacePhotoCarousel company={company} />
        </div>
      </section>
    </GoogleMapsProvider>
  )
}
