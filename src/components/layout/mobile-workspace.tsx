import { useRef } from 'react'
import { ListIcon, MapIcon, MapPinIcon } from 'lucide-react'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from '@/components/ui/drawer'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { JobList } from '@/components/jobs/job-list'
import { JobMap } from '@/components/map/job-map'
import type { CompanyWithJobs, Job } from '@/data/types'
import { companyAnchorText } from '@/data/company-anchor'
import type { MobileView } from '@/lib/url-state'

function initials(value: string): string {
  return value.split(/\s+/).map((part) => part[0]).join('').slice(0, 2).toUpperCase()
}

export type MobileWorkspaceProps = {
  groups: CompanyWithJobs[]
  view: MobileView
  onViewChange: (view: MobileView) => void
  selectedCompanyId?: string
  companyFocusRevision: number
  highlightedCompanyId?: string
  onSelectCompany: (companyId: string) => void
  onClearCompany: () => void
  onReset: () => void
  onSelectJob: (job: Job) => void
  onHighlightCompany: (companyId?: string) => void
}

export function MobileWorkspace(props: MobileWorkspaceProps) {
  const jobsTabRef = useRef<HTMLButtonElement>(null)
  const selectedGroup = props.groups.find((group) => group.company.id === props.selectedCompanyId)

  return (
    <div className="grid h-full min-h-0 grid-rows-[48px_minmax(0,1fr)]">
      <div className="flex items-center justify-center border-b border-border bg-background px-4">
        <ToggleGroup
          type="single"
          value={props.view}
          variant="outline"
          size="sm"
          spacing={0}
          aria-label="Choose jobs or map view"
          onValueChange={(value) => {
            if (value === 'list' || value === 'map') props.onViewChange(value)
          }}
        >
          <ToggleGroupItem ref={jobsTabRef} value="list" aria-label="Show job list">
            <ListIcon aria-hidden="true" />
            Jobs
          </ToggleGroupItem>
          <ToggleGroupItem value="map" aria-label="Show office map">
            <MapIcon aria-hidden="true" />
            Map
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
      <div className="relative min-h-0 overflow-hidden">
        {props.view === 'list' ? (
          <JobList
            groups={props.groups}
            selectedCompanyId={props.selectedCompanyId}
            companyFocusRevision={props.companyFocusRevision}
            onReset={props.onReset}
            onSelectJob={props.onSelectJob}
            onHighlightCompany={props.onHighlightCompany}
          />
        ) : (
          <section className="map-vignette h-full" aria-label="Company office map">
            <JobMap
              groups={props.groups}
              selectedCompanyId={props.selectedCompanyId}
              highlightedCompanyId={props.highlightedCompanyId}
              onSelectCompany={props.onSelectCompany}
              onClearCompany={props.onClearCompany}
              onHighlightCompany={props.onHighlightCompany}
              className="h-full"
            />
          </section>
        )}
      </div>
      <Drawer
        open={props.view === 'map' && Boolean(selectedGroup)}
        onOpenChange={(open) => !open && props.onClearCompany()}
      >
        <DrawerContent>
          {selectedGroup ? (
            <>
              <DrawerHeader className="text-left!">
                <div className="flex items-center gap-3">
                  <Avatar className="size-11 rounded-xl bg-white ring-1 ring-ink/10">
                    <AvatarImage className="object-contain p-1.5" src={selectedGroup.company.logoPath} alt="" />
                    <AvatarFallback className="rounded-xl font-mono text-xs">
                      {initials(selectedGroup.company.name)}
                    </AvatarFallback>
                  </Avatar>
                  <div className="min-w-0">
                    <DrawerTitle>{selectedGroup.company.name}</DrawerTitle>
                    <DrawerDescription className="flex items-start gap-1">
                      <MapPinIcon aria-hidden="true" />
                      {companyAnchorText(selectedGroup.company)}
                    </DrawerDescription>
                  </div>
                </div>
              </DrawerHeader>
              <DrawerFooter>
                <Button
                  size="lg"
                  onClick={() => {
                    props.onViewChange('list')
                    window.requestAnimationFrame(() => jobsTabRef.current?.focus())
                  }}
                >
                  View {selectedGroup.jobs.length} jobs
                  <ListIcon data-icon="inline-end" aria-hidden="true" />
                </Button>
              </DrawerFooter>
            </>
          ) : (
            <DrawerTitle className="sr-only">Company jobs</DrawerTitle>
          )}
        </DrawerContent>
      </Drawer>
    </div>
  )
}
