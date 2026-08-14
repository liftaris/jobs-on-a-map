import { GoogleMapsProvider } from './google-maps-provider'
import { JobMap, type JobMapProps } from './job-map'
import { isAnchoredCompanyWithJobs, type CompanyWithJobs } from '@/data/types'
import { UnanchoredCompanyRail } from './unanchored-company-rail'
import { cn } from '@/lib/utils'

export type JobMapFeatureProps = Omit<JobMapProps, 'groups'> & {
  groups: CompanyWithJobs[]
  onSelectUnanchoredCompany: (companyId: string) => void
}

export function JobMapFeature({
  className,
  groups,
  onSelectUnanchoredCompany,
  onHighlightCompany,
  ...props
}: JobMapFeatureProps) {
  return (
    <GoogleMapsProvider>
      <div
        data-map-workspace
        className={cn('relative grid min-h-0 grid-cols-[minmax(0,1fr)_auto]', className)}
      >
        <JobMap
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
    </GoogleMapsProvider>
  )
}
