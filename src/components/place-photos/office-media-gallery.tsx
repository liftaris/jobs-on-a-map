import { AerialViewPreview } from '@/components/aerial-view'
import type { Company } from '@/data/types'

import { PlacePhotoCarousel } from './place-photo-carousel'

export type OfficeMediaGalleryProps = {
  company: Company
}

export function OfficeMediaGallery({ company }: OfficeMediaGalleryProps) {
  return (
    <section
      data-office-media-root
      aria-label={`Office media for ${company.name}`}
      className="grid min-w-0 gap-2 lg:grid-cols-2"
    >
      <AerialViewPreview company={company} />
      <PlacePhotoCarousel company={company} />
    </section>
  )
}
