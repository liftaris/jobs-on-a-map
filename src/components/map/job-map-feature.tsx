import { GoogleMapsProvider } from './google-maps-provider'
import { JobMap, type JobMapProps } from './job-map'
import { isAnchoredCompanyWithJobs, type CompanyWithJobs } from '@/data/types'
import { UnanchoredCompanyRail } from './unanchored-company-rail'
import { cn } from '@/lib/utils'
import type { ComponentType, PropsWithChildren } from 'react'

export type JobMapFeatureDependencies = {
  MapComponent: ComponentType<JobMapProps>
  MapProvider: ComponentType<PropsWithChildren>
}

const defaultDependencies: JobMapFeatureDependencies = {
  MapComponent: JobMap,
  MapProvider: GoogleMapsProvider,
}

export type JobMapFeatureProps = Omit<JobMapProps, 'groups'> & {
  dependencies?: JobMapFeatureDependencies
  groups: CompanyWithJobs[]
  onSelectUnanchoredCompany: (companyId: string) => void
}

export function JobMapFeature({
  className,
  dependencies = defaultDependencies,
  groups,
  onSelectUnanchoredCompany,
  onHighlightCompany,
  ...props
}: JobMapFeatureProps) {
  const { MapComponent, MapProvider } = dependencies

  return (
    <MapProvider>
      <div
        data-map-workspace
        className={cn(
          'relative grid min-h-0 [--unanchored-company-name-width:clamp(6rem,20vw,11rem)] grid-cols-[minmax(0,1fr)_calc(var(--unanchored-company-name-width)+3.125rem)]',
          className,
        )}
      >
        <MapComponent
          {...props}
          className="h-full rounded-none border-0"
          groups={groups.filter(isAnchoredCompanyWithJobs)}
          onHighlightCompany={onHighlightCompany}
        />
        <UnanchoredCompanyRail
          groups={groups}
          selectedCompanyId={props.selectedCompanyId}
          onSelectCompany={onSelectUnanchoredCompany}
          onHighlightCompany={onHighlightCompany}
        />
      </div>
    </MapProvider>
  )
}
